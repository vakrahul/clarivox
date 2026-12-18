"""Fallback (Groq Whisper STT) and deterministic Stub (load-test) speech adapters.

All adapters conform to STTProvider / TTSProvider so switching providers or
running high-concurrency load tests requires zero changes to the WebSocket
gateway or LangGraph agent.
"""
from __future__ import annotations

import asyncio
import io
import logging
import math
import struct
import time
import wave
from collections.abc import AsyncIterator

import httpx

from app.voice.base import STTEvent, STTProvider, STTStreamSession, TTSProvider

logger = logging.getLogger(__name__)


def _pcm_rms(pcm: bytes) -> float:
    n = len(pcm) // 2
    if n == 0:
        return 0.0
    samples = struct.unpack(f"<{n}h", pcm[: n * 2])
    acc = sum(s * s for s in samples)
    return math.sqrt(acc / n) / 32768.0


def _pcm_to_wav(pcm: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buf.getvalue()


class GroqWhisperSTTSession(STTStreamSession):
    """Energy-VAD buffered fallback STT backed by Groq whisper-large-v3-turbo."""

    def __init__(self, api_key: str, language_code: str = "en-IN") -> None:
        self._api_key = api_key
        self._lang = (language_code or "en").split("-")[0]
        self._queue: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self._speech_buf = bytearray()
        self._in_speech = False
        self._silence_chunks = 0
        self._closed = False
        self._client: httpx.AsyncClient | None = None

    async def connect(self) -> None:
        self._client = httpx.AsyncClient(timeout=20.0)
        await self._queue.put(STTEvent(kind="connected", raw={"provider": "groq-whisper"}))

    async def send_pcm(self, pcm_bytes: bytes) -> None:
        if self._closed or not pcm_bytes:
            return
        rms = _pcm_rms(pcm_bytes)
        if rms > 0.015:
            if not self._in_speech:
                self._in_speech = True
                self._speech_buf.clear()
                await self._queue.put(STTEvent(kind="speech_start"))
            self._silence_chunks = 0
            self._speech_buf.extend(pcm_bytes)
        elif self._in_speech:
            self._speech_buf.extend(pcm_bytes)
            self._silence_chunks += 1
            # ~900 ms silence at ~32ms frames triggers utterance finalization
            if self._silence_chunks >= 28 or len(self._speech_buf) > 16000 * 2 * 25:
                pcm_copy = bytes(self._speech_buf)
                self._speech_buf.clear()
                self._in_speech = False
                self._silence_chunks = 0
                asyncio.create_task(self._transcribe(pcm_copy))

    async def _transcribe(self, pcm: bytes) -> None:
        if self._closed or self._client is None or len(pcm) < 6400:
            return
        t0 = time.perf_counter()
        try:
            wav_bytes = _pcm_to_wav(pcm)
            resp = await self._client.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {self._api_key}"},
                files={"file": ("utterance.wav", wav_bytes, "audio/wav")},
                data={"model": "whisper-large-v3-turbo", "language": self._lang},
            )
            if resp.status_code == 200:
                text = (resp.json().get("text") or "").strip()
                if text:
                    await self._queue.put(
                        STTEvent(
                            kind="final",
                            text=text,
                            is_final=True,
                            latency_ms=(time.perf_counter() - t0) * 1000,
                        )
                    )
        except Exception as exc:
            logger.warning("Fallback Groq Whisper STT error: %s", exc)

    async def events(self) -> AsyncIterator[STTEvent]:
        while not self._closed:
            ev = await self._queue.get()
            if ev is None:
                break
            yield ev

    async def close(self) -> None:
        self._closed = True
        await self._queue.put(None)
        if self._client:
            await self._client.aclose()
            self._client = None


class GroqWhisperSTTProvider(STTProvider):
    name = "groq-whisper-fallback"

    def __init__(self, api_key: str) -> None:
        self._api_key = api_key

    def create_session(self, language_code: str = "en-IN") -> STTStreamSession:
        return GroqWhisperSTTSession(self._api_key, language_code)


class StubSTTSession(STTStreamSession):
    """Deterministic low-overhead STT stub used by loadtest/ws_load.py."""

    def __init__(self) -> None:
        self._queue: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self._frames = 0
        self._closed = False

    async def connect(self) -> None:
        await self._queue.put(STTEvent(kind="connected", raw={"provider": "stub"}))

    async def send_pcm(self, pcm_bytes: bytes) -> None:
        if self._closed:
            return
        self._frames += 1
        if self._frames == 2:
            await self._queue.put(STTEvent(kind="speech_start"))
        if self._frames % 25 == 0:
            await self._queue.put(
                STTEvent(
                    kind="final",
                    text=(
                        "We designed a stateless WebSocket gateway backed by Redis Pub/Sub "
                        "and PostgreSQL partitioning to handle concurrent sessions with p95 under 120ms."
                    ),
                    is_final=True,
                    latency_ms=18.0,
                )
            )

    async def events(self) -> AsyncIterator[STTEvent]:
        while not self._closed:
            ev = await self._queue.get()
            if ev is None:
                break
            yield ev

    async def close(self) -> None:
        self._closed = True
        await self._queue.put(None)


class StubSTTProvider(STTProvider):
    name = "stub-stt"

    def create_session(self, language_code: str = "en-IN") -> STTStreamSession:
        return StubSTTSession()


class StubTTSProvider(TTSProvider):
    """Synthetic 16 kHz PCM16 silence/soft-tone stream for load tests and offline fallback."""

    name = "stub-tts"

    async def stream_pcm16(
        self,
        text: str,
        voice: str = "Kalpana",
        language_code: str = "en-IN",
    ) -> AsyncIterator[bytes]:
        # Emit 4 frames of 16 kHz PCM16 (4 x 3200 bytes = 400 ms synthetic stream)
        chunk = b"\x00\x00" * 1600
        for _ in range(4):
            await asyncio.sleep(0.015)
            yield chunk
