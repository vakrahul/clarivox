# Clarivox — Real-Time AI Voice Interviewing Platform

> **Built for the Gnani.ai Full-Stack + AI Engineer Assignment**  
> Structured, low-latency AI voice interviewing with **Gnani Prisma v3.0 STT**, **Gnani Timbre v3.0 TTS (`Kalpana` female persona)**, **16:9 HD photorealistic WebRTC lip-sync** (with automatic failover), **LangGraph** 7-node stateless orchestration, **Prometheus `/metrics` + Grafana dashboard**, and **server-validated verbatim-quote hiring evaluations**.

---

## Live Deliverables

| Deliverable | Link |
| :--- | :--- |
| **Live URL** | https://clarivox-amber.vercel.app *(Frontend on Vercel · API + PostgreSQL on Railway Singapore: `https://clarivox-production.up.railway.app`)* |
| **Architecture Page** | https://clarivox-amber.vercel.app/architecture *(4 interactive Mermaid diagrams, Built/Designed/Roadmap matrix, 100K multinational capacity math, live metrics)* |
| **Demo Video (3–5 min)** | *(Paste Loom / YouTube link here)* |

---

## What Is Built vs. Designed

- **BUILT (End-to-End Working):**
  - **Recruiter Setup (`/`):** Role, weighted fixed rubric, **optional Resume-Based Questioning** (PDF/DOCX/TXT upload or direct paste with automatic contact PII redaction and extracted technical probe hooks), region/language & female voice selector, live first-question preview, tokenized `/i/[token]` invite link, recent interviews table.
  - **Candidate Video Interview Room (`/i/[token]`):** Clean **Google Meet-style video interview theater**; pre-join lobby with local-only webcam preview (explicitly not recorded), mic check, and jurisdiction-aware AI consent before audio transcription begins; **16:9 HD Simli Trinity-2 photorealistic female lip-sync** (with Anam.ai failover) driven by **Gnani Timbre v3.0 (`Kalpana`, studio 24 kHz → 16 kHz)**; persistent `AI Interviewer` badge + `Ananya (AI)` nameplate; interactive People (`2`) & real-time In-Call Messages drawers; **client + server VAD barge-in** cancelling in-flight LLM + TTS + `simliClient.ClearBuffer()`; **zero-loss browser refresh & server redeploy auto-resume** hydrated from PostgreSQL; operator diagnostics & 7-Node LangGraph Agent Brain gated behind `?debug=1`.
  - **7-Node Structured LangGraph Orchestrator (`services/api/app/agent/graph.py`):** Compiled `StateGraph` coordinated by a dedicated Master Orchestrator persona across `ConsentPolicy -> SafetySentinel -> RubricAnalyst -> MasterOrchestrator -> AnanyaPersona -> EvalHandoff -> CheckpointSync` with **persistent Working Context Memory** (tracks recalled candidate facts, pending vs. verified resume claims, and open follow-up threads across turns and refreshes at zero extra latency), max-2 probe cap, global/question clocks, live rubric coverage tracking, and real-time node traces streamed to the UI.
  - **High-Concurrency Pod Hardening (`services/api/app/core/concurrency.py`):** Shared HTTP keep-alive connection pools + separate async concurrency semaphores for WebSockets (`4,000/pod`), LLM inference (`350/pod`), and TTS streaming (`1,400/pod`) aligned with the 100K multinational cell math (`25–30 pods × 10 regional cells`).
  - **Trustworthy Evaluation & Review (`/review/[id]`):** Isolated accent-neutral evaluator, prompt-injection quarantine (`injection_guard.py`), **server-side verbatim transcript quote validator** with bounded regeneration (`quote_validator.py`), clickable evidence-to-transcript jump/highlight, latency/interruption/reconnect strip, and mandatory-note human Advance/Reject written to immutable `audit_logs`.
  - **Dual-Provider LLM Gateway (`services/api/app/llm/gateway.py`) & Observability:** Fast tier (Groq `openai/gpt-oss-20b`) + Strong tier (Gemini `gemini-2.5-pro` / Groq `openai/gpt-oss-120b`), strict Pydantic schemas, timeouts, bounded retries, circuit breaker, JSON `/api/metrics`, live **Prometheus `/metrics`** exposition endpoint, and importable **Grafana dashboard** (`docs/grafana-dashboard.json`).
  - **Real WebSocket Load Test (`loadtest/ws_load.py`):** Pure-Python `asyncio` concurrent benchmark streaming synthetic 16 kHz PCM frames and recording real measured latency percentiles in `loadtest/results.md`.
- **DESIGNED (Documented in `/architecture` & `docs/adr-001-multinational-100k.md`):**
  - 100,000 (1 lakh) concurrent multinational cell topology (`ap-south-1`, `us-east-1`, `eu-central-1`, `ap-southeast-1` — 10 × 10K cells), LiveKit WebRTC/Opus media offload, cell Redis Cluster, Kafka/Redpanda eval bus, regional PostgreSQL data pinning (DPDP/GDPR/CCPA/EU AI Act), K8s socket HPA, tiered GPU avatar pools.
- **ROADMAP:** Enterprise SSO/SAML, multi-tenant PostgreSQL RLS, OpenSearch analytics, archival audio playback.

---

## Monorepo Structure

```text
clarivox/
├── apps/web/                 # React 19 / Next.js App Router + Tailwind + WebRTC Lip-Sync
├── services/api/             # Python / FastAPI + LangGraph + Async DB + Prometheus /metrics
│   ├── app/agent/            # 7-Node LangGraph StateGraph (consent, safety, rubric, orchestrator, persona)
│   ├── app/voice/            # Gnani Prisma STT, Gnani Timbre TTS (Kalpana), Groq Whisper fallback, Stub
│   ├── app/llm/              # Dual-provider LLM gateway (Groq + Gemini, circuit breaker)
│   ├── app/eval/             # Injection guard, isolated evaluator, server-side quote validator
│   ├── app/ws/               # Stateless WebSocket voice gateway with barge-in & DB resume
│   └── tests/                # Automated pytest suite
├── loadtest/                 # Real Python asyncio WS load tester + measured results.md/json
├── docs/                     # Architectural Decision Record (ADR-001) + Grafana Dashboard JSON
└── docker-compose.yml        # Full-stack Postgres + API + Web container setup
```

---

## Local Setup (Zero Docker Required)

### 1. Backend (FastAPI + Python 3.12 via `uv`)
```bash
cd services/api
cp .env.example .env
# Fill in GNANI_API_KEY, GROQ_API_KEY, optional GEMINI_API_KEY, SIMLI_API_KEY, DATABASE_URL
uv sync --extra dev
uv run uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (Next.js 15 via `pnpm`)
```bash
cd apps/web
cp .env.example .env.local
pnpm install
pnpm dev
```
Open `http://localhost:3000` (Recruiter Setup) and `http://localhost:3000/architecture`.

### 3. Run Automated Tests & Real WebSocket Load Test
```bash
# Unit + E2E tests (LangGraph, injection guard, quote validator, WS reconnect resume)
cd services/api
uv run pytest -v

# Real concurrent WebSocket load test (with API running on :8000)
uv run python ../../loadtest/ws_load.py --stages 15,40,80
```

---

## Environment Variables

| Variable | Service | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | API | Neon PostgreSQL (`postgresql+asyncpg://...`) or local `sqlite+aiosqlite:///./interviewos.db` |
| `VOICE_PROVIDER` | API | `gnani` (default), `fallback` (Groq Whisper), or `stub` (load testing) |
| `GNANI_API_KEY` | API | Gnani Vachana API key (`X-API-Key-ID`) for Prisma v3.0 STT & Timbre v3.0 TTS |
| `GNANI_TTS_VOICE` | API | Default `Kalpana` (`timbre-v3.0` universal female voice; `Vasudha`, `Riyaa`, `Tarika`, `Shivani` also supported) |
| `GROQ_API_KEY` | API | Fast turn-taking (`openai/gpt-oss-20b`) + fallback strong tier (`openai/gpt-oss-120b`) |
| `GEMINI_API_KEY` | API | Optional strong evaluation tier (`gemini-2.5-pro`) / fast fallback (`gemini-2.5-flash`) |
| `SIMLI_API_KEY` | API | Optional Simli API key for photorealistic female WebRTC lip-sync (auto-falls back if omitted) |
| `SIMLI_FACE_ID` | API | Default `14c60d62-6ebf-424d-b626-1f4f91c33b04` (Simli Trinity-2 Anna) |
| `NEXT_PUBLIC_API_URL` | Web | Public HTTPS URL of FastAPI backend |
| `NEXT_PUBLIC_WS_URL` | Web | Public WSS URL of FastAPI backend (`wss://...`) |
