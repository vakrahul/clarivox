"""Recruiter setup, candidate bootstrap, consent capture, and Simli avatar token minting."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.graph import build_first_question_preview
from app.agent.state import build_initial_state
from app.config import get_settings
from app.core.auth import require_recruiter_auth
from app.db.models import AuditLog, Evaluation, Interview, TranscriptTurn, TurnMetric
from app.db.session import get_db
from app.eval.evaluator import evaluate_interview
from app.eval.resume_parser import analyze_resume, extract_text_from_upload

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/interviews", tags=["interviews"])

JURISDICTION_DISCLOSURES = {
    "ap-south-1": {
        "jurisdiction": "IN-DPDP",
        "region_label": "India (ap-south-1 Mumbai)",
        "policy": (
            "Data stays pinned in India (ap-south-1) in alignment with the India DPDP Act 2023. "
            "Your voice is transcribed strictly for structured technical evaluation; final hiring decisions "
            "are always made by a human reviewer."
        ),
    },
    "eu-central-1": {
        "jurisdiction": "EU-GDPR-AI-ACT",
        "region_label": "Europe (eu-central-1 Frankfurt)",
        "policy": (
            "Data remains pinned in EU (eu-central-1) under GDPR & EU AI Act High-Risk HR transparency rules. "
            "You are speaking with an AI system; no automated hiring decision is taken without human review."
        ),
    },
    "us-east-1": {
        "jurisdiction": "US-CCPA-LL144",
        "region_label": "United States (us-east-1 Virginia)",
        "policy": (
            "Data remains pinned in US (us-east-1) with auditable rubric logs aligned with CCPA & NYC Local Law 144. "
            "Evaluations are advisory and reviewed by a human hiring manager."
        ),
    },
    "ap-southeast-1": {
        "jurisdiction": "SG-PDPA",
        "region_label": "APAC (ap-southeast-1 Singapore)",
        "policy": (
            "Data remains pinned in APAC (ap-southeast-1) under PDPA consent principles. "
            "All evaluations are backed by verbatim transcript quotes and reviewed by a human."
        ),
    },
}


class RubricCriterionIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=320)
    weight: int = Field(ge=5, le=100)


class CreateInterviewRequest(BaseModel):
    role_title: str = Field(min_length=2, max_length=200)
    role_context: str = Field(default="", max_length=2000)
    candidate_name: str = Field(default="", max_length=160)
    candidate_email: str = Field(default="", max_length=200)
    interviewer_name: str = Field(default="Ananya", max_length=64)
    rubric: list[RubricCriterionIn] = Field(min_length=1, max_length=8)
    duration_minutes: int = Field(default=10, ge=3, le=45)
    question_count: int = Field(default=5, ge=2, le=10)
    language_code: str = Field(default="en-IN", max_length=16)
    region_code: str = Field(default="ap-south-1", max_length=32)
    voice_name: str = Field(default="Kalpana", max_length=64)
    question_mode: str = Field(default="rubric_only", pattern="^(rubric_only|resume_and_rubric)$")
    resume_text: str = Field(default="", max_length=10000)
    resume_summary: str = Field(default="", max_length=1000)
    resume_highlights: dict[str, Any] = Field(default_factory=dict)


@router.post("/parse-resume", dependencies=[Depends(require_recruiter_auth)])
async def parse_resume_endpoint(
    file: UploadFile | None = File(default=None),
    resume_text: str = Form(default=""),
    role_title: str = Form(default="Full-Stack + AI Engineer"),
) -> dict[str, Any]:
    """Parse uploaded PDF/DOCX/TXT resume or pasted text into PII-redacted technical probe hooks."""
    raw = (resume_text or "").strip()
    if file is not None:
        content = await file.read()
        if len(content) > 5 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Resume file must be under 5 MB.")
        try:
            raw = extract_text_from_upload(file.filename or "resume.txt", content)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not extract text from file: {exc}")

    if len(raw.strip()) < 20:
        raise HTTPException(
            status_code=400,
            detail="Please upload a readable PDF/DOCX/TXT resume or paste at least a short technical summary.",
        )

    try:
        return await analyze_resume(raw, role_title=role_title, use_llm=True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


class ConsentRequest(BaseModel):
    candidate_name: str | None = Field(default=None, max_length=160)
    acknowledged_ai: bool = Field(...)
    acknowledged_recording: bool = Field(...)
    force_new_candidate: bool = False


@router.post("", dependencies=[Depends(require_recruiter_auth)])
async def create_interview(
    body: CreateInterviewRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    settings = get_settings()
    rubric_dicts = [c.model_dump() for c in body.rubric]
    use_resume = body.question_mode == "resume_and_rubric" and bool(body.resume_text.strip())
    effective_mode = "resume_and_rubric" if use_resume else "rubric_only"
    highlights = dict(body.resume_highlights or {})
    resume_summary = body.resume_summary.strip()
    resume_text = body.resume_text.strip()

    if use_resume and not resume_summary:
        # Auto-extract heuristic summary & skills if recruiter pasted raw text directly without clicking Analyze
        parsed = await analyze_resume(resume_text, role_title=body.role_title, use_llm=False)
        resume_text = parsed["resume_text"]
        resume_summary = parsed["resume_summary"]
        highlights = {
            "skills": parsed["skills"],
            "key_projects": parsed["key_projects"],
            "probe_hooks": parsed["probe_hooks"],
        }

    preview = build_first_question_preview(
        role_title=body.role_title,
        rubric=rubric_dicts,
        interviewer_name=body.interviewer_name,
        duration_minutes=body.duration_minutes,
        question_count=body.question_count,
        resume_highlights=highlights if use_resume else None,
    )
    juris = JURISDICTION_DISCLOSURES.get(body.region_code, JURISDICTION_DISCLOSURES["ap-south-1"])

    interview = Interview(
        role_title=body.role_title,
        role_context=body.role_context,
        candidate_name=body.candidate_name,
        candidate_email=body.candidate_email,
        interviewer_name=body.interviewer_name,
        question_mode=effective_mode,
        resume_text=resume_text if use_resume else "",
        resume_summary=resume_summary if use_resume else "",
        resume_highlights=highlights if use_resume else {},
        rubric=rubric_dicts,
        duration_minutes=body.duration_minutes,
        question_count=body.question_count,
        language_code=body.language_code,
        region_code=body.region_code,
        voice_name=body.voice_name,
        consent_jurisdiction=juris["jurisdiction"],
        first_question_preview=preview,
        status="created",
    )
    db.add(interview)
    await db.flush()

    interview.agent_state = dict(
        build_initial_state(
            interview_id=interview.id,
            role_title=interview.role_title,
            role_context=interview.role_context,
            candidate_name=interview.candidate_name,
            interviewer_name=interview.interviewer_name,
            language_code=interview.language_code,
            rubric=rubric_dicts,
            duration_minutes=interview.duration_minutes,
            question_count=interview.question_count,
            max_probes_per_question=settings.max_probes_per_question,
            first_question_preview=preview,
            question_mode=effective_mode,
            resume_text=interview.resume_text,
            resume_summary=interview.resume_summary,
            resume_highlights=interview.resume_highlights,
        )
    )
    db.add(
        AuditLog(
            interview_id=interview.id,
            actor="recruiter",
            action="interview_created",
            note=(
                f"Created {interview.role_title} interview ({interview.duration_minutes} min, "
                f"{interview.region_code}, mode={effective_mode})."
            ),
        )
    )
    await db.commit()
    await db.refresh(interview)

    return {
        "id": interview.id,
        "token": interview.token,
        "status": interview.status,
        "role_title": interview.role_title,
        "candidate_name": interview.candidate_name,
        "region_code": interview.region_code,
        "language_code": interview.language_code,
        "duration_minutes": interview.duration_minutes,
        "question_count": interview.question_count,
        "question_mode": interview.question_mode,
        "first_question_preview": interview.first_question_preview,
        "candidate_path": f"/i/{interview.token}",
        "review_path": f"/review/{interview.id}",
        "created_at": interview.created_at.isoformat(),
    }


@router.get("", dependencies=[Depends(require_recruiter_auth)])
async def list_interviews(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    res = await db.execute(select(Interview).order_by(Interview.created_at.desc()).limit(200))
    interviews = list(res.scalars().all())
    items = []
    for iv in interviews:
        eval_res = await db.execute(select(Evaluation).where(Evaluation.interview_id == iv.id))
        ev = eval_res.scalar_one_or_none()
        m_res = await db.execute(select(TurnMetric).where(TurnMetric.interview_id == iv.id))
        mets = [m.stt_final_to_tts_first_byte_ms for m in m_res.scalars().all()]
        mets.sort()
        p95 = round(mets[int(len(mets) * 0.95)], 0) if mets else None
        items.append(
            {
                "id": iv.id,
                "token": iv.token,
                "role_title": iv.role_title,
                "candidate_name": iv.candidate_name or "Unnamed Candidate",
                "status": iv.status,
                "region_code": iv.region_code,
                "language_code": iv.language_code,
                "duration_minutes": iv.duration_minutes,
                "question_count": iv.question_count,
                "question_mode": iv.question_mode,
                "overall_score": ev.overall_score if ev else None,
                "recommendation": ev.recommendation if ev else None,
                "human_decision": iv.human_decision,
                "p95_latency_ms": p95,
                "interruptions_count": iv.interruptions_count,
                "reconnects_count": iv.reconnects_count,
                "candidate_path": f"/i/{iv.token}",
                "review_path": f"/review/{iv.id}",
                "created_at": iv.created_at.isoformat(),
            }
        )
    return {"interviews": items}


@router.get("/token/{token}")
async def get_interview_by_token(token: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    res = await db.execute(select(Interview).where(Interview.token == token))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview link not found.")

    turns_res = await db.execute(
        select(TranscriptTurn)
        .where(TranscriptTurn.interview_id == iv.id)
        .order_by(TranscriptTurn.sequence_num)
    )
    turns = list(turns_res.scalars().all())
    juris = JURISDICTION_DISCLOSURES.get(iv.region_code, JURISDICTION_DISCLOSURES["ap-south-1"])

    return {
        "id": iv.id,
        "token": iv.token,
        "status": iv.status,
        "role_title": iv.role_title,
        "candidate_name": iv.candidate_name,
        "interviewer_name": iv.interviewer_name,
        "voice_name": iv.voice_name,
        "duration_minutes": iv.duration_minutes,
        "question_count": iv.question_count,
        "question_mode": iv.question_mode,
        "language_code": iv.language_code,
        "region_code": iv.region_code,
        "region_label": juris["region_label"],
        "jurisdiction": juris["jurisdiction"],
        "disclosure_policy": juris["policy"],
        "consent_given": iv.consent_given,
        "consent_given_at": iv.consent_given_at.isoformat() if iv.consent_given_at else None,
        "resumable": len(turns) > 0 and iv.status == "in_progress",
        "question_index": int((iv.agent_state or {}).get("question_index", 0)),
        "elapsed_seconds": iv.elapsed_seconds,
    }


@router.post("/token/{token}/consent")
async def record_consent(
    token: str,
    body: ConsentRequest,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not body.acknowledged_ai or not body.acknowledged_recording:
        raise HTTPException(
            status_code=400,
            detail="Both AI disclosure and recording consent must be explicitly checked.",
        )

    res = await db.execute(select(Interview).where(Interview.token == token))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview link not found.")

    now = datetime.now(timezone.utc)
    target = iv

    # Reusable multi-candidate invite link: if another candidate opens an already-used/completed link,
    # spawn a fresh individual Interview row so every candidate's transcript & scorecard is stored cleanly.
    if body.force_new_candidate or iv.status in ("in_progress", "evaluating", "completed"):
        settings = get_settings()
        cand_name = (body.candidate_name or "").strip() or "Candidate"
        rubric_copy = list(iv.rubric or [])
        highlights_copy = dict(iv.resume_highlights or {})
        preview = build_first_question_preview(
            role_title=iv.role_title,
            rubric=rubric_copy,
            interviewer_name=iv.interviewer_name,
            duration_minutes=iv.duration_minutes,
            question_count=iv.question_count,
            resume_highlights=highlights_copy if iv.question_mode == "resume_and_rubric" else None,
        )
        target = Interview(
            role_title=iv.role_title,
            role_context=iv.role_context,
            candidate_name=cand_name,
            candidate_email="",
            interviewer_name=iv.interviewer_name,
            voice_name=iv.voice_name,
            language_code=iv.language_code,
            region_code=iv.region_code,
            consent_jurisdiction=iv.consent_jurisdiction,
            rubric=rubric_copy,
            duration_minutes=iv.duration_minutes,
            question_count=iv.question_count,
            question_mode=iv.question_mode,
            resume_text=iv.resume_text or "",
            resume_summary=iv.resume_summary or "",
            resume_highlights=highlights_copy,
            status="consented",
            consent_given=True,
            consent_given_at=now,
        )
        db.add(target)
        await db.flush()

        initial_state = build_initial_state(
            interview_id=target.id,
            role_title=target.role_title,
            role_context=target.role_context,
            candidate_name=cand_name,
            interviewer_name=target.interviewer_name,
            language_code=target.language_code,
            rubric=rubric_copy,
            duration_minutes=target.duration_minutes,
            question_count=target.question_count,
            max_probes_per_question=settings.max_probes_per_question,
            first_question_preview=preview,
            question_mode=target.question_mode,
            resume_text=target.resume_text,
            resume_summary=target.resume_summary,
            resume_highlights=highlights_copy,
        )
        initial_state["consent_given"] = True
        target.agent_state = dict(initial_state)

        db.add(
            AuditLog(
                interview_id=target.id,
                actor=cand_name,
                action="candidate_joined_shared_link",
                note=(
                    f"Candidate joined shared invite link /i/{token} and confirmed AI disclosure "
                    f"& voice recording consent ({target.consent_jurisdiction}) at {now.isoformat()}."
                ),
            )
        )
        await db.commit()
        return {
            "ok": True,
            "interview_id": target.id,
            "active_token": target.token,
            "consent_given": True,
            "consent_given_at": now.isoformat(),
        }

    if body.candidate_name and body.candidate_name.strip():
        target.candidate_name = body.candidate_name.strip()
        if target.agent_state:
            st = dict(target.agent_state)
            st["candidate_name"] = target.candidate_name
            st["consent_given"] = True
            target.agent_state = st

    target.consent_given = True
    target.consent_given_at = target.consent_given_at or now
    if target.status == "created":
        target.status = "consented"

    db.add(
        AuditLog(
            interview_id=target.id,
            actor=target.candidate_name or "candidate",
            action="candidate_consented",
            note=(
                f"Candidate confirmed AI interviewer disclosure & voice recording consent "
                f"({target.consent_jurisdiction}) at {target.consent_given_at.isoformat()}."
            ),
        )
    )
    await db.commit()

    return {
        "ok": True,
        "interview_id": target.id,
        "active_token": target.token,
        "consent_given": True,
        "consent_given_at": target.consent_given_at.isoformat(),
    }


async def _mint_anam_session(settings, interviewer_name: str) -> dict[str, Any] | None:
    if not settings.anam_api_key:
        return None
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                "https://api.anam.ai/v1/auth/session-token",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {settings.anam_api_key}",
                },
                json={
                    "personaConfig": {
                        "name": interviewer_name or "Ananya",
                        "avatarId": settings.anam_avatar_id,
                        "enableAudioPassthrough": True,
                    }
                },
            )
            if resp.status_code != 200:
                logger.warning("Anam token mint returned %s: %s", resp.status_code, resp.text[:200])
                return None
            data = resp.json()
            token = data.get("sessionToken")
            if not token:
                return None
            return {
                "enabled": True,
                "provider": "anam",
                "session_token": token,
                "avatar_id": settings.anam_avatar_id,
            }
    except Exception as exc:
        logger.warning("Anam token mint failed: %s", exc)
        return None


async def _mint_simli_session(settings) -> dict[str, Any] | None:
    if not settings.simli_api_key:
        return None
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                "https://api.simli.ai/compose/token",
                headers={
                    "Content-Type": "application/json",
                    "x-simli-api-key": settings.simli_api_key,
                },
                json={
                    "faceId": settings.simli_face_id,
                    "handleSilence": True,
                    "maxSessionLength": settings.simli_max_session_length,
                    "maxIdleTime": settings.simli_max_idle_time,
                    "audioInputFormat": "pcm16",
                    "streaming_width": 1280,
                    "streaming_height": 720,
                },
            )
            if resp.status_code != 200:
                logger.warning("Simli token mint returned %s: %s", resp.status_code, resp.text[:200])
                return None
            data = resp.json()
            session_token = data.get("session_token")
            if not session_token:
                return None

            ice_servers = None
            try:
                ice_resp = await client.get(
                    "https://api.simli.ai/compose/ice",
                    headers={"x-simli-api-key": settings.simli_api_key},
                )
                if ice_resp.status_code == 200:
                    ice_servers = ice_resp.json()
            except Exception:
                ice_servers = None

            return {
                "enabled": True,
                "provider": "simli-trinity2",
                "session_token": session_token,
                "face_id": settings.simli_face_id,
                "ice_servers": ice_servers,
            }
    except Exception as exc:
        logger.warning("Simli token mint failed: %s", exc)
        return None


@router.post("/token/{token}/avatar-session")
async def create_avatar_session(
    token: str,
    provider: str | None = None,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Mint a photorealistic WebRTC avatar session (Anam Audio Passthrough or Simli Trinity-2)
    with automatic cross-provider failover and voice-only graceful fallback."""
    res = await db.execute(select(Interview).where(Interview.token == token))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview link not found.")

    settings = get_settings()
    preferred = (provider or settings.avatar_provider or "anam").lower()
    order = ["simli", "anam"] if preferred == "simli" else ["anam", "simli"]

    for candidate in order:
        if candidate == "anam":
            out = await _mint_anam_session(settings, iv.interviewer_name)
            if out:
                return out
        elif candidate == "simli":
            out = await _mint_simli_session(settings)
            if out:
                return out

    return {
        "enabled": False,
        "provider": "studio-fallback",
        "fallback_reason": "No avatar provider session available",
    }


@router.post("/{interview_id}/evaluate", dependencies=[Depends(require_recruiter_auth)])
async def trigger_evaluation(
    interview_id: str,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    res = await db.execute(select(Interview).where(Interview.id == interview_id))
    iv = res.scalar_one_or_none()
    if iv is None:
        raise HTTPException(status_code=404, detail="Interview not found.")
    ev = await evaluate_interview(db, iv, stub_mode=False)
    return {
        "ok": True,
        "interview_id": iv.id,
        "overall_score": ev.overall_score,
        "recommendation": ev.recommendation,
        "confidence": ev.confidence,
    }
