/**
 * Typed REST & WebSocket client helpers for InterviewOS FastAPI backend.
 */

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "") || "http://localhost:8000";

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL?.trim().replace(/\/+$/, "") ||
  API_BASE.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");

export interface RubricCriterion {
  id: string;
  name: string;
  description: string;
  weight: number;
}

export interface InterviewListItem {
  id: string;
  token: string;
  role_title: string;
  candidate_name: string;
  status: string;
  region_code: string;
  language_code: string;
  duration_minutes: number;
  question_count: number;
  question_mode?: string;
  overall_score: number | null;
  recommendation: string | null;
  human_decision: string | null;
  p95_latency_ms: number | null;
  interruptions_count: number;
  reconnects_count: number;
  candidate_path: string;
  review_path: string;
  created_at: string;
}

export interface CandidateBootstrap {
  id: string;
  token: string;
  status: string;
  role_title: string;
  candidate_name: string;
  interviewer_name: string;
  voice_name: string;
  duration_minutes: number;
  question_count: number;
  language_code: string;
  region_code: string;
  region_label: string;
  jurisdiction: string;
  disclosure_policy: string;
  consent_given: boolean;
  consent_given_at: string | null;
  resumable: boolean;
  question_index: number;
  elapsed_seconds: number;
}

export interface AvatarSessionResponse {
  enabled: boolean;
  provider: string;
  session_token?: string;
  face_id?: string;
  avatar_id?: string;
  ice_servers?: RTCIceServer[] | null;
  fallback_reason?: string;
}

export interface TranscriptTurnDTO {
  id: string;
  sequence_num: number;
  speaker: "interviewer" | "candidate" | "system";
  text: string;
  question_index: number;
  criterion_id?: string | null;
  turn_kind: string;
  timestamp_sec: number;
  was_interrupted: boolean;
  injection_flagged: boolean;
  injection_reason?: string | null;
}

export interface CriterionScoreDTO {
  criterion_id: string;
  criterion_name: string;
  weight: number;
  score: number;
  reasoning: string;
  evidence_quote: string;
  turn_id: string | null;
  timestamp_sec: number;
  quote_verified: boolean;
  regeneration_attempts: number;
}

export interface EvaluationFlagDTO {
  type: string;
  severity: "high" | "medium" | "low";
  message: string;
  turn_id: string | null;
  excerpt: string;
}

export interface ReviewPayload {
  interview: {
    id: string;
    token: string;
    status: string;
    role_title: string;
    role_context: string;
    candidate_name: string;
    candidate_email: string;
    interviewer_name: string;
    region_code: string;
    language_code: string;
    duration_minutes: number;
    elapsed_seconds: number;
    question_count: number;
    consent_given: boolean;
    consent_given_at: string | null;
    consent_jurisdiction: string;
    human_decision: string | null;
    human_decision_note: string | null;
    human_decided_by: string | null;
    human_decided_at: string | null;
    created_at: string;
    completed_at: string | null;
  };
  evaluation: {
    id: string;
    overall_score: number;
    recommendation: "Advance" | "Borderline" | "Reject";
    confidence: number;
    executive_summary: string;
    criterion_scores: CriterionScoreDTO[];
    flags: EvaluationFlagDTO[];
    model_used: string;
    validation_stats: {
      verified_quotes: number;
      total_criteria: number;
      regenerations: number;
    };
    created_at: string;
  } | null;
  transcript: TranscriptTurnDTO[];
  quality: {
    turn_count: number;
    p50_latency_ms: number;
    p95_latency_ms: number;
    llm_p50_ms: number;
    tts_ttfb_p50_ms: number;
    interruptions_handled: number;
    reconnects: number;
    providers: {
      stt: string;
      tts: string;
      llm: string;
    };
  };
  audit_logs: Array<{
    id: string;
    actor: string;
    action: string;
    note: string;
    metadata: Record<string, unknown>;
    created_at: string;
  }>;
}

export interface MetricsPayload {
  cell: {
    region_code: string;
    cell_id: string;
    active_ws_sessions: number;
    voice_provider: string;
    stt_model: string;
    tts_model: string;
    tts_voice: string;
    simli_avatar_enabled: boolean;
  };
  concurrency?: {
    active_ws: number;
    max_ws_per_pod: number;
    inflight_llm: number;
    max_inflight_llm: number;
    inflight_tts: number;
    max_inflight_tts: number;
    rejected_ws: number;
    pod_utilization_pct: number;
  };
  interviews: {
    total: number;
    completed: number;
    total_interruptions: number;
    total_reconnects: number;
  };
  latency: {
    sample_size: number;
    turn_p50_ms: number;
    turn_p95_ms: number;
    turn_p99_ms: number;
    llm_p50_ms: number;
    tts_ttfb_p50_ms: number;
  };
  llm_gateway: Record<
    string,
    {
      requests: number;
      errors: number;
      circuit_open: boolean;
      p50_ms: number;
      p95_ms: number;
      total_tokens: number;
    }
  >;
  load_test: {
    measured_at?: string;
    target_url?: string;
    hardware?: string;
    runs?: Array<{
      concurrency: number;
      connected: number;
      failed: number;
      turn_p50_ms: number;
      turn_p95_ms: number;
      turn_p99_ms: number;
      duration_sec: number;
      peak_rss_mb?: number;
    }>;
  } | null;
}

export interface ParsedResumeDTO {
  resume_text: string;
  resume_summary: string;
  skills: string[];
  key_projects: string[];
  probe_hooks: string[];
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || err.message || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  parseResume: async (opts: {
    file?: File | null;
    resume_text?: string;
    role_title: string;
  }): Promise<ParsedResumeDTO> => {
    const form = new FormData();
    form.append("role_title", opts.role_title);
    if (opts.file) {
      form.append("file", opts.file);
    } else if (opts.resume_text) {
      form.append("resume_text", opts.resume_text);
    }
    const res = await fetch(`${API_BASE}/api/interviews/parse-resume`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err.detail || err.message || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return res.json();
  },

  createInterview: (payload: {
    role_title: string;
    role_context: string;
    candidate_name: string;
    candidate_email: string;
    interviewer_name: string;
    rubric: RubricCriterion[];
    duration_minutes: number;
    question_count: number;
    language_code: string;
    region_code: string;
    voice_name: string;
    question_mode?: "rubric_only" | "resume_and_rubric";
    resume_text?: string;
    resume_summary?: string;
    resume_highlights?: Record<string, unknown>;
  }) =>
    apiFetch<{
      id: string;
      token: string;
      candidate_path: string;
      review_path: string;
      first_question_preview: string;
    }>("/api/interviews", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listInterviews: () => apiFetch<{ interviews: InterviewListItem[] }>("/api/interviews"),

  getCandidateBootstrap: (token: string) =>
    apiFetch<CandidateBootstrap>(`/api/interviews/token/${token}`),

  recordConsent: (
    token: string,
    payload: {
      candidate_name?: string;
      acknowledged_ai: boolean;
      acknowledged_recording: boolean;
      force_new_candidate?: boolean;
    }
  ) =>
    apiFetch<{
      ok: boolean;
      interview_id: string;
      active_token: string;
      consent_given: boolean;
      consent_given_at: string;
    }>(`/api/interviews/token/${token}/consent`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  createAvatarSession: (token: string, provider?: "anam" | "simli" | null) => {
    const qs = provider ? `?provider=${encodeURIComponent(provider)}` : "";
    return apiFetch<AvatarSessionResponse>(
      `/api/interviews/token/${token}/avatar-session${qs}`,
      { method: "POST" }
    );
  },

  getReview: (id: string) => apiFetch<ReviewPayload>(`/api/interviews/${id}/review`),

  submitDecision: (
    id: string,
    payload: { decision: "Advance" | "Reject"; note: string; reviewer_name: string }
  ) =>
    apiFetch<{ ok: boolean; human_decision: string }>(`/api/interviews/${id}/decision`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  triggerEvaluation: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/interviews/${id}/evaluate`, { method: "POST" }),

  getMetrics: () => apiFetch<MetricsPayload>("/api/metrics"),
};

export function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}
