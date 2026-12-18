"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Globe,
  Loader2,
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

const DEFAULT_RUBRIC: RubricCriterion[] = [
  {
    id: "sys_design",
    name: "Distributed Systems & Scale",
    description: "Stateless architecture, concurrency bottlenecks, failure isolation, backpressure.",
    weight: 35,
  },
  {
    id: "realtime_ai",
    name: "Real-Time AI & Voice Engineering",
    description: "Streaming pipelines, latency budgets, interruption handling, grounding & guardrails.",
    weight: 35,
  },
  {
    id: "prod_rigor",
    name: "Production Execution & Trade-offs",
    description: "Pragmatic scoping, observability, testing, and clear articulation of trade-offs.",
    weight: 30,
  },
];

const REGIONS = [
  { code: "ap-south-1", label: "India — ap-south-1 (DPDP)", lang: "en-IN" },
  { code: "eu-central-1", label: "Europe — eu-central-1 (GDPR / EU AI Act)", lang: "en-IN" },
  { code: "us-east-1", label: "United States — us-east-1 (CCPA / LL144)", lang: "en-IN" },
  { code: "ap-southeast-1", label: "APAC — ap-southeast-1 (PDPA)", lang: "en-IN" },
];

const VOICES = [
  { id: "Kalpana", label: "Kalpana (Crisp Executive — Default)" },
  { id: "Vasudha", label: "Vasudha (Clear Studio Narrative)" },
  { id: "Riyaa", label: "Riyaa (Bright & Articulate)" },
  { id: "Tarika", label: "Tarika (Composed Enterprise)" },
  { id: "Shivani", label: "Shivani (Warm Soft)" },
];

export default function RecruiterSetupPage() {
  const [roleTitle, setRoleTitle] = useState("Full-Stack + AI Engineer");
  const [roleContext, setRoleContext] = useState(
    "Designing low-latency real-time voice applications, scalable backend orchestration, and reliable AI evaluation pipelines."
  );
  const [candidateName, setCandidateName] = useState("");
  const [interviewerName, setInterviewerName] = useState("Ananya");
  const [voiceName, setVoiceName] = useState("Kalpana");
  const [regionCode, setRegionCode] = useState("ap-south-1");
  const [languageCode, setLanguageCode] = useState("en-IN");
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [questionCount, setQuestionCount] = useState(4);
  const [rubric, setRubric] = useState<RubricCriterion[]>(DEFAULT_RUBRIC);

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

  const totalWeight = useMemo(
    () => rubric.reduce((acc, c) => acc + c.weight, 0),
    [rubric]
  );

  const firstQuestionPreview = useMemo(() => {
    const first = rubric[0]?.name || "System Architecture";
    if (questionMode === "resume_and_rubric" && parsedResume?.probe_hooks?.length) {
      return `Hi${candidateName ? ` ${candidateName}` : ""}, I'm ${interviewerName}, an AI interviewer conducting your first-round video screen for the ${roleTitle || "Engineering"} role. I've reviewed the technical projects on your resume — starting with ${first}, ${parsedResume.probe_hooks[0]}`;
    }
    if (questionMode === "resume_and_rubric" && resumeRawText.trim().length >= 20) {
      return `Hi${candidateName ? ` ${candidateName}` : ""}, I'm ${interviewerName}, an AI interviewer conducting your first-round video screen for the ${roleTitle || "Engineering"} role. I've reviewed your resume — starting with ${first}, could you walk me through one of the production systems you listed and the hardest architectural trade-off you owned?`;
    }
    return `Hi${candidateName ? ` ${candidateName}` : ""}, I'm ${interviewerName}, an AI interviewer conducting your first-round video screen for the ${roleTitle || "Engineering"} role. We have about ${durationMinutes} minutes across ${questionCount} focused topics. Starting with ${first}, could you walk me through a system or feature you designed end-to-end and the hardest trade-off you had to make?`;
  }, [
    candidateName,
    interviewerName,
    roleTitle,
    durationMinutes,
    questionCount,
    rubric,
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
        Boolean((parsedResume?.resume_text || resumeRawText).trim());

      const res = await api.createInterview({
        role_title: roleTitle.trim(),
        role_context: roleContext.trim(),
        candidate_name: candidateName.trim(),
        candidate_email: "",
        interviewer_name: interviewerName.trim() || "Ananya",
        rubric,
        duration_minutes: durationMinutes,
        question_count: questionCount,
        language_code: languageCode,
        region_code: regionCode,
        voice_name: voiceName,
        question_mode: useResume ? "resume_and_rubric" : "rubric_only",
        resume_text: useResume ? (parsedResume?.resume_text || resumeRawText).trim() : "",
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
    <div className="min-h-screen bg-[#F7F7F5]">
      <Navbar
        voiceLabel={
          metrics
            ? `Voice Active · ${metrics.cell.tts_voice}`
            : "Voice Active · Kalpana"
        }
      />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* Editorial Page Header */}
        <div className="flex flex-col justify-between gap-4 border-b border-[#E2E4E0] pb-6 md:flex-row md:items-end">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#747A78]">
              Clarivox · Structured First-Round AI Voice Screening
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#171918] sm:text-[28px]">
              Create a live AI voice interview
            </h1>
            <p className="mt-1.5 max-w-2xl text-[14px] text-[#5E6462]">
              Conduct natural, time-bounded first-round technical screens and review assessments
              backed by server-verified verbatim quotes—never automatic hiring decisions.
            </p>
          </div>

          {metrics && (
            <div className="grid grid-cols-2 gap-4 rounded-[4px] border border-[#E2E4E0] bg-white px-4 py-2.5 font-mono text-[11px]">
              <div>
                <div className="text-[#747A78]">INTERVIEWS COMPLETED</div>
                <div className="mt-0.5 text-sm font-semibold text-[#171918]">
                  {metrics.interviews.completed}
                </div>
              </div>
              <div className="border-l border-[#E2E4E0] pl-4">
                <div className="text-[#747A78]">VOICE &amp; VIDEO</div>
                <div className="mt-0.5 text-sm font-semibold text-[#166534]">
                  {metrics.cell.simli_avatar_enabled ? `HD Video · ${metrics.cell.tts_voice}` : metrics.cell.tts_voice}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Main Setup Form + Live First-Question Preview */}
        <form onSubmit={handleCreate} className="mt-8 grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            {/* Block 1: Role & Candidate */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#EFEFED] pb-3">
                <h2 className="text-[14px] font-semibold text-[#171918]">1. Role & Persona</h2>
                <span className="font-mono text-[11px] text-[#747A78]">REQUIRED</span>
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Role title
                  </label>
                  <input
                    required
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    placeholder="e.g. Senior Backend Engineer"
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[14px] text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Technical scope & focus areas
                  </label>
                  <textarea
                    rows={2}
                    value={roleContext}
                    onChange={(e) => setRoleContext(e.target.value)}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13px] text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Candidate name (optional — used only to greet the candidate)
                  </label>
                  <input
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-3 py-2 text-[13px] text-[#171918] focus:border-[#254EDB] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Questioning Mode Toggle + Optional Candidate Resume Upload/Paste */}
              <div className="mt-5 border-t border-[#EFEFED] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-semibold text-[#171918]">
                      Question Source Strategy
                    </p>
                    <p className="text-[11.5px] text-[#747A78]">
                      Standardized role rubric or personalized deep-dives from the candidate&apos;s resume.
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
                      Role + Rubric Only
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
                              Targeted Questions Ananya Will Probe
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

            {/* Block 2: Criteria & Weights */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#EFEFED] pb-3">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#171918]">
                    2. Fixed Evaluation Rubric
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[#747A78]">
                    Evaluator scores only these criteria with verbatim quotes; accents and style are ignored.
                  </p>
                </div>
                <span
                  className={`rounded-[3px] px-2 py-0.5 font-mono text-[11px] font-medium ${
                    totalWeight === 100
                      ? "bg-[#ECFDF5] text-[#166534]"
                      : "bg-[#FFFBEB] text-[#92400E]"
                  }`}
                >
                  Total {totalWeight}%
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {rubric.map((crit, idx) => (
                  <div
                    key={crit.id}
                    className="rounded-[4px] border border-[#E6E8E4] bg-[#FAF9F7] p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-3">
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

            {/* Block 3: Session, Voice & Regional Settings */}
            <section className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
              <div className="flex items-center justify-between border-b border-[#EFEFED] pb-3">
                <h2 className="text-[14px] font-semibold text-[#171918]">
                  3. Time Budget, Female Voice & Region
                </h2>
                <span className="flex items-center gap-1 font-mono text-[11px] text-[#747A78]">
                  <Globe className="h-3 w-3" /> DATA PINNING
                </span>
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Duration (min)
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
                    Questions
                  </label>
                  <select
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Number(e.target.value))}
                    className="mt-1 w-full rounded-[4px] border border-[#D8DBD6] bg-[#FCFBF9] px-2.5 py-2 font-mono text-[13px]"
                  >
                    {[3, 4, 5, 6, 8].map((q) => (
                      <option key={q} value={q}>
                        {q} questions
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

                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-medium text-[#5E6462]">
                    Interviewer persona name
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

          {/* Right Column: Live First-Question Preview & Link Output */}
          <aside className="space-y-4 lg:col-span-4">
            <div className="sticky top-20 space-y-4">
              <div className="rounded-[4px] border border-[#E2E4E0] bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#747A78]">
                    Opening Question Preview
                  </span>
                  <Sparkles className="h-3.5 w-3.5 text-[#254EDB]" />
                </div>
                <p className="mt-3 border-l-2 border-[#254EDB] pl-3 text-[13.5px] leading-relaxed text-[#171918]">
                  &ldquo;{firstQuestionPreview}&rdquo;
                </p>
                <div className="mt-4 flex flex-wrap gap-1.5 font-mono text-[10px] text-[#5E6462]">
                  <span className="rounded-[3px] bg-[#F2F3F0] px-2 py-0.5">
                    AI Disclosure Included
                  </span>
                  <span className="rounded-[3px] bg-[#F2F3F0] px-2 py-0.5">
                    Max 2 Probes / Q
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
                  className="mt-5 w-full rounded-[4px] bg-[#254EDB] px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#1C3FB8] disabled:opacity-50"
                >
                  {submitting ? "Generating tokenized link…" : "Generate Interview Link"}
                </button>
              </div>

              {createdResult && (
                <div className="rounded-[4px] border border-[#254EDB]/40 bg-white p-5">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#166534]">
                    Interview Link Ready
                  </p>
                  <div className="mt-2.5 flex items-center gap-2 rounded-[4px] border border-[#E2E4E0] bg-[#F7F7F5] px-2.5 py-2 font-mono text-[12px] text-[#171918]">
                    <span className="truncate flex-1">{createdResult.candidate_path}</span>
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
                      Open Candidate Room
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

        {/* Recent Interviews Table */}
        <section className="mt-10 rounded-[4px] border border-[#E2E4E0] bg-white">
          <div className="flex items-center justify-between border-b border-[#EFEFED] px-5 py-3.5">
            <h2 className="text-[14px] font-semibold text-[#171918]">
              Recent Interviews ({interviews.length})
            </h2>
            <span className="font-mono text-[11px] text-[#747A78]">
              CLICK REVIEW FOR EVIDENCE & AUDIT LOG
            </span>
          </div>

          {interviews.length === 0 ? (
            <div className="px-5 py-10 text-center text-[13px] text-[#747A78]">
              No interviews created yet. Generate your first link above to begin.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-[#EFEFED] bg-[#FAF9F7] font-mono text-[11px] uppercase text-[#747A78]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Candidate & Role</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">AI Advisory</th>
                    <th className="px-4 py-2.5 font-medium">Human Decision</th>
                    <th className="px-4 py-2.5 font-medium">Quality</th>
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
                            className={`rounded-[3px] px-2 py-0.5 uppercase font-semibold ${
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
  );
}
