"""Gnani Vachana Prisma v3.0 real-time WebSocket STT adapter.

Protocol verified live against wss://api.vachana.ai/stt/v3/stream:
- Auth/config sent via HTTP upgrade headers (X-API-Key-ID, model, language_code)
- Audio sent as 1,024-byte binary frames (512 samples @ 16 kHz s16le mono = 32 ms)
- Emits JSON events: connected, speech_start, processing, transcript (is_final)
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator

import websockets
from websockets.asyncio.client import ClientConnection

from app.voice.base import STTEvent, STTProvider, STTStreamSession

logger = logging.getLogger(__name__)

FRAME_BYTES = 1024  # 512 samples * 2 bytes (16 kHz, 16-bit mono = 32 ms)


class GnaniPrismaSTTSession(STTStreamSession):
    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.vachana.ai",
        model: str = "prisma-v3.0",
        language_code: str = "en-IN",
    ) -> None:
        self._api_key = api_key
        self._ws_url = (
            base_url.rstrip("/")
            .replace("https://", "wss://")
            .replace("http://", "ws://")
            + "/stt/v3/stream"
        )
        self._model = model
        self._language_code = language_code
        self._ws: ClientConnection | None = None
        self._pcm_buffer = bytearray()
        self._closed = False
        self._send_lock = asyncio.Lock()

    async def connect(self) -> None:
        headers = {
            "X-API-Key-ID": self._api_key,
            "model": self._model,
            "language_code": self._language_code,
        }
        self._ws = await websockets.connect(
            self._ws_url,
            additional_headers=headers,
            open_timeout=15,
            ping_interval=20,
            ping_timeout=20,
            max_size=2 * 1024 * 1024,
        )

    async def send_pcm(self, pcm_bytes: bytes) -> None:
        if self._closed or self._ws is None or not pcm_bytes:
            return
        async with self._send_lock:
            self._pcm_buffer.extend(pcm_bytes)
            while len(self._pcm_buffer) >= FRAME_BYTES:
                frame = bytes(self._pcm_buffer[:FRAME_BYTES])
                del self._pcm_buffer[:FRAME_BYTES]
                try:
                    await self._ws.send(frame)
                except Exception as exc:
                    logger.warning("Gnani STT send failed: %s", exc)
                    self._closed = True
                    break

    async def events(self) -> AsyncIterator[STTEvent]:
        if self._ws is None:
            return
        try:
            async for message in self._ws:
                if self._closed:
                    break
                if isinstance(message, bytes):
                    continue
                try:
                    payload = json.loads(message)
                except json.JSONDecodeError:
                    continue

                ev_type = payload.get("type", "")
                if ev_type == "connected":
                    yield STTEvent(kind="connected", raw=payload)
                elif ev_type == "speech_start":
                    yield STTEvent(kind="speech_start", raw=payload)
                elif ev_type in ("partial", "interim", "partial_transcript"):
                    text = (payload.get("text") or payload.get("transcript") or "").strip()
                    if text:
                        yield STTEvent(kind="partial", text=text, is_final=False, raw=payload)
                elif ev_type == "transcript":
                    text = (payload.get("text") or payload.get("transcript") or "").strip()
                    is_final = bool(payload.get("is_final", True))
                    latency = float(payload.get("latency") or 0.0)
                    if text:
                        yield STTEvent(
                            kind="final" if is_final else "partial",
                            text=text,
                            is_final=is_final,
                            latency_ms=latency,
                            raw=payload,
                        )
                elif ev_type == "error":
                    yield STTEvent(
                        kind="error",
                        text=str(payload.get("message") or payload.get("error") or "Gnani STT error"),
                        raw=payload,
                    )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if not self._closed:
                logger.warning("Gnani STT receive stream closed: %s", exc)
                yield STTEvent(kind="error", text=str(exc))

    async def close(self) -> None:
        self._closed = True
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:
                pass
            self._ws = None


class GnaniPrismaSTTProvider(STTProvider):
    name = "gnani-prisma"

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.vachana.ai",
        model: str = "prisma-v3.0",
    ) -> None:
        self._api_key = api_key
        self._base_url = base_url
        self._model = model

    def create_session(self, language_code: str = "en-IN") -> STTStreamSession:
        return GnaniPrismaSTTSession(
            api_key=self._api_key,
            base_url=self._base_url,
            model=self._model,
            language_code=language_code,
        )
