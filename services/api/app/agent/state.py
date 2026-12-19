"""Typed, JSON-serializable LangGraph state schema for the 7-Node Clarivox Orchestrator."""
from __future__ import annotations

from typing import Any, Literal, TypedDict

from pydantic import BaseModel, Field


class OrchestratedTurnOutput(BaseModel):
    """Compact single-reply structured output for low-latency live voice turns."""

    coverage_score: float = Field(
        ge=0.0,
        le=1.0,
        description="Technical coverage of active criterion (0.0 to 1.0).",
    )
    detected_strengths: list[str] = Field(
        default_factory=list,
        max_length=2,
        description="1-2 brief technical signals observed.",
    )
    missing_depth_angle: str = Field(
        default="",
        max_length=120,
        description="Brief unexplored angle if probing, else empty.",
    )
    memory_fact: str = Field(
        default="",
        max_length=140,
        description="1 concise factual takeaway from what the candidate claimed this turn (tech, metrics, or trade-off).",
    )
    verified_resume_claim: str = Field(
        default="",
        max_length=120,
        description="Short label of a pending resume project/claim concretely explained this turn, else empty.",
    )
    recommended_action: Literal["probe", "advance", "wrap_up"] = Field(
        description="Chosen action from allowed actions."
    )
    spoken_reply: str = Field(
        min_length=8,
        max_length=320,
        description="Single concise 1-2 sentence natural female spoken response matching recommended_action (plain speech, no markdown).",
    )


class IntroOutput(BaseModel):
    spoken_intro: str = Field(
        min_length=15,
        max_length=650,
        description="Warm AI-disclosed opening + Question 1 in plain spoken English (2-3 concise sentences).",
    )


class InterviewState(TypedDict, total=False):
    # Static interview configuration
    interview_id: str
    role_title: str
    role_context: str
    candidate_name: str
    interviewer_name: str
    language_code: str
    question_mode: Literal["rubric_only", "resume_and_rubric"]
    resume_text: str
    resume_summary: str
    resume_highlights: dict[str, Any]
    rubric: list[dict[str, Any]]
    duration_minutes: int
    question_count: int
    max_probes_per_question: int
    stub_mode: bool

    # Persisted Orchestrator state (rehydrated on refresh/redeploy)
    phase: Literal["consent_check", "intro", "question_loop", "wrap_up", "completed"]
    consent_given: bool
    intro_captured: bool
    question_index: int
    probes_used_on_current: int
    question_started_at_sec: float
    elapsed_sec: float
    remaining_global_sec: float
    remaining_question_sec: float
    current_criterion_id: str
    current_criterion_name: str
    rubric_coverage: dict[str, float]  # criterion_id -> 0.0..1.0 live coverage progress
    context_memory: dict[str, Any]  # Episodic working memory (facts, resume claims, open threads)

    # Conversation context
    history: list[dict[str, str]]
    latest_candidate_text: str
    screen_sharing: bool
    camera_enabled: bool

    # Inter-node structured handoff signals
    safety_flagged: bool
    safety_reason: str
    analyst_coverage: float
    analyst_strengths: list[str]
    analyst_missing_angle: str
    analyst_recommended: Literal["probe", "advance", "wrap_up"]
    candidate_probe_reply: str
    candidate_advance_reply: str
    candidate_wrap_up_reply: str

    # Master Orchestrator persona outputs
    orchestrator_directive: str
    decision: Literal["intro", "probe", "advance", "wrap_up"]
    spoken_response: str
    turn_kind: Literal["intro", "question", "probe", "wrap_up"]
    llm_provider: str
    llm_model: str
    llm_latency_ms: float
    rationale: str

    # Structured per-turn multi-node trace streamed live to UI & persisted in DB
    node_trace: list[dict[str, Any]]


def _seed_context_memory(resume_highlights: dict[str, Any] | None) -> dict[str, Any]:
    """Seed structured episodic working memory from PII-redacted resume highlights."""
    hl = resume_highlights or {}
    pending: list[str] = []
    seen: set[str] = set()
    for raw in list(hl.get("key_projects") or []) + list(hl.get("probe_hooks") or []):
        item = str(raw).strip()[:140]
        key = item.lower()
        if item and key not in seen:
            seen.add(key)
            pending.append(item)
        if len(pending) >= 6:
            break
    return {
        "candidate_profile": "",
        "candidate_facts": [],
        "resume_claims_pending": pending,
        "resume_claims_verified": [],
        "open_threads": [],
        "asked_topics": [],
        "turn_count": 0,
    }


def build_initial_state(
    *,
    interview_id: str,
    role_title: str,
    role_context: str,
    candidate_name: str,
    interviewer_name: str,
    language_code: str,
    rubric: list[dict[str, Any]],
    duration_minutes: int,
    question_count: int,
    max_probes_per_question: int = 2,
    first_question_preview: str = "",
    question_mode: str = "rubric_only",
    resume_text: str = "",
    resume_summary: str = "",
    resume_highlights: dict[str, Any] | None = None,
) -> InterviewState:
    first_crit = rubric[0] if rubric else {"id": "general", "name": "Technical Depth"}
    total_sec = float(duration_minutes * 60)
    per_q_sec = total_sec / max(question_count, 1)
    coverage = {str(c.get("id", f"crit-{i}")): 0.0 for i, c in enumerate(rubric)}
    mode: Literal["rubric_only", "resume_and_rubric"] = (
        "resume_and_rubric" if question_mode == "resume_and_rubric" and resume_text else "rubric_only"
    )
    return {
        "interview_id": interview_id,
        "role_title": role_title,
        "role_context": role_context,
        "candidate_name": candidate_name or "there",
        "interviewer_name": interviewer_name or "Ananya",
        "language_code": language_code or "en-IN",
        "question_mode": mode,
        "resume_text": resume_text or "",
        "resume_summary": resume_summary or "",
        "resume_highlights": dict(resume_highlights or {}),
        "rubric": rubric,
        "duration_minutes": duration_minutes,
        "question_count": question_count,
        "max_probes_per_question": max_probes_per_question,
        "stub_mode": False,
        "phase": "intro",
        "consent_given": False,
        "intro_captured": False,
        "question_index": 0,
        "probes_used_on_current": 0,
        "question_started_at_sec": 0.0,
        "elapsed_sec": 0.0,
        "remaining_global_sec": total_sec,
        "remaining_question_sec": per_q_sec,
        "current_criterion_id": str(first_crit.get("id", "crit-0")),
        "current_criterion_name": str(first_crit.get("name", "Core Engineering")),
        "rubric_coverage": coverage,
        "context_memory": _seed_context_memory(resume_highlights),
        "history": [],
        "latest_candidate_text": "",
        "screen_sharing": False,
        "camera_enabled": True,
        "safety_flagged": False,
        "safety_reason": "",
        "spoken_response": first_question_preview,
        "orchestrator_directive": "Await candidate consent",
        "node_trace": [],
    }
