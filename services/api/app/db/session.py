"""Async SQLAlchemy engine and session factory (PostgreSQL asyncpg + SQLite local dev)."""
from __future__ import annotations

from collections.abc import AsyncIterator
import ssl
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import get_settings
from app.db.models import Base


def _prepare_engine_args(raw_url: str) -> tuple[str, dict]:
    """Handle Neon/Postgres sslmode query params cleanly for asyncpg."""
    if raw_url.startswith("sqlite"):
        return raw_url, {"connect_args": {"check_same_thread": False, "timeout": 30}}

    parsed = urlsplit(raw_url)
    query_pairs = dict(parse_qsl(parsed.query, keep_blank_values=True))
    sslmode = query_pairs.pop("sslmode", None)
    query_pairs.pop("channel_binding", None)

    clean_url = urlunsplit(
        (parsed.scheme, parsed.netloc, parsed.path, urlencode(query_pairs), parsed.fragment)
    )
    connect_args: dict = {}
    if sslmode in ("require", "verify-ca", "verify-full") or "neon.tech" in parsed.netloc:
        connect_args["ssl"] = ssl.create_default_context()

    return clean_url, {
        "pool_size": 20,
        "max_overflow": 40,
        "pool_pre_ping": True,
        "connect_args": connect_args,
    }


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        settings = get_settings()
        url, kwargs = _prepare_engine_args(settings.normalized_database_url)
        _engine = create_async_engine(url, echo=False, **kwargs)
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_engine(),
            class_=AsyncSession,
            expire_on_commit=False,
        )
    return _session_factory


async def init_db() -> None:
    engine = get_engine()
    async with engine.begin() as conn:
        if engine.dialect.name == "sqlite":
            await conn.exec_driver_sql("PRAGMA journal_mode=WAL")
            await conn.exec_driver_sql("PRAGMA synchronous=NORMAL")
            await conn.exec_driver_sql("PRAGMA busy_timeout=30000")
        await conn.run_sync(Base.metadata.create_all)
        await _ensure_resume_columns(conn, engine.dialect.name)


async def _ensure_resume_columns(conn, dialect_name: str) -> None:
    """Non-destructive schema evolution for existing local/dev databases."""
    additions = [
        ("question_mode", "VARCHAR(32) DEFAULT 'rubric_only'"),
        ("resume_text", "TEXT DEFAULT ''"),
        ("resume_summary", "TEXT DEFAULT ''"),
        ("resume_highlights", "JSON DEFAULT '{}'"),
    ]
    if dialect_name == "sqlite":
        res = await conn.exec_driver_sql("PRAGMA table_info(interviews)")
        existing = {row[1] for row in res.fetchall()}
        for col, ddl in additions:
            if col not in existing:
                await conn.exec_driver_sql(f"ALTER TABLE interviews ADD COLUMN {col} {ddl}")
    else:
        for col, ddl in additions:
            pg_ddl = ddl.replace("JSON DEFAULT '{}'", "JSONB DEFAULT '{}'::jsonb")
            await conn.exec_driver_sql(
                f"ALTER TABLE interviews ADD COLUMN IF NOT EXISTS {col} {pg_ddl}"
            )


async def get_db() -> AsyncIterator[AsyncSession]:
    factory = get_session_factory()
    async with factory() as session:
        yield session
