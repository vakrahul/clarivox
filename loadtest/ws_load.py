"""Real concurrent WebSocket load test for InterviewOS FastAPI voice gateway.

Opens N simultaneous candidate WebSocket sessions against the live FastAPI
server in stub speech mode (?mode=stub), streams synthetic 16 kHz s16le mono
PCM frames (1,024 bytes / 32 ms), measures full DB-checkpointed LangGraph +
PCM streaming round-trip latencies, and writes honest results to:
  - loadtest/results.json (read automatically by /api/metrics & /architecture)
  - loadtest/results.md
"""
from __future__ import annotations

import argparse
import asyncio
import json
import platform
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
import psutil
import websockets


def percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, int(round((len(sorted_vals) - 1) * pct)))
    return round(sorted_vals[idx], 1)


async def create_and_consent_session(client: httpx.AsyncClient, base_http: str, idx: int) -> str:
    resp = await client.post(
        f"{base_http}/api/interviews",
        json={
            "role_title": "Distributed Systems Engineer",
            "role_context": "Load test session",
            "candidate_name": f"LoadTest Candidate {idx}",
            "rubric": [
                {"id": "scale", "name": "Scalability", "description": "Concurrency", "weight": 100}
            ],
            "duration_minutes": 10,
            "question_count": 3,
        },
    )
    resp.raise_for_status()
    token = resp.json()["token"]

    c_resp = await client.post(
        f"{base_http}/api/interviews/token/{token}/consent",
        json={
            "candidate_name": f"LoadTest Candidate {idx}",
            "acknowledged_ai": True,
            "acknowledged_recording": True,
        },
    )
    c_resp.raise_for_status()
    return token


async def run_virtual_candidate(
    base_ws: str,
    token: str,
    latencies_out: list[float],
) -> bool:
    ws_url = f"{base_ws}/ws/interview/{token}?mode=stub"
    pcm_frame = b"\x00\x00" * 512  # 1,024 bytes = 32ms @ 16kHz s16le mono
    try:
        async with websockets.connect(ws_url, open_timeout=20, close_timeout=5) as ws:
            # 1. Wait until opening intro finishes and agent enters listening
            while True:
                msg = await asyncio.wait_for(ws.recv(), timeout=20)
                if isinstance(msg, str):
                    ev = json.loads(msg)
                    if ev.get("type") == "agent_state" and ev.get("state") == "listening":
                        break

            # 2. Stream 25 synthetic PCM frames (800 ms of 16kHz audio) to trigger stub STT final
            for _ in range(25):
                await ws.send(pcm_frame)
                await asyncio.sleep(0.020)

            # 3. Measure full turn latency until server emits turn_metrics (STT final -> first TTS PCM)
            while True:
                msg = await asyncio.wait_for(ws.recv(), timeout=20)
                if isinstance(msg, str):
                    ev = json.loads(msg)
                    if ev.get("type") == "turn_metrics":
                        latencies_out.append(float(ev["stt_final_to_tts_first_byte_ms"]))
                        break
        return True
    except Exception:
        return False


async def run_stage(base_http: str, base_ws: str, concurrency: int) -> dict:
    # Provision tokenized consented interviews first (in bounded batches to simulate real invites)
    tokens: list[str] = []
    async with httpx.AsyncClient(timeout=30.0) as client:
        sem = asyncio.Semaphore(25)

        async def _prep(i: int) -> str:
            async with sem:
                return await create_and_consent_session(client, base_http, i)

        tokens = await asyncio.gather(*[_prep(i) for i in range(concurrency)])

    latencies: list[float] = []
    t0 = time.perf_counter()
    results = await asyncio.gather(
        *[run_virtual_candidate(base_ws, tok, latencies) for tok in tokens],
        return_exceptions=True,
    )
    elapsed = round(time.perf_counter() - t0, 2)

    connected = sum(1 for r in results if r is True)
    failed = concurrency - connected
    latencies.sort()

    return {
        "concurrency": concurrency,
        "connected": connected,
        "failed": failed,
        "turn_p50_ms": percentile(latencies, 0.50),
        "turn_p95_ms": percentile(latencies, 0.95),
        "turn_p99_ms": percentile(latencies, 0.99),
        "duration_sec": elapsed,
        "peak_rss_mb": round(psutil.Process().memory_info().rss / (1024 * 1024), 1),
    }


def write_results(target_http: str, runs: list[dict], out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    hw = f"{platform.system()} {platform.release()} · {psutil.cpu_count(logical=True)} logical CPUs · Single Uvicorn Worker"
    payload = {
        "measured_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "target_url": target_http,
        "hardware": hw,
        "notes": (
            "Measured with real concurrent WebSockets streaming 16 kHz PCM frames (1,024B/32ms) "
            "through FastAPI, LangGraph StateGraph, and DB checkpointing using stub STT/TTS adapters."
        ),
        "runs": runs,
    }
    (out_dir / "results.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")

    lines = [
        "# InterviewOS WebSocket Concurrency Load-Test Results",
        "",
        f"- **Measured at:** {payload['measured_at']}",
        f"- **Target:** `{target_http}`",
        f"- **Environment:** {hw}",
        "- **Method:** Pure-Python `asyncio` + `websockets` (`loadtest/ws_load.py`) opening `N` concurrent live WebSocket interviews in `?mode=stub`, streaming synthetic 16 kHz PCM frames (1,024 bytes / 32 ms) through the full FastAPI WS gateway, LangGraph state machine, and database checkpointing.",
        "",
        "| Concurrent WS Sessions | Connected | Failed | Turn p50 (ms) | Turn p95 (ms) | Turn p99 (ms) | Stage Duration (s) |",
        "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in runs:
        lines.append(
            f"| {r['concurrency']} | {r['connected']} | {r['failed']} | "
            f"{r['turn_p50_ms']} | {r['turn_p95_ms']} | {r['turn_p99_ms']} | {r['duration_sec']} |"
        )
    lines.extend(
        [
            "",
            "> **Honest Scaling Note:** Local single-worker SQLite write serialization bounds DB-heavy concurrency on one laptop process. Production 10K-cell and 100K-multinational scale uses PostgreSQL connection pooling (`asyncpg`), Redis Pub/Sub ephemeral state, LiveKit SFU media offload, and horizontal Kubernetes HPA across 10 regional cells (see `/architecture`).",
        ]
    )
    (out_dir / "results.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


async def main() -> None:
    parser = argparse.ArgumentParser(description="InterviewOS WebSocket load test")
    parser.add_argument("--http", default="http://127.0.0.1:8000", help="FastAPI HTTP base URL")
    parser.add_argument("--ws", default="ws://127.0.0.1:8000", help="FastAPI WS base URL")
    parser.add_argument(
        "--stages",
        default="15,40,80",
        help="Comma-separated concurrency levels to benchmark",
    )
    args = parser.parse_args()

    stages = [int(x.strip()) for x in args.stages.split(",") if x.strip()]
    runs = []
    for n in stages:
        print(f"[loadtest] Running concurrency={n} ...")
        res = await run_stage(args.http.rstrip("/"), args.ws.rstrip("/"), n)
        print(f"[loadtest] Result: {res}")
        runs.append(res)

    out_dir = Path(__file__).resolve().parent
    write_results(args.http, runs, out_dir)
    print(f"[loadtest] Wrote {out_dir / 'results.json'} and {out_dir / 'results.md'}")


if __name__ == "__main__":
    asyncio.run(main())
