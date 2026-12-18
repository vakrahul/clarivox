"""Abstract interfaces for streaming STT and streaming TTS providers.

Single-speech-layer contract: only one active STT and TTS adapter runs per
session. All TTS adapters yield raw 16 kHz, 16-bit signed little-endian mono
PCM bytes so browser Web Audio and Simli WebRTC consume the exact same stream
with zero resampling overhead.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Literal


@dataclass(slots=True)
class STTEvent:
    kind: Literal["connected", "speech_start", "partial", "final", "error"]
    text: str = ""
    is_final: bool = False
    latency_ms: float = 0.0
    raw: dict = field(default_factory=dict)


class STTStreamSession(ABC):
    """Per-interview streaming speech-to-text session."""

    @abstractmethod
    async def connect(self) -> None:
        ...

    @abstractmethod
    async def send_pcm(self, pcm_bytes: bytes) -> None:
        """Push raw 16 kHz s16le mono PCM bytes."""
        ...

    @abstractmethod
    def events(self) -> AsyncIterator[STTEvent]:
        """Yield live VAD, partial, and final transcript events."""
        ...

    @abstractmethod
    async def close(self) -> None:
        ...


class STTProvider(ABC):
    name: str = "base"

    @abstractmethod
    def create_session(self, language_code: str = "en-IN") -> STTStreamSession:
        ...


class TTSProvider(ABC):
    name: str = "base"

    @abstractmethod
    async def stream_pcm16(
        self,
        text: str,
        voice: str = "Kalpana",
        language_code: str = "en-IN",
    ) -> AsyncIterator[bytes]:
        """Yield raw 16 kHz, 16-bit signed LE mono PCM chunks."""
        yield b""  # pragma: no cover
