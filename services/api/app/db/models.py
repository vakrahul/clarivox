"""SQLAlchemy 2.0 ORM models for InterviewOS.

Designed for stateless FastAPI workers: every turn, LangGraph checkpoint,
latency metric, evidence-backed evaluation, and human audit decision is
persisted transactionally so browser refreshes and container redeploys
resume mid-interview with zero lost state.
"""
from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


def new_token() -> str:
    return secrets.token_urlsafe(18)


class Base(DeclarativeBase):
    pass


class Interview(Base):
    __tablename__ = "interviews"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    token: Mapped[str] = mapped_column(String(64), unique=True, index=True, default=new_token)

    # Multinational / multi-tenant readiness (DESIGNED/ROADMAP RLS & regional pinning)
    tenant_id: Mapped[str] = mapped_column(String(64), default="default-tenant", index=True)
    region_code: Mapped[str] = mapped_column(String(32), default="ap-south-1")
    language_code: Mapped[str] = mapped_column(String(16), default="en-IN")
    voice_name: Mapped[str] = mapped_column(String(64), default="Kalpana")

    # Recruiter setup
    role_title: Mapped[str] = mapped_column(String(200), nullable=False)
    role_context: Mapped[str] = mapped_column(Text, default="")
    candidate_name: Mapped[str] = mapped_column(String(160), default="")
    candidate_email: Mapped[str] = mapped_column(String(200), default="")
    interviewer_name: Mapped[str] = mapped_column(String(64), default="Ananya")

    # Optional resume-grounded questioning (rubric_only | resume_and_rubric)
    question_mode: Mapped[str] = mapped_column(String(32), default="rubric_only")
    resume_text: Mapped[str] = mapped_column(Text, default="")
    resume_summary: Mapped[str] = mapped_column(Text, default="")
    resume_highlights: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    # List of {"id": str, "name": str, "description": str, "weight": int}
    rubric: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=12)
    question_count: Mapped[int] = mapped_column(Integer, default=5)
    first_question_preview: Mapped[str] = mapped_column(Text, default="")

    # Lifecycle: created -> consented -> in_progress -> evaluating -> completed
    status: Mapped[str] = mapped_column(String(32), default="created", index=True)

    # Explicit AI disclosure & recording consent (UTC timestamp + policy version)
    consent_given: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_given_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    consent_jurisdiction: Mapped[str] = mapped_column(String(64), default="IN-DPDP")

    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    elapsed_seconds: Mapped[int] = mapped_column(Integer, default=0)

    # Full serialized LangGraph InterviewState for crash/redeploy/refresh resume
    agent_state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    # Operational counters
    interruptions_count: Mapped[int] = mapped_column(Integer, default=0)
    reconnects_count: Mapped[int] = mapped_column(Integer, default=0)

    # Human decision (NEVER auto-decided by AI)
    human_decision: Mapped[str | None] = mapped_column(String(32), nullable=True)
    human_decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    human_decided_by: Mapped[str | None] = mapped_column(String(160), nullable=True)
    human_decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    turns: Mapped[list["TranscriptTurn"]] = relationship(
        back_populates="interview",
        cascade="all, delete-orphan",
        order_by="TranscriptTurn.sequence_num",
    )
    metrics: Mapped[list["TurnMetric"]] = relationship(
        back_populates="interview",
        cascade="all, delete-orphan",
        order_by="TurnMetric.created_at",
    )
    evaluation: Mapped["Evaluation | None"] = relationship(
        back_populates="interview",
        uselist=False,
        cascade="all, delete-orphan",
    )
    audit_logs: Mapped[list["AuditLog"]] = relationship(
        back_populates="interview",
        cascade="all, delete-orphan",
        order_by="AuditLog.created_at.desc()",
    )


class TranscriptTurn(Base):
    __tablename__ = "transcript_turns"
    __table_args__ = (
        Index("ix_transcript_interview_seq", "interview_id", "sequence_num"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    interview_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("interviews.id", ondelete="CASCADE"), index=True
    )
    sequence_num: Mapped[int] = mapped_column(Integer, nullable=False)
    speaker: Mapped[str] = mapped_column(String(24), nullable=False)  # interviewer | candidate | system
    text: Mapped[str] = mapped_column(Text, nullable=False)
    question_index: Mapped[int] = mapped_column(Integer, default=0)
    criterion_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    turn_kind: Mapped[str] = mapped_column(
        String(32), default="answer"
    )  # intro | question | probe | answer | wrap_up | system
    timestamp_sec: Mapped[float] = mapped_column(Float, default=0.0)
    was_interrupted: Mapped[bool] = mapped_column(Boolean, default=False)
    injection_flagged: Mapped[bool] = mapped_column(Boolean, default=False)
    injection_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    audio_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    interview: Mapped["Interview"] = relationship(back_populates="turns")


class Evaluation(Base):
    __tablename__ = "evaluations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    interview_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("interviews.id", ondelete="CASCADE"), unique=True, index=True
    )
    overall_score: Mapped[float] = mapped_column(Float, nullable=False)
    recommendation: Mapped[str] = mapped_column(String(32), nullable=False)  # Advance | Borderline | Reject
    confidence: Mapped[float] = mapped_column(Float, nullable=False)  # 0.0 - 1.0
    executive_summary: Mapped[str] = mapped_column(Text, nullable=False)

    # List of criterion evaluations with server-validated verbatim quotes:
    # [{"criterion_id", "criterion_name", "weight", "score", "reasoning",
    #   "evidence_quote", "turn_id", "timestamp_sec", "quote_verified", "regeneration_attempts"}]
    criterion_scores: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)

    # List of {"type", "severity", "message", "turn_id", "excerpt"}
    flags: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    model_used: Mapped[str] = mapped_column(String(100), default="")
    validation_stats: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    interview: Mapped["Interview"] = relationship(back_populates="evaluation")


class TurnMetric(Base):
    __tablename__ = "turn_metrics"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    interview_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("interviews.id", ondelete="CASCADE"), index=True
    )
    turn_number: Mapped[int] = mapped_column(Integer, default=0)
    stt_final_to_tts_first_byte_ms: Mapped[float] = mapped_column(Float, nullable=False)
    llm_latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    tts_ttfb_ms: Mapped[float] = mapped_column(Float, default=0.0)
    stt_provider: Mapped[str] = mapped_column(String(48), default="gnani")
    tts_provider: Mapped[str] = mapped_column(String(48), default="gnani")
    llm_provider: Mapped[str] = mapped_column(String(48), default="groq")
    llm_model: Mapped[str] = mapped_column(String(80), default="")
    interrupted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    interview: Mapped["Interview"] = relationship(back_populates="metrics")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    interview_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("interviews.id", ondelete="CASCADE"), index=True
    )
    actor: Mapped[str] = mapped_column(String(160), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    note: Mapped[str] = mapped_column(Text, default="")
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    interview: Mapped["Interview"] = relationship(back_populates="audit_logs")
