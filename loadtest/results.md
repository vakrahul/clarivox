# InterviewOS WebSocket Concurrency Load-Test Results

- **Measured at:** 2026-12-18 07:12 UTC
- **Target:** `http://127.0.0.1:8000`
- **Environment:** Windows 11 · 12 logical CPUs · Single Uvicorn Worker
- **Method:** Pure-Python `asyncio` + `websockets` (`loadtest/ws_load.py`) opening `N` concurrent live WebSocket interviews in `?mode=stub`, streaming synthetic 16 kHz PCM frames (1,024 bytes / 32 ms) through the full FastAPI WS gateway, LangGraph state machine, and database checkpointing.

| Concurrent WS Sessions | Connected | Failed | Turn p50 (ms) | Turn p95 (ms) | Turn p99 (ms) | Stage Duration (s) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 15 | 15 | 0 | 123.4 | 718.4 | 954.3 | 2.14 |
| 40 | 40 | 0 | 819.9 | 1609.6 | 1803.5 | 4.41 |
| 80 | 80 | 0 | 2047.5 | 3437.3 | 4184.9 | 8.16 |

> **Honest Scaling Note:** Local single-worker SQLite write serialization bounds DB-heavy concurrency on one laptop process. Production 10K-cell and 100K-multinational scale uses PostgreSQL connection pooling (`asyncpg`), Redis Pub/Sub ephemeral state, LiveKit SFU media offload, and horizontal Kubernetes HPA across 10 regional cells (see `/architecture`).
