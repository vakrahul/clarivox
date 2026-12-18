"""Unified Dual-Provider LLM Gateway (Groq fast tier + Gemini/Groq strong tier).

Provides:
- Single structured-output contract validated via Pydantic
- Tiered routing: fast (turn-taking, question previews) vs strong (probing, evaluation)
- Hard timeouts, bounded retries, per-provider circuit breaker
- Per-provider latency, error, and token telemetry exposed via /api/metrics
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Literal, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.config import Settings, get_settings
from app.core.concurrency import get_concurrency_controller

logger = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


@dataclass
class ProviderStats:
    requests: int = 0
    errors: int = 0
    consecutive_failures: int = 0
    circuit_open_until: float = 0.0
    latencies_ms: list[float] = field(default_factory=list)
    total_tokens: int = 0

    def is_circuit_open(self) -> bool:
        return time.monotonic() < self.circuit_open_until

    def record_success(self, latency_ms: float, tokens: int = 0) -> None:
        self.requests += 1
        self.consecutive_failures = 0
        self.circuit_open_until = 0.0
        self.total_tokens += tokens
        self.latencies_ms.append(latency_ms)
        if len(self.latencies_ms) > 500:
            self.latencies_ms = self.latencies_ms[-500:]

    def record_failure(self) -> None:
        self.requests += 1
        self.errors += 1
        self.consecutive_failures += 1
        if self.consecutive_failures >= 3:
            self.circuit_open_until = time.monotonic() + 30.0


@dataclass
class LLMResult[T: BaseModel]:
    data: T
    provider: str
    model: str
    latency_ms: float
    tokens: int = 0


def _extract_json_block(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _compact_field_guide(response_model: type[BaseModel]) -> str:
    """Render a compact human-readable JSON field spec (avoids models echoing raw JSON Schema)."""
    schema = response_model.model_json_schema()
    props = schema.get("properties", {})
    required = set(schema.get("required", []))
    lines = []
    for name, info in props.items():
        t = info.get("type") or ("enum" if "enum" in info else "object")
        if "enum" in info:
            t = " | ".join(json.dumps(v) for v in info["enum"])
        elif t == "array":
            item_t = info.get("items", {}).get("type") or info.get("items", {}).get("$ref", "object")
            t = f"array<{item_t.split('/')[-1]}>"
        req = "required" if name in required else "optional"
        desc = info.get("description", "")
        lines.append(f'  "{name}": <{t}> ({req}) — {desc}')
    defs = schema.get("$defs") or {}
    if defs:
        lines.append("\nNested item schemas:")
        for def_name, def_schema in defs.items():
            sub_props = ", ".join(
                f'"{k}": {v.get("type", "any")}' for k, v in def_schema.get("properties", {}).items()
            )
            lines.append(f"  {def_name}: {{ {sub_props} }}")
    return "{\n" + "\n".join(lines) + "\n}"


class LLMGateway:
    def __init__(self, settings: Settings | None = None) -> None:
        self._cfg = settings or get_settings()
        self._stats: dict[str, ProviderStats] = {
            "groq": ProviderStats(),
            "gemini": ProviderStats(),
        }

    def get_telemetry(self) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for name, st in self._stats.items():
            lats = sorted(st.latencies_ms)
            p50 = lats[len(lats) // 2] if lats else 0.0
            p95 = lats[int(len(lats) * 0.95)] if lats else 0.0
            out[name] = {
                "requests": st.requests,
                "errors": st.errors,
                "circuit_open": st.is_circuit_open(),
                "p50_ms": round(p50, 1),
                "p95_ms": round(p95, 1),
                "total_tokens": st.total_tokens,
            }
        return out

    def _route_candidates(self, tier: Literal["fast", "strong"]) -> list[tuple[str, str]]:
        routes: list[tuple[str, str]] = []
        if tier == "fast":
            if self._cfg.groq_api_key:
                routes.append(("groq", self._cfg.groq_fast_model))
            if self._cfg.gemini_api_key:
                routes.append(("gemini", self._cfg.gemini_fast_model))
            if self._cfg.groq_api_key and self._cfg.groq_strong_model != self._cfg.groq_fast_model:
                routes.append(("groq", self._cfg.groq_strong_model))
        else:
            if self._cfg.gemini_api_key:
                routes.append(("gemini", self._cfg.gemini_strong_model))
            if self._cfg.groq_api_key:
                routes.append(("groq", self._cfg.groq_strong_model))
            if self._cfg.gemini_api_key:
                routes.append(("gemini", self._cfg.gemini_fast_model))
        return routes

    async def generate_structured(
        self,
        *,
        tier: Literal["fast", "strong"],
        system_prompt: str,
        user_prompt: str,
        response_model: type[T],
        temperature: float = 0.2,
        max_tokens: int = 900,
    ) -> LLMResult[T]:
        routes = self._route_candidates(tier)
        if not routes:
            raise RuntimeError("No LLM provider API key configured (GROQ_API_KEY or GEMINI_API_KEY).")

        field_guide = _compact_field_guide(response_model)
        strict_system = (
            f"{system_prompt}\n\n"
            "CRITICAL OUTPUT CONTRACT: Respond ONLY with a populated JSON object containing actual values "
            "(NEVER echo a schema definition, NEVER wrap in markdown). Required keys:\n"
            f"{field_guide}"
        )

        last_err: Exception | None = None
        for provider, model in routes:
            stats = self._stats[provider]
            if stats.is_circuit_open():
                logger.warning("Skipping provider=%s (circuit open)", provider)
                continue

            for attempt in range(self._cfg.llm_max_retries + 1):
                t0 = time.perf_counter()
                try:
                    raw_text, tokens = await self._call_provider(
                        provider=provider,
                        model=model,
                        system_prompt=strict_system,
                        user_prompt=user_prompt,
                        temperature=temperature,
                        max_tokens=max_tokens,
                    )
                    parsed = response_model.model_validate_json(_extract_json_block(raw_text))
                    latency_ms = (time.perf_counter() - t0) * 1000.0
                    stats.record_success(latency_ms, tokens)
                    return LLMResult(
                        data=parsed,
                        provider=provider,
                        model=model,
                        latency_ms=latency_ms,
                        tokens=tokens,
                    )
                except asyncio.CancelledError:
                    raise
                except (ValidationError, json.JSONDecodeError, httpx.HTTPError, RuntimeError) as exc:
                    last_err = exc
                    stats.record_failure()
                    logger.warning(
                        "LLM call failed provider=%s model=%s attempt=%d err=%s",
                        provider,
                        model,
                        attempt + 1,
                        exc,
                    )
                    if attempt < self._cfg.llm_max_retries:
                        await asyncio.sleep(0.25 * (2**attempt))

        raise RuntimeError(f"All LLM routes failed for tier={tier}: {last_err}")

    async def _call_provider(
        self,
        *,
        provider: str,
        model: str,
        system_prompt: str,
        user_prompt: str,
        temperature: float,
        max_tokens: int,
    ) -> tuple[str, int]:
        ctrl = get_concurrency_controller()
        client = ctrl.get_http_client()
        timeout = httpx.Timeout(self._cfg.llm_timeout_seconds)

        async with ctrl.llm_slot():
            if provider == "groq":
                body: dict = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "response_format": {"type": "json_object"},
                }
                if "gpt-oss" in model:
                    body["reasoning_effort"] = "low"
                resp = await client.post(
                    "https://api.groq.com/openai/v1/chat/completions",
                    headers={"Authorization": f"Bearer {self._cfg.groq_api_key}"},
                    json=body,
                    timeout=timeout,
                )
                resp.raise_for_status()
                payload = resp.json()
                content = payload["choices"][0]["message"]["content"]
                tokens = int(payload.get("usage", {}).get("total_tokens", 0))
                return content, tokens

            if provider == "gemini":
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{model}:generateContent?key={self._cfg.gemini_api_key}"
                )
                body = {
                    "system_instruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                    "generationConfig": {
                        "temperature": temperature,
                        "maxOutputTokens": max_tokens,
                        "responseMimeType": "application/json",
                    },
                }
                resp = await client.post(url, json=body, timeout=timeout)
                resp.raise_for_status()
                payload = resp.json()
                content = payload["candidates"][0]["content"]["parts"][0]["text"]
                tokens = int(payload.get("usageMetadata", {}).get("totalTokenCount", 0))
                return content, tokens

        raise RuntimeError(f"Unsupported LLM provider: {provider}")


_gateway: LLMGateway | None = None


def get_llm_gateway() -> LLMGateway:
    global _gateway
    if _gateway is None:
        _gateway = LLMGateway()
    return _gateway
