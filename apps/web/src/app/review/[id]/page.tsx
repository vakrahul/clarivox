"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Quote,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { api, formatTimestamp, type ReviewPayload } from "@/lib/api";
import { Navbar } from "@/components/Navbar";

export default function ReviewPage() {
  const params = useParams<{ id: string }>();
  const interviewId = params.id;

  const [data, setData] = useState<ReviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [highlightedTurnId, setHighlightedTurnId] = useState<string | null>(null);

  // Human decision state
  const [reviewerName, setReviewerName] = useState("Hiring Manager");
  const [decisionNote, setDecisionNote] = useState("");
  const [savingDecision, setSavingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [reEvaluating, setReEvaluating] = useState(false);

  const turnRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const loadReview = useCallback(async () => {
    try {
      const res = await api.getReview(interviewId);
      setData(res);
      if (res.interview.human_decided_by) {
        setReviewerName(res.interview.human_decided_by);
      }
      if (res.interview.human_decision_note) {
        setDecisionNote(res.interview.human_decision_note);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load interview review.");
    } finally {
      setLoading(false);
    }
  }, [interviewId]);

  useEffect(() => {
    loadReview();
  }, [loadReview]);

  const jumpToTurn = (turnId: string | null) => {
    if (!turnId) return;
    setHighlightedTurnId(turnId);
    const el = turnRefs.current[turnId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setTimeout(() => {
      setHighlightedTurnId((curr) => (curr === turnId ? null : curr));
    }, 4500);
  };

  const handleDecision = async (decision: "Advance" | "Reject") => {
    setDecisionError(null);
    if (decisionNote.trim().length < 8) {
      setDecisionError("Please provide a brief hiring rationale (at least 8 characters) for the audit log.");
      return;
    }
    setSavingDecision(true);
    try {
      await api.submitDecision(interviewId, {
        decision,
        note: decisionNote.trim(),
        reviewer_name: reviewerName.trim() || "Hiring Manager",
      });
      await loadReview();
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : "Failed to save decision.");
    } finally {
      setSavingDecision(false);
    }
  };

  const handleTriggerEval = async () => {
    setReEvaluating(true);
    try {
      await api.triggerEvaluation(interviewId);
      await loadReview();
    } finally {
      setReEvaluating(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F7F5]">
        <Navbar />
        <div className="mx-auto max-w-6xl px-6 py-16 font-mono text-xs uppercase tracking-widest text-[#747A78]">
          Loading evidence-backed review…
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#F7F7F5]">
        <Navbar />
        <div className="mx-auto max-w-3xl px-6 py-12">
          <div className="rounded-[4px] border border-[#FECACA] bg-white p-6 text-[#991B1B]">
            {error || "Interview not found."}
          </div>
        </div>
      </div>
    );
  }

  const { interview, evaluation, transcript, quality, audit_logs } = data;
  const recBadge =
    evaluation?.recommendation === "Advance"
      ? "bg-[#ECFDF5] text-[#166534] border-[#A7F3D0]"
      : evaluation?.recommendation === "Reject"
      ? "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]"
      : "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]";

  return (
    <div className="min-h-screen bg-[#F7F7F5] pb-16">
      <Navbar p95LatencyMs={quality.p95_latency_ms} />

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
        <div className="mb-4 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#5E6462] hover:text-[#171918]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Setup &amp; Interviews
          </Link>

          <div className="flex items-center gap-2">
            {interview.status !== "completed" && interview.status !== "evaluating" && (
              <Link
                href={`/i/${interview.token}`}
                className="rounded-[4px] border border-[#D8DBD6] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171918] hover:bg-[#F2F3F0]"
              >
                Resume Candidate Room
              </Link>
            )}
            <button
              type="button"
              onClick={handleTriggerEval}
              disabled={reEvaluating || transcript.length === 0}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#D8DBD6] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171918] hover:bg-[#F2F3F0] disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reEvaluating ? "animate-spin" : ""}`} />
              {evaluation ? "Re-run Verified Eval" : "Run Evaluation"}
            </button>
          </div>
        </div>

        {/* Header Summary Card */}
        <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#747A78]">
                <span className="uppercase">{interview.status.replace("_", " ")}</span>
                <span>·</span>
                <span>{interview.region_code}</span>
                <span>·</span>
                <span>{interview.language_code}</span>
                <span>·</span>
                <span>Elapsed {formatTimestamp(interview.elapsed_seconds)}</span>
              </div>
              <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#171918]">
                {interview.candidate_name}
              </h1>
              <p className="mt-0.5 text-[14px] text-[#5E6462]">
                {interview.role_title}
                {interview.candidate_email ? ` · ${interview.candidate_email}` : ""}
              </p>
            </div>

            {evaluation ? (
              <div className="flex flex-col items-start gap-2 md:items-end">
                <div className="flex items-center gap-3">
                  <div className="text-right font-mono">
                    <div className="text-[10px] uppercase text-[#747A78]">WEIGHTED SCORE</div>
                    <div className="text-xl font-semibold text-[#171918]">
                      {evaluation.overall_score.toFixed(1)}
                      <span className="text-sm font-normal text-[#747A78]"> / 5.0</span>
                    </div>
                  </div>
                  <div className={`rounded-[4px] border px-3 py-1.5 font-mono text-xs font-semibold ${recBadge}`}>
                    Advisory: {evaluation.recommendation}
                    <div className="text-[10px] font-normal opacity-80">
                      Confidence {Math.round(evaluation.confidence * 100)}%
                    </div>
                  </div>
                </div>
                <p className="flex items-center gap-1.5 font-mono text-[11px] text-[#5E6462]">
                  <UserCheck className="h-3.5 w-3.5 text-[#254EDB]" />
                  No automatic hiring decision — human final call required.
                </p>
              </div>
            ) : (
              <div className="rounded-[4px] border border-[#E2E4E0] bg-[#FAF9F7] px-4 py-2.5 font-mono text-[12px] text-[#5E6462]">
                Evaluation pending interview completion
              </div>
            )}
          </div>

          {evaluation && (
            <p className="mt-4 border-t border-[#EFEFED] pt-4 text-[14px] leading-relaxed text-[#171918]">
              {evaluation.executive_summary}
            </p>
          )}
        </section>

        {/* Conversation Quality & Operational Readiness Strip */}
        <section className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            {
              label: "TURN P50",
              value: quality.p50_latency_ms ? `${Math.round(quality.p50_latency_ms)} ms` : "—",
              sub: "STT final -> TTS",
            },
            {
              label: "TURN P95",
              value: quality.p95_latency_ms ? `${Math.round(quality.p95_latency_ms)} ms` : "—",
              sub: "Target <= 1500ms",
            },
            {
              label: "LLM / TTS P50",
              value:
                quality.llm_p50_ms || quality.tts_ttfb_p50_ms
                  ? `${Math.round(quality.llm_p50_ms)} / ${Math.round(quality.tts_ttfb_p50_ms)} ms`
                  : "—",
              sub: `${quality.providers.llm} / ${quality.providers.tts}`,
            },
            {
              label: "INTERRUPTIONS",
              value: String(quality.interruptions_handled),
              sub: "Barge-ins handled",
            },
            {
              label: "RECONNECTS",
              value: String(quality.reconnects),
              sub: "State preserved",
            },
            {
              label: "QUOTES VERIFIED",
              value: evaluation
                ? `${evaluation.validation_stats.verified_quotes}/${evaluation.validation_stats.total_criteria}`
                : "—",
              sub: evaluation
                ? `${evaluation.validation_stats.regenerations} regen`
                : "Server-checked",
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-[4px] border border-[#E2E4E0] bg-white px-3.5 py-3"
            >
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#747A78]">
                {stat.label}
              </div>
              <div className="mt-1 font-mono text-[16px] font-semibold text-[#171918]">
                {stat.value}
              </div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-[#747A78]">{stat.sub}</div>
            </div>
          ))}
        </section>

        {/* Integrity & Gaming Flags */}
        {evaluation && evaluation.flags.length > 0 && (
          <section className="mt-4 space-y-2">
            {evaluation.flags.map((flag, i) => {
              const high = flag.severity === "high";
              const med = flag.severity === "medium";
              return (
                <div
                  key={`${flag.type}-${i}`}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-[4px] border px-4 py-3 text-[13px] ${
                    high
                      ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                      : med
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                      : "border-[#E2E4E0] bg-white text-[#5E6462]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {high ? (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div>
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider">
                        [{flag.type.replaceAll("_", " ")}]
                      </span>{" "}
                      <span>{flag.message}</span>
                    </div>
                  </div>
                  {flag.turn_id && (
                    <button
                      type="button"
                      onClick={() => jumpToTurn(flag.turn_id)}
                      className="rounded-[3px] border border-current/25 px-2.5 py-1 font-mono text-[11px] hover:bg-black/5"
                    >
                      Inspect turn →
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Split-Pane Evidence Workbench */}
        <section className="mt-6 grid gap-6 lg:grid-cols-12">
          {/* Left: Rubric Criterion Cards with Clickable Verified Quotes */}
          <div className="space-y-4 lg:col-span-6">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[#171918]">
                Evidence-Backed Rubric Assessment
              </h2>
              <span className="font-mono text-[11px] text-[#747A78]">
                CLICK QUOTE TO HIGHLIGHT TRANSCRIPT
              </span>
            </div>

            {evaluation ? (
              evaluation.criterion_scores.map((c) => (
                <div
                  key={c.criterion_id}
                  className="rounded-[4px] border border-[#E2E4E0] bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-[#171918]">
                          {c.criterion_name}
                        </h3>
                        <span className="font-mono text-[11px] text-[#747A78]">
                          Weight {c.weight}%
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#5E6462]">
                        {c.reasoning}
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono">
                      <div className="text-lg font-semibold text-[#171918]">
                        {c.score.toFixed(1)}
                        <span className="text-xs text-[#747A78]">/5</span>
                      </div>
                      <span
                        className={`mt-1 inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10px] ${
                          c.quote_verified
                            ? "bg-[#ECFDF5] text-[#166534]"
                            : "bg-[#FFFBEB] text-[#92400E]"
                        }`}
                      >
                        {c.quote_verified ? (
                          <>
                            <ShieldCheck className="h-3 w-3" /> Verified
                          </>
                        ) : (
                          "Inspect"
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Clickable Verbatim Transcript Quote */}
                  {c.evidence_quote && (
                    <button
                      type="button"
                      onClick={() => jumpToTurn(c.turn_id)}
                      className="mt-3.5 block w-full rounded-[4px] border border-[#E2E4E0] bg-[#FAF9F7] p-3 text-left transition-colors hover:border-[#254EDB] hover:bg-[#EFF6FF]/40"
                    >
                      <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#254EDB]">
                        <span className="inline-flex items-center gap-1">
                          <Quote className="h-3 w-3" /> Verbatim Candidate Evidence
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" /> {formatTimestamp(c.timestamp_sec)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13px] italic leading-relaxed text-[#171918]">
                        &ldquo;{c.evidence_quote}&rdquo;
                      </p>
                    </button>
                  )}
                </div>
              ))
            ) : (
              <div className="rounded-[4px] border border-[#E2E4E0] bg-white p-8 text-center text-[13.5px] text-[#747A78]">
                No evaluation generated yet. Complete the interview or click &ldquo;Run Evaluation&rdquo;.
              </div>
            )}

            {/* Human Hiring Manager Decision Box (Mandatory Audit Note) */}
            <div className="rounded-[4px] border border-[#171918]/25 bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#EFEFED] pb-3">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#171918]">
                    Human Hiring Decision
                  </h2>
                  <p className="text-[12px] text-[#747A78]">
                    Requires a written note; recorded permanently in the audit log below.
                  </p>
                </div>
                {interview.human_decision && (
                  <span
                    className={`rounded-[3px] px-2.5 py-1 font-mono text-xs font-semibold uppercase ${
                      interview.human_decision === "Advance"
                        ? "bg-[#ECFDF5] text-[#166534]"
                        : "bg-[#FEF2F2] text-[#991B1B]"
                    }`}
                  >
                    {interview.human_decision}
                  </span>
                )}
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Reviewer name
                  </label>
                  <input
                    value={reviewerName}
                    onChange={(e) => setReviewerName(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-1.5 text-[13px] focus:border-[#254EDB] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Decision rationale (required)
                  </label>
                  <textarea
                    rows={3}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder="Document the specific technical evidence supporting Advance or Reject…"
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13px] focus:border-[#254EDB] focus:outline-none"
                  />
                </div>

                {decisionError && (
                  <p className="text-[12px] text-[#991B1B]">{decisionError}</p>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleDecision("Advance")}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#166534] px-4 py-2.5 text-[13px] font-medium text-white hover:bg-[#14532D] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Advance Candidate
                  </button>
                  <button
                    type="button"
                    disabled={savingDecision}
                    onClick={() => handleDecision("Reject")}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[13px] font-medium text-[#991B1B] hover:bg-[#FEE2E2] disabled:opacity-50"
                  >
                    Reject Candidate
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Full Timestamped Transcript + Immutable Audit Log */}
          <div className="space-y-6 lg:col-span-6">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-[#171918]">
                  Timestamped Transcript ({transcript.length} turns)
                </h2>
                <span className="font-mono text-[11px] text-[#747A78]">
                  CONSENT {interview.consent_given ? "RECORDED" : "PENDING"}
                </span>
              </div>

              <div className="max-h-[680px] space-y-2.5 overflow-y-auto rounded-[4px] border border-[#E2E4E0] bg-white p-4">
                {transcript.length === 0 ? (
                  <p className="py-8 text-center text-[13px] text-[#747A78]">
                    No transcript utterances captured yet.
                  </p>
                ) : (
                  transcript.map((turn) => {
                    const isHighlighted = highlightedTurnId === turn.id;
                    const isCandidate = turn.speaker === "candidate";
                    return (
                      <div
                        key={turn.id}
                        ref={(el) => {
                          turnRefs.current[turn.id] = el;
                        }}
                        className={`rounded-[4px] border p-3.5 transition-all duration-300 ${
                          isHighlighted
                            ? "border-[#254EDB] bg-[#EFF6FF] ring-2 ring-[#254EDB]/25"
                            : turn.injection_flagged
                            ? "border-[#FECACA] bg-[#FEF2F2]"
                            : isCandidate
                            ? "border-[#E2E4E0] bg-[#FAF9F7]"
                            : "border-transparent bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider">
                          <div className="flex items-center gap-2">
                            <span
                              className={
                                isCandidate
                                  ? "font-semibold text-[#171918]"
                                  : "font-semibold text-[#254EDB]"
                              }
                            >
                              {isCandidate
                                ? interview.candidate_name
                                : `${interview.interviewer_name} (AI)`}
                            </span>
                            <span className="rounded-[2px] bg-[#EFEFED] px-1.5 py-0.5 text-[#5E6462]">
                              {turn.turn_kind}
                            </span>
                            {turn.was_interrupted && (
                              <span className="rounded-[2px] bg-[#FFFBEB] px-1.5 py-0.5 text-[#92400E]">
                                Interrupted
                              </span>
                            )}
                            {turn.injection_flagged && (
                              <span className="rounded-[2px] bg-[#991B1B] px-1.5 py-0.5 text-white">
                                Quarantined ({turn.injection_reason})
                              </span>
                            )}
                          </div>
                          <span className="text-[#747A78]">
                            {formatTimestamp(turn.timestamp_sec)}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#171918]">
                          {turn.text}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Immutable Audit Log */}
            <div className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
              <h2 className="text-[14px] font-semibold text-[#171918]">
                Immutable Audit Log ({audit_logs.length})
              </h2>
              <div className="mt-3 divide-y divide-[#EFEFED]">
                {audit_logs.map((entry) => (
                  <div key={entry.id} className="py-2.5 text-[12.5px]">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-[#171918]">
                        {entry.action} <span className="font-normal text-[#747A78]">by {entry.actor}</span>
                      </span>
                      <span className="text-[#747A78]">
                        {new Date(entry.created_at).toLocaleString()}
                      </span>
                    </div>
                    {entry.note && (
                      <p className="mt-1 text-[#5E6462]">{entry.note}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
