"""Application configuration loaded from environment variables."""
from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    region_code: str = "ap-south-1"
    cell_id: str = "cell-in-01"
    database_url: str = "sqlite+aiosqlite:///./interviewos.db"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Voice layer
    voice_provider: Literal["gnani", "fallback", "stub"] = "gnani"
    gnani_api_key: str = ""
    gnani_base_url: str = "https://api.vachana.ai"
    gnani_stt_model: str = "prisma-v3.0"
    gnani_tts_model: str = "timbre-v3.0"
    gnani_tts_voice: str = "Kalpana"
    gnani_language_code: str = "en-IN"

    # Optional fallback speech keys
    deepgram_api_key: str = ""
    openai_api_key: str = ""

    # LLM Gateway (Fast turn-taking + Strong evaluation)
    groq_api_key: str = ""
    groq_fast_model: str = "openai/gpt-oss-20b"
    groq_strong_model: str = "openai/gpt-oss-120b"
    gemini_api_key: str = ""
    gemini_fast_model: str = "gemini-2.5-flash"
    gemini_strong_model: str = "gemini-2.5-pro"

    llm_timeout_seconds: float = 12.0
    llm_max_retries: int = 2

    # Photorealistic Female Avatar (Anam Audio Passthrough + Simli WebRTC failover)
    avatar_provider: Literal["anam", "simli"] = "simli"
    anam_api_key: str = ""
    anam_avatar_id: str = "edf6fdcb-acab-44b8-b974-ded72665ee26"  # Mia (studio)
    simli_api_key: str = ""
    simli_face_id: str = "14c60d62-6ebf-424d-b626-1f4f91c33b04"
    simli_max_session_length: int = 900
    simli_max_idle_time: int = 240

    # Interview guardrails & security controls
    max_probes_per_question: int = Field(default=2, ge=0, le=4)
    wrap_up_buffer_seconds: int = 45
    allow_stub_override: bool | None = None
    allow_debug_telemetry: bool = True
    recruiter_api_key: str = ""

    @property
    def stub_override_enabled(self) -> bool:
        """Never allow client ?mode=stub override in production unless explicitly enabled."""
        if self.allow_stub_override is not None:
            return self.allow_stub_override
        return self.app_env.lower() != "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def normalized_database_url(self) -> str:
        url = self.database_url.strip()
        if url.startswith("postgres://"):
            return "postgresql+asyncpg://" + url[len("postgres://") :]
        if url.startswith("postgresql://") and "+asyncpg" not in url:
            return "postgresql+asyncpg://" + url[len("postgresql://") :]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
