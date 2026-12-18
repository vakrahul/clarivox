"""Stateless pod concurrency budgeting and shared HTTP connection pooling.

Implements separate concurrency budgets for WebSocket sessions, LLM inference,
and TTS streaming (the core architectural invariant for scaling to 100,000
concurrent multinational sessions across 10 x 10K regional cells), plus shared
keep-alive httpx.AsyncClient pools to eliminate per-turn TLS handshakes and
prevent ephemeral port exhaustion.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass

import httpx


@dataclass
class ConcurrencySnapshot:
    active_ws: int
    max_ws_per_pod: int
    inflight_llm: int
    max_inflight_llm: int
    inflight_tts: int
    max_inflight_tts: int
    rejected_ws: int
    pod_utilization_pct: float


class PodConcurrencyController:
    def __init__(
        self,
        max_ws_per_pod: int = 4000,
        max_inflight_llm: int = 350,
        max_inflight_tts: int = 1400,
    ) -> None:
        self.max_ws_per_pod = max_ws_per_pod
        self.max_inflight_llm = max_inflight_llm
        self.max_inflight_tts = max_inflight_tts

        self.active_ws = 0
        self.inflight_llm = 0
        self.inflight_tts = 0
        self.rejected_ws = 0

        self._llm_sem = asyncio.Semaphore(max_inflight_llm)
        self._tts_sem = asyncio.Semaphore(max_inflight_tts)
        self._http_client: httpx.AsyncClient | None = None

    def get_http_client(self) -> httpx.AsyncClient:
        if self._http_client is None or self._http_client.is_closed:
            limits = httpx.Limits(
                max_connections=500,
                max_keepalive_connections=200,
                keepalive_expiry=60.0,
            )
            self._http_client = httpx.AsyncClient(
                limits=limits,
                timeout=httpx.Timeout(connect=10.0, read=45.0, write=10.0, pool=10.0),
            )
        return self._http_client

    async def close(self) -> None:
        if self._http_client is not None and not self._http_client.is_closed:
            await self._http_client.aclose()
            self._http_client = None

    def try_admit_ws(self) -> bool:
        if self.active_ws >= self.max_ws_per_pod:
            self.rejected_ws += 1
            return False
        self.active_ws += 1
        return True

    def release_ws(self) -> None:
        self.active_ws = max(0, self.active_ws - 1)

    @asynccontextmanager
    async def llm_slot(self):
        await self._llm_sem.acquire()
        self.inflight_llm += 1
        try:
            yield
        finally:
            self.inflight_llm = max(0, self.inflight_llm - 1)
            self._llm_sem.release()

    @asynccontextmanager
    async def tts_slot(self):
        await self._tts_sem.acquire()
        self.inflight_tts += 1
        try:
            yield
        finally:
            self.inflight_tts = max(0, self.inflight_tts - 1)
            self._tts_sem.release()

    def snapshot(self) -> ConcurrencySnapshot:
        util = round((self.active_ws / max(1, self.max_ws_per_pod)) * 100.0, 2)
        return ConcurrencySnapshot(
            active_ws=self.active_ws,
            max_ws_per_pod=self.max_ws_per_pod,
            inflight_llm=self.inflight_llm,
            max_inflight_llm=self.max_inflight_llm,
            inflight_tts=self.inflight_tts,
            max_inflight_tts=self.max_inflight_tts,
            rejected_ws=self.rejected_ws,
            pod_utilization_pct=util,
        )


_controller: PodConcurrencyController | None = None


def get_concurrency_controller() -> PodConcurrencyController:
    global _controller
    if _controller is None:
        _controller = PodConcurrencyController()
    return _controller
