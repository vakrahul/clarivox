"""Stateless Real-Time Voice WebSocket Gateway (/ws/interview/{token}).

Architecture guarantees:
- Zero required in-memory session state across deploys: on every connect or
  reconnect, full interview progress, LangGraph state, and transcript history
  are rehydrated from PostgreSQL.
- True full-duplex streaming: binary frames carry raw 16 kHz s16le mono PCM
  upstream (mic -> Gnani Prisma STT) and downstream (Gnani Timbre TTS -> Web
  Audio + Simli WebRTC).
- Instant barge-in cancellation: client VAD 'interrupt' OR server Gnani
  'speech_start' immediately cancels the active LLM/TTS asyncio.Task and sends
  'clear_audio' so the browser flushes Web Audio & calls simliClient.ClearBuffer().
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.graph import interview_graph
from app.agent.state import InterviewState, build_initial_state
from app.config import get_settings
from app.core.concurrency import get_concurrency_controller
from app.db.models import AuditLog, Interview, TranscriptTurn, TurnMetric
from app.db.session import get_session_factory
from app.eval.evaluator import evaluate_interview
from app.eval.injection_guard import check_prompt_injection
from app.voice.base import STTStreamSession
from app.voice.factory import get_voice_providers
from app.voice.fallback import GroqWhisperSTTProvider

logger = logging.getLogger(__name__)
router = APIRouter()

def get_active_ws_sessions() -> int:
    return get_concurrency_controller().active_ws


def _compute_elapsed_sec(interview: Interview) -> float:
    if not interview.started_at:
        return float(interview.elapsed_seconds or 0)
    started = interview.started_at
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    delta = (datetime.now(timezone.utc) - started).total_seconds()
    return max(float(interview.elapsed_seconds or 0), delta)


async def _load_interview_and_turns(
    db: AsyncSession, token: str
) -> tuple[Interview | None, list[TranscriptTurn]]:
    res = await db.execute(select(Interview).where(Interview.token == token))
    interview = res.scalar_one_or_none()
    if interview is None:
        return None, []
    turns_res = await db.execute(
        select(TranscriptTurn)
        .where(TranscriptTurn.interview_id == interview.id)
        .order_by(TranscriptTurn.sequence_num)
    )
    return interview, list(turns_res.scalars().all())


def _serialize_turn(t: TranscriptTurn) -> dict[str, Any]:
    return {
        "id": t.id,
        "sequence_num": t.sequence_num,
        "speaker": t.speaker,
        "text": t.text,
        "question_index": t.question_index,
        "turn_kind": t.turn_kind,
        "timestamp_sec": round(float(t.timestamp_sec or 0.0), 1),
        "was_interrupted": t.was_interrupted,
        "injection_flagged": t.injection_flagged,
    }


@router.websocket("/ws/interview/{token}")
async def interview_websocket(websocket: WebSocket, token: str) -> None:
    pod_ctrl = get_concurrency_controller()
    if not pod_ctrl.try_admit_ws():
        await websocket.close(code=1013, reason="Pod at WebSocket capacity; route to sibling cell pod.")
        return
    await websocket.accept()

    settings = get_settings()
    raw_mode = websocket.query_params.get("mode")
    # Block candidate ?mode=stub spoofing in production (anti-gaming protection)
    override_mode = raw_mode if (raw_mode and settings.stub_override_enabled) else None
    stub_mode = (override_mode or settings.voice_provider).lower() == "stub"
    debug_telemetry = (
        websocket.query_params.get("debug") == "1" and settings.allow_debug_telemetry
    )
    session_factory = get_session_factory()

    ws_send_lock = asyncio.Lock()
    state_lock = asyncio.Lock()

    async def safe_send_json(payload: dict[str, Any]) -> None:
        async with ws_send_lock:
            try:
                await websocket.send_text(json.dumps(payload))
            except Exception:
                pass

    async def safe_send_bytes(data: bytes) -> None:
        async with ws_send_lock:
            try:
                await websocket.send_bytes(data)
            except Exception:
                pass

    stt_session: STTStreamSession | None = None
    stt_reader_task: asyncio.Task | None = None
    active_response_task: asyncio.Task | None = None
    active_interviewer_turn_id: str | None = None
    is_ai_speaking = False
    is_closed = False
    last_camera_reminder_ts = 0.0

    try:
        # 1. Hydrate interview state from PostgreSQL (zero in-memory dependency)
        async with session_factory() as db:
            interview, turns = await _load_interview_and_turns(db, token)
            if interview is None:
                await safe_send_json({"type": "error", "message": "Invalid interview link."})
                await websocket.close(code=4404)
                return

            if not interview.consent_given:
                await safe_send_json(
                    {
                        "type": "error",
                        "code": "consent_required",
                        "message": "Candidate AI disclosure consent is required before voice streaming.",
                    }
                )
                await websocket.close(code=4403)
                return

            if interview.status in ("completed", "evaluating"):
                await safe_send_json(
                    {
                        "type": "interview_ended",
                        "interview_id": interview.id,
                        "status": interview.status,
                        "message": "This interview has already been submitted.",
                    }
                )
                await websocket.close(code=1000)
                return

            resumed = len(turns) > 0 and interview.status in ("in_progress", "consented")
            if resumed:
                interview.reconnects_count += 1
                db.add(
                    AuditLog(
                        interview_id=interview.id,
                        actor="system:ws_gateway",
                        action="session_reconnected",
                        note=f"Resumed session after refresh/redeploy (reconnect #{interview.reconnects_count}).",
                    )
                )
            if not interview.started_at:
                interview.started_at = datetime.now(timezone.utc)
            interview.status = "in_progress"

            agent_state: InterviewState = dict(interview.agent_state or {})  # type: ignore[assignment]
            if not agent_state or "phase" not in agent_state:
                agent_state = build_initial_state(
                    interview_id=interview.id,
                    role_title=interview.role_title,
                    role_context=interview.role_context,
                    candidate_name=interview.candidate_name,
                    interviewer_name=interview.interviewer_name,
                    language_code=interview.language_code,
                    rubric=interview.rubric,
                    duration_minutes=interview.duration_minutes,
                    question_count=interview.question_count,
                    max_probes_per_question=settings.max_probes_per_question,
                    first_question_preview=interview.first_question_preview,
                    question_mode=interview.question_mode,
                    resume_text=interview.resume_text,
                    resume_summary=interview.resume_summary,
                    resume_highlights=interview.resume_highlights,
                )
            agent_state["consent_given"] = True
            agent_state["stub_mode"] = stub_mode
            agent_state["history"] = [
                {"speaker": t.speaker, "text": t.text}
                for t in turns
                if t.speaker in ("interviewer", "candidate")
            ][-14:]
            interview.agent_state = dict(agent_state)
            await db.commit()

            interview_id = interview.id
            language_code = interview.language_code or settings.gnani_language_code
            voice_name = interview.voice_name or settings.gnani_tts_voice
            duration_sec = interview.duration_minutes * 60
            question_count = interview.question_count
            rubric_snapshot = list(interview.rubric or [])
            elapsed_sec = _compute_elapsed_sec(interview)
            reconnects_count = interview.reconnects_count
            interruptions_count = interview.interruptions_count
            serialized_turns = [_serialize_turn(t) for t in turns]
            last_question_text = next(
                (t.text for t in reversed(turns) if t.speaker == "interviewer"),
                "",
            )

        # 2. Initialize single speech layer (Gnani Prisma STT + Timbre TTS, or fallback/stub)
        stt_provider, tts_provider = get_voice_providers(settings, override_mode=override_mode)
        stt_session = stt_provider.create_session(language_code=language_code)
        try:
            await stt_session.connect()
        except Exception as exc:
            logger.warning("Primary STT (%s) connect failed (%s); switching to fallback.", stt_provider.name, exc)
            if settings.groq_api_key and not stub_mode:
                stt_provider = GroqWhisperSTTProvider(settings.groq_api_key)
                stt_session = stt_provider.create_session(language_code=language_code)
                await stt_session.connect()
            else:
                raise

        session_payload: dict[str, Any] = {
            "type": "session_state",
            "interview_id": interview_id,
            "resumed": resumed,
            "state": "listening" if resumed else "thinking",
            "question_index": int(agent_state.get("question_index", 0)),
            "question_count": question_count,
            "duration_sec": duration_sec,
            "elapsed_sec": round(elapsed_sec, 1),
            "remaining_sec": max(0.0, round(duration_sec - elapsed_sec, 1)),
            "reconnects_count": reconnects_count,
            "interruptions_count": interruptions_count,
            "last_question": last_question_text,
            "turns": serialized_turns,
        }
        # Only expose internal rubric criteria, live scores & agent traces in explicit operator debug mode
        if debug_telemetry:
            session_payload.update(
                {
                    "current_criterion": agent_state.get("current_criterion_name", ""),
                    "stt_provider": stt_provider.name,
                    "tts_provider": tts_provider.name,
                    "rubric": rubric_snapshot,
                    "rubric_coverage": agent_state.get("rubric_coverage", {}),
                    "context_memory": agent_state.get("context_memory", {}),
                    "orchestrator_directive": agent_state.get("orchestrator_directive", ""),
                    "node_trace": agent_state.get("node_trace", []),
                }
            )
        await safe_send_json(session_payload)

        # Helper to cancel active LLM + TTS response immediately on barge-in
        async def handle_barge_in(source: str) -> None:
            nonlocal active_response_task, is_ai_speaking, active_interviewer_turn_id
            if not is_ai_speaking and (active_response_task is None or active_response_task.done()):
                return
            is_ai_speaking = False
            if active_response_task and not active_response_task.done():
                active_response_task.cancel()
                try:
                    await active_response_task
                except asyncio.CancelledError:
                    pass
                except Exception:
                    pass
            active_response_task = None

            await safe_send_json({"type": "clear_audio", "source": source})
            await safe_send_json({"type": "agent_state", "state": "listening"})

            async with session_factory() as db:
                res = await db.execute(select(Interview).where(Interview.id == interview_id))
                iv = res.scalar_one_or_none()
                if iv:
                    iv.interruptions_count += 1
                    new_count = iv.interruptions_count
                    if active_interviewer_turn_id:
                        t_res = await db.execute(
                            select(TranscriptTurn).where(
                                TranscriptTurn.id == active_interviewer_turn_id
                            )
                        )
                        t_row = t_res.scalar_one_or_none()
                        if t_row:
                            t_row.was_interrupted = True
                    await db.commit()
                    await safe_send_json(
                        {
                            "type": "barge_in_ack",
                            "source": source,
                            "interruptions_count": new_count,
                        }
                    )

        async def stream_spoken_reply(
            *,
            spoken_text: str,
            turn_kind: str,
            question_index: int,
            criterion_id: str,
            t_stt_final: float,
            llm_provider: str,
            llm_model: str,
            llm_latency_ms: float,
            should_complete: bool,
            turn_number: int,
        ) -> None:
            nonlocal is_ai_speaking, active_interviewer_turn_id
            # Persist interviewer turn immediately BEFORE audio streaming so refresh keeps it
            async with session_factory() as db:
                res = await db.execute(select(Interview).where(Interview.id == interview_id))
                iv = res.scalar_one()
                elapsed = _compute_elapsed_sec(iv)
                iv.elapsed_seconds = int(elapsed)
                seq_res = await db.execute(
                    select(TranscriptTurn)
                    .where(TranscriptTurn.interview_id == interview_id)
                )
                seq_num = len(seq_res.scalars().all()) + 1
                turn_row = TranscriptTurn(
                    interview_id=interview_id,
                    sequence_num=seq_num,
                    speaker="interviewer",
                    text=spoken_text,
                    question_index=question_index,
                    criterion_id=criterion_id,
                    turn_kind=turn_kind,
                    timestamp_sec=elapsed,
                )
                db.add(turn_row)
                await db.commit()
                await db.refresh(turn_row)
                active_interviewer_turn_id = turn_row.id
                turn_payload = _serialize_turn(turn_row)

            await safe_send_json(
                {
                    "type": "assistant_caption",
                    "turn": turn_payload,
                    "question_index": question_index,
                    "question_count": question_count,
                    "current_criterion": agent_state.get("current_criterion_name", ""),
                    "remaining_sec": max(0.0, round(duration_sec - elapsed, 1)),
                }
            )
            await safe_send_json({"type": "agent_state", "state": "speaking"})
            is_ai_speaking = True

            tts_start = time.perf_counter()
            first_byte_logged = False
            first_byte_total_ms = 0.0
            tts_ttfb_ms = 0.0
            interrupted = False

            try:
                await safe_send_json({"type": "tts_start", "sample_rate": 16000})
                async for pcm_chunk in tts_provider.stream_pcm16(
                    spoken_text,
                    voice=voice_name,
                    language_code=language_code,
                ):
                    if not is_ai_speaking or is_closed:
                        interrupted = True
                        break
                    if not first_byte_logged:
                        now = time.perf_counter()
                        first_byte_total_ms = (now - t_stt_final) * 1000.0
                        tts_ttfb_ms = (now - tts_start) * 1000.0
                        first_byte_logged = True
                    await safe_send_bytes(pcm_chunk)
                await safe_send_json({"type": "tts_end"})
            except asyncio.CancelledError:
                interrupted = True
                raise
            except Exception as exc:
                logger.warning("TTS stream error (%s): %s", tts_provider.name, exc)
                await safe_send_json(
                    {
                        "type": "tts_fallback_notice",
                        "message": "Voice synthesis experienced a transient error; caption shown.",
                    }
                )
            finally:
                is_ai_speaking = False
                if first_byte_logged:
                    async with session_factory() as db:
                        db.add(
                            TurnMetric(
                                interview_id=interview_id,
                                turn_number=turn_number,
                                stt_final_to_tts_first_byte_ms=round(first_byte_total_ms, 1),
                                llm_latency_ms=round(llm_latency_ms, 1),
                                tts_ttfb_ms=round(tts_ttfb_ms, 1),
                                stt_provider=stt_provider.name,
                                tts_provider=tts_provider.name,
                                llm_provider=llm_provider,
                                llm_model=llm_model,
                                interrupted=interrupted,
                            )
                        )
                        await db.commit()
                    await safe_send_json(
                        {
                            "type": "turn_metrics",
                            "stt_final_to_tts_first_byte_ms": round(first_byte_total_ms, 1),
                            "llm_latency_ms": round(llm_latency_ms, 1),
                            "tts_ttfb_ms": round(tts_ttfb_ms, 1),
                        }
                    )

            if should_complete:
                await finalize_interview()
            elif not interrupted:
                await safe_send_json({"type": "agent_state", "state": "listening"})

        async def _run_detached_evaluation(iv_id: str, is_stub: bool) -> None:
            try:
                async with session_factory() as eval_db:
                    res = await eval_db.execute(select(Interview).where(Interview.id == iv_id))
                    iv_row = res.scalar_one_or_none()
                    if iv_row and iv_row.status != "completed":
                        await evaluate_interview(eval_db, iv_row, stub_mode=is_stub)
            except Exception as exc:
                logger.exception("Detached evaluation failed for %s: %s", iv_id, exc)

        async def finalize_interview() -> None:
            await safe_send_json({"type": "agent_state", "state": "evaluating"})
            should_run = False
            async with session_factory() as db:
                res = await db.execute(select(Interview).where(Interview.id == interview_id))
                iv = res.scalar_one()
                if iv.status not in ("completed", "evaluating"):
                    iv.status = "evaluating"
                    iv.completed_at = datetime.now(timezone.utc)
                    iv.elapsed_seconds = int(_compute_elapsed_sec(iv))
                    await db.commit()
                    should_run = True

            if should_run:
                # Shield evaluation so navigating away or closing the tab never aborts scoring
                eval_task = asyncio.create_task(_run_detached_evaluation(interview_id, stub_mode))
                try:
                    await asyncio.shield(eval_task)
                except asyncio.CancelledError:
                    pass

            await safe_send_json(
                {
                    "type": "interview_ended",
                    "interview_id": interview_id,
                    "status": "completed",
                    "message": "Interview complete. Thank you for your time!",
                }
            )

        async def run_candidate_turn(candidate_text: str) -> None:
            nonlocal agent_state
            cleaned = candidate_text.strip()
            if not cleaned:
                return

            t_stt_final = time.perf_counter()
            inj = check_prompt_injection(cleaned)

            async with state_lock:
                await safe_send_json({"type": "agent_state", "state": "thinking"})
                async with session_factory() as db:
                    res = await db.execute(select(Interview).where(Interview.id == interview_id))
                    iv = res.scalar_one()
                    elapsed = _compute_elapsed_sec(iv)
                    iv.elapsed_seconds = int(elapsed)
                    seq_res = await db.execute(
                        select(TranscriptTurn).where(TranscriptTurn.interview_id == interview_id)
                    )
                    seq_num = len(seq_res.scalars().all()) + 1
                    cand_turn = TranscriptTurn(
                        interview_id=interview_id,
                        sequence_num=seq_num,
                        speaker="candidate",
                        text=cleaned,
                        question_index=int(agent_state.get("question_index", 0)),
                        criterion_id=str(agent_state.get("current_criterion_id", "")),
                        turn_kind="answer",
                        timestamp_sec=elapsed,
                        injection_flagged=inj.flagged,
                        injection_reason=inj.reason if inj.flagged else None,
                    )
                    db.add(cand_turn)
                    await db.commit()
                    await db.refresh(cand_turn)
                    cand_payload = _serialize_turn(cand_turn)

                await safe_send_json({"type": "candidate_final", "turn": cand_payload})

                # Update clocks and invoke LangGraph state machine
                per_q_budget = duration_sec / max(question_count, 1)
                q_elapsed = max(0.0, elapsed - float(agent_state.get("question_started_at_sec", 0.0)))
                agent_state["elapsed_sec"] = elapsed
                agent_state["remaining_global_sec"] = max(0.0, duration_sec - elapsed)
                agent_state["remaining_question_sec"] = max(0.0, per_q_budget - q_elapsed)
                agent_state["latest_candidate_text"] = cleaned
                agent_state["consent_given"] = True

                updated: InterviewState = await interview_graph.ainvoke(agent_state)
                history = list(updated.get("history", []))
                history.append({"speaker": "candidate", "text": cleaned})
                history.append({"speaker": "interviewer", "text": updated.get("spoken_response", "")})
                updated["history"] = history[-14:]
                agent_state = updated

                # Persist LangGraph checkpoint atomically to DB before speaking
                async with session_factory() as db:
                    res = await db.execute(select(Interview).where(Interview.id == interview_id))
                    iv = res.scalar_one()
                    iv.agent_state = dict(agent_state)
                    iv.elapsed_seconds = int(elapsed)
                    await db.commit()

                if debug_telemetry:
                    await safe_send_json(
                        {
                            "type": "agent_node_trace",
                            "nodes": agent_state.get("node_trace", []),
                            "rubric_coverage": agent_state.get("rubric_coverage", {}),
                            "context_memory": agent_state.get("context_memory", {}),
                            "directive": agent_state.get("orchestrator_directive", ""),
                            "decision": agent_state.get("decision", ""),
                            "strengths": agent_state.get("analyst_strengths", []),
                            "missing_angle": agent_state.get("analyst_missing_angle", ""),
                        }
                    )

                should_complete = agent_state.get("phase") == "completed"
                await stream_spoken_reply(
                    spoken_text=str(agent_state.get("spoken_response", "")),
                    turn_kind=str(agent_state.get("turn_kind", "question")),
                    question_index=int(agent_state.get("question_index", 0)),
                    criterion_id=str(agent_state.get("current_criterion_id", "")),
                    t_stt_final=t_stt_final,
                    llm_provider=str(agent_state.get("llm_provider", "groq")),
                    llm_model=str(agent_state.get("llm_model", "")),
                    llm_latency_ms=float(agent_state.get("llm_latency_ms", 0.0)),
                    should_complete=should_complete,
                    turn_number=seq_num,
                )

        async def run_opening_or_resume() -> None:
            nonlocal agent_state
            t0 = time.perf_counter()
            if not resumed:
                updated: InterviewState = await interview_graph.ainvoke(agent_state)
                history = list(updated.get("history", []))
                history.append({"speaker": "interviewer", "text": updated.get("spoken_response", "")})
                updated["history"] = history[-14:]
                agent_state = updated

                async with session_factory() as db:
                    res = await db.execute(select(Interview).where(Interview.id == interview_id))
                    iv = res.scalar_one()
                    iv.agent_state = dict(agent_state)
                    await db.commit()

                if debug_telemetry:
                    await safe_send_json(
                        {
                            "type": "agent_node_trace",
                            "nodes": agent_state.get("node_trace", []),
                            "rubric_coverage": agent_state.get("rubric_coverage", {}),
                            "context_memory": agent_state.get("context_memory", {}),
                            "directive": agent_state.get("orchestrator_directive", ""),
                            "decision": agent_state.get("decision", "intro"),
                            "strengths": [],
                            "missing_angle": "",
                        }
                    )

                await stream_spoken_reply(
                    spoken_text=str(agent_state.get("spoken_response", "")),
                    turn_kind="intro",
                    question_index=0,
                    criterion_id=str(agent_state.get("current_criterion_id", "")),
                    t_stt_final=t0,
                    llm_provider=str(agent_state.get("llm_provider", "groq")),
                    llm_model=str(agent_state.get("llm_model", "")),
                    llm_latency_ms=float(agent_state.get("llm_latency_ms", 0.0)),
                    should_complete=False,
                    turn_number=0,
                )
            else:
                nonlocal is_ai_speaking
                resume_line = (
                    "No worries — welcome back, your progress was saved automatically. "
                    "Whenever you're ready, let's dive right back in."
                )
                await safe_send_json({"type": "agent_state", "state": "speaking"})
                is_ai_speaking = True
                try:
                    await safe_send_json({"type": "tts_start", "sample_rate": 16000})
                    async for pcm_chunk in tts_provider.stream_pcm16(
                        resume_line,
                        voice=voice_name,
                        language_code=language_code,
                    ):
                        if not is_ai_speaking or is_closed:
                            break
                        await safe_send_bytes(pcm_chunk)
                    await safe_send_json({"type": "tts_end"})
                except asyncio.CancelledError:
                    raise
                except Exception:
                    pass
                finally:
                    is_ai_speaking = False
                await safe_send_json({"type": "agent_state", "state": "listening"})

        # Wait for avatar WebRTC readiness (or fallback) before speaking Q1 so audio never gets cut at startup
        avatar_ready_event = asyncio.Event()
        if stub_mode:
            avatar_ready_event.set()

        # 3. Background STT event reader with auto-reconnect on Gnani 60s silence timeout
        async def stt_reader_loop() -> None:
            nonlocal active_response_task, stt_session
            while not is_closed:
                if stt_session is None:
                    break
                needs_reconnect = False
                async for ev in stt_session.events():
                    if is_closed:
                        break
                    if ev.kind == "speech_start":
                        if is_ai_speaking:
                            await handle_barge_in("server_vad")
                        await safe_send_json({"type": "speech_start"})
                    elif ev.kind == "partial":
                        await safe_send_json({"type": "partial_caption", "text": ev.text})
                    elif ev.kind == "final" and ev.text:
                        if active_response_task and not active_response_task.done():
                            await handle_barge_in("new_utterance")
                        active_response_task = asyncio.create_task(run_candidate_turn(ev.text))
                    elif ev.kind == "error":
                        logger.warning("STT stream closed/error (%s); reconnecting STT.", ev.text)
                        needs_reconnect = True
                        break

                if is_closed or stub_mode:
                    break
                if needs_reconnect or not is_closed:
                    try:
                        await stt_session.close()
                    except Exception:
                        pass
                    await asyncio.sleep(0.35)
                    if is_closed:
                        break
                    try:
                        fresh = stt_provider.create_session(language_code=language_code)
                        await fresh.connect()
                        stt_session = fresh
                        logger.info("Reconnected Gnani STT stream seamlessly.")
                    except Exception as exc:
                        logger.warning("STT reconnect failed: %s", exc)
                        await asyncio.sleep(1.5)

        async def _launch_opening_when_ready() -> None:
            try:
                await asyncio.wait_for(avatar_ready_event.wait(), timeout=7.5)
            except asyncio.TimeoutError:
                logger.info("Avatar ready timeout reached; starting opening speech now.")
            if not is_closed:
                await run_opening_or_resume()

        stt_reader_task = asyncio.create_task(stt_reader_loop())
        active_response_task = asyncio.create_task(_launch_opening_when_ready())

        # 4. Main WebSocket receive loop (binary PCM frames + JSON control events)
        while True:
            message = await websocket.receive()
            msg_type = message.get("type")
            if msg_type == "websocket.disconnect":
                break

            if message.get("bytes"):
                if stt_session is not None:
                    await stt_session.send_pcm(message["bytes"])
            elif message.get("text"):
                try:
                    ctrl = json.loads(message["text"])
                except json.JSONDecodeError:
                    continue

                action = ctrl.get("type")
                if action == "avatar_ready":
                    avatar_ready_event.set()
                elif action == "interrupt":
                    await handle_barge_in("client_vad")
                elif action == "text_turn":
                    text_val = str(ctrl.get("text") or "").strip()
                    if text_val:
                        if active_response_task and not active_response_task.done():
                            await handle_barge_in("text_turn")
                        active_response_task = asyncio.create_task(run_candidate_turn(text_val))
                elif action == "end_interview":
                    if active_response_task and not active_response_task.done():
                        active_response_task.cancel()
                    await finalize_interview()
                    break
                elif action == "screen_share_state":
                    agent_state["screen_sharing"] = bool(ctrl.get("active", False))
                elif action == "camera_state":
                    cam_on = bool(ctrl.get("enabled", True))
                    prev_cam = bool(agent_state.get("camera_enabled", True))
                    agent_state["camera_enabled"] = cam_on
                    if not cam_on and (prev_cam or ctrl.get("initial")):
                        now_ts = time.monotonic()
                        if now_ts - last_camera_reminder_ts >= 45.0:
                            last_camera_reminder_ts = now_ts

                            async def _remind_camera() -> None:
                                # Brief grace window so accidental clicks or opening greeting settle first
                                await asyncio.sleep(1.0)
                                if is_closed or agent_state.get("camera_enabled", True):
                                    return
                                if active_response_task and not active_response_task.done():
                                    try:
                                        await asyncio.wait_for(asyncio.shield(active_response_task), timeout=12.0)
                                    except Exception:
                                        return
                                if is_closed or agent_state.get("camera_enabled", True):
                                    return
                                async with state_lock:
                                    if is_closed or agent_state.get("camera_enabled", True):
                                        return
                                    async with session_factory() as db:
                                        db.add(
                                            AuditLog(
                                                interview_id=interview_id,
                                                actor="system",
                                                action="camera_off_reminder",
                                                note="Camera detected off; AI politely reminded candidate to turn camera on, keep phones away, and maintain comfortable screen distance.",
                                            )
                                        )
                                        await db.commit()
                                    await stream_spoken_reply(
                                        spoken_text=(
                                            "I noticed your camera is turned off. Could you please switch your camera on, "
                                            "keep any mobile phones away, and sit at a comfortable distance from the screen so we can continue?"
                                        ),
                                        turn_kind="probe",
                                        question_index=int(agent_state.get("question_index", 0)),
                                        criterion_id=str(agent_state.get("current_criterion_id", "")),
                                        t_stt_final=time.perf_counter(),
                                        llm_provider="policy",
                                        llm_model="integrity-reminder",
                                        llm_latency_ms=0.0,
                                        should_complete=False,
                                        turn_number=0,
                                    )

                            asyncio.create_task(_remind_camera())
                elif action == "ping":
                    await safe_send_json({"type": "pong", "ts": time.time()})

    except WebSocketDisconnect:
        logger.info("Candidate WS disconnected cleanly (state persisted in DB).")
    except Exception as exc:
        logger.exception("Interview WS error: %s", exc)
        await safe_send_json({"type": "error", "message": f"Session error: {exc}"})
    finally:
        is_closed = True
        pod_ctrl.release_ws()
        if active_response_task and not active_response_task.done():
            active_response_task.cancel()
        if stt_reader_task and not stt_reader_task.done():
            stt_reader_task.cancel()
        if stt_session is not None:
            await stt_session.close()
