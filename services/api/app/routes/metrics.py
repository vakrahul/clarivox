"""Operational telemetry, latency percentiles, and measured load-test metrics."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import PlainTextResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core.concurrency import get_concurrency_controller
from app.db.models import Interview, TurnMetric
from app.db.session import get_db
from app.llm.gateway import get_llm_gateway
from app.ws.interview_ws import get_active_ws_sessions

router = APIRouter(prefix="/api", tags=["metrics"])
prom_router = APIRouter(tags=["observability"])


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, int(round((len(sorted_vals) - 1) * pct)))
    return round(sorted_vals[idx], 1)


def _load_benchmark_json() -> dict[str, Any] | None:
    resolved = Path(__file__).resolve()
    candidates: list[Path] = []
    if len(resolved.parents) > 4:
        candidates.append(resolved.parents[4] / "loadtest" / "results.json")
    candidates.extend(
        [
            Path("loadtest/results.json"),
            resolved.parents[1] / "data" / "loadtest_results.json",
        ]
    )
    for path in candidates:
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass
    return None


@router.get("/metrics")
async def get_metrics(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    settings = get_settings()

    total_interviews = (await db.execute(select(func.count(Interview.id)))).scalar() or 0
    completed_interviews = (
        await db.execute(select(func.count(Interview.id)).where(Interview.status == "completed"))
    ).scalar() or 0
    total_interruptions = (
        await db.execute(select(func.coalesce(func.sum(Interview.interruptions_count), 0)))
    ).scalar() or 0
    total_reconnects = (
        await db.execute(select(func.coalesce(func.sum(Interview.reconnects_count), 0)))
    ).scalar() or 0

    m_res = await db.execute(select(TurnMetric).order_by(TurnMetric.created_at.desc()).limit(500))
    metrics = list(m_res.scalars().all())
    turn_lats = sorted(m.stt_final_to_tts_first_byte_ms for m in metrics)
    llm_lats = sorted(m.llm_latency_ms for m in metrics if m.llm_latency_ms > 0)
    tts_lats = sorted(m.tts_ttfb_ms for m in metrics if m.tts_ttfb_ms > 0)

    conc = get_concurrency_controller().snapshot()
    return {
        "cell": {
            "region_code": settings.region_code,
            "cell_id": settings.cell_id,
            "active_ws_sessions": get_active_ws_sessions(),
            "voice_provider": settings.voice_provider,
            "stt_model": settings.gnani_stt_model,
            "tts_model": settings.gnani_tts_model,
            "tts_voice": settings.gnani_tts_voice,
            "simli_avatar_enabled": bool(settings.simli_api_key),
        },
        "concurrency": {
            "active_ws": conc.active_ws,
            "max_ws_per_pod": conc.max_ws_per_pod,
            "inflight_llm": conc.inflight_llm,
            "max_inflight_llm": conc.max_inflight_llm,
            "inflight_tts": conc.inflight_tts,
            "max_inflight_tts": conc.max_inflight_tts,
            "rejected_ws": conc.rejected_ws,
            "pod_utilization_pct": conc.pod_utilization_pct,
        },
        "interviews": {
            "total": int(total_interviews),
            "completed": int(completed_interviews),
            "total_interruptions": int(total_interruptions),
            "total_reconnects": int(total_reconnects),
        },
        "latency": {
            "sample_size": len(turn_lats),
            "turn_p50_ms": _percentile(turn_lats, 0.50),
            "turn_p95_ms": _percentile(turn_lats, 0.95),
            "turn_p99_ms": _percentile(turn_lats, 0.99),
            "llm_p50_ms": _percentile(llm_lats, 0.50),
            "tts_ttfb_p50_ms": _percentile(tts_lats, 0.50),
        },
        "llm_gateway": get_llm_gateway().get_telemetry(),
        "load_test": _load_benchmark_json(),
    }


@prom_router.get("/metrics", response_class=PlainTextResponse)
async def prometheus_metrics(db: AsyncSession = Depends(get_db)) -> PlainTextResponse:
    """Prometheus exposition endpoint ready for Grafana scraping (text/plain; version=0.0.4)."""
    snap = await get_metrics(db)
    cell = snap["cell"]
    conc = snap["concurrency"]
    iv = snap["interviews"]
    lat = snap["latency"]
    gw = snap["llm_gateway"]
    labels = f'region="{cell["region_code"]}",cell="{cell["cell_id"]}"'

    lines = [
        "# HELP clarivox_active_ws_sessions Active candidate WebSocket voice sessions on this pod.",
        "# TYPE clarivox_active_ws_sessions gauge",
        f'clarivox_active_ws_sessions{{{labels}}} {conc["active_ws"]}',
        "# HELP clarivox_pod_ws_capacity Maximum WebSocket session budget configured for this pod.",
        "# TYPE clarivox_pod_ws_capacity gauge",
        f'clarivox_pod_ws_capacity{{{labels}}} {conc["max_ws_per_pod"]}',
        "# HELP clarivox_inflight_llm_requests Currently in-flight LLM generation calls.",
        "# TYPE clarivox_inflight_llm_requests gauge",
        f'clarivox_inflight_llm_requests{{{labels}}} {conc["inflight_llm"]}',
        "# HELP clarivox_inflight_tts_streams Currently streaming TTS synthesis sessions.",
        "# TYPE clarivox_inflight_tts_streams gauge",
        f'clarivox_inflight_tts_streams{{{labels}}} {conc["inflight_tts"]}',
        "# HELP clarivox_rejected_ws_total WebSocket sessions rejected due to pod backpressure.",
        "# TYPE clarivox_rejected_ws_total counter",
        f'clarivox_rejected_ws_total{{{labels}}} {conc["rejected_ws"]}',
        "# HELP clarivox_interviews_total Total interviews created in this cell.",
        "# TYPE clarivox_interviews_total counter",
        f'clarivox_interviews_total{{{labels}}} {iv["total"]}',
        "# HELP clarivox_interviews_completed_total Total completed interviews evaluated.",
        "# TYPE clarivox_interviews_completed_total counter",
        f'clarivox_interviews_completed_total{{{labels}}} {iv["completed"]}',
        "# HELP clarivox_interruptions_total Total candidate barge-in interruptions handled.",
        "# TYPE clarivox_interruptions_total counter",
        f'clarivox_interruptions_total{{{labels}}} {iv["total_interruptions"]}',
        "# HELP clarivox_reconnects_total Total mid-interview WebSocket session recoveries.",
        "# TYPE clarivox_reconnects_total counter",
        f'clarivox_reconnects_total{{{labels}}} {iv["total_reconnects"]}',
        "# HELP clarivox_turn_latency_ms End-to-end turn latency (STT final to first TTS byte) in ms.",
        "# TYPE clarivox_turn_latency_ms summary",
        f'clarivox_turn_latency_ms{{{labels},quantile="0.5"}} {lat["turn_p50_ms"]}',
        f'clarivox_turn_latency_ms{{{labels},quantile="0.95"}} {lat["turn_p95_ms"]}',
        f'clarivox_turn_latency_ms{{{labels},quantile="0.99"}} {lat["turn_p99_ms"]}',
        f'clarivox_turn_latency_ms_count{{{labels}}} {lat["sample_size"]}',
        "# HELP clarivox_llm_latency_p50_ms Median structured LLM turn latency in ms.",
        "# TYPE clarivox_llm_latency_p50_ms gauge",
        f'clarivox_llm_latency_p50_ms{{{labels}}} {lat["llm_p50_ms"]}',
        "# HELP clarivox_tts_ttfb_p50_ms Median TTS time-to-first-audio-byte in ms.",
        "# TYPE clarivox_tts_ttfb_p50_ms gauge",
        f'clarivox_tts_ttfb_p50_ms{{{labels}}} {lat["tts_ttfb_p50_ms"]}',
        "# HELP clarivox_llm_provider_requests_total Requests sent to each LLM provider.",
        "# TYPE clarivox_llm_provider_requests_total counter",
        "# HELP clarivox_llm_provider_errors_total Errors returned by each LLM provider.",
        "# TYPE clarivox_llm_provider_errors_total counter",
        "# HELP clarivox_llm_provider_circuit_open Whether a provider circuit breaker is open (1=open, 0=closed).",
        "# TYPE clarivox_llm_provider_circuit_open gauge",
    ]
    for prov, st in gw.items():
        p_lbl = f'{labels},provider="{prov}"'
        lines.append(f'clarivox_llm_provider_requests_total{{{p_lbl}}} {st["requests"]}')
        lines.append(f'clarivox_llm_provider_errors_total{{{p_lbl}}} {st["errors"]}')
        lines.append(f'clarivox_llm_provider_circuit_open{{{p_lbl}}} {1 if st["circuit_open"] else 0}')

    return PlainTextResponse(
        "\n".join(lines) + "\n",
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )
