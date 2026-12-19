"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Globe,
  Loader2,
  Mic,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  api,
  type InterviewListItem,
  type MetricsPayload,
  type ParsedResumeDTO,
  type RubricCriterion,
} from "@/lib/api";
import { Navbar } from "@/components/Navbar";
import { PrismBackdrop } from "@/components/PrismBackdrop";

interface RolePreset {
  id: string;
  label: string;
  roleTitle: string;
  roleContext: string;
  durationMinutes: number;
  questionCount: number;
  rubric: RubricCriterion[];
}

const ROLE_PRESETS: RolePreset[] = [
  {
    id: "fullstack_ai",
    label: "Full-Stack + AI Engineer",
    roleTitle: "Full-Stack + AI Engineer",
    roleContext:
      "Designing low-latency real-time voice applications, scalable backend orchestration, and reliable AI evaluation pipelines.",
    durationMinutes: 10,
    questionCount: 4,
    rubric: [
      {
        id: "sys_design",
        name: "Distributed Systems & Scale",
        description:
          "Stateless architecture, concurrency bottlenecks, failure isolation, and backpressure.",
        weight: 35,
      },
      {
        id: "realtime_ai",
        name: "Real-Time AI & Voice Engineering",
        description:
          "Streaming pipelines, latency budgets, interruption handling, and grounding guardrails.",
        weight: 35,
      },
      {
        id: "prod_rigor",
        name: "Production Execution & Trade-offs",
        description:
          "Pragmatic scoping, observability, testing, and clear articulation of engineering trade-offs.",
        weight: 30,
      },
    ],
  },
  {
    id: "senior_backend",
    label: "Senior Backend Engineer",
    roleTitle: "Senior Backend Engineer",
    roleContext:
      "High-throughput APIs, database modeling, distributed messaging, and resilient multi-region services.",
    durationMinutes: 12,
    questionCount: 4,
    rubric: [
      {
        id: "arch",
        name: "System Architecture & Data Modeling",
        description: "Schema design, indexing, partitioning, and consistency trade-offs.",
        weight: 40,
      },
      {
        id: "reliability",
        name: "Reliability & Failure Recovery",
        description: "Retries, idempotency, backpressure, circuit breakers, and incident debugging.",
        weight: 35,
      },
      {
        id: "ownership",
        name: "Execution & Code Quality",
        description: "Testing rigor, observability, safe rollouts, and pragmatic scoping.",
        weight: 25,
      },
    ],
  },
  {
    id: "frontend_react",
    label: "Frontend Engineer",
    roleTitle: "Senior Frontend Engineer",
    roleContext:
      "Interactive real-time web apps, state management, rendering performance, and accessible enterprise UI.",
    durationMinutes: 10,
    questionCount: 4,
    rubric: [
      {
        id: "ui_arch",
        name: "Component Architecture & State",
        description: "Clean state boundaries, real-time data synchronization, and maintainability.",
        weight: 40,
      },
      {
        id: "perf",
        name: "Web Performance & Media",
        description: "Rendering bottlenecks, streaming/network resilience, and responsive UX.",
        weight: 35,
      },
      {
        id: "craft",
        name: "Product Judgment & Testing",
        description: "Edge-case handling, accessibility, and pragmatic UI engineering trade-offs.",
        weight: 25,
      },
    ],
  },
  {
    id: "swe_intern",
    label: "SWE Intern",
    roleTitle: "Software Engineering Intern",
    roleContext:
      "Core problem solving, data structures, clean coding fundamentals, and real project ownership.",
    durationMinutes: 10,
    questionCount: 3,
    rubric: [
      {
        id: "dsa",
        name: "Problem Solving & Fundamentals",
        description: "Algorithmic reasoning, complexity trade-offs, and handling edge cases cleanly.",
        weight: 40,
      },
      {
        id: "project_depth",
        name: "Hands-On Project Depth",
        description: "Clear ownership of design choices, debugging challenges, and lessons learned.",
        weight: 35,
      },
      {
        id: "collab",
        name: "Engineering Clarity & Learning",
        description: "Structured technical communication, testing habits, and receptiveness to probes.",
        weight: 25,
      },
    ],
  },
];

const REGIONS = [
  { code: "ap-south-1", label: "India — ap-south-1 (DPDP)" },
  { code: "us-east-1", label: "United States — us-east-1 (CCPA / LL144)" },
  { code: "eu-central-1", label: "European Union — eu-central-1 (GDPR / AI Act)" },
  { code: "ap-southeast-1", label: "Singapore — ap-southeast-1 (PDPA)" },
];

const VOICES = [
  { id: "Kalpana", label: "Kalpana (Crisp Executive — Default)" },
  { id: "Vasudha", label: "Vasudha (Clear Studio Narrative)" },
  { id: "Riyaa", label: "Riyaa (Bright & Articulate)" },
  { id: "Tarika", label: "Tarika (Composed Enterprise)" },
  { id: "Shivani", label: "Shivani (Warm Soft)" },
];

const WEIGHT_BAR_COLORS = [
  "bg-[#254EDB]",
  "bg-[#171918]",
  "bg-[#5E6462]",
  "bg-[#3B82F6]",
  "bg-[#94A3B8]",
  "bg-[#64748B]",
];

export default function RecruiterSetupPage() {
  const [activePresetId, setActivePresetId] = useState<string>(ROLE_PRESETS[0].id);
  const [roleTitle, setRoleTitle] = useState(ROLE_PRESETS[0].roleTitle);
  const [roleContext, setRoleContext] = useState(ROLE_PRESETS[0].roleContext);
  const [candidateName, setCandidateName] = useState("");
  const [interviewerName, setInterviewerName] = useState("Ananya");
  const [voiceName, setVoiceName] = useState("Kalpana");
  const [regionCode, setRegionCode] = useState("ap-south-1");
  const [languageCode, setLanguageCode] = useState("en-IN");
  const [durationMinutes, setDurationMinutes] = useState(ROLE_PRESETS[0].durationMinutes);
  const [questionCount, setQuestionCount] = useState(ROLE_PRESETS[0].questionCount);
  const [rubric, setRubric] = useState<RubricCriterion[]>(ROLE_PRESETS[0].rubric);

  // Resume-based questioning state
  const [questionMode, setQuestionMode] = useState<"rubric_only" | "resume_and_rubric">("rubric_only");
  const [resumeRawText, setResumeRawText] = useState("");
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);
  const [parsedResume, setParsedResume] = useState<ParsedResumeDTO | null>(null);
  const [parsingResume, setParsingResume] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    id: string;
    token: string;
    candidate_path: string;
    review_path: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [interviews, setInterviews] = useState<InterviewListItem[]>([]);
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const [ivRes, metRes] = await Promise.all([
        api.listInterviews(),
        api.getMetrics(),
      ]);
      setInterviews(ivRes.interviews);
      setMetrics(metRes);
    } catch {
      // backend may still be starting
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    const onFocus = () => loadDashboard();
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
    };
  }, [loadDashboard]);

  const applyPreset = (preset: RolePreset) => {
    setActivePresetId(preset.id);
    setRoleTitle(preset.roleTitle);
    setRoleContext(preset.roleContext);
    setDurationMinutes(preset.durationMinutes);
    setQuestionCount(preset.questionCount);
    setRubric(preset.rubric.map((c) => ({ ...c })));
  };

  const totalWeight = useMemo(
    () => rubric.reduce((acc, c) => acc + c.weight, 0),
    [rubric]
  );

  const autoBalanceWeights = () => {
    if (rubric.length === 0) return;
    const base = Math.floor(100 / rubric.length);
    let rem = 100 - base * rubric.length;
    setRubric((prev) =>
      prev.map((c) => {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        return { ...c, weight: base + extra };
      })
    );
  };

  const firstQuestionPreview = useMemo(() => {
    if (
      questionMode === "resume_and_rubric" &&
      (parsedResume?.probe_hooks?.length || resumeRawText.trim().length >= 20)
    ) {
      return `Hi${candidateName ? ` ${candidateName}` : ""}, I'm ${interviewerName}, an AI interviewer conducting your first-round video conversation for the ${roleTitle || "Engineering"} role. I've looked over your resume — to get us started, could you briefly introduce yourself and tell me about the project you've been most proud of recently?`;
    }
    return `Hi${candidateName ? ` ${candidateName}` : ""}, I'm ${interviewerName}, an AI interviewer conducting your first-round video conversation for the ${roleTitle || "Engineering"} role. We have about ${durationMinutes} minutes together — to kick things off, could you briefly introduce yourself and share what you've been building recently?`;
  }, [
    candidateName,
    interviewerName,
    roleTitle,
    durationMinutes,
    questionMode,
    parsedResume,
    resumeRawText,
  ]);

  const handleResumeFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResumeError(null);
    setParsingResume(true);
    setResumeFileName(file.name);
    setQuestionMode("resume_and_rubric");
    try {
      const parsed = await api.parseResume({ file, role_title: roleTitle });
      setParsedResume(parsed);
      setResumeRawText(parsed.resume_text);
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : "Failed to parse resume file.");
      setResumeFileName(null);
    } finally {
      setParsingResume(false);
    }
  };

  const handleAnalyzePastedResume = async () => {
    if (resumeRawText.trim().length < 20) {
      setResumeError("Paste at least a few lines of technical projects or experience first.");
      return;
    }
    setResumeError(null);
    setParsingResume(true);
    try {
      const parsed = await api.parseResume({
        resume_text: resumeRawText,
        role_title: roleTitle,
      });
      setParsedResume(parsed);
      setResumeRawText(parsed.resume_text);
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : "Could not analyze resume.");
    } finally {
      setParsingResume(false);
    }
  };

  const updateCriterion = (idx: number, patch: Partial<RubricCriterion>) => {
    setRubric((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  };

  const addCriterion = () => {
    if (rubric.length >= 6) return;
    setRubric((prev) => [
      ...prev,
      {
        id: `crit_${Date.now()}`,
        name: "Debugging & Reliability",
        description: "Root-cause investigation, telemetry, and resilience under load.",
        weight: 20,
      },
    ]);
  };

  const removeCriterion = (idx: number) => {
    if (rubric.length <= 1) return;
    setRubric((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const useResume =
        questionMode === "resume_and_rubric" &&
        (Boolean(parsedResume?.resume_text) || resumeRawText.trim().length >= 20);
      const res = await api.createInterview({
        role_title: roleTitle.trim(),
        role_context: roleContext.trim(),
        candidate_name: candidateName.trim(),
        candidate_email: "",
        interviewer_name: interviewerName.trim() || "Ananya",
        voice_name: voiceName,
        language_code: languageCode,
        region_code: regionCode,
        duration_minutes: durationMinutes,
        question_count: questionCount,
        rubric,
        question_mode: useResume ? "resume_and_rubric" : "rubric_only",
        resume_text: useResume ? parsedResume?.resume_text || resumeRawText.trim() : "",
        resume_summary: useResume ? parsedResume?.resume_summary || "" : "",
        resume_highlights:
          useResume && parsedResume
            ? {
                skills: parsedResume.skills,
                key_projects: parsedResume.key_projects,
                probe_hooks: parsedResume.probe_hooks,
              }
            : {},
      });
      setCreatedResult(res);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create interview");
    } finally {
      setSubmitting(false);
    }
  };

  const copyCandidateUrl = (path: string, key: string) => {
    const full = `${window.location.origin}${path}`;
    navigator.clipboard.writeText(full);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="relative min-h-screen overflow-x-clip bg-white pb-16">
      {/* Subtle diagonal mint -> aqua -> cyan frosted prism backdrop in hero zone */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[440px] overflow-hidden">
        <PrismBackdrop variant="subtle" />
        <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#F7F7F5] to-transparent" />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[440px] bg-[#F7F7F5]" />

      <div className="relative z-10">
        <Navbar
          voiceLabel={
            metrics
              ? `Voice Active · ${metrics.cell.tts_voice}`
              : "Voice Active · Kalpana"
          }
        />

        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* Executive Workspace Header */}
        <header className="pb-6">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div>
              <div className="inline-flex items-center gap-2 rounded-[3px] border border-[#E2E4E0] bg-white px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#5E6462]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#254EDB]" />
                Clarivox · Round 1 Screening Console
              </div>
              <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[#171918] sm:text-[30px]">
                Configure &amp; launch a live Round 1 interview
              </h1>
              <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#5E6462]">
                Run structured, natural first-round technical screens with real-time voice follow-ups
                and review hiring scorecards grounded in server-verified verbatim quotes.
              </p>
            </div>

            {metrics && (
              <div className="flex shrink-0 items-stretch divide-x divide-[#E2E4E0] rounded-[4px] border border-[#E2E4E0] bg-white font-mono text-[11px] shadow-2xs">
                <div className="px-4 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#747A78]">
                    Completed
                  </div>
                  <div className="mt-0.5 text-[15px] font-semibold text-[#171918]">
                    {metrics.interviews.completed}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-[#747A78]">
                    Voice &amp; Video
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-[#166534]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#166534]" />
                    {metrics.cell.simli_avatar_enabled
                      ? `HD · ${metrics.cell.tts_voice}`
                      : metrics.cell.tts_voice}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Subtle 3-Step Workflow Bar */}
          <div className="mt-6 grid gap-px overflow-hidden rounded-[4px] border border-[#E2E4E0] bg-[#E2E4E0] sm:grid-cols-3">
            {[
              {
                num: "01",
                title: "Define Role & Fixed Rubric",
                sub: "Standardized weighted criteria + optional resume context",
              },
              {
                num: "02",
                title: "Share Round 1 Invite Link",
                sub: "AI-disclosed live video interview with barge-in & auto-resume",
              },
              {
                num: "03",
                title: "Review Evidence & Decide",
                sub: "Clickable verbatim quotes, integrity flags & human audit log",
              },
            ].map((step) => (
              <div key={step.num} className="bg-white px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10.5px] font-semibold text-[#254EDB]">
                    {step.num}
                  </span>
                  <span className="text-[12.5px] font-semibold text-[#171918]">
                    {step.title}
                  </span>
                </div>
                <p className="mt-0.5 text-[11.5px] text-[#747A78]">{step.sub}</p>
              </div>
            ))}
          </div>
        </header>

        {/* Main Setup Form + Sticky Session Brief */}
        <form onSubmit={handleCreate} className="mt-2 grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            {/* Block 01: Role & Interview Context */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEFED] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-[3px] bg-[#171918] font-mono text-[10px] font-semibold text-white">
                    01
                  </span>
                  <h2 className="text-[14px] font-semibold text-[#171918]">
                    Role &amp; Candidate Context
                  </h2>
                </div>
                <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#747A78]">
                  Quick Templates
                </span>
              </div>

              {/* One-Click Role Presets */}
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                {ROLE_PRESETS.map((preset) => {
                  const active = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`rounded-[3px] border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                        active
                          ? "border-[#254EDB] bg-[#EFF6FF] text-[#1E40AF]"
                          : "border-[#E2E4E0] bg-[#FAF9F7] text-[#5E6462] hover:border-[#C9CCC6] hover:text-[#171918]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-1">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Role title
                  </label>
                  <input
                    required
                    value={roleTitle}
                    onChange={(e) => {
                      setRoleTitle(e.target.value);
                      setActivePresetId("custom");
                    }}
                    placeholder="e.g. Senior Backend Engineer"
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13.5px] text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Candidate name{" "}
                    <span className="font-normal text-[#747A78]">(optional greeting)</span>
                  </label>
                  <input
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13.5px] text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Technical scope &amp; focus areas
                  </label>
                  <textarea
                    rows={2}
                    value={roleContext}
                    onChange={(e) => setRoleContext(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13px] leading-relaxed text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Questioning Mode Toggle + Optional Candidate Resume Upload/Paste */}
              <div className="mt-5 border-t border-[#EFEFED] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-semibold text-[#171918]">
                      Interview Grounding Mode
                    </p>
                    <p className="text-[11.5px] text-[#747A78]">
                      Use a standardized role screen or tailor follow-ups to the candidate&apos;s resume.
                    </p>
                  </div>
                  <div className="inline-flex rounded-[4px] border border-[#D8DBD6] bg-[#F2F3F0] p-0.5 text-[12px]">
                    <button
                      type="button"
                      onClick={() => setQuestionMode("rubric_only")}
                      className={`rounded-[3px] px-3 py-1 font-medium transition-colors ${
                        questionMode === "rubric_only"
                          ? "bg-white text-[#171918] shadow-xs"
                          : "text-[#5E6462] hover:text-[#171918]"
                      }`}
                    >
                      Standardized Role
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuestionMode("resume_and_rubric")}
                      className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1 font-medium transition-colors ${
                        questionMode === "resume_and_rubric"
                          ? "bg-[#254EDB] text-white shadow-xs"
                          : "text-[#5E6462] hover:text-[#171918]"
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Ask Based on Resume
                    </button>
                  </div>
                </div>

                {questionMode === "resume_and_rubric" && (
                  <div className="mt-3.5 space-y-3 rounded-[4px] border border-[#254EDB]/25 bg-[#F8FAFF] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-[4px] border border-[#254EDB]/40 bg-white px-3.5 py-2 text-[12.5px] font-medium text-[#254EDB] transition-colors hover:bg-[#EFF6FF]">
                        {parsingResume ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {resumeFileName
                            ? `Uploaded: ${resumeFileName}`
                            : "Upload Resume (PDF, DOCX, TXT)"}
                        </span>
                        <input
                          type="file"
                          accept=".pdf,.docx,.txt,.md"
                          onChange={handleResumeFileUpload}
                          className="hidden"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={handleAnalyzePastedResume}
                        disabled={parsingResume || resumeRawText.trim().length < 20}
                        className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#171918] px-3 py-2 text-[12px] font-medium text-white hover:bg-[#2E3230] disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {parsingResume ? "Extracting probe hooks…" : "Extract Projects & Probes"}
                      </button>
                    </div>

                    <textarea
                      rows={4}
                      value={resumeRawText}
                      onChange={(e) => {
                        setResumeRawText(e.target.value);
                        if (parsedResume) setParsedResume(null);
                      }}
                      placeholder="Or paste candidate resume text / project bullets here (e.g., Built event streaming pipeline handling 40k msg/s, real-time voice agent with Redis Pub/Sub)…"
                      className="w-full rounded-[4px] border border-[#D8DBD6] bg-white px-3 py-2 text-[12.5px] text-[#171918] placeholder:text-[#8E9491] focus:border-[#254EDB] focus:outline-none"
                    />

                    <p className="flex items-start gap-1.5 font-mono text-[10.5px] leading-relaxed text-[#5E6462]">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534]" />
                      <span>
                        <strong>Fairness rule:</strong> Resume-based questions are still scored
                        strictly against the fixed rubric below using verbatim spoken quotes only
                        (contact PII is auto-redacted; resume buzzwords earn zero points on their own).
                      </span>
                    </p>

                    {resumeError && (
                      <p className="rounded-[4px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-[12px] text-[#991B1B]">
                        {resumeError}
                      </p>
                    )}

                    {parsedResume && (
                      <div className="space-y-2.5 rounded-[4px] border border-[#D8E2FA] bg-white p-3.5">
                        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#254EDB]">
                          <span>Extracted Resume Technical Context</span>
                          <span>PII Redacted</span>
                        </div>
                        <p className="text-[12.5px] text-[#171918]">{parsedResume.resume_summary}</p>
                        {parsedResume.skills.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {parsedResume.skills.map((sk) => (
                              <span
                                key={sk}
                                className="rounded-[3px] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10.5px] text-[#1E40AF]"
                              >
                                {sk}
                              </span>
                            ))}
                          </div>
                        )}
                        {parsedResume.probe_hooks.length > 0 && (
                          <div className="border-t border-[#EFEFED] pt-2">
                            <p className="font-mono text-[10px] uppercase text-[#747A78]">
                              Targeted Areas Ananya Will Probe
                            </p>
                            <ul className="mt-1 space-y-1 text-[12px] text-[#5E6462]">
                              {parsedResume.probe_hooks.slice(0, 3).map((hook, idx) => (
                                <li key={idx}>• {hook}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Block 02: Fixed Evaluation Rubric */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEFED] pb-3.5">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] bg-[#171918] font-mono text-[10px] font-semibold text-white">
                    02
                  </span>
                  <div>
                    <h2 className="text-[14px] font-semibold text-[#171918]">
                      Fixed Evaluation Rubric
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[#747A78]">
                      Scored strictly via server-verified verbatim quotes; accents and speaking style are ignored.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {totalWeight !== 100 && (
                    <button
                      type="button"
                      onClick={autoBalanceWeights}
                      className="rounded-[3px] border border-[#D8DBD6] bg-[#FAF9F7] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#171918] hover:bg-[#EFEFED]"
                    >
                      Rebalance
                    </button>
                  )}
                  <span
                    className={`rounded-[3px] px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      totalWeight === 100
                        ? "bg-[#ECFDF5] text-[#166534]"
                        : "bg-[#FFFBEB] text-[#92400E]"
                    }`}
                  >
                    Total {totalWeight}%
                  </span>
                </div>
              </div>

              {/* Proportional Visual Weight Allocation Bar */}
              <div className="mt-3.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[#EFEFED]">
                {rubric.map((crit, idx) => (
                  <div
                    key={crit.id}
                    className={`${WEIGHT_BAR_COLORS[idx % WEIGHT_BAR_COLORS.length]} transition-all duration-200`}
                    style={{
                      width: `${totalWeight > 0 ? (crit.weight / totalWeight) * 100 : 0}%`,
                    }}
                    title={`${crit.name}: ${crit.weight}%`}
                  />
                ))}
              </div>

              <div className="mt-4 space-y-3">
                {rubric.map((crit, idx) => (
                  <div
                    key={crit.id}
                    className="rounded-[4px] border border-[#E6E8E4] bg-[#FAF9F7] p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-[2px] ${
                          WEIGHT_BAR_COLORS[idx % WEIGHT_BAR_COLORS.length]
                        }`}
                      />
                      <input
                        required
                        value={crit.name}
                        onChange={(e) => updateCriterion(idx, { name: e.target.value })}
                        className="min-w-[180px] flex-1 rounded-[3px] border border-[#D8DBD6] bg-white px-2.5 py-1.5 text-[13px] font-medium text-[#171918] focus:border-[#254EDB] focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={5}
                          max={70}
                          step={5}
                          value={crit.weight}
                          onChange={(e) =>
                            updateCriterion(idx, { weight: Number(e.target.value) })
                          }
                          className="w-24 accent-[#254EDB]"
                        />
                        <span className="w-10 text-right font-mono text-[12px] font-semibold text-[#171918]">
                          {crit.weight}%
                        </span>
                      </div>
                      {rubric.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeCriterion(idx)}
                          className="rounded p-1 text-[#747A78] hover:bg-[#EAECE8] hover:text-[#991B1B]"
                          aria-label="Remove criterion"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <input
                      value={crit.description}
                      onChange={(e) => updateCriterion(idx, { description: e.target.value })}
                      placeholder="What strong evidence looks like for this criterion..."
                      className="mt-2 w-full rounded-[3px] border border-[#E2E4E0] bg-white px-2.5 py-1.5 text-[12px] text-[#5E6462] focus:border-[#254EDB] focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              {rubric.length < 6 && (
                <button
                  type="button"
                  onClick={addCriterion}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-[4px] border border-[#D8DBD6] bg-white px-3 py-1.5 text-[12px] font-medium text-[#171918] hover:bg-[#F2F3F0]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add criterion
                </button>
              )}
            </section>

            {/* Block 03: Session Timing, Voice & Data Residency */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5 shadow-2xs">
              <div className="flex items-center justify-between border-b border-[#EFEFED] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-[3px] bg-[#171918] font-mono text-[10px] font-semibold text-white">
                    03
                  </span>
                  <h2 className="text-[14px] font-semibold text-[#171918]">
                    Session Timing, Voice &amp; Data Residency
                  </h2>
                </div>
                <span className="flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-wider text-[#747A78]">
                  <Globe className="h-3 w-3" /> Regional Pinning
                </span>
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Duration
                  </label>
                  <select
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-2.5 py-2 font-mono text-[13px]"
                  >
                    {[5, 8, 10, 12, 15, 20, 30].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Interviewer Voice
                  </label>
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-2.5 py-2 text-[13px]"
                  >
                    {VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Spoken Language
                  </label>
                  <select
                    value={languageCode}
                    onChange={(e) => setLanguageCode(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-2.5 py-2 font-mono text-[13px]"
                  >
                    <option value="en-IN">en-IN (English)</option>
                    <option value="indic-auto">indic-auto (Auto + Hinglish)</option>
                    <option value="hi-IN">hi-IN (Hindi)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Data Residency Region
                  </label>
                  <select
                    value={regionCode}
                    onChange={(e) => setRegionCode(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-2.5 py-2 text-[13px]"
                  >
                    {REGIONS.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Interviewer Persona Name
                  </label>
                  <input
                    value={interviewerName}
                    onChange={(e) => setInterviewerName(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13px]"
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Sticky Live Session Brief & Link Generator */}
          <aside className="space-y-4 lg:col-span-4">
            <div className="sticky top-20 space-y-4">
              <div className="overflow-hidden rounded-[4px] border border-[#E2E4E0] bg-white shadow-2xs">
                {/* Compact Dark Header Strip */}
                <div className="flex items-center justify-between bg-[#171918] px-4 py-3 text-white">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-[#22C55E]" />
                    <span className="font-mono text-[11px] font-medium uppercase tracking-wider">
                      Round 1 Session Brief
                    </span>
                  </div>
                  <span className="flex items-center gap-1 font-mono text-[10.5px] text-white/70">
                    <Clock className="h-3 w-3" />
                    {durationMinutes} min
                  </span>
                </div>

                <div className="p-5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-[#171918]">
                      {interviewerName || "Ananya"} (AI Interviewer)
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#5E6462]">
                      <Mic className="h-3 w-3 text-[#254EDB]" />
                      {voiceName}
                    </span>
                  </div>

                  <p className="mt-3 border-l-2 border-[#254EDB] bg-[#FAF9F7] py-2.5 pl-3 pr-2.5 text-[13px] leading-relaxed text-[#171918]">
                    &ldquo;{firstQuestionPreview}&rdquo;
                  </p>

                  {/* Built-in Candidate & Fairness Safeguards */}
                  <ul className="mt-4 space-y-1.5 border-t border-[#EFEFED] pt-3.5 text-[12px] text-[#5E6462]">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
                      Explicit AI disclosure &amp; consent before recording
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
                      Natural self-intro, barge-in &amp; refresh recovery
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#166534]" />
                      Verbatim quote check · human-only hiring decision
                    </li>
                  </ul>

                  <div className="mt-3.5 flex flex-wrap gap-1.5 font-mono text-[10px] text-[#5E6462]">
                    <span className="rounded-[3px] bg-[#F2F3F0] px-2 py-0.5">
                      Shareable Multi-Candidate Link
                    </span>
                    <span className="rounded-[3px] bg-[#F2F3F0] px-2 py-0.5">
                      HD Video + {voiceName}
                    </span>
                    {questionMode === "resume_and_rubric" && (
                      <span className="rounded-[3px] bg-[#EFF6FF] px-2 py-0.5 font-semibold text-[#254EDB]">
                        Resume-Grounded
                      </span>
                    )}
                  </div>

                  {error && (
                    <p className="mt-3 rounded-[4px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#991B1B]">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#254EDB] px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#1C3FB8] disabled:opacity-50"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Generating invite link…
                      </>
                    ) : (
                      <>
                        Generate Interview Link
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              {createdResult && (
                <div className="rounded-[4px] border border-[#254EDB]/40 bg-white p-5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#166534]">
                      Round 1 Link Ready
                    </p>
                    <span className="rounded-[3px] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[10px] text-[#166534]">
                      Multi-Candidate
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-[#5E6462]">
                    Every candidate who completes this link gets their own stored transcript &amp; scorecard below.
                  </p>
                  <div className="mt-2.5 flex items-center gap-2 rounded-[4px] border border-[#E2E4E0] bg-[#F7F7F5] px-2.5 py-2 font-mono text-[12px] text-[#171918]">
                    <span className="flex-1 truncate">{createdResult.candidate_path}</span>
                    <button
                      type="button"
                      onClick={() => copyCandidateUrl(createdResult.candidate_path, "created")}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[3px] bg-[#171918] px-2 py-1 text-[11px] text-white hover:bg-[#2F3331]"
                    >
                      {copiedId === "created" ? (
                        <>
                          <Check className="h-3 w-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Link
                      href={createdResult.candidate_path}
                      className="inline-flex items-center justify-center gap-1 rounded-[4px] bg-[#171918] px-3 py-2 text-[12.5px] font-medium text-white hover:bg-[#2E3230]"
                    >
                      Open Room
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href={createdResult.review_path}
                      className="inline-flex items-center justify-center gap-1 rounded-[4px] border border-[#D8DBD6] bg-white px-3 py-2 text-[12.5px] font-medium text-[#171918] hover:bg-[#F2F3F0]"
                    >
                      Review Page
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </form>

        {/* Recent Interviews Pipeline Table */}
        <section className="mt-10 rounded-[4px] border border-[#E2E4E0] bg-white shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEFED] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-[#171918]">
                Recent Interviews
              </h2>
              <span className="rounded-[3px] bg-[#F2F3F0] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#5E6462]">
                {interviews.length}
              </span>
            </div>
            <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#747A78]">
              Click Review for Verbatim Evidence &amp; Audit Log
            </span>
          </div>

          {interviews.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-[13.5px] font-medium text-[#171918]">
                No interviews created yet
              </p>
              <p className="mt-1 text-[12.5px] text-[#747A78]">
                Select a role preset above and click{" "}
                <strong className="text-[#171918]">Generate Interview Link</strong> to launch your
                first Round 1 screen.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-[#EFEFED] bg-[#FAF9F7] font-mono text-[11px] uppercase text-[#747A78]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Candidate &amp; Role</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">AI Advisory</th>
                    <th className="px-4 py-2.5 font-medium">Human Decision</th>
                    <th className="px-4 py-2.5 font-medium">Conversation Quality</th>
                    <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEFED]">
                  {interviews.map((iv) => (
                    <tr key={iv.id} className="hover:bg-[#FAF9F7]">
                      <td className="px-5 py-3">
                        <div className="font-medium text-[#171918]">{iv.candidate_name}</div>
                        <div className="text-[12px] text-[#747A78]">
                          {iv.role_title} · <span className="font-mono">{iv.region_code}</span>
                          {iv.question_mode === "resume_and_rubric" && (
                            <span className="ml-1.5 rounded-[2px] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] text-[#254EDB]">
                              Resume
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        <span
                          className={`inline-block rounded-[3px] px-2 py-0.5 uppercase ${
                            iv.status === "completed"
                              ? "bg-[#ECFDF5] text-[#166534]"
                              : iv.status === "in_progress"
                              ? "bg-[#EFF6FF] text-[#254EDB]"
                              : "bg-[#F2F3F0] text-[#5E6462]"
                          }`}
                        >
                          {iv.status.replace("_", " ")}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px]">
                        {iv.recommendation ? (
                          <span>
                            {iv.recommendation}{" "}
                            <span className="text-[#747A78]">({iv.overall_score}/5)</span>
                          </span>
                        ) : (
                          <span className="text-[#747A78]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {iv.human_decision ? (
                          <span
                            className={`rounded-[3px] px-2 py-0.5 font-semibold uppercase ${
                              iv.human_decision === "Advance"
                                ? "bg-[#ECFDF5] text-[#166534]"
                                : "bg-[#FEF2F2] text-[#991B1B]"
                            }`}
                          >
                            {iv.human_decision}
                          </span>
                        ) : (
                          <span className="text-[#747A78]">Pending human</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#5E6462]">
                        {iv.p95_latency_ms ? `p95 ${iv.p95_latency_ms}ms` : "—"}
                        {iv.interruptions_count > 0 ? ` · ${iv.interruptions_count} barge-ins` : ""}
                        {iv.reconnects_count > 0 ? ` · ${iv.reconnects_count} reconnects` : ""}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyCandidateUrl(iv.candidate_path, iv.id)}
                            className="rounded-[3px] border border-[#D8DBD6] bg-white px-2.5 py-1 text-[12px] text-[#171918] hover:bg-[#F2F3F0]"
                          >
                            {copiedId === iv.id ? "Copied" : "Copy Link"}
                          </button>
                          <Link
                            href={iv.review_path}
                            className="rounded-[3px] bg-[#171918] px-2.5 py-1 text-[12px] font-medium text-white hover:bg-[#2E3230]"
                          >
                            Review
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
      </div>
    </div>
  );
}
