"""Clarivox API application entrypoint."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.core.concurrency import get_concurrency_controller
from app.db.session import init_db
from app.routes import interviews, metrics, review
from app.ws import interview_ws

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db()
    yield
    await get_concurrency_controller().close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Clarivox API",
        version="0.1.0",
        description=(
            "Real-time AI Voice Interviewer with streaming voice, LangGraph orchestration, "
            "photorealistic lip-sync, evidence-validated evaluation, and Prometheus metrics."
        ),
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list if settings.cors_origin_list else ["*"],
        allow_origin_regex=r"^https://clarivox[a-z0-9-]*\.vercel\.app$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(interviews.router)
    app.include_router(review.router)
    app.include_router(metrics.router)
    app.include_router(metrics.prom_router)
    app.include_router(interview_ws.router)

    @app.get("/healthz")
    async def healthz() -> dict:
        return {
            "status": "ok",
            "region": settings.region_code,
            "cell": settings.cell_id,
            "active_ws_sessions": interview_ws.get_active_ws_sessions(),
        }

    @app.get("/readyz")
    async def readyz() -> dict:
        db_url = settings.normalized_database_url
        return {
            "ready": True,
            "app_env": settings.app_env,
            "database_engine": "postgresql" if db_url.startswith("postgresql") else "sqlite",
            "voice_provider": settings.voice_provider,
            "simli_configured": bool(settings.simli_api_key),
            "groq_configured": bool(settings.groq_api_key),
            "gemini_configured": bool(settings.gemini_api_key),
        }

    return app


app = create_app()
