# ADR-001: Multinational Cell-Based Architecture for 100,000 Concurrent Voice Interviews

- **Status:** Accepted (Core Cell Slice BUILT; 100K Multi-Region Scale-Out DESIGNED)
- **Date:** 2026-12-18

## Context
Clarivox must deliver responsive (<1.5s turn latency) AI voice interviews with natural barge-in, zero-loss crash/redeploy recovery, trustworthy evidence-validated hiring evaluations, Prometheus/Grafana operational observability, and an architecture capable of evolving to 10,000–100,000 (1 lakh) concurrent multinational interviews.

## Decision
1. **Separate the Media Plane from the Python Orchestration Plane at Scale:**
   - Raw 16 kHz PCM at 100K concurrent sessions = 25.6 Gbps ingress (3.125M frames/sec), which would bottleneck Python's GIL if terminated directly in FastAPI.
   - Built prototype runs direct FastAPI WebSockets (`16 kHz s16le` 1,024-byte frames) to ship end-to-end cleanly.
   - Designed 10K/100K production terminates media at regional **LiveKit WebRTC SFUs (Opus ~24 kbps = ~2.4 Gbps total, ~240 Mbps per 10K cell)** with Edge Silero VAD, leaving **25–30 stateless FastAPI pods** (4 vCPU / 8 GB running `uvloop` / `granian`) strictly on turn events, LangGraph state transitions, and streaming adapters.
2. **Shard Globally into 10 × 10,000-Session Regional Cells:**
   - `ap-south-1` (Mumbai, 4 cells / 40K): India DPDP Act 2023 + co-located near Gnani `api.vachana.ai` (`prisma-v3.0` + `timbre-v3.0`).
   - `us-east-1` (Virginia, 3 cells / 30K): CCPA + NYC Local Law 144 bias-audit readiness.
   - `eu-central-1` (Frankfurt, 2 cells / 20K): GDPR regional data pinning + EU AI Act High-Risk HR transparency & mandatory human oversight.
   - `ap-southeast-1` (Singapore, 1 cell / 10K): PDPA regional pinning.
   - Zero cross-border PII replication; only anonymized operational metrics sync to the Global Control Plane.
3. **Budget Subsystems Independently by Conversational Duty Cycle:**
   - 100K live sessions ≈ 55K active STT streams, 35K active TTS streams, 6K–8K active LLM turn generations (~5K RPS), and ~3,300 async post-interview evaluations/min offloaded via Kafka/Redpanda.
4. **Tiered Photorealistic Avatar Delivery:**
   - Built demo uses **Simli Trinity-2 16:9 HD WebRTC** (~150ms lip-sync driven by Gnani Timbre `Kalpana` 24 kHz → 16 kHz PCM16 audio, with `ClearBuffer()` barge-in, automatic Anam.ai Audio Passthrough failover, and voice-only fallback).
   - At 100K concurrency, video-tier interviews route to dedicated regional L4/A10G GPU pools (MuseTalk 1.5 / Simli Enterprise), while high-volume screening defaults to voice-first / lightweight client-side rendering.
5. **Stateless Workers + Per-Turn DB Checkpoints + Prometheus/Grafana Observability:**
   - Full LangGraph `InterviewState` is committed to PostgreSQL on every turn so browser refreshes and rolling container redeploys recover seamlessly with zero in-memory session affinity.
   - Each API pod exposes `GET /metrics` in Prometheus exposition format (`clarivox_*`) paired with `docs/grafana-dashboard.json` for cell-level SLO dashboards and regional Prometheus federation.
