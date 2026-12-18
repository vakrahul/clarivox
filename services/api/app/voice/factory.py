"""Factory selecting active voice adapters with clean fallback support."""
from __future__ import annotations

from app.config import Settings, get_settings
from app.voice.base import STTProvider, TTSProvider
from app.voice.fallback import GroqWhisperSTTProvider, StubSTTProvider, StubTTSProvider
from app.voice.gnani_stt import GnaniPrismaSTTProvider
from app.voice.gnani_tts import GnaniTimbreTTSProvider


def get_voice_providers(
    settings: Settings | None = None,
    override_mode: str | None = None,
) -> tuple[STTProvider, TTSProvider]:
    cfg = settings or get_settings()
    mode = (override_mode or cfg.voice_provider).lower()

    if mode == "stub":
        return StubSTTProvider(), StubTTSProvider()

    if mode == "gnani" and cfg.gnani_api_key:
        stt = GnaniPrismaSTTProvider(
            api_key=cfg.gnani_api_key,
            base_url=cfg.gnani_base_url,
            model=cfg.gnani_stt_model,
        )
        tts = GnaniTimbreTTSProvider(
            api_key=cfg.gnani_api_key,
            base_url=cfg.gnani_base_url,
            model=cfg.gnani_tts_model,
            default_voice=cfg.gnani_tts_voice,
        )
        return stt, tts

    # Fallback mode (Groq Whisper STT + Stub TTS or Gnani TTS if available)
    stt = (
        GroqWhisperSTTProvider(cfg.groq_api_key)
        if cfg.groq_api_key
        else StubSTTProvider()
    )
    tts = (
        GnaniTimbreTTSProvider(
            api_key=cfg.gnani_api_key,
            base_url=cfg.gnani_base_url,
            model=cfg.gnani_tts_model,
            default_voice=cfg.gnani_tts_voice,
        )
        if cfg.gnani_api_key
        else StubTTSProvider()
    )
    return stt, tts
