"""Hiring manager review workbench & audit-logged human decision endpoints."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import require_recruiter_auth
from app.db.models import AuditLog, Evaluation, Interview, TranscriptTurn, TurnMetric
from app.db.session import get_db

router = APIRouter(prefix="/api/interviews", tags=["review"])


class HumanDecisionRequest(BaseModel):
    decision: Literal["Advance", "Reject"]
    note: str = Field(
        min_length=8,
        max_length=2000,
        description="Required hiring manager rationale written to the immutable audit log.",
    )
    reviewer_name: str = Field(default="Hiring Manager", min_length=2, max_length=160)


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, int(round((len(sorted_vals) - 1) * pct)))
    return round(sorted_vals[idx], 1)


@router.get("/{interview_id}/review", dependencies=[Depends(require_recruiter_auth)])
async def get_interview_review(
    interview_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    res = await db.execute(select(Interview).where(Interview.id == interview_id))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview not found.")

    turns_res = await db.execute(
        select(TranscriptTurn)
        .where(TranscriptTurn.interview_id == iv.id)
        .order_by(TranscriptTurn.sequence_num)
    )
    turns = list(turns_res.scalars().all())

    eval_res = await db.execute(select(Evaluation).where(Evaluation.interview_id == iv.id))
    ev = eval_res.scalar_one_or_none()

    metrics_res = await db.execute(
        select(TurnMetric)
        .where(TurnMetric.interview_id == iv.id)
        .order_by(TurnMetric.created_at)
    )
    metrics = list(metrics_res.scalars().all())

    audit_res = await db.execute(
        select(AuditLog)
        .where(AuditLog.interview_id == iv.id)
        .order_by(AuditLog.created_at.desc())
    )
    audits = list(audit_res.scalars().all())

    latencies = sorted(m.stt_final_to_tts_first_byte_ms for m in metrics)
    llm_lats = sorted(m.llm_latency_ms for m in metrics if m.llm_latency_ms > 0)
    tts_lats = sorted(m.tts_ttfb_ms for m in metrics if m.tts_ttfb_ms > 0)

    return {
        "interview": {
            "id": iv.id,
            "token": iv.token,
            "status": iv.status,
            "role_title": iv.role_title,
            "role_context": iv.role_context,
            "candidate_name": iv.candidate_name or "Unnamed Candidate",
            "candidate_email": iv.candidate_email,
            "interviewer_name": iv.interviewer_name,
            "region_code": iv.region_code,
            "language_code": iv.language_code,
            "duration_minutes": iv.duration_minutes,
            "elapsed_seconds": iv.elapsed_seconds,
            "question_count": iv.question_count,
            "consent_given": iv.consent_given,
            "consent_given_at": iv.consent_given_at.isoformat() if iv.consent_given_at else None,
            "consent_jurisdiction": iv.consent_jurisdiction,
            "human_decision": iv.human_decision,
            "human_decision_note": iv.human_decision_note,
            "human_decided_by": iv.human_decided_by,
            "human_decided_at": iv.human_decided_at.isoformat() if iv.human_decided_at else None,
            "created_at": iv.created_at.isoformat(),
            "completed_at": iv.completed_at.isoformat() if iv.completed_at else None,
        },
        "evaluation": (
            {
                "id": ev.id,
                "overall_score": ev.overall_score,
                "recommendation": ev.recommendation,
                "confidence": ev.confidence,
                "executive_summary": ev.executive_summary,
                "criterion_scores": ev.criterion_scores,
                "flags": ev.flags,
                "model_used": ev.model_used,
                "validation_stats": ev.validation_stats,
                "created_at": ev.created_at.isoformat(),
            }
            if ev
            else None
        ),
        "transcript": [
            {
                "id": t.id,
                "sequence_num": t.sequence_num,
                "speaker": t.speaker,
                "text": t.text,
                "question_index": t.question_index,
                "criterion_id": t.criterion_id,
                "turn_kind": t.turn_kind,
                "timestamp_sec": round(float(t.timestamp_sec or 0.0), 1),
                "was_interrupted": t.was_interrupted,
                "injection_flagged": t.injection_flagged,
                "injection_reason": t.injection_reason,
                "created_at": t.created_at.isoformat(),
            }
            for t in turns
        ],
        "quality": {
            "turn_count": len(metrics),
            "p50_latency_ms": _percentile(latencies, 0.50),
            "p95_latency_ms": _percentile(latencies, 0.95),
            "llm_p50_ms": _percentile(llm_lats, 0.50),
            "tts_ttfb_p50_ms": _percentile(tts_lats, 0.50),
            "interruptions_handled": iv.interruptions_count,
            "reconnects": iv.reconnects_count,
            "providers": {
                "stt": metrics[-1].stt_provider if metrics else "gnani-prisma",
                "tts": metrics[-1].tts_provider if metrics else "gnani-timbre",
                "llm": metrics[-1].llm_provider if metrics else "groq",
            },
        },
        "audit_logs": [
            {
                "id": a.id,
                "actor": a.actor,
                "action": a.action,
                "note": a.note,
                "metadata": a.metadata_json,
                "created_at": a.created_at.isoformat(),
            }
            for a in audits
        ],
    }


@router.post("/{interview_id}/decision", dependencies=[Depends(require_recruiter_auth)])
async def record_human_decision(
    interview_id: str,
    body: HumanDecisionRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    res = await db.execute(select(Interview).where(Interview.id == interview_id))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview not found.")

    now = datetime.now(timezone.utc)
    iv.human_decision = body.decision
    iv.human_decision_note = body.note.strip()
    iv.human_decided_by = body.reviewer_name.strip()
    iv.human_decided_at = now

    log_entry = AuditLog(
        interview_id=iv.id,
        actor=iv.human_decided_by,
        action=f"human_decision_{body.decision.lower()}",
        note=iv.human_decision_note,
        metadata_json={"decision": body.decision},
    )
    db.add(log_entry)
    await db.commit()
    await db.refresh(log_entry)

    return {
        "ok": True,
        "interview_id": iv.id,
        "human_decision": iv.human_decision,
        "human_decision_note": iv.human_decision_note,
        "human_decided_by": iv.human_decided_by,
        "human_decided_at": iv.human_decided_at.isoformat(),
        "audit_log_id": log_entry.id,
    }
