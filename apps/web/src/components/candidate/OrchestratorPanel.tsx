"use client";

import {
  Brain,
  CheckCircle2,
  Cpu,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";
import type { RubricCriterion } from "@/lib/api";

export interface AgentNodeTraceItem {
  node_id: string;
  label: string;
  persona_role: string;
  status: string;
  duration_ms: number;
  summary: string;
}

export interface ContextMemoryState {
  candidate_profile?: string;
  candidate_facts?: string[];
  resume_claims_pending?: string[];
  resume_claims_verified?: string[];
  open_threads?: string[];
  asked_topics?: string[];
  turn_count?: number;
}

interface OrchestratorPanelProps {
  nodes: AgentNodeTraceItem[];
  directive: string;
  rubric: RubricCriterion[];
  rubricCoverage: Record<string, number>;
  contextMemory?: ContextMemoryState | null;
  strengths: string[];
  missingAngle: string;
  agentState: string;
}

const CANONICAL_NODES = [
  { id: "consent_policy", label: "Consent & Jurisdiction Gate", role: "Compliance Officer" },
  { id: "safety_sentinel", label: "Safety & Anti-Gaming Sentinel", role: "Security Guard" },
  { id: "rubric_analyst", label: "Rubric Evidence Analyst", role: "Technical Scorer" },
  { id: "orchestrator_supervisor", label: "Master Orchestrator", role: "Interview Conductor" },
  { id: "interviewer_persona", label: "Voice Persona (Ananya)", role: "Senior Staff Interviewer" },
  { id: "checkpoint_sync", label: "Stateless DB Checkpoint", role: "Resilience Layer" },
];

export function OrchestratorPanel({
  nodes,
  directive,
  rubric,
  rubricCoverage,
  contextMemory,
  strengths,
  missingAngle,
  agentState,
}: OrchestratorPanelProps) {
  const byId = new Map(nodes.map((n) => [n.node_id, n]));
  const profile = contextMemory?.candidate_profile ?? "";
  const facts = contextMemory?.candidate_facts ?? [];
  const pendingClaims = contextMemory?.resume_claims_pending ?? [];
  const verifiedClaims = contextMemory?.resume_claims_verified ?? [];
  const openThreads = contextMemory?.open_threads ?? [];
  const hasMemory =
    Boolean(profile) ||
    facts.length > 0 ||
    pendingClaims.length > 0 ||
    verifiedClaims.length > 0 ||
    openThreads.length > 0;

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4 text-white">
      {/* Master Orchestrator Directive Card */}
      <div className="rounded-xl border border-[#3B82F6]/35 bg-[#1E2534] p-3.5">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#93C5FD]">
          <span className="flex items-center gap-1.5">
            <Workflow className="h-3.5 w-3.5" />
            Master Orchestrator Persona
          </span>
          <span className="rounded bg-[#254EDB]/40 px-1.5 py-0.5 text-[9px] text-white">
            {agentState}
          </span>
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-white/95">
          {directive || "Coordinating live turn-taking, rubric pacing, and safety guardrails…"}
        </p>
        {strengths.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {strengths.map((s, i) => (
              <span
                key={i}
                className="rounded-md bg-[#166534]/35 px-2 py-0.5 font-mono text-[10px] text-[#86EFAC]"
              >
                + {s}
              </span>
            ))}
          </div>
        )}
        {missingAngle && (
          <p className="mt-2 font-mono text-[10.5px] text-amber-300/90">
            Next probe target: {missingAngle}
          </p>
        )}
      </div>

      {/* Persistent Working Context Memory (Resume + Cross-Turn Brain) */}
      {hasMemory && (
        <div className="rounded-xl border border-[#818CF8]/30 bg-[#1B1F2E] p-3.5">
          <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#A5B4FC]">
            <span className="flex items-center gap-1.5">
              <Brain className="h-3.5 w-3.5" />
              Working Context Memory
            </span>
            <span>{facts.length} facts · DB Synced</span>
          </div>

          {profile && (
            <div className="mb-2.5 rounded-lg border border-white/10 bg-white/[0.04] p-2">
              <p className="font-mono text-[9.5px] uppercase text-[#A5B4FC]">Captured Self-Intro</p>
              <p className="mt-0.5 text-[11px] leading-snug text-white/90">{profile}</p>
            </div>
          )}

          {facts.length > 0 && (
            <div className="mb-2.5">
              <p className="font-mono text-[9.5px] uppercase text-white/50">Recalled Candidate Claims</p>
              <ul className="mt-1 space-y-1 text-[11px] leading-snug text-white/85">
                {facts.slice(-4).map((f, i) => (
                  <li key={i} className="truncate">• {f}</li>
                ))}
              </ul>
            </div>
          )}

          {(verifiedClaims.length > 0 || pendingClaims.length > 0) && (
            <div className="mb-2.5 space-y-1.5">
              <p className="font-mono text-[9.5px] uppercase text-white/50">Resume Claims Tracker</p>
              <div className="flex flex-wrap gap-1">
                {verifiedClaims.map((c, i) => (
                  <span
                    key={`v-${i}`}
                    className="rounded bg-[#166534]/40 px-1.5 py-0.5 font-mono text-[9.5px] text-[#86EFAC]"
                  >
                    ✓ {c.slice(0, 44)}
                  </span>
                ))}
                {pendingClaims.slice(0, 3).map((c, i) => (
                  <span
                    key={`p-${i}`}
                    className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] text-amber-200"
                  >
                    ○ {c.slice(0, 44)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {openThreads.length > 0 && (
            <div>
              <p className="font-mono text-[9.5px] uppercase text-white/50">Open Follow-Up Threads</p>
              <ul className="mt-1 space-y-0.5 text-[11px] text-amber-200/90">
                {openThreads.slice(-2).map((t, i) => (
                  <li key={i} className="truncate">→ {t}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Node-Wise LangGraph Execution Pipeline */}
      <div>
        <div className="mb-2.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-white/50">
          <span className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5" />
            LangGraph 7-Node Execution Trace
          </span>
          <span>Live Turn</span>
        </div>

        <div className="relative space-y-2 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-white/10">
          {CANONICAL_NODES.map((canon) => {
            const live = byId.get(canon.id);
            const flagged = live?.status === "flagged";
            const ran = Boolean(live);

            return (
              <div
                key={canon.id}
                className={`relative rounded-xl border p-3 pl-9 transition-colors ${
                  flagged
                    ? "border-red-500/40 bg-red-950/35"
                    : ran
                    ? "border-white/12 bg-[#20242A]"
                    : "border-white/5 bg-[#181B20]/60 opacity-60"
                }`}
              >
                <span
                  className={`absolute left-2.5 top-3.5 flex h-5 w-5 items-center justify-center rounded-full ${
                    flagged
                      ? "bg-red-500/20 text-red-400"
                      : ran
                      ? "bg-emerald-500/20 text-emerald-400"
                      : "bg-white/10 text-white/40"
                  }`}
                >
                  {flagged ? (
                    <ShieldAlert className="h-3 w-3" />
                  ) : ran ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <Sparkles className="h-2.5 w-2.5" />
                  )}
                </span>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-white">
                    {live?.label || canon.label}
                  </span>
                  {live && (
                    <span className="font-mono text-[10px] text-white/55">
                      {live.duration_ms}ms
                    </span>
                  )}
                </div>
                <p className="font-mono text-[10px] text-[#93C5FD]/80">
                  {live?.persona_role || canon.role}
                </p>
                {live?.summary && (
                  <p className="mt-1 text-[11.5px] leading-snug text-white/70">
                    {live.summary}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Live Rubric Coverage Matrix */}
      {rubric.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-[#20242A] p-3.5">
          <div className="mb-2.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-white/55">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Live Rubric Coverage
            </span>
            <span>Accent-Neutral</span>
          </div>
          <div className="space-y-2.5">
            {rubric.map((c) => {
              const pct = Math.round((rubricCoverage[c.id] ?? 0) * 100);
              return (
                <div key={c.id}>
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="truncate text-white/90">{c.name}</span>
                    <span className="font-mono text-[11px] text-white/60">{pct}%</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-[#3B82F6] transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
