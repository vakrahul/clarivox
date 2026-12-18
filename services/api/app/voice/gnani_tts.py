"""Gnani Vachana Timbre v3.0 streaming SSE Text-to-Speech adapter.

Enhancements for maximum voice clarity & smooth Simli lip-sync:
- Defaults to 'Kalpana' (crisp articulate enterprise female voice, ~700ms TTFB)
  with 'Vasudha', 'Riyaa', 'Tarika', 'Lakshmi', and 'Shivani' all supported.
- Synthesizes at studio 24,000 Hz from Timbre v3.0 and resamples cleanly to
  16,000 Hz s16le mono PCM via NumPy for sharper consonant clarity.
- Buffers output into ~6,000-byte chunks (Simli's recommended chunk size) with
  one automatic retry on transient HTTP 429 rate-limit bursts.
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections.abc import AsyncIterator

import httpx
import numpy as np

from app.core.concurrency import get_concurrency_controller
from app.voice.base import TTSProvider

logger = logging.getLogger(__name__)

TIMBRE_V3_VOICES = {
    "Kalpana",
    "Vasudha",
    "Riyaa",
    "Tarika",
    "Lakshmi",
    "Shivani",
    "Chetana",
    "Avinash",
    "Shubham",
    "Prakash",
}

SYNTH_RATE = 24000
TARGET_RATE = 16000
SIMLI_CHUNK_BYTES = 6000  # ~187.5 ms @ 16kHz s16le mono (recommended by Simli SDK)


def strip_wav_header(data: bytes) -> bytes:
    """Strip RIFF/WAV header through the 'data' subchunk header."""
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        return data
    idx = data.find(b"data")
    if idx != -1 and idx + 8 <= len(data):
        return data[idx + 8 :]
    return data[44:] if len(data) > 44 else b""


def resample_pcm16_24k_to_16k(pcm24: bytes) -> bytes:
    """Cleanly resample 24 kHz s16le mono PCM to 16 kHz s16le mono PCM (3:2 ratio)."""
    if len(pcm24) < 4:
        return b""
    samples = np.frombuffer(pcm24, dtype=np.int16).astype(np.float32)
    n_in = len(samples)
    n_out = int(round(n_in * TARGET_RATE / SYNTH_RATE))
    if n_out <= 0:
        return b""
    x_old = np.linspace(0.0, n_in - 1, num=n_in, dtype=np.float32)
    x_new = np.linspace(0.0, n_in - 1, num=n_out, dtype=np.float32)
    resampled = np.interp(x_new, x_old, samples)
    return np.clip(resampled, -32768.0, 32767.0).astype(np.int16).tobytes()


class GnaniTimbreTTSProvider(TTSProvider):
    name = "gnani-timbre"

    def __init__(
        self,
        api_key: str,
        base_url: str = "https://api.vachana.ai",
        model: str = "timbre-v3.0",
        default_voice: str = "Kalpana",
    ) -> None:
        self._api_key = api_key
        self._sse_url = f"{base_url.rstrip('/')}/api/v1/tts/sse"
        self._model = model
        self._default_voice = default_voice

    def _resolve_voice(self, voice: str) -> str:
        if self._model == "timbre-v3.0" and voice not in TIMBRE_V3_VOICES:
            return self._default_voice
        return voice or self._default_voice

    async def stream_pcm16(
        self,
        text: str,
        voice: str = "Kalpana",
        language_code: str = "en-IN",
    ) -> AsyncIterator[bytes]:
        cleaned = text.strip()
        if not cleaned:
            return

        resolved_voice = self._resolve_voice(voice)
        payload = {
            "text": cleaned,
            "voice": resolved_voice,
            "model": self._model,
            "language": language_code or "en-IN",
            "speed": 1.0,
            "audio_config": {
                "sample_rate": SYNTH_RATE,
                "container": "wav",
            },
        }
        headers = {
            "X-API-Key-ID": self._api_key,
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }

        ctrl = get_concurrency_controller()
        client = ctrl.get_http_client()
        timeout = httpx.Timeout(connect=10.0, read=45.0, write=10.0, pool=10.0)

        for attempt in range(2):
            header_stripped = False
            carry_byte = b""
            out_buf = bytearray()

            async with ctrl.tts_slot():
                async with client.stream(
                    "POST", self._sse_url, headers=headers, json=payload, timeout=timeout
                ) as resp:
                    if resp.status_code == 429 and attempt == 0:
                        logger.warning("Gnani Timbre returned 429; retrying once after 450ms.")
                        await asyncio.sleep(0.45)
                        continue
                    if resp.status_code != 200:
                        body = await resp.aread()
                        raise RuntimeError(
                            f"Gnani Timbre TTS failed ({resp.status_code}): {body[:300]!r}"
                        )

                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data:"):
                            continue
                        raw_str = line[5:].strip()
                        if not raw_str or raw_str == "[DONE]":
                            continue
                        try:
                            event = json.loads(raw_str)
                        except json.JSONDecodeError:
                            continue

                        b64_audio = (
                            event.get("audio")
                            or event.get("audio_chunk")
                            or event.get("chunk")
                        )
                        if b64_audio:
                            chunk = base64.b64decode(b64_audio)
                            if not header_stripped:
                                chunk = strip_wav_header(chunk)
                                header_stripped = True
                            if carry_byte:
                                chunk = carry_byte + chunk
                                carry_byte = b""
                            if len(chunk) % 2 == 1:
                                carry_byte = chunk[-1:]
                                chunk = chunk[:-1]
                            if chunk:
                                pcm16 = resample_pcm16_24k_to_16k(chunk)
                                if pcm16:
                                    out_buf.extend(pcm16)
                                    while len(out_buf) >= SIMLI_CHUNK_BYTES:
                                        frame = bytes(out_buf[:SIMLI_CHUNK_BYTES])
                                        del out_buf[:SIMLI_CHUNK_BYTES]
                                        yield frame

                        if event.get("is_final"):
                            break

                    if out_buf:
                        # Pad final slice to even 16-bit sample boundary
                        if len(out_buf) % 2 == 1:
                            out_buf.append(0)
                        yield bytes(out_buf)
                    return
