# Clarivox | Real-Time AI Voice Interviewing Platform

> **Built for the Gnani.ai Full-Stack + AI Engineer Assignment**  
> Structured, low-latency AI voice interviewing powered by **Gnani Prisma v3.0 STT**, **Gnani Timbre v3.0 TTS (`Kalpana` female voice)**, **16:9 HD photorealistic WebRTC lip-sync** (with automatic failover), a **7-node LangGraph** stateless orchestrator with episodic context memory, **Prometheus `/metrics` + Grafana**, and **server-validated verbatim-quote hiring evaluations**.

![Clarivox Live Production AI Voice & HD Lip-Sync Interview](docs/screenshots/09-live-call-selfview.png)
<sub><em>Live production AI voice interview running on <code>https://clarivox-amber.vercel.app</code> — Ananya (AI) with Gnani Prisma STT, Gnani Timbre TTS (<code>Kalpana</code>), and Simli HD WebRTC lip-sync (candidate face masked for privacy).</em></sub>

---

## Live Deliverables

| Deliverable | Link |
| :--- | :--- |
| **Live App (HTTPS)** | https://clarivox-amber.vercel.app *(Next.js on Vercel · FastAPI + PostgreSQL on Railway Singapore: `https://clarivox-production.up.railway.app`)* |
| **Architecture & Scale Page** | https://clarivox-amber.vercel.app/architecture *(4 interactive Mermaid diagrams, Built/Designed/Roadmap matrix, 100K multinational capacity math, live latency)* |
| **Prometheus Metrics** | https://clarivox-production.up.railway.app/metrics *(Live Prometheus exposition + importable `docs/grafana-dashboard.json`)* |
| **Demo Video (3–5 min)** | *(https://youtu.be/fnWRxtFeB2Y?si=ZgXCGuFA7csfV1ay)* |

---

## Product Walkthrough & Live Screenshots

### 1. Recruiter Setup Console — Role Templates, Fixed Rubric & Multi-Candidate Links

![Clarivox Recruiter Setup Console](docs/screenshots/01-recruiter-console.png)

- **Zero-clutter Round 1 Setup (`/`):** One-click role presets (*Full-Stack + AI*, *Backend Distributed*, *Frontend / Next.js*, *ML / Voice Systems*) pre-populate weighted, accent-neutral rubrics totaling 100%.
- **Optional Resume-Grounded Mode:** Recruiters can choose *Standardized Role + Rubric* or *Ask Based on Resume* (PDF/DOCX/TXT upload or paste). Contact PII is auto-redacted, technical probe hooks are extracted, and scoring remains locked strictly to the fixed rubric using spoken verbatim quotes only.
- **Sticky Round 1 Session Brief & Reusable Invite Link:** Live opening-question preview with explicit AI disclosure and one-click shareable link generation.

| Sticky Session Brief & Opening Preview | Multi-Candidate Invite Link |
| :---: | :---: |
| ![Session Brief and Generated Link](docs/screenshots/02-session-brief-link.png) | ![Multi-Candidate Shareable Link Card](docs/screenshots/03-multi-candidate-link.png) |

- **Multi-Candidate Shareable Links:** Sharing a single `/i/[token]` invite link with multiple candidates automatically spawns an independent, permanently stored interview record, transcript, and scorecard per candidate—while still preserving seamless mid-interview browser-refresh resume for each active candidate.

---

### 2. Candidate Entry Splash & Pre-Join AI Consent Lobby

| 2-Second Round 1 Entry Splash | Pre-Join Camera/Mic Check & AI Consent Lobby |
| :---: | :---: |
| ![Round 1 Interview Splash Screen](docs/screenshots/04-round1-splash.png) | ![Pre-Join Consent Lobby](docs/screenshots/05-consent-lobby.png) |

- **Calm Entry Experience (`/i/[token]`):** Opens with a crisp 2-second *Round 1 Interview* frosted prism splash announcing the role, time budget, and `Ananya (AI)`.
- **Explicit AI Disclosure & Consent Before Recording:** Candidates test their microphone with a live audio bar and preview their camera **locally in-browser only** (*explicitly disclosed as not recorded or uploaded*). The **Join Interview** button stays disabled until both consent checkboxes are checked, recording a timestamped audit trail before any audio stream begins.

---

### 3. Live Google-Meet-Style HD Voice & Lip-Sync Interview Room

![Clarivox Live Interview Room](docs/screenshots/06-live-interview-room.png)

- **Photorealistic HD Lip-Sync + Persistent AI Disclosure:** Centered 16:9 video theater featuring **Ananya (AI)** driven by **Gnani Timbre v3.0 (`Kalpana`, studio 24 kHz → 16 kHz)** and **Simli Trinity-2 WebRTC** (with Anam.ai failover), paired with a persistent `AI INTERVIEWER` badge, live `LISTENING` / `THINKING` / `SPEAKING` status pill, countdown timer, and live audio waveform.
- **Natural Conversation & Working Context Memory:** Opens with a natural self-introduction rather than rigid rubric jargon, remembers candidate projects, facts, and open threads in PostgreSQL across turns at zero extra latency, and dynamically probes (max 2 probes per topic) or advances within the time budget.
- **Real-World Disruption Handling:**
  - **Instant Barge-In:** Client + server VAD cancels in-flight LLM generation, TTS audio, and avatar lip-sync buffer (`ClearBuffer()`) the moment the candidate speaks over Ananya.
  - **Refresh & Server Redeploy Resume:** Every turn is checkpointed to PostgreSQL; refreshing the browser or redeploying the server mid-call reconnects automatically and resumes seamlessly.
  - **Screen Share & Camera-Off Voice Reminder:** Candidates can share their screen (`getDisplayMedia`) without dropping the avatar stream, and turning off the camera triggers a polite spoken reminder from Ananya to keep the camera on and mobile phones away (rate-limited with audit logging).
  - **In-Call People (`2`) & Messages Drawers:** Clean Google-Meet-style controls (`Mic`, `Camera`, `Screen Share`, `Captions`, `Leave`, `People`, `Messages`), while operator telemetry and the 7-node LangGraph inspector stay hidden behind `?debug=1`.

---

### 4. Clean Candidate End Screen & Evidence-Validated Hiring Review

![Candidate Interview Complete Screen](docs/screenshots/07-interview-complete.png)

![Hiring Manager Evidence-Validated Review Page](docs/screenshots/08-evidence-review.png)

- **Candidate End Screen:** Clean confirmation showing no scores and locking the completed link against accidental restarts.
- **Measured Production Latency (Captured Live Above on Railway Singapore + Vercel):**
  - **Turn p50:** **`803 ms`** · **Turn p95:** **`1096 ms`** *(beats the `<= 1500 ms` target)*
  - **LLM / TTS p50:** **`557 ms`** *(Groq)* / **`275 ms`** *(Gnani Timbre)*
  - **Server Quote Validation:** **`3/3 Quotes Verified`** *(with **`1 regen`** visibly caught and regenerated server-side when an ungrounded quote was rejected)*
- **Trustworthy, Hard-to-Game Evaluations (`/review/[id]`):**
  - Every criterion score carries a **verbatim candidate transcript quote + timestamp**, verified server-side against the stored transcript (`quote_validator.py`).
  - Clicking any evidence quote highlights and jumps directly to the exact moment in the full timestamped transcript.
  - Isolated evaluator never sees interviewer persona prompts, ignores accent/fluency/demographics, and quarantines prompt-injection attempts (`injection_guard.py`).
  - **Human-in-the-Loop Hiring Call:** Mandatory written rationale required for **Advance / Reject**, permanently recorded in immutable `audit_logs`.

---

## Scope Honesty: Built vs. Designed vs. Roadmap

| Layer | Status | Details |
| :--- | :---: | :--- |
| **Recruiter Setup & Multi-Candidate Links** | **BUILT** | Role templates, fixed weighted rubric, optional resume upload/extraction (PII-redacted), live opening preview, reusable `/i/[token]` invite links, permanent review archive |
| **Real-Time Voice & HD Lip-Sync Room** | **BUILT** | Browser PCM 16 kHz → FastAPI WS → **Gnani Prisma v3.0 STT** → **LangGraph** → **Gnani Timbre v3.0 TTS (`Kalpana`)** → **Simli HD WebRTC** (Anam failover), VAD barge-in, screen share, camera-off voice reminder, refresh/redeploy resume |
| **7-Node LangGraph + Episodic Memory** | **BUILT** | Compiled `StateGraph` (`ConsentPolicy → SafetySentinel → RubricAnalyst → MasterOrchestrator → AnanyaPersona → EvalHandoff → CheckpointSync`), max-2 probe cap, global/question clocks, PostgreSQL-checkpointed working context memory |
| **4-Layer Security & Anti-Gaming** | **BUILT** | Production `?mode=stub` block, candidate WS rubric/memory redaction (unless `?debug=1`), regex + heuristic prompt-injection quarantine, server-side verbatim quote validator with bounded regeneration, optional `RECRUITER_API_KEY` |
| **Observability & Pod Concurrency Guards** | **BUILT** | Live JSON `/api/metrics`, Prometheus `/metrics`, Grafana dashboard (`docs/grafana-dashboard.json`), shared HTTP pools + separate WS/LLM/TTS semaphores (`concurrency.py`), real Python asyncio WebSocket load test (`loadtest/ws_load.py`) |
| **100K (1 Lakh) Multinational Scale** | **DESIGNED** | Documented in `/architecture` & `docs/adr-001-multinational-100k.md`: 10 regional 10K cells (`ap-south-1`, `us-east-1`, `eu-central-1`, `ap-southeast-1`), LiveKit WebRTC/Opus media offload, cell Redis Cluster, Kafka/Redpanda eval bus, separate concurrency budgets for sockets/STT/TTS/LLM, DPDP/GDPR/CCPA/EU AI Act pinning |
| **Enterprise Governance** | **ROADMAP** | Enterprise SSO/SAML, multi-tenant PostgreSQL RLS, OpenSearch analytics, archival audio playback |

---

## Monorepo Structure

```text
clarivox/
├── apps/web/                 # React 19 / Next.js App Router + Tailwind + WebRTC Lip-Sync
├── services/api/             # Python / FastAPI + LangGraph + Async DB + Prometheus /metrics
│   ├── app/agent/            # 7-Node LangGraph StateGraph + Persistent Working Context Memory
│   ├── app/voice/            # Gnani Prisma STT, Gnani Timbre TTS (Kalpana), Groq Whisper fallback, Stub
│   ├── app/llm/              # Dual-provider LLM gateway (Groq + Gemini, timeouts, retries, circuit breaker)
│   ├── app/eval/             # Injection guard, isolated evaluator, server-side quote validator
│   ├── app/ws/               # Stateless WebSocket voice gateway with barge-in, camera reminder & DB resume
│   ├── app/core/             # Concurrency semaphores, shared pools, optional recruiter API key auth
│   └── tests/                # Automated pytest suite (7/7 passing)
├── loadtest/                 # Real Python asyncio WS load tester + measured results.md/json
├── docs/                     # ADR-001 (100K scale), Grafana Dashboard JSON, product screenshots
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
# Unit + E2E tests (LangGraph, injection guard, quote validator, WS reconnect resume, prod stub guard)
cd services/api
uv run pytest -v

# Real concurrent WebSocket load test (with API running on :8000)
uv run python ../../loadtest/ws_load.py --stages 15,40,80
```

---

## Environment Variables

| Variable | Service | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | API | PostgreSQL (`postgresql+asyncpg://...`) or local `sqlite+aiosqlite:///./interviewos.db` |
| `APP_ENV` | API | `production` (blocks `?mode=stub` bypass) or `development` |
| `VOICE_PROVIDER` | API | `gnani` (default), `fallback` (Groq Whisper), or `stub` (load testing) |
| `GNANI_API_KEY` | API | Gnani Vachana API key (`X-API-Key-ID`) for Prisma v3.0 STT & Timbre v3.0 TTS |
| `GNANI_TTS_VOICE` | API | Default `Kalpana` (`timbre-v3.0` female voice; `Vasudha`, `Riyaa`, `Tarika`, `Shivani` supported) |
| `GROQ_API_KEY` | API | Fast turn-taking (`openai/gpt-oss-20b`) + fallback strong tier (`openai/gpt-oss-120b`) |
| `GEMINI_API_KEY` | API | Optional strong evaluation tier (`gemini-2.5-pro`) / fast fallback (`gemini-2.5-flash`) |
| `SIMLI_API_KEY` | API | Optional Simli API key for photorealistic female WebRTC lip-sync (auto-falls back if omitted) |
| `SIMLI_FACE_ID` | API | Default `14c60d62-6ebf-424d-b626-1f4f91c33b04` (Simli Trinity-2 Anna) |
| `RECRUITER_API_KEY` | API | Optional constant-time key protecting recruiter setup/decision routes |
| `NEXT_PUBLIC_API_URL` | Web | Public HTTPS URL of FastAPI backend |
| `NEXT_PUBLIC_WS_URL` | Web | Public WSS URL of FastAPI backend (`wss://...`) |
