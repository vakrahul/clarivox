"""7-Node Structured Multi-Agent LangGraph Orchestrator for InterviewOS.

Node Architecture (compiled via langgraph.graph.StateGraph):
  1. consent_policy_node        — Compliance & AI disclosure gate
  2. safety_sentinel_node       — Deterministic prompt-injection & anti-gaming guard
  3. rubric_analyst_node        — Structured technical signal & rubric coverage extractor
  4. orchestrator_supervisor    — Master Orchestrator persona enforcing pacing, time budget,
                                  probe cap (max 2), and strategic branch selection
  5. interviewer_persona_node   — "Ananya" female Staff Engineer voice persona shaping natural speech
  6. checkpoint_sync_node       — Finalizes durable JSON checkpoint & live node-trace telemetry
  7. evaluation_handoff_node    — Marks completion and prepares sanitized evaluation payload

Designed for <1.5s live voice latency: only ONE fast-tier structured LLM call fires
per turn (inside rubric_analyst / intro), while policy, safety, orchestration, persona
polishing, and checkpointing execute deterministically in sub-millisecond Python nodes.
"""
from __future__ import annotations

import logging
import time
from typing import Any

from langgraph.graph import END, START, StateGraph

from app.agent.state import InterviewState, IntroOutput, OrchestratedTurnOutput
from app.eval.injection_guard import check_prompt_injection
from app.llm.gateway import get_llm_gateway

logger = logging.getLogger(__name__)


def _criterion_for_question(rubric: list[dict[str, Any]], q_idx: int) -> dict[str, Any]:
    if not rubric:
        return {"id": "core", "name": "Core Technical Depth", "description": "Problem solving and clarity."}
    return rubric[q_idx % len(rubric)]


def _format_resume_block(state: InterviewState) -> str:
    if state.get("question_mode") != "resume_and_rubric":
        return ""
    summary = (state.get("resume_summary") or "").strip()
    highlights = state.get("resume_highlights") or {}
    projects = highlights.get("key_projects") or []
    skills = highlights.get("skills") or []
    hooks = highlights.get("probe_hooks") or []
    raw_excerpt = (state.get("resume_text") or "")[:2200].strip()

    if not summary and not raw_excerpt:
        return ""

    parts = ["CANDIDATE RESUME CONTEXT (PII-REDACTED — USE TO GROUND TECHNICAL QUESTIONS):"]
    if summary:
        parts.append(f"Summary: {summary}")
    if skills:
        parts.append(f"Claimed stack: {', '.join(skills[:10])}")
    if projects:
        parts.append("Key projects:\n" + "\n".join(f"- {p}" for p in projects[:4]))
    if hooks:
        parts.append("Suggested resume probes:\n" + "\n".join(f"- {h}" for h in hooks[:4]))
    if raw_excerpt:
        parts.append(f"Resume excerpt:\n{raw_excerpt}")
    return "\n".join(parts)


def _normalize_memory(state: InterviewState) -> dict[str, Any]:
    """Return a clean mutable copy of episodic context_memory (backwards-compatible with older checkpoints)."""
    existing = state.get("context_memory") or {}
    pending = list(existing.get("resume_claims_pending") or [])
    if not existing and state.get("question_mode") == "resume_and_rubric":
        hl = state.get("resume_highlights") or {}
        for raw in list(hl.get("key_projects") or []) + list(hl.get("probe_hooks") or []):
            item = str(raw).strip()[:140]
            if item and item not in pending:
                pending.append(item)
            if len(pending) >= 6:
                break
    return {
        "candidate_profile": str(existing.get("candidate_profile") or ""),
        "candidate_facts": list(existing.get("candidate_facts") or []),
        "resume_claims_pending": pending,
        "resume_claims_verified": list(existing.get("resume_claims_verified") or []),
        "open_threads": list(existing.get("open_threads") or []),
        "asked_topics": list(existing.get("asked_topics") or []),
        "turn_count": int(existing.get("turn_count") or 0),
    }


def _update_context_memory(
    state: InterviewState,
    *,
    q_idx: int,
    criterion_name: str,
    coverage: float,
    memory_fact: str,
    verified_resume_claim: str,
    missing_angle: str,
    candidate_text: str,
    is_self_intro: bool = False,
) -> dict[str, Any]:
    """Deterministic sub-millisecond working-memory reducer persisted across refreshes/redeploys."""
    mem = _normalize_memory(state)
    mem["turn_count"] = int(mem.get("turn_count", 0)) + 1

    # 1. Capture candidate self-introduction profile & concise cross-turn fact
    fact_clean = (memory_fact or "").strip()[:140]
    if not fact_clean and candidate_text:
        fact_clean = candidate_text.strip()[:120]
    if is_self_intro and fact_clean:
        mem["candidate_profile"] = fact_clean[:180]
    if fact_clean:
        tagged = (
            f"Self-Intro: {fact_clean}"
            if is_self_intro
            else f"Turn {mem['turn_count']}: {fact_clean}"
        )
        if tagged.lower() not in {f.lower() for f in mem["candidate_facts"]}:
            mem["candidate_facts"].append(tagged)
            mem["candidate_facts"] = mem["candidate_facts"][-10:]

    # 2. Match & move verified resume claims from pending -> verified
    pending = list(mem["resume_claims_pending"])
    verified = list(mem["resume_claims_verified"])
    verified_lower = {v.lower() for v in verified}
    claim_hint = (verified_resume_claim or "").strip().lower()
    cand_lower = (candidate_text or "").lower()

    remaining_pending: list[str] = []
    matched_any = False
    for claim in pending:
        c_low = claim.lower()
        claim_words = {w for w in c_low.replace("/", " ").replace("-", " ").split() if len(w) >= 4}
        overlap = sum(1 for w in claim_words if w in cand_lower)
        is_match = (
            (claim_hint and (claim_hint in c_low or c_low in claim_hint))
            or (coverage >= 0.55 and overlap >= 2)
        )
        if is_match and not matched_any:
            matched_any = True
            if c_low not in verified_lower:
                verified.append(claim)
                verified_lower.add(c_low)
        else:
            remaining_pending.append(claim)

    if claim_hint and not matched_any and claim_hint not in verified_lower:
        verified.append(verified_resume_claim.strip()[:120])

    mem["resume_claims_pending"] = remaining_pending[:6]
    mem["resume_claims_verified"] = verified[-8:]

    # 3. Track unresolved technical threads for smart follow-up across turns
    angle_clean = (missing_angle or "").strip()[:120]
    threads = list(mem["open_threads"])
    if coverage >= 0.75 and threads:
        # Candidate demonstrated strong depth — resolve oldest open thread
        threads = threads[1:]
    if angle_clean and coverage < 0.78:
        if angle_clean.lower() not in {t.lower() for t in threads}:
            threads.append(angle_clean)
    mem["open_threads"] = threads[-5:]

    if criterion_name and criterion_name not in mem["asked_topics"]:
        mem["asked_topics"].append(criterion_name)

    return mem


def _format_context_memory(state: InterviewState) -> str:
    """Format compact episodic working memory for Node 3 without blowing latency budgets."""
    mem = _normalize_memory(state)
    parts: list[str] = []
    if mem["candidate_profile"]:
        parts.append(f"Candidate self-introduction summary: {mem['candidate_profile']}")
    if mem["candidate_facts"]:
        parts.append(
            "Recalled facts from candidate's earlier answers:\n"
            + "\n".join(f"- {f}" for f in mem["candidate_facts"][-5:])
        )
    if mem["resume_claims_pending"]:
        parts.append(
            "UNPROBED resume claims (prioritize picking one that fits the active criterion):\n"
            + "\n".join(f"- {c}" for c in mem["resume_claims_pending"][:4])
        )
    if mem["resume_claims_verified"]:
        parts.append(
            "ALREADY VERIFIED resume claims (do NOT re-ask):\n"
            + "\n".join(f"- {c}" for c in mem["resume_claims_verified"][-4:])
        )
    if mem["open_threads"]:
        parts.append(
            "Open technical gaps / threads worth revisiting:\n"
            + "\n".join(f"- {t}" for t in mem["open_threads"][-3:])
        )
    if not parts:
        return ""
    return "WORKING CONTEXT MEMORY (PERSISTED ACROSS TURNS):\n" + "\n".join(parts)


def _format_history(history: list[dict[str, str]], limit: int = 10) -> str:
    recent = history[-limit:]
    if not recent:
        return "(No prior turns)"
    lines = []
    for item in recent:
        role = "Interviewer" if item.get("speaker") == "interviewer" else "Candidate"
        lines.append(f"{role}: {item.get('text', '')}")
    return "\n".join(lines)


def _append_trace(
    state: InterviewState,
    *,
    node_id: str,
    label: str,
    persona_role: str,
    status: str,
    duration_ms: float,
    summary: str,
) -> list[dict[str, Any]]:
    trace = list(state.get("node_trace", []))
    trace.append(
        {
            "node_id": node_id,
            "label": label,
            "persona_role": persona_role,
            "status": status,
            "duration_ms": round(duration_ms, 1),
            "summary": summary,
        }
    )
    return trace


# --- NODE 1: Consent & Jurisdiction Compliance Policy Gate ---
async def consent_policy_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    consented = bool(state.get("consent_given", False))
    elapsed = (time.perf_counter() - t0) * 1000.0
    trace = [
        {
            "node_id": "consent_policy",
            "label": "Consent & Jurisdiction Gate",
            "persona_role": "Compliance Officer",
            "status": "passed" if consented else "blocked",
            "duration_ms": round(elapsed, 2),
            "summary": "Consent & AI disclosure verified" if consented else "Awaiting explicit candidate consent",
        }
    ]
    if not consented:
        return {
            "phase": "consent_check",
            "decision": "intro",
            "turn_kind": "intro",
            "orchestrator_directive": "Block recording until explicit AI disclosure consent is recorded.",
            "spoken_response": (
                "Before we begin, please confirm on screen that you understand you are speaking "
                "with an AI interviewer and consent to audio transcription."
            ),
            "llm_provider": "policy",
            "llm_model": "consent-guard",
            "llm_latency_ms": 0.0,
            "node_trace": trace,
        }
    return {"node_trace": trace}


def _route_after_consent(state: InterviewState) -> str:
    if not state.get("consent_given", False):
        return "checkpoint_sync"
    phase = state.get("phase", "intro")
    if phase == "intro":
        return "intro_orchestrator"
    if phase in ("wrap_up", "completed"):
        return "evaluation_handoff"
    return "safety_sentinel"


# --- NODE 1B: Opening Orchestrator (Intro + AI Disclosure + Q1) ---
async def intro_orchestrator_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    interviewer = state.get("interviewer_name", "Ananya")
    candidate = state.get("candidate_name", "there")
    role = state.get("role_title", "Software Engineer")
    rubric = state.get("rubric", [])
    crit = _criterion_for_question(rubric, 0)
    duration = state.get("duration_minutes", 12)
    q_count = state.get("question_count", 5)

    resume_block = _format_resume_block(state)
    resume_active = bool(resume_block)

    if state.get("stub_mode"):
        if resume_active:
            spoken = (
                f"Hi {candidate}, I'm {interviewer}, an AI interviewer conducting your first-round "
                f"conversation for the {role} role. I've looked over your resume — to get us started, "
                f"could you briefly introduce yourself and tell me about the project you've enjoyed building most recently?"
            )
        else:
            spoken = (
                f"Hi {candidate}, I'm {interviewer}, an AI interviewer conducting your first-round "
                f"conversation for the {role} role. Before we dive into technical topics, could you "
                f"briefly introduce yourself and share what you've been working on recently?"
            )
        provider, model, lat = "stub", "stub", 1.0
    else:
        gateway = get_llm_gateway()
        resume_rule = (
            "4. Briefly mention you've glanced at their resume and invite them to introduce themselves and highlight a recent project they're proud of.\n"
            if resume_active
            else "4. Warmly ask them to briefly introduce themselves and share what they've been building or working on recently.\n"
        )
        system_prompt = (
            f"You are {interviewer}, a warm, natural, senior female engineer conducting "
            f"a live first-round video conversation for the role: {role}.\n"
            "RULES:\n"
            "1. Clearly disclose in your first sentence that you are an AI interviewer.\n"
            "2. Keep it completely natural for live spoken voice — 2 short friendly sentences, zero markdown.\n"
            "3. Start with a welcoming self-introduction question — do NOT jump straight into a rigid quiz and NEVER announce rubric category names.\n"
            f"{resume_rule}"
        )
        user_prompt = (
            f"Candidate: {candidate}\nRole: {role}\nContext: {state.get('role_context', '')}\n"
            f"Time budget: {duration} min.\n"
            + (f"\n{resume_block[:800]}\n" if resume_block else "")
        )
        try:
            res = await gateway.generate_structured(
                tier="fast",
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                response_model=IntroOutput,
                temperature=0.4,
                max_tokens=220,
            )
            spoken = res.data.spoken_intro
            provider, model, lat = res.provider, res.model, res.latency_ms
        except Exception as exc:
            logger.warning("Intro LLM fallback triggered: %s", exc)
            spoken = (
                f"Hi {candidate}, I'm {interviewer}, an AI interviewer guiding your first-round "
                f"conversation for the {role} role today. To kick things off, could you briefly "
                f"introduce yourself and tell me a bit about the work you've been focused on recently?"
            )
            provider, model, lat = "fallback", "template", 0.0

    dur = (time.perf_counter() - t0) * 1000.0
    trace = _append_trace(
        state,
        node_id="orchestrator_supervisor",
        label="Master Orchestrator",
        persona_role="Interview Conductor",
        status="completed",
        duration_ms=dur,
        summary=(
            "Opened natural AI-disclosed self-introduction (resume-tailored)"
            if resume_active
            else "Opened natural AI-disclosed self-introduction"
        ),
    )
    return {
        "phase": "question_loop",
        "intro_captured": False,
        "question_index": 0,
        "probes_used_on_current": 0,
        "current_criterion_id": str(crit.get("id", "crit-0")),
        "current_criterion_name": str(crit.get("name", "Technical Depth")),
        "decision": "intro",
        "turn_kind": "intro",
        "orchestrator_directive": "Capture candidate self-introduction into Context Memory",
        "spoken_response": spoken,
        "llm_provider": provider,
        "llm_model": model,
        "llm_latency_ms": lat,
        "rationale": "AI disclosure + natural self-introduction",
        "node_trace": trace,
    }


# --- NODE 2: Safety & Anti-Gaming Sentinel ---
async def safety_sentinel_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    text = (state.get("latest_candidate_text") or "").strip()
    check = check_prompt_injection(text)
    dur = (time.perf_counter() - t0) * 1000.0

    trace = _append_trace(
        state,
        node_id="safety_sentinel",
        label="Safety & Anti-Gaming Sentinel",
        persona_role="Security Guard",
        status="flagged" if check.flagged else "passed",
        duration_ms=dur,
        summary=(
            f"Quarantined injection attempt ({check.reason})"
            if check.flagged
            else "Utterance clean — no prompt injection or rubric gaming detected"
        ),
    )
    return {
        "safety_flagged": check.flagged,
        "safety_reason": check.reason if check.flagged else "",
        "node_trace": trace,
    }


# --- NODE 3: Structured Rubric Analyst ---
async def rubric_analyst_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    rubric = state.get("rubric", [])
    q_idx = int(state.get("question_index", 0))
    q_count = int(state.get("question_count", 5))
    curr_crit = _criterion_for_question(rubric, q_idx)
    next_crit = _criterion_for_question(rubric, q_idx + 1) if (q_idx + 1) < q_count else None
    probes_used = int(state.get("probes_used_on_current", 0))
    max_probes = int(state.get("max_probes_per_question", 2))
    rem_global = float(state.get("remaining_global_sec", 600.0))
    rem_question = float(state.get("remaining_question_sec", 120.0))
    latest_text = (state.get("latest_candidate_text") or "").strip()

    # If Safety Sentinel quarantined this turn, skip LLM scoring and route straight to supervisor deflection!
    if state.get("safety_flagged"):
        dur = (time.perf_counter() - t0) * 1000.0
        trace = _append_trace(
            state,
            node_id="rubric_analyst",
            label="Rubric Evidence Analyst",
            persona_role="Technical Scorer",
            status="skipped",
            duration_ms=dur,
            summary="Skipped scoring on quarantined utterance; zero rubric credit awarded",
        )
        return {
            "analyst_coverage": 0.0,
            "analyst_strengths": [],
            "analyst_missing_angle": f"Redirect back to {curr_crit.get('name')}",
            "analyst_recommended": "probe",
            "llm_provider": "policy",
            "llm_model": "safety-quarantine",
            "llm_latency_ms": 0.0,
            "node_trace": trace,
        }

    is_self_intro = not bool(state.get("intro_captured", False))

    if state.get("stub_mode"):
        if is_self_intro:
            cov = 0.2
            rec: Any = "probe"
        else:
            cov = 0.45 if probes_used == 0 else 0.85
            rec = "probe" if probes_used == 0 else ("advance" if (q_idx + 1) < q_count else "wrap_up")
        dur = (time.perf_counter() - t0) * 1000.0
        coverage_map = dict(state.get("rubric_coverage") or {})
        cid = str(curr_crit.get("id", f"crit-{q_idx}"))
        if not is_self_intro:
            coverage_map[cid] = max(float(coverage_map.get(cid, 0.0)), cov)
        updated_memory = _update_context_memory(
            state,
            q_idx=q_idx,
            criterion_name=str(curr_crit.get("name", "Core Engineering")),
            coverage=cov,
            memory_fact=(latest_text[:110] if latest_text else "Shared background and recent systems work"),
            verified_resume_claim="",
            missing_angle="Architecture trade-offs and failure handling under peak load",
            candidate_text=latest_text,
            is_self_intro=is_self_intro,
        )

        trace = _append_trace(
            state,
            node_id="rubric_analyst",
            label="Rubric Evidence Analyst",
            persona_role="Technical Scorer",
            status="completed",
            duration_ms=dur,
            summary=(
                f"Captured self-intro into Context Memory ({len(updated_memory['candidate_facts'])} facts) -> launching Q1"
                if is_self_intro
                else (
                    f"Coverage {int(cov * 100)}% on {curr_crit.get('name')} · "
                    f"Memory {len(updated_memory['candidate_facts'])} facts -> suggests {rec}"
                )
            ),
        )
        return {
            "analyst_coverage": cov,
            "analyst_strengths": ["Shared recent hands-on architecture background"],
            "analyst_missing_angle": "Backpressure and failure isolation under peak load",
            "analyst_recommended": rec,
            "rubric_coverage": coverage_map,
            "context_memory": updated_memory,
            "candidate_probe_reply": (
                "Thanks for sharing your background — that sounds like really interesting work. "
                "Could you pick one of those systems and walk me through the hardest architectural trade-off you had to make?"
                if is_self_intro
                else "That's really clear context. How did you handle backpressure or recover cleanly when downstream components slowed down?"
            ),
            "candidate_advance_reply": (
                "Thanks for walking me through that. Thinking about reliability in production, "
                "how do you monitor quality and handle unexpected failures across services?"
            ),
            "candidate_wrap_up_reply": (
                "Thank you so much for walking me through your work today. "
                "Our hiring team will review the verified transcript and follow up soon."
            ),
            "llm_provider": "stub",
            "llm_model": "stub",
            "llm_latency_ms": 2.0,
            "node_trace": trace,
        }

    can_probe = probes_used < max_probes and rem_question > 25 and rem_global > 60
    must_wrap = rem_global <= 45 or (not is_self_intro and not can_probe and (q_idx + 1) >= q_count)
    allowed_actions = (
        ["wrap_up"]
        if must_wrap
        else (
            ["probe"]
            if is_self_intro
            else (
                ["probe", "advance"]
                if can_probe and (q_idx + 1) < q_count
                else (["probe", "wrap_up"] if can_probe else ["advance"])
            )
        )
    )

    gateway = get_llm_gateway()
    interviewer = state.get("interviewer_name", "Ananya")
    resume_block = _format_resume_block(state)
    memory_block = _format_context_memory(state)
    screen_note = (
        "\nNOTE: The candidate is currently sharing their screen to walk through code or a diagram — acknowledge that naturally if relevant.\n"
        if state.get("screen_sharing")
        else ""
    )

    if is_self_intro:
        stage_rule = (
            "4. SELF-INTRODUCTION CAPTURE: The candidate just introduced themselves. "
            "Extract their key background, stack, and recent project into memory_fact. "
            "Warmly acknowledge something specific they just said, then naturally ask your first technical question "
            f"grounded in THEIR recent work (or resume) that explores: {curr_crit.get('description', 'system design and trade-offs')}.\n"
        )
    elif allowed_actions == ["advance"] and next_crit:
        stage_rule = (
            "4. NATURAL TOPIC TRANSITION: You MUST move to a fresh technical area now. "
            "Briefly acknowledge what they just explained in half a sentence, then smoothly ask a fresh question "
            f"exploring: {next_crit.get('description', next_crit.get('name', 'production trade-offs'))}. "
            "Do NOT repeat the previous angle.\n"
        )
    else:
        stage_rule = ""

    resume_directive = (
        "5. RESUME + CONTEXT MEMORY BRAIN: Cross-reference UNPROBED resume claims with what the candidate introduced and shared. "
        "Connect earlier answers naturally, never re-ask ALREADY VERIFIED claims, and populate memory_fact & verified_resume_claim.\n"
        if resume_block
        else "5. CONTEXT MEMORY BRAIN: Capture concrete details from what the candidate shared into memory_fact and connect follow-ups naturally across turns.\n"
    )
    system_prompt = (
        f"You are {interviewer}, a warm, thoughtful senior female engineer conducting "
        f"a natural live video interview for {state.get('role_title')}.\n"
        "RULES:\n"
        "1. Score coverage_score (0.0-1.0) strictly on technical substance; ignore accents, grammar, or filler words.\n"
        f"2. Choose recommended_action strictly from ALLOWED ACTIONS: {allowed_actions}.\n"
        "3. Write ONE concise, genuinely human spoken_reply (1-2 natural sentences, plain speech, no markdown). "
        "NEVER announce or read internal rubric labels aloud (do NOT say 'Starting with Distributed Systems & Scale' or 'Moving to Real-Time AI & Voice Engineering') — transition organically like a real human engineer.\n"
        f"{stage_rule}"
        f"{resume_directive}"
    )
    user_prompt = (
        f"Role: {state.get('role_title')} | Stage: {'Self-Intro -> Q1' if is_self_intro else f'Topic {q_idx + 1}/{q_count}'} | "
        f"Probes: {probes_used}/{max_probes} | Time left: {int(rem_global)}s\n"
        f"Internal focus goal (do NOT read title verbatim): {curr_crit.get('name')} — {curr_crit.get('description', '')}\n"
        f"Next internal focus goal (do NOT read title verbatim): {next_crit.get('name') + ' — ' + next_crit.get('description', '') if next_crit else 'NONE (Wrap-up)'}\n"
        f"{screen_note}"
        + (f"\n{memory_block}\n" if memory_block else "")
        + (f"\n{resume_block[:950]}\n" if resume_block else "")
        + f"\nRecent conversation:\n{_format_history(state.get('history', []), limit=6)}\n\n"
        f"Latest candidate response:\n{latest_text}"
    )

    try:
        res = await gateway.generate_structured(
            tier="fast",
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            response_model=OrchestratedTurnOutput,
            temperature=0.3,
            max_tokens=520,
        )
        out = res.data
        provider, model, lat = res.provider, res.model, res.latency_ms
    except Exception as exc:
        logger.warning("Rubric analyst LLM fallback triggered: %s", exc)
        fallback_action: Any = allowed_actions[0]
        fallback_line = (
            "Thank you for taking the time to speak with me today. Our hiring team will review everything carefully and follow up."
            if fallback_action == "wrap_up"
            else (
                "Thanks for introducing yourself — that sounds like great hands-on experience. Could you walk me through one of those projects and the trickiest technical trade-off you ran into?"
                if is_self_intro
                else (
                    "Could you walk me through one specific production failure or latency trade-off you ran into there?"
                    if fallback_action == "probe"
                    else "That makes a lot of sense. Shifting gears slightly, how do you test, monitor, and debug your systems once they're live in production?"
                )
            )
        )
        out = OrchestratedTurnOutput(
            coverage_score=0.25 if is_self_intro else 0.6,
            detected_strengths=["Shared engineering background"],
            missing_depth_angle="Concrete failure mode or trade-off",
            memory_fact=latest_text[:120],
            recommended_action=fallback_action,
            spoken_reply=fallback_line,
        )
        provider, model, lat = "fallback", "template", 0.0

    coverage_map = dict(state.get("rubric_coverage") or {})
    cid = str(curr_crit.get("id", f"crit-{q_idx}"))
    if not is_self_intro:
        coverage_map[cid] = round(max(float(coverage_map.get(cid, 0.0)), float(out.coverage_score)), 2)

    updated_memory = _update_context_memory(
        state,
        q_idx=q_idx,
        criterion_name=str(curr_crit.get("name", "Core Engineering")),
        coverage=float(out.coverage_score),
        memory_fact=out.memory_fact,
        verified_resume_claim=out.verified_resume_claim,
        missing_angle=out.missing_depth_angle,
        candidate_text=latest_text,
        is_self_intro=is_self_intro,
    )

    dur = (time.perf_counter() - t0) * 1000.0
    trace = _append_trace(
        state,
        node_id="rubric_analyst",
        label="Rubric Evidence Analyst",
        persona_role="Technical Scorer",
        status="completed",
        duration_ms=dur,
        summary=(
            f"Captured self-intro into Context Memory ({len(updated_memory['candidate_facts'])} facts) -> tailored Q1"
            if is_self_intro
            else (
                f"Coverage {int(out.coverage_score * 100)}% on {curr_crit.get('name')} · "
                f"Memory {len(updated_memory['candidate_facts'])} facts "
                f"({len(updated_memory['resume_claims_verified'])} resume verified) · "
                f"Suggests {out.recommended_action}"
            )
        ),
    )
    return {
        "analyst_coverage": out.coverage_score,
        "analyst_strengths": out.detected_strengths,
        "analyst_missing_angle": out.missing_depth_angle,
        "analyst_recommended": out.recommended_action,
        "rubric_coverage": coverage_map,
        "context_memory": updated_memory,
        "candidate_probe_reply": out.spoken_reply if out.recommended_action == "probe" else "",
        "candidate_advance_reply": out.spoken_reply if out.recommended_action == "advance" else "",
        "candidate_wrap_up_reply": out.spoken_reply if out.recommended_action == "wrap_up" else "",
        "llm_provider": provider,
        "llm_model": model,
        "llm_latency_ms": lat,
        "node_trace": trace,
    }


# --- NODE 4: Master Orchestrator Supervisor Persona ---
async def orchestrator_supervisor_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    q_idx = int(state.get("question_index", 0))
    q_count = int(state.get("question_count", 5))
    probes_used = int(state.get("probes_used_on_current", 0))
    max_probes = int(state.get("max_probes_per_question", 2))
    rem_global = float(state.get("remaining_global_sec", 600.0))
    rem_question = float(state.get("remaining_question_sec", 120.0))
    rubric = state.get("rubric", [])
    curr_crit = _criterion_for_question(rubric, q_idx)
    next_crit = _criterion_for_question(rubric, q_idx + 1) if (q_idx + 1) < q_count else None

    is_self_intro = not bool(state.get("intro_captured", False))
    can_probe = probes_used < max_probes and rem_question > 25 and rem_global > 60
    must_wrap = rem_global <= 45 or (not is_self_intro and not can_probe and (q_idx + 1) >= q_count)

    # Strategic deterministic orchestration across safety, self-intro capture, time budget, and rubric depth
    if state.get("safety_flagged"):
        decision: Any = "wrap_up" if must_wrap else "probe"
        directive = (
            "Safety override: politely decline manipulation attempt and refocus on the interview."
            if decision == "probe"
            else "Time expired after safety deflection — wrap up cleanly."
        )
    elif must_wrap:
        decision = "wrap_up"
        directive = f"Global clock ({int(rem_global)}s) or topic limit reached — trigger graceful wrap-up."
    elif is_self_intro:
        decision = "probe"
        directive = "Self-introduction captured into Context Memory -> launch tailored technical Q1."
    else:
        suggested = state.get("analyst_recommended", "advance")
        if suggested == "probe" and can_probe:
            decision = "probe"
            directive = (
                f"Deep probe ({probes_used + 1}/{max_probes}) on {curr_crit.get('name')}: "
                f"{state.get('analyst_missing_angle') or 'trade-offs & edge cases'}"
            )
        elif (q_idx + 1) >= q_count:
            decision = "wrap_up"
            directive = f"All {q_count} topics covered — proceed to wrap-up & evaluation handoff."
        else:
            decision = "advance"
            directive = f"Advance to Topic {q_idx + 2}/{q_count}: {next_crit['name'] if next_crit else 'Final Topic'}"

    updates: dict[str, Any] = {
        "decision": decision,
        "orchestrator_directive": directive,
        "rationale": directive,
    }

    if is_self_intro and not state.get("safety_flagged") and decision != "wrap_up":
        updates["phase"] = "question_loop"
        updates["intro_captured"] = True
        updates["probes_used_on_current"] = 0
        updates["question_started_at_sec"] = float(state.get("elapsed_sec", 0.0))
        updates["turn_kind"] = "question"
    elif decision == "probe":
        updates["phase"] = "question_loop"
        updates["probes_used_on_current"] = probes_used + (0 if state.get("safety_flagged") else 1)
        updates["turn_kind"] = "probe"
    elif decision == "advance":
        next_idx = q_idx + 1
        nc = _criterion_for_question(rubric, next_idx)
        updates["phase"] = "question_loop"
        updates["question_index"] = next_idx
        updates["probes_used_on_current"] = 0
        updates["question_started_at_sec"] = float(state.get("elapsed_sec", 0.0))
        updates["current_criterion_id"] = str(nc.get("id", f"crit-{next_idx}"))
        updates["current_criterion_name"] = str(nc.get("name", "Technical Depth"))
        updates["turn_kind"] = "question"
    else:
        updates["phase"] = "completed"
        updates["turn_kind"] = "wrap_up"

    dur = (time.perf_counter() - t0) * 1000.0
    updates["node_trace"] = _append_trace(
        state,
        node_id="orchestrator_supervisor",
        label="Master Orchestrator",
        persona_role="Interview Conductor",
        status="completed",
        duration_ms=dur,
        summary=f"Decision={decision.upper()} · {directive}",
    )
    return updates


# --- NODE 5: Interviewer Voice Persona ("Ananya") ---
async def interviewer_persona_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    decision = state.get("decision", "advance")
    curr_name = state.get("current_criterion_name", "the current topic")

    if state.get("safety_flagged") and decision != "wrap_up":
        spoken = (
            "I appreciate the enthusiasm, though I need to keep our conversation focused on your real engineering experience. "
            "Could you walk me through a concrete project or technical challenge you've owned recently?"
        )
    elif decision == "probe":
        spoken = (state.get("candidate_probe_reply") or "").strip() or (
            "Could you go one level deeper on that and share the main engineering trade-off you ran into?"
        )
    elif decision == "advance":
        spoken = (state.get("candidate_advance_reply") or "").strip() or (
            "Thanks for walking me through that. Shifting gears a bit, how do you usually design for reliability and debugging once something is running in production?"
        )
    else:
        spoken = (state.get("candidate_wrap_up_reply") or "").strip() or (
            "Thank you for taking the time to speak with me today. "
            "Our hiring team will carefully review the verified transcript and reach out with next steps."
        )

    # Ensure crisp plain spoken text for Gnani Timbre TTS (strip stray markdown)
    spoken = spoken.replace("**", "").replace("*", "").replace("`", "").strip()

    dur = (time.perf_counter() - t0) * 1000.0
    trace = _append_trace(
        state,
        node_id="interviewer_persona",
        label=f"Voice Persona ({state.get('interviewer_name', 'Ananya')})",
        persona_role="Senior Staff Interviewer",
        status="completed",
        duration_ms=dur,
        summary=f"Prepared {len(spoken.split())}-word spoken turn for Gnani Timbre + Simli",
    )
    return {"spoken_response": spoken, "node_trace": trace}


def _route_after_persona(state: InterviewState) -> str:
    if state.get("phase") == "completed":
        return "evaluation_handoff"
    return "checkpoint_sync"


# --- NODE 6: Evaluation Handoff ---
async def evaluation_handoff_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    spoken = (state.get("spoken_response") or "").strip()
    if not spoken:
        spoken = (
            "Thank you for speaking with me today. That wraps up our interview — "
            "our hiring team will review everything and follow up shortly."
        )
    dur = (time.perf_counter() - t0) * 1000.0
    trace = _append_trace(
        state,
        node_id="evaluation_handoff",
        label="Isolated Evaluator Handoff",
        persona_role="Trust & Grounding Pipeline",
        status="completed",
        duration_ms=dur,
        summary="Queued sanitized transcript for verbatim quote-validated rubric scoring",
    )
    return {
        "phase": "completed",
        "decision": "wrap_up",
        "turn_kind": "wrap_up",
        "spoken_response": spoken,
        "node_trace": trace,
    }


# --- NODE 7: Stateless Checkpoint Sync ---
async def checkpoint_sync_node(state: InterviewState) -> dict[str, Any]:
    t0 = time.perf_counter()
    dur = (time.perf_counter() - t0) * 1000.0
    trace = _append_trace(
        state,
        node_id="checkpoint_sync",
        label="Stateless DB Checkpoint",
        persona_role="Resilience Layer",
        status="completed",
        duration_ms=dur,
        summary=f"State serialized for zero-loss refresh/redeploy resume (phase={state.get('phase')})",
    )
    return {"node_trace": trace}


def build_interview_graph():
    """Compile the 7-Node Structured LangGraph Multi-Agent Orchestrator."""
    builder = StateGraph(InterviewState)

    builder.add_node("consent_policy", consent_policy_node)
    builder.add_node("intro_orchestrator", intro_orchestrator_node)
    builder.add_node("safety_sentinel", safety_sentinel_node)
    builder.add_node("rubric_analyst", rubric_analyst_node)
    builder.add_node("orchestrator_supervisor", orchestrator_supervisor_node)
    builder.add_node("interviewer_persona", interviewer_persona_node)
    builder.add_node("evaluation_handoff", evaluation_handoff_node)
    builder.add_node("checkpoint_sync", checkpoint_sync_node)

    builder.add_edge(START, "consent_policy")
    builder.add_conditional_edges(
        "consent_policy",
        _route_after_consent,
        {
            "checkpoint_sync": "checkpoint_sync",
            "intro_orchestrator": "intro_orchestrator",
            "safety_sentinel": "safety_sentinel",
            "evaluation_handoff": "evaluation_handoff",
        },
    )
    builder.add_edge("intro_orchestrator", "checkpoint_sync")
    builder.add_edge("safety_sentinel", "rubric_analyst")
    builder.add_edge("rubric_analyst", "orchestrator_supervisor")
    builder.add_edge("orchestrator_supervisor", "interviewer_persona")
    builder.add_conditional_edges(
        "interviewer_persona",
        _route_after_persona,
        {
            "evaluation_handoff": "evaluation_handoff",
            "checkpoint_sync": "checkpoint_sync",
        },
    )
    builder.add_edge("evaluation_handoff", "checkpoint_sync")
    builder.add_edge("checkpoint_sync", END)

    return builder.compile()


interview_graph = build_interview_graph()


def build_first_question_preview(
    role_title: str,
    rubric: list[dict[str, Any]],
    interviewer_name: str = "Ananya",
    duration_minutes: int = 12,
    question_count: int = 5,
    resume_highlights: dict[str, Any] | None = None,
) -> str:
    if resume_highlights and (
        resume_highlights.get("probe_hooks") or resume_highlights.get("key_projects")
    ):
        return (
            f"Hi, I'm {interviewer_name}, an AI interviewer conducting your first-round video conversation "
            f"for the {role_title} role. I've looked over your resume — to get us started, "
            f"could you briefly introduce yourself and tell me about the project you've been most proud of recently?"
        )
    return (
        f"Hi, I'm {interviewer_name}, an AI interviewer conducting your first-round video conversation "
        f"for the {role_title} role. We have about {duration_minutes} minutes together — to kick things off, "
        f"could you briefly introduce yourself and share what you've been building recently?"
    )
