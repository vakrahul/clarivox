"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  AudioLines,
  Captions,
  CheckCircle2,
  Hand,
  Info,
  MessageSquareText,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  MoreVertical,
  PhoneOff,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  Workflow,
  X,
} from "lucide-react";
import {
  api,
  formatTimestamp,
  WS_BASE,
  type CandidateBootstrap,
  type RubricCriterion,
  type TranscriptTurnDTO,
} from "@/lib/api";
import { PcmMicCapture } from "@/lib/audio/pcm-capture";
import { StreamingPcmPlayer } from "@/lib/audio/pcm-player";
import {
  SimliAvatarStage,
  type SimliAvatarHandle,
} from "@/components/candidate/SimliAvatarStage";
import {
  OrchestratorPanel,
  type AgentNodeTraceItem,
  type ContextMemoryState,
} from "@/components/candidate/OrchestratorPanel";
import { WaveformCanvas } from "@/components/candidate/WaveformCanvas";
import { PrismBackdrop } from "@/components/PrismBackdrop";

type ScreenPhase = "loading" | "error" | "precheck" | "live" | "ended";
type AgentState = "listening" | "thinking" | "speaking" | "evaluating";
type DrawerMode = "none" | "transcript" | "participants" | "orchestrator";

function SignalBars({ connected }: { connected: boolean }) {
  return (
    <div className="flex items-end gap-[2.5px] h-3.5" aria-label={connected ? "Strong connection" : "Reconnecting"}>
      {[5, 8, 11, 14].map((h, i) => (
        <span
          key={i}
          className={`w-[2.5px] rounded-[1px] ${
            connected
              ? "bg-[#22C55E]"
              : i < 2
              ? "bg-amber-400 animate-pulse"
              : "bg-white/20"
          }`}
          style={{ height: `${h}px` }}
        />
      ))}
    </div>
  );
}

function CandidateRoomContent() {
  const params = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const token = params.token;
  // Operator/demo mode (?debug=1) unlocks live 7-Node LangGraph Agent Brain & operator telemetry
  const debugMode = searchParams.get("debug") === "1";
  const avatarParam = searchParams.get("avatar");
  const preferredAvatar: "anam" | "simli" | null =
    avatarParam === "anam" || avatarParam === "simli" ? avatarParam : null;

  const [screen, setScreen] = useState<ScreenPhase>("loading");
  const [showSplash, setShowSplash] = useState(true);
  const [splashFading, setSplashFading] = useState(false);
  const [loadError, setLoadError] = useState<string>("");
  const [bootstrap, setBootstrap] = useState<CandidateBootstrap | null>(null);
  const [activeToken, setActiveToken] = useState<string>(token);
  const [forceNewCandidate, setForceNewCandidate] = useState(false);
  const activeTokenRef = useRef<string>(token);
  activeTokenRef.current = activeToken;

  // Pre-join lobby state
  const [candidateName, setCandidateName] = useState("");
  const [ackAI, setAckAI] = useState(false);
  const [ackRecording, setAckRecording] = useState(false);
  const [micTesting, setMicTesting] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Live Google Meet x Studio video call state
  const [agentState, setAgentState] = useState<AgentState>("thinking");
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [screenSharing, setScreenSharing] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("none");
  const [showDetailsPopover, setShowDetailsPopover] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  const [durationSec, setDurationSec] = useState(600);
  const [remainingSec, setRemainingSec] = useState(600);
  const [currentQuestionText, setCurrentQuestionText] = useState("");
  const [candidateCaption, setCandidateCaption] = useState("");
  const [turns, setTurns] = useState<TranscriptTurnDTO[]>([]);
  const [resumedBanner, setResumedBanner] = useState(false);
  const [interruptionsCount, setInterruptionsCount] = useState(0);
  const [reconnectsCount, setReconnectsCount] = useState(0);
  const [lastTurnMs, setLastTurnMs] = useState<number | null>(null);
  const [waveLevel, setWaveLevel] = useState(0);
  const [candidateSpeaking, setCandidateSpeaking] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [typedReply, setTypedReply] = useState("");
  const [completedInterviewId, setCompletedInterviewId] = useState<string | null>(null);
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const drawerModeRef = useRef<DrawerMode>("none");
  drawerModeRef.current = drawerMode;

  // 7-Node LangGraph Orchestrator state
  const [nodeTrace, setNodeTrace] = useState<AgentNodeTraceItem[]>([]);
  const [orchestratorDirective, setOrchestratorDirective] = useState("");
  const [rubric, setRubric] = useState<RubricCriterion[]>([]);
  const [rubricCoverage, setRubricCoverage] = useState<Record<string, number>>({});
  const [contextMemory, setContextMemory] = useState<ContextMemoryState | null>(null);
  const [analystStrengths, setAnalystStrengths] = useState<string[]>([]);
  const [missingAngle, setMissingAngle] = useState("");

  // Refs
  const precheckMicRef = useRef<PcmMicCapture | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const precheckVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveSelfVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const micRef = useRef<PcmMicCapture | null>(null);
  const playerRef = useRef<StreamingPcmPlayer | null>(null);
  const simliRef = useRef<SimliAvatarHandle | null>(null);
  const agentStateRef = useRef<AgentState>("thinking");
  const isMutedRef = useRef(false);
  const bargeFramesRef = useRef(0);
  const lastBargeAtRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const intentionalCloseRef = useRef(false);
  const bootstrapIdRef = useRef<string | null>(null);
  const avatarSettledRef = useRef(false);
  const speakingStartedAtRef = useRef(0);
  const bootedLoadRef = useRef(false);

  agentStateRef.current = agentState;
  isMutedRef.current = isMuted;
  bootstrapIdRef.current = bootstrap?.id ?? null;

  const bindCameraStream = useCallback(() => {
    const stream = camStreamRef.current;
    if (precheckVideoRef.current) {
      precheckVideoRef.current.srcObject = cameraEnabled ? stream : null;
    }
    if (liveSelfVideoRef.current) {
      liveSelfVideoRef.current.srcObject = cameraEnabled ? stream : null;
    }
  }, [cameraEnabled]);

  const startCamera = useCallback(async () => {
    try {
      if (!camStreamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
          audio: false,
        });
        camStreamRef.current = stream;
      }
      camStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = true;
      });
      setCameraEnabled(true);
      setCameraReady(true);
      bindCameraStream();
    } catch {
      setCameraReady(false);
      setCameraEnabled(false);
    }
  }, [bindCameraStream]);

  const stopCamera = useCallback(() => {
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  const toggleCamera = useCallback(async () => {
    if (cameraEnabled && camStreamRef.current) {
      camStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });
      setCameraEnabled(false);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "camera_state", enabled: false }));
      }
    } else if (camStreamRef.current) {
      camStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = true;
      });
      setCameraEnabled(true);
      bindCameraStream();
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "camera_state", enabled: true }));
      }
    } else {
      await startCamera();
    }
  }, [cameraEnabled, bindCameraStream, startCamera]);

  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    setScreenSharing(false);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "screen_share_state", active: false }));
    }
  }, []);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      stopScreenShare();
      return;
    }
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        return;
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      screenStreamRef.current = stream;
      const [track] = stream.getVideoTracks();
      if (track) {
        track.onended = () => {
          stopScreenShare();
        };
      }
      setScreenSharing(true);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "screen_share_state", active: true }));
      }
    } catch {
      // Candidate cancelled browser screen picker
    }
  }, [screenSharing, stopScreenShare]);

  useEffect(() => {
    if (screenSharing && screenVideoRef.current && screenStreamRef.current) {
      screenVideoRef.current.srcObject = screenStreamRef.current;
    }
  }, [screenSharing]);

  useEffect(() => {
    bindCameraStream();
  }, [screen, cameraEnabled, cameraReady, screenSharing, bindCameraStream]);

  const handleSimliReadyChange = useCallback((active: boolean) => {
    playerRef.current?.setMuted(active);
  }, []);

  const handleAvatarSettled = useCallback(() => {
    avatarSettledRef.current = true;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "avatar_ready" }));
    }
  }, []);

  const triggerBargeIn = useCallback(() => {
    const now = Date.now();
    if (now - lastBargeAtRef.current < 450) return;
    lastBargeAtRef.current = now;
    playerRef.current?.clear();
    simliRef.current?.clearBuffer();
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "interrupt" }));
    }
    setAgentState("listening");
  }, []);

  const stopLiveResources = useCallback(() => {
    intentionalCloseRef.current = true;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    micRef.current?.stop();
    micRef.current = null;
    playerRef.current?.dispose();
    playerRef.current = null;
    stopScreenShare();
    stopCamera();
  }, [stopCamera, stopScreenShare]);

  useEffect(() => {
    return () => {
      stopLiveResources();
    };
  }, [stopLiveResources]);

  const connectWebSocket = useCallback((overrideToken?: string) => {
    if (intentionalCloseRef.current) return;
    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    const wsToken = overrideToken || activeTokenRef.current || token;
    const url = debugMode
      ? `${WS_BASE}/ws/interview/${wsToken}?debug=1`
      : `${WS_BASE}/ws/interview/${wsToken}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttemptsRef.current = 0;
      setWsStatus("connected");
      if (avatarSettledRef.current) {
        ws.send(JSON.stringify({ type: "avatar_ready" }));
      }
    };

    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        const level = StreamingPcmPlayer.computePcmLevel(event.data);
        setWaveLevel(level);
        const sentToSimli = simliRef.current?.sendPcm16(event.data) ?? false;
        if (!sentToSimli) {
          playerRef.current?.setMuted(false);
          playerRef.current?.enqueuePcm16(event.data);
        }
        return;
      }

      if (typeof event.data !== "string") return;
      try {
        const msg = JSON.parse(event.data);
        switch (msg.type) {
          case "session_state": {
            setDurationSec(msg.duration_sec ?? 600);
            setRemainingSec(msg.remaining_sec ?? 600);
            setReconnectsCount(msg.reconnects_count ?? 0);
            setInterruptionsCount(msg.interruptions_count ?? 0);
            if (Array.isArray(msg.rubric)) setRubric(msg.rubric);
            if (msg.rubric_coverage) setRubricCoverage(msg.rubric_coverage);
            if (msg.context_memory) setContextMemory(msg.context_memory);
            if (msg.orchestrator_directive) setOrchestratorDirective(msg.orchestrator_directive);
            if (Array.isArray(msg.node_trace)) setNodeTrace(msg.node_trace);
            if (msg.last_question) setCurrentQuestionText(msg.last_question);
            if (Array.isArray(msg.turns)) {
              setTurns(msg.turns);
              const lastCand = [...msg.turns]
                .reverse()
                .find((t: TranscriptTurnDTO) => t.speaker === "candidate");
              if (lastCand) setCandidateCaption(lastCand.text);
            }
            if (msg.resumed) {
              setResumedBanner(true);
              setTimeout(() => setResumedBanner(false), 6000);
            }
            setAgentState(msg.state || "listening");
            break;
          }
          case "agent_node_trace": {
            if (Array.isArray(msg.nodes)) setNodeTrace(msg.nodes);
            if (msg.rubric_coverage) setRubricCoverage(msg.rubric_coverage);
            if (msg.context_memory) setContextMemory(msg.context_memory);
            if (msg.directive) setOrchestratorDirective(msg.directive);
            if (Array.isArray(msg.strengths)) setAnalystStrengths(msg.strengths);
            if (typeof msg.missing_angle === "string") setMissingAngle(msg.missing_angle);
            break;
          }
          case "agent_state": {
            if (msg.state === "speaking") {
              speakingStartedAtRef.current = Date.now();
            }
            setAgentState(msg.state);
            if (msg.state !== "speaking") setWaveLevel(0.06);
            break;
          }
          case "assistant_caption": {
            if (msg.turn) {
              setCurrentQuestionText(msg.turn.text);
              setTurns((prev) => [...prev, msg.turn]);
              if (drawerModeRef.current !== "transcript") {
                setUnreadMessages((u) => u + 1);
              }
            }
            if (typeof msg.remaining_sec === "number") setRemainingSec(msg.remaining_sec);
            setCandidateCaption("");
            break;
          }
          case "partial_caption": {
            if (msg.text) setCandidateCaption(msg.text);
            break;
          }
          case "candidate_final": {
            if (msg.turn) {
              setCandidateCaption(msg.turn.text);
              setTurns((prev) => [...prev, msg.turn]);
            }
            break;
          }
          case "tts_end": {
            simliRef.current?.endTurnAudio();
            break;
          }
          case "clear_audio": {
            playerRef.current?.clear();
            simliRef.current?.clearBuffer();
            setWaveLevel(0.06);
            break;
          }
          case "barge_in_ack": {
            if (typeof msg.interruptions_count === "number") {
              setInterruptionsCount(msg.interruptions_count);
            }
            break;
          }
          case "turn_metrics": {
            if (typeof msg.stt_final_to_tts_first_byte_ms === "number") {
              setLastTurnMs(Math.round(msg.stt_final_to_tts_first_byte_ms));
            }
            break;
          }
          case "interview_ended": {
            setCompletedInterviewId(msg.interview_id || bootstrapIdRef.current);
            stopLiveResources();
            setScreen("ended");
            break;
          }
          default:
            break;
        }
      } catch {
        // ignore malformed
      }
    };

    ws.onclose = () => {
      if (intentionalCloseRef.current) return;
      setWsStatus("reconnecting");
      const attempt = reconnectAttemptsRef.current++;
      const delayMs = Math.min(5000, 900 * Math.pow(1.6, attempt));
      reconnectTimerRef.current = setTimeout(() => {
        connectWebSocket();
      }, delayMs);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [token, debugMode, stopLiveResources]);

  const startLiveMic = useCallback(async () => {
    if (micRef.current) return;
    const mic = new PcmMicCapture();
    await mic.start({
      onPcmFrame: (pcmBuffer, rms) => {
        if (isMutedRef.current) {
          setCandidateSpeaking(false);
          return;
        }
        setCandidateSpeaking(rms > 0.022);
        if (agentStateRef.current === "listening") {
          setWaveLevel(Math.min(1, rms * 4.8));
        }
        // Client-side VAD barge-in with 1.1s startup grace window so room clicks never clip Q1
        if (
          agentStateRef.current === "speaking" &&
          Date.now() - speakingStartedAtRef.current > 1100
        ) {
          if (rms > 0.045) {
            bargeFramesRef.current += 1;
            if (bargeFramesRef.current >= 5) {
              bargeFramesRef.current = 0;
              triggerBargeIn();
            }
          } else {
            bargeFramesRef.current = Math.max(0, bargeFramesRef.current - 1);
          }
        } else {
          bargeFramesRef.current = 0;
        }

        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(pcmBuffer);
        }
      },
    });
    micRef.current = mic;
  }, [triggerBargeIn]);

  const handleUnlockAudio = useCallback(async () => {
    if (!playerRef.current) {
      playerRef.current = new StreamingPcmPlayer();
    }
    playerRef.current.ensureContext();
    setNeedsAudioUnlock(false);
    try {
      await startLiveMic();
    } catch {
      // ignore if already running or mic denied
    }
    startCamera();
  }, [startLiveMic, startCamera]);

  // 2-second full-screen editorial white "Round 1 Interview" intro splash on first entry
  useEffect(() => {
    const fadeTimer = setTimeout(() => setSplashFading(true), 1750);
    const hideTimer = setTimeout(() => setShowSplash(false), 2050);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, []);

  useEffect(() => {
    if (bootedLoadRef.current) return;
    bootedLoadRef.current = true;
    let active = true;
    async function load() {
      try {
        const storageKey = `clarivox_attempt_${token}`;
        let savedAttemptToken: string | null = null;
        try {
          savedAttemptToken = window.localStorage.getItem(storageKey);
        } catch {
          savedAttemptToken = null;
        }

        // Case 1: Same browser already started/completed an attempt on this link -> resume or lock cleanly
        if (savedAttemptToken) {
          try {
            const existing = await api.getCandidateBootstrap(savedAttemptToken);
            if (!active) return;
            activeTokenRef.current = existing.token;
            setActiveToken(existing.token);
            setBootstrap(existing);
            setCandidateName(existing.candidate_name || "");
            setDurationSec(existing.duration_minutes * 60);
            setRemainingSec(Math.max(0, existing.duration_minutes * 60 - existing.elapsed_seconds));
            if (existing.consent_given) {
              setAckAI(true);
              setAckRecording(true);
            }
            if (existing.status === "completed" || existing.status === "evaluating") {
              setShowSplash(false);
              setCompletedInterviewId(existing.id);
              setScreen("ended");
              return;
            }
            if (existing.consent_given && existing.resumable) {
              setShowSplash(false);
              if (!playerRef.current) {
                playerRef.current = new StreamingPcmPlayer();
              }
              setScreen("live");
              setNeedsAudioUnlock(true);
              intentionalCloseRef.current = false;
              startCamera();
              startLiveMic().catch(() => {});
              connectWebSocket(existing.token);
              return;
            }
            setScreen("precheck");
            startCamera();
            return;
          } catch {
            // Stale saved token -> fall through to base invite link
          }
        }

        // Case 2: Fresh visitor opening shared invite link -> load template; if already used, spawn a fresh candidate session on Join
        const data = await api.getCandidateBootstrap(token);
        if (!active) return;
        const alreadyClaimed =
          data.status === "completed" ||
          data.status === "evaluating" ||
          data.status === "in_progress";

        setBootstrap(data);
        setForceNewCandidate(alreadyClaimed);
        setCandidateName(alreadyClaimed ? "" : data.candidate_name || "");
        setDurationSec(data.duration_minutes * 60);
        setRemainingSec(data.duration_minutes * 60);
        setScreen("precheck");
        startCamera();
      } catch (err) {
        if (!active) return;
        setShowSplash(false);
        setLoadError(err instanceof Error ? err.message : "Interview link not found.");
        setScreen("error");
      }
    }
    load();
    return () => {
      active = false;
      precheckMicRef.current?.stop();
    };
  }, [token, startCamera, startLiveMic, connectWebSocket]);

  useEffect(() => {
    if (screen !== "live" || wsStatus !== "connected") return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: "camera_state",
          enabled: cameraEnabled && cameraReady,
          initial: true,
        })
      );
    }
  }, [screen, wsStatus, cameraEnabled, cameraReady]);

  useEffect(() => {
    if (screen !== "live") return;
    const id = setInterval(() => {
      setRemainingSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [screen]);

  // Smooth real-time auto-scroll when Messages drawer is open
  useEffect(() => {
    if (drawerMode === "transcript") {
      setUnreadMessages(0);
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [drawerMode, turns, candidateCaption]);

  useEffect(() => {
    if (screen !== "live") return;
    const id = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
    return () => clearInterval(id);
  }, [screen]);

  const toggleMicTest = async () => {
    setMediaError(null);
    if (micTesting) {
      precheckMicRef.current?.stop();
      precheckMicRef.current = null;
      setMicTesting(false);
      setMicTestLevel(0);
      return;
    }
    try {
      const cap = new PcmMicCapture();
      await cap.start({
        onPcmFrame: () => {},
        onLevel: (rms) => setMicTestLevel(Math.min(1, rms * 5.5)),
      });
      precheckMicRef.current = cap;
      setMicTesting(true);
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : "Microphone access was denied."
      );
    }
  };

  const handleStartInterview = async () => {
    if (!ackAI || !ackRecording) return;
    setStarting(true);
    setMediaError(null);

    try {
      precheckMicRef.current?.stop();
      precheckMicRef.current = null;
      setMicTesting(false);

      const consentRes = await api.recordConsent(token, {
        candidate_name: candidateName.trim() || undefined,
        acknowledged_ai: ackAI,
        acknowledged_recording: ackRecording,
        force_new_candidate: forceNewCandidate,
      });

      const sessionToken = consentRes.active_token || token;
      activeTokenRef.current = sessionToken;
      setActiveToken(sessionToken);
      if (consentRes.interview_id) {
        bootstrapIdRef.current = consentRes.interview_id;
      }
      try {
        window.localStorage.setItem(`clarivox_attempt_${token}`, sessionToken);
      } catch {
        // ignore storage quota errors
      }

      const player = new StreamingPcmPlayer();
      player.ensureContext();
      playerRef.current = player;
      setNeedsAudioUnlock(false);

      try {
        await startLiveMic();
      } catch (err) {
        setMediaError(
          err instanceof Error ? `Microphone unavailable (${err.message}).` : "Microphone unavailable."
        );
      }

      intentionalCloseRef.current = false;
      setScreen("live");
      connectWebSocket(sessionToken);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : "Could not join interview.");
    } finally {
      setStarting(false);
    }
  };

  const handleSendTypedTurn = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = typedReply.trim();
    if (!cleaned || wsRef.current?.readyState !== WebSocket.OPEN) return;
    if (agentState === "speaking") {
      triggerBargeIn();
    }
    wsRef.current.send(JSON.stringify({ type: "text_turn", text: cleaned }));
    setCandidateCaption(cleaned);
    setTypedReply("");
  };

  const handleEndInterview = () => {
    setShowEndConfirm(false);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      setAgentState("evaluating");
      wsRef.current.send(JSON.stringify({ type: "end_interview" }));
    } else {
      stopLiveResources();
      setScreen("ended");
    }
  };

  const splashOverlay = showSplash ? (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-between overflow-hidden bg-white px-6 py-10 text-[#171918] transition-opacity duration-300 ${
        splashFading ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <PrismBackdrop variant="splash" />

      {/* Top brand bar */}
      <div className="animate-splash-rise relative z-10 flex items-center gap-2.5">
        <span className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-[#171918] font-mono text-xs font-semibold text-white">
          CV
        </span>
        <span className="text-[15px] font-semibold tracking-tight text-[#171918]">
          Clarivox
        </span>
        <span className="rounded-[3px] border border-[#E2E4E0] bg-white/90 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#5E6462] backdrop-blur-xs">
          Live Screening
        </span>
      </div>

      {/* Center hero */}
      <div className="animate-splash-rise relative z-10 flex max-w-xl flex-col items-center text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#0D9488]/25 bg-white/90 px-3.5 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[#0F766E] shadow-2xs backdrop-blur-xs">
          <span className="h-1.5 w-1.5 rounded-full bg-[#10B981] animate-pulse" />
          First-Round Technical Screen
        </div>

        <h1 className="mt-5 text-4xl font-semibold tracking-tight text-[#171918] sm:text-5xl">
          Round 1 Interview
        </h1>

        <p className="mt-3 text-[15px] font-medium text-[#334155]">
          {bootstrap
            ? `${bootstrap.role_title} · ${bootstrap.duration_minutes} min with ${bootstrap.interviewer_name} (AI)`
            : "Preparing your structured live conversation…"}
        </p>

        {/* Smooth 2-second emerald-to-cyan progress line */}
        <div className="mt-8 h-[3px] w-56 overflow-hidden rounded-full bg-white/75 shadow-2xs">
          <div className="animate-splash-fill h-full w-full rounded-full bg-gradient-to-r from-[#10B981] via-[#14B8A6] to-[#0EA5E9]" />
        </div>
      </div>

      {/* Bottom cue */}
      <p className="animate-splash-rise relative z-10 rounded-full bg-white/80 px-3.5 py-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.14em] text-[#1E293B] backdrop-blur-sm">
        Audio &amp; Privacy Check Next · Human-Reviewed Evaluation
      </p>
    </div>
  ) : null;

  // --- LOADING / ERROR ---
  if (screen === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F7F5] text-[#171918]">
        {splashOverlay}
        {!showSplash && (
          <p className="font-mono text-xs uppercase tracking-widest text-[#747A78]">
            Preparing interview room…
          </p>
        )}
      </div>
    );
  }

  if (screen === "error" || !bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0E1014] px-4 text-white">
        <div className="max-w-md rounded-[14px] border border-white/10 bg-[#161920] p-6">
          <p className="font-mono text-[11px] uppercase tracking-wider text-red-400">
            Session Unavailable
          </p>
          <h1 className="mt-2 text-lg font-semibold">Interview link not found</h1>
          <p className="mt-2 text-sm text-[#CBD5E1]">
            {loadError || "Please request an active interview link from your recruiter."}
          </p>
        </div>
      </div>
    );
  }

  // --- SCREEN 1: PRE-JOIN LOBBY (LOCAL CAMERA + MIC CHECK + EXPLICIT AI & PRIVACY CONSENT) ---
  if (screen === "precheck") {
    return (
      <div className="min-h-screen bg-[#0E1014] text-white">
        {splashOverlay}
        <header className="mx-auto flex h-16 max-w-6xl items-center justify-between border-b border-white/[0.08] px-4 sm:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#5B6CFF] text-white shadow-md">
              <AudioLines className="h-4 w-4" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">Clarivox</span>
            <span className="hidden rounded-full border border-white/12 bg-white/5 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#CBD5E1] sm:inline">
              Live Interview
            </span>
          </div>
          <span className="font-mono text-xs text-[#CBD5E1]">
            {bootstrap.duration_minutes} min
          </span>
        </header>

        <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-8 lg:grid-cols-12 lg:items-center lg:py-12">
          {/* Left: Live Local Camera Preview */}
          <div className="lg:col-span-7">
            <div className="relative aspect-video w-full overflow-hidden rounded-[14px] border border-white/12 bg-[#161920] shadow-2xl">
              <video
                ref={precheckVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full scale-x-[-1] object-cover transition-opacity duration-200 ${
                  cameraEnabled && cameraReady ? "opacity-100" : "opacity-0"
                }`}
              />
              {(!cameraEnabled || !cameraReady) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-[#CBD5E1]">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full border border-white/15 bg-white/5 text-2xl font-semibold text-white">
                    {(candidateName || "C").slice(0, 1).toUpperCase()}
                  </div>
                  <p className="mt-3 text-sm">
                    {cameraEnabled ? "Camera preview optional" : "Camera is off"}
                  </p>
                </div>
              )}

              <div className="absolute left-3.5 top-3.5 rounded-[8px] bg-black/65 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
                {candidateName || "Candidate"} · Local preview (not recorded)
              </div>

              <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={toggleMicTest}
                  className={`flex h-11 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors backdrop-blur-md ${
                    micTesting
                      ? "bg-[#5B6CFF] text-white"
                      : "border border-white/20 bg-black/65 text-white hover:bg-black/80"
                  }`}
                >
                  <Mic className="h-4 w-4" />
                  {micTesting ? "Mic Live — Speak to Test" : "Test Microphone"}
                </button>

                <button
                  type="button"
                  onClick={toggleCamera}
                  className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors backdrop-blur-md ${
                    cameraEnabled && cameraReady
                      ? "border border-white/20 bg-black/65 text-white hover:bg-black/80"
                      : "bg-[#EA4335] text-white hover:bg-[#D33426]"
                  }`}
                  title={cameraEnabled ? "Turn camera off" : "Turn camera on"}
                >
                  {cameraEnabled && cameraReady ? (
                    <Video className="h-5 w-5" />
                  ) : (
                    <VideoOff className="h-5 w-5" />
                  )}
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-3 rounded-[10px] border border-white/10 bg-[#161920] px-4 py-2.5">
              <span className="font-mono text-[11px] uppercase tracking-wider text-[#CBD5E1]">
                Mic Level
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full bg-[#22C55E] transition-all duration-75"
                  style={{ width: `${Math.round(micTestLevel * 100)}%` }}
                />
              </div>
              <span className="font-mono text-[11px] text-[#CBD5E1]">
                {micTesting ? "Audio detected" : "Not recording"}
              </span>
            </div>
          </div>

          {/* Right: Consent Card */}
          <div className="lg:col-span-5">
            {bootstrap.resumable && (
              <div className="mb-4 flex items-start gap-2.5 rounded-[12px] border border-[#5B6CFF]/45 bg-[#1C2238] p-3.5 text-xs text-indigo-100">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-[#818CF8]" />
                <div>
                  <p className="font-semibold">Your previous progress is saved</p>
                  <p className="mt-0.5 text-indigo-200/85">
                    Rejoin to pick up right where your conversation left off.
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-[14px] border border-white/10 bg-[#161920] p-6">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#818CF8]">
                Ready to join
              </p>
              <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
                {bootstrap.role_title}
              </h1>
              <p className="mt-1 text-xs text-[#CBD5E1]">
                Interviewer: <strong className="text-white">{bootstrap.interviewer_name} (AI)</strong>{" "}
                · {bootstrap.duration_minutes} minutes
              </p>

              <div className="mt-4 space-y-2 rounded-[10px] border border-white/10 bg-[#101319] p-3.5 text-xs leading-relaxed text-[#E2E8F0]">
                <div className="flex items-center gap-1.5 font-semibold text-white">
                  <ShieldCheck className="h-4 w-4 text-[#818CF8]" />
                  AI Disclosure &amp; Recording Policy
                </div>
                <p>
                  • You will speak with <strong className="text-white">{bootstrap.interviewer_name} (AI)</strong>,
                  an AI interviewer — not a human recruiter. Interrupt naturally by speaking anytime.
                </p>
                <p>
                  • <strong className="text-white">Audio only is transcribed</strong> starting after you click Join.{" "}
                  <strong className="text-white">Your camera and screen share stay local in your browser and are NOT recorded or stored.</strong>
                </p>
                <p className="text-[#CBD5E1]">
                  • No automated hiring decision is made. A human hiring manager reviews the verified transcript.
                </p>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#E2E8F0]">Your full name</label>
                  <input
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="Enter your name"
                    className="mt-1 w-full rounded-[8px] border border-white/15 bg-[#0E1014] px-3 py-2 text-sm text-white placeholder:text-white/40 focus:border-[#5B6CFF] focus:outline-none"
                  />
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#E2E8F0]">
                  <input
                    type="checkbox"
                    checked={ackAI}
                    onChange={(e) => setAckAI(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#5B6CFF]"
                  />
                  <span>
                    I understand I am speaking with an <strong>AI interviewer</strong> and a human
                    makes the final hiring decision.
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#E2E8F0]">
                  <input
                    type="checkbox"
                    checked={ackRecording}
                    onChange={(e) => setAckRecording(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-[#5B6CFF]"
                  />
                  <span>
                    I consent to my microphone audio being transcribed for this{" "}
                    {bootstrap.duration_minutes}-minute interview (camera is not recorded).
                  </span>
                </label>

                {mediaError && (
                  <p className="rounded-[8px] border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                    {mediaError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={!ackAI || !ackRecording || starting}
                  onClick={handleStartInterview}
                  className="mt-2 w-full rounded-full bg-[#5B6CFF] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#5B6CFF]/20 transition-colors hover:bg-[#495BEE] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {starting
                    ? "Connecting interview…"
                    : bootstrap.resumable
                    ? "Rejoin Saved Interview"
                    : "Consent & Join Interview"}
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // --- SCREEN 3: CLEAN END SCREEN (NO SCORES SHOWN) ---
  if (screen === "ended") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0E1014] px-4 text-white">
        <div className="max-w-lg rounded-[14px] border border-white/10 bg-[#161920] p-8 shadow-2xl">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-[#CBD5E1]">
            Interview Complete
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            Thank you for speaking with {bootstrap.interviewer_name} (AI)
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#CBD5E1]">
            Your interview transcript has been saved securely for human review. Our hiring team will
            review the conversation and reach out directly with next steps.
          </p>
          <div className="mt-6 border-t border-white/10 pt-4 text-xs text-[#94A3B8]">
            You may safely close this tab. This interview session is now closed and cannot be
            restarted.
            {debugMode && completedInterviewId && (
              <div className="mt-3 flex items-center gap-4 font-mono text-xs">
                <a
                  href={`/review/${completedInterviewId}`}
                  className="text-[#818CF8] underline underline-offset-2 hover:text-white"
                >
                  Open Hiring Manager Review →
                </a>
                <a
                  href="/"
                  className="text-[#CBD5E1] underline underline-offset-2 hover:text-white"
                >
                  Recruiter Setup
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- SCREEN 2: GOOGLE MEET × GEMINI STUDIO 2-COLUMN LIVE INTERVIEW ROOM ---
  const timerUrgent = remainingSec <= 60;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#0E1014] text-white">
      {/* TOP BAR — matches reference mockup */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#111318] px-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#5B6CFF] text-white">
              <AudioLines className="h-4 w-4" />
            </span>
            <span className="text-[14.5px] font-semibold tracking-tight text-white">
              Clarivox
            </span>
          </div>

          <span className="hidden h-4 w-px bg-white/15 sm:inline-block" />

          <div className="hidden min-w-0 items-center gap-1.5 truncate text-[13px] text-[#CBD5E1] sm:flex">
            <span className="font-medium text-[#E2E8F0]">{bootstrap.role_title}</span>
            <span className="text-white/40">·</span>
            <span className="font-mono text-[12px] text-[#E2E8F0]">
              {turns.length <= 1 ? "Introduction" : "Live Conversation"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Timer pill (09:31 / 15:00 remaining) */}
          <div
            className={`flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs ${
              timerUrgent
                ? "border-red-500/50 bg-red-500/15 text-red-200"
                : "border-white/12 bg-[#1A1D25] text-white"
            }`}
            title="Time remaining / total duration"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                timerUrgent ? "bg-red-500 animate-ping" : "bg-[#EF4444] animate-pulse"
              }`}
            />
            <span className="font-semibold">{formatTimestamp(remainingSec)}</span>
            <span className="text-white/45">/</span>
            <span className="text-[#CBD5E1]">{formatTimestamp(durationSec)}</span>
            <span className="hidden text-[10px] text-[#9AA4B2] xl:inline">left</span>
          </div>

          <SignalBars connected={wsStatus === "connected"} />

          <span
            className={`hidden rounded-full border px-3 py-1 text-xs font-medium md:inline-block ${
              wsStatus === "connected"
                ? "border-white/12 bg-[#1A1D25] text-[#E2E8F0]"
                : "border-amber-500/40 bg-amber-500/15 text-amber-200"
            }`}
          >
            {wsStatus === "connected" ? "Live Interview" : "Reconnecting…"}
          </span>

          {debugMode && (
            <button
              type="button"
              onClick={() =>
                setDrawerMode((m) => (m === "orchestrator" ? "none" : "orchestrator"))
              }
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                drawerMode === "orchestrator"
                  ? "border-[#5B6CFF] bg-[#5B6CFF]/25 text-white"
                  : "border-white/12 bg-[#1A1D25] text-[#CBD5E1] hover:text-white"
              }`}
              title="Toggle 7-Node LangGraph Agent Brain (debug)"
            >
              <Workflow className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Recovery / Reconnect / Autoplay Unlock Banners */}
      {wsStatus === "reconnecting" && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/15 px-4 py-1.5 text-center font-mono text-xs text-amber-100">
          Reconnecting — your progress is saved automatically.
        </div>
      )}
      {needsAudioUnlock && wsStatus === "connected" && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-[#5B6CFF]/40 bg-[#1B223C] px-4 py-2 text-xs text-indigo-100">
          <span>Session resumed seamlessly — click to re-enable live audio &amp; mic.</span>
          <button
            type="button"
            onClick={handleUnlockAudio}
            className="rounded-full bg-[#5B6CFF] px-3.5 py-1 font-semibold text-white hover:bg-[#495BEE]"
          >
            Resume Audio
          </button>
        </div>
      )}
      {resumedBanner && !needsAudioUnlock && wsStatus === "connected" && (
        <div className="shrink-0 border-b border-[#5B6CFF]/35 bg-[#5B6CFF]/20 px-4 py-1.5 text-center font-mono text-xs text-indigo-100">
          Reconnected seamlessly — your progress was saved.
        </div>
      )}

      {/* CENTERED GOOGLE MEET VIDEO STAGE (supports live Screen Share without dropping Avatar WebRTC) */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center gap-4 overflow-hidden px-4 py-4 sm:px-8 sm:py-5">
        {/* Centered Meet-proportioned Video Stage Container */}
        <div
          className={`relative flex h-full min-h-0 w-full flex-1 items-center justify-center gap-4 ${
            screenSharing ? "max-w-[1360px] flex-col lg:flex-row" : "max-w-[1140px]"
          }`}
        >
          {/* Shared Screen Presentation Stage (visible only while presenting) */}
          {screenSharing && (
            <div className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[14px] border border-[#5B6CFF]/45 bg-[#0A0C10] shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#141824] px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 font-medium text-[#E2E8F0]">
                  <MonitorUp className="h-3.5 w-3.5 text-[#818CF8]" />
                  <span>You are presenting your screen</span>
                </div>
                <button
                  type="button"
                  onClick={stopScreenShare}
                  className="rounded-full bg-[#EA4335] px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#D33426]"
                >
                  Stop presenting
                </button>
              </div>
              <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full object-contain"
                />
              </div>
            </div>
          )}

          {/* Avatar + Self-View Container (keeps SimliAvatarStage mounted cleanly across layout switches!) */}
          <div
            className={
              screenSharing
                ? "flex w-full shrink-0 flex-row gap-3 lg:h-full lg:w-72 lg:flex-col lg:justify-center"
                : "relative flex h-full min-h-0 w-full items-center justify-center"
            }
          >
            <div
              className={`relative aspect-video overflow-hidden rounded-[14px] ${
                screenSharing ? "w-1/2 lg:w-full" : "max-h-full w-full max-w-full"
              }`}
            >
              <SimliAvatarStage
                ref={simliRef}
                token={activeToken}
                interviewerName={bootstrap.interviewer_name}
                agentState={agentState}
                audioLevel={waveLevel}
                preferredProvider={preferredAvatar}
                onSimliReadyChange={handleSimliReadyChange}
                onAvatarSettled={handleAvatarSettled}
              />

              {/* Bottom-Center Subtitle Overlay */}
              {showCaptions && !screenSharing && (
                <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-10 flex justify-center sm:px-44">
                  <div className="w-full max-w-xl rounded-[10px] border border-white/12 bg-[#141720]/90 px-4 py-2.5 shadow-2xl backdrop-blur-md">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0 rounded-[4px] bg-[#5B6CFF] px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                        {bootstrap.interviewer_name} (AI)
                      </span>
                      <p className="text-[13px] leading-relaxed text-[#F1F5F9] sm:text-[13.5px]">
                        {currentQuestionText || `Connecting with ${bootstrap.interviewer_name}…`}
                      </p>
                    </div>

                    {candidateCaption && (
                      <div className="mt-1.5 flex items-start gap-2.5 border-t border-white/10 pt-1.5">
                        <span className="mt-0.5 shrink-0 rounded-[4px] bg-[#15803D] px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                          You
                        </span>
                        <p className="text-[12.5px] leading-snug text-[#CBD5E1]">
                          {candidateCaption}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Candidate Self-View Tile */}
            <div
              className={`aspect-video overflow-hidden rounded-[12px] border bg-[#161920] shadow-2xl transition-all ${
                screenSharing
                  ? "relative w-1/2 lg:w-full"
                  : "absolute bottom-3 right-3 z-20 w-40 sm:w-52 md:w-56"
              } ${
                candidateSpeaking && !isMuted
                  ? "border-emerald-400/80 ring-2 ring-emerald-400/40"
                  : "border-white/20"
              }`}
            >
              <video
                ref={liveSelfVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full scale-x-[-1] object-cover transition-opacity duration-200 ${
                  cameraEnabled && cameraReady ? "opacity-100" : "opacity-0"
                }`}
              />
              {(!cameraEnabled || !cameraReady) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#191D26] px-2 text-center text-[#CBD5E1]">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-400/35 bg-amber-500/15 text-sm font-semibold text-amber-200">
                    {(candidateName || "Y").slice(0, 1).toUpperCase()}
                  </div>
                  <p className="mt-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-wide text-amber-300">
                    Turn camera on
                  </p>
                  <p className="mt-0.5 text-[9.5px] leading-tight text-[#9AA4B2]">
                    Keep phone away &amp; sit back
                  </p>
                </div>
              )}

              <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1.5 rounded-[6px] bg-[#0E1014]/75 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                {isMuted ? (
                  <MicOff className="h-3 w-3 text-red-400" />
                ) : (
                  <Mic
                    className={`h-3 w-3 ${
                      candidateSpeaking ? "text-emerald-400" : "text-emerald-400/80"
                    }`}
                  />
                )}
                <span>{candidateName || "You"} (You)</span>
              </div>
            </div>

            {/* Compact Live Caption Strip while Screen Sharing */}
            {showCaptions && screenSharing && currentQuestionText && (
              <div className="hidden rounded-[10px] border border-white/12 bg-[#141720]/95 p-3 text-[12px] leading-relaxed text-[#E2E8F0] lg:block">
                <span className="inline-block rounded-[4px] bg-[#5B6CFF] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white">
                  {bootstrap.interviewer_name} (AI)
                </span>
                <p className="mt-1.5 line-clamp-4">{currentQuestionText}</p>
              </div>
            )}
          </div>
        </div>

        {/* Optional Slide-Out Right Drawer (Transcript or ?debug=1 Agent Brain ONLY when opened) */}
        {drawerMode !== "none" && (
          <aside className="flex w-full max-w-[350px] shrink-0 flex-col overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#161920]">
            {drawerMode === "orchestrator" && debugMode && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#818CF8]">
                    7-Node LangGraph Brain
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerMode("none")}
                    className="rounded p-1 text-[#CBD5E1] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="dark-scroll min-h-0 flex-1 overflow-y-auto">
                  <OrchestratorPanel
                    nodes={nodeTrace}
                    directive={orchestratorDirective}
                    rubric={rubric}
                    rubricCoverage={rubricCoverage}
                    contextMemory={contextMemory}
                    strengths={analystStrengths}
                    missingAngle={missingAngle}
                    agentState={agentState}
                  />
                </div>
              </div>
            )}

            {drawerMode === "participants" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <span className="text-xs font-semibold text-white">
                    People (2)
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerMode("none")}
                    className="rounded p-1 text-[#CBD5E1] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 space-y-2.5 p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#9AA4B2]">
                    In this interview
                  </p>

                  {/* Participant 1: Ananya (AI) */}
                  <div className="flex items-center justify-between rounded-[10px] border border-white/10 bg-[#1B2030] p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#5B6CFF] text-sm font-semibold text-white">
                        {bootstrap.interviewer_name.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-white">
                            {bootstrap.interviewer_name} (AI)
                          </span>
                          <span className="rounded bg-[#5B6CFF]/30 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-[#A5B4FC]">
                            AI Host
                          </span>
                        </div>
                        <p className="text-[11px] text-[#9AA4B2]">AI Technical Interviewer</p>
                      </div>
                    </div>
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        agentState === "speaking"
                          ? "bg-[#5B6CFF] animate-pulse"
                          : "bg-emerald-400"
                      }`}
                      title={agentState}
                    />
                  </div>

                  {/* Participant 2: Candidate (You) */}
                  <div className="flex items-center justify-between rounded-[10px] border border-white/10 bg-white/[0.04] p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#242834] text-sm font-semibold text-white">
                        {(candidateName || "Y").slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-white">
                          {candidateName || "You"} (You)
                        </p>
                        <p className="text-[11px] text-[#9AA4B2]">Candidate</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[#CBD5E1]">
                      {isMuted ? (
                        <MicOff className="h-4 w-4 text-red-400" />
                      ) : (
                        <Mic
                          className={`h-4 w-4 ${
                            candidateSpeaking ? "text-emerald-400" : "text-[#CBD5E1]"
                          }`}
                        />
                      )}
                      {cameraEnabled && cameraReady ? (
                        <Video className="h-4 w-4 text-[#CBD5E1]" />
                      ) : (
                        <VideoOff className="h-4 w-4 text-red-400" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="border-t border-white/10 px-4 py-3 text-[11px] leading-relaxed text-[#9AA4B2]">
                  Audio is transcribed for structured evaluation. Your camera preview stays local
                  and is never recorded.
                </div>
              </div>
            )}

            {drawerMode === "transcript" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <div>
                    <span className="text-xs font-semibold text-white">
                      In-Call Messages
                    </span>
                    <span className="ml-2 font-mono text-[10px] text-[#9AA4B2]">
                      Real-time · {turns.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrawerMode("none")}
                    className="rounded p-1 text-[#CBD5E1] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="dark-scroll flex-1 space-y-2.5 overflow-y-auto p-3.5">
                  {turns.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#9AA4B2]">
                      Live conversation messages appear here in real time…
                    </p>
                  ) : (
                    turns.map((t) => (
                      <div
                        key={t.id}
                        className={`rounded-[10px] border p-2.5 text-xs ${
                          t.speaker === "candidate"
                            ? "border-white/12 bg-white/[0.06]"
                            : "border-[#5B6CFF]/30 bg-[#1B2136]"
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono text-[10px] text-[#9AA4B2]">
                          <span className="font-semibold uppercase text-white">
                            {t.speaker === "candidate"
                              ? `${candidateName || "You"} (You)`
                              : `${bootstrap.interviewer_name} (AI)`}
                          </span>
                          <span>{formatTimestamp(t.timestamp_sec)}</span>
                        </div>
                        <p className="mt-1 leading-relaxed text-[#F1F5F9]">{t.text}</p>
                      </div>
                    ))
                  )}

                  {candidateCaption &&
                    turns[turns.length - 1]?.text !== candidateCaption && (
                      <div className="rounded-[10px] border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs">
                        <div className="font-mono text-[10px] font-semibold uppercase text-emerald-300">
                          You · live
                        </div>
                        <p className="mt-1 leading-relaxed text-[#E2E8F0]">{candidateCaption}</p>
                      </div>
                    )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Always-available real-time message input for candidates */}
                <form
                  onSubmit={handleSendTypedTurn}
                  className="flex gap-2 border-t border-white/10 bg-[#12151C] p-3"
                >
                  <input
                    value={typedReply}
                    onChange={(e) => setTypedReply(e.target.value)}
                    placeholder="Send a message to Ananya…"
                    className="flex-1 rounded-full border border-white/15 bg-[#0E1014] px-3.5 py-2 text-xs text-white placeholder:text-white/40 focus:border-[#5B6CFF] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!typedReply.trim()}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#5B6CFF] text-white transition-colors hover:bg-[#495BEE] disabled:opacity-40"
                    title="Send message"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* BOTTOM GOOGLE MEET CONTROL DOCK */}
      <footer className="relative flex h-[68px] shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#111318] px-4 sm:px-6">
        {/* Left: Details + Captions + Enlarged Live Audio Waveform */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setShowDetailsPopover((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1] transition-colors hover:text-white"
          >
            <Info className="h-4 w-4" />
            <span className="hidden sm:inline">Details</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCaptions((c) => !c)}
            className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
              showCaptions ? "text-white" : "text-[#8E98A8] hover:text-white"
            }`}
          >
            <Captions className="h-4 w-4" />
            <span className="hidden sm:inline">Captions</span>
          </button>

          <div className="hidden items-center gap-2 border-l border-white/12 pl-4 md:flex">
            <div className="w-36">
              <WaveformCanvas level={waveLevel} mode={agentState} />
            </div>
            {debugMode && (
              <span className="font-mono text-[11px] text-[#9AA4B2]">
                {lastTurnMs !== null ? `${lastTurnMs}ms · ` : ""}
                {interruptionsCount} barge-ins · {reconnectsCount} reconnects
              </span>
            )}
          </div>
        </div>

        {/* Center: Authentic Circular Google Meet Controls */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              isMuted
                ? "bg-[#EA4335] text-white hover:bg-[#D33426]"
                : "bg-[#242834] text-white hover:bg-[#313747]"
            }`}
            title={isMuted ? "Unmute microphone" : "Mute microphone"}
          >
            {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={toggleCamera}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              cameraEnabled && cameraReady
                ? "bg-[#242834] text-white hover:bg-[#313747]"
                : "bg-[#EA4335] text-white hover:bg-[#D33426]"
            }`}
            title={cameraEnabled ? "Turn camera off" : "Turn camera on"}
          >
            {cameraEnabled && cameraReady ? (
              <Video className="h-5 w-5" />
            ) : (
              <VideoOff className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleScreenShare}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              screenSharing
                ? "bg-[#5B6CFF] text-white ring-2 ring-[#5B6CFF]/40 hover:bg-[#495BEE]"
                : "bg-[#242834] text-white hover:bg-[#313747]"
            }`}
            title={screenSharing ? "Stop presenting screen" : "Share screen"}
          >
            {screenSharing ? (
              <MonitorOff className="h-5 w-5" />
            ) : (
              <MonitorUp className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowCaptions((c) => !c)}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              showCaptions
                ? "bg-[#5B6CFF]/25 text-[#93A4FF] ring-1 ring-[#5B6CFF]/50"
                : "bg-[#242834] text-white hover:bg-[#313747]"
            }`}
            title="Toggle captions"
          >
            <Captions className="h-5 w-5" />
          </button>

          {debugMode && (
            <button
              type="button"
              onClick={() => setShowMoreMenu((v) => !v)}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#242834] text-white transition-colors hover:bg-[#313747]"
              title="Operator options (debug)"
            >
              <MoreVertical className="h-5 w-5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowEndConfirm(true)}
            className="flex h-11 w-16 items-center justify-center rounded-full bg-[#EA4335] text-white shadow-lg shadow-red-600/25 transition-colors hover:bg-[#D33426]"
            title="Leave interview"
          >
            <PhoneOff className="h-5 w-5" />
          </button>
        </div>

        {/* Right: Interactive Google Meet People (2) + Real-Time Messages Icons */}
        <div className="flex items-center gap-2 text-[#CBD5E1]">
          <button
            type="button"
            onClick={() =>
              setDrawerMode((m) => (m === "participants" ? "none" : "participants"))
            }
            className={`relative flex items-center rounded-lg p-2 transition-colors ${
              drawerMode === "participants"
                ? "bg-[#5B6CFF]/25 text-[#93A4FF]"
                : "hover:bg-white/8 hover:text-white"
            }`}
            title="Show people (2)"
          >
            <Users className="h-4.5 w-4.5" />
            <span className="-ml-1 -mt-3 rounded-full bg-[#242834] px-1.5 py-0.2 font-mono text-[10px] font-semibold text-white">
              2
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setDrawerMode((m) => (m === "transcript" ? "none" : "transcript"))
            }
            className={`relative rounded-lg p-2 transition-colors ${
              drawerMode === "transcript"
                ? "bg-[#5B6CFF]/25 text-[#93A4FF]"
                : "hover:bg-white/8 hover:text-white"
            }`}
            title="In-call messages & real-time transcript"
          >
            <MessageSquareText className="h-4.5 w-4.5" />
            {unreadMessages > 0 && drawerMode !== "transcript" && (
              <span className="absolute right-1 top-1 flex h-2.5 w-2.5 rounded-full bg-[#5B6CFF] ring-2 ring-[#111318]" />
            )}
          </button>
        </div>

        {/* Details Info Popover */}
        {showDetailsPopover && (
          <div className="absolute bottom-[78px] left-5 z-40 w-80 rounded-[12px] border border-white/12 bg-[#161920] p-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Interview Details</span>
              <button
                type="button"
                onClick={() => setShowDetailsPopover(false)}
                className="text-[#9AA4B2] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2.5 space-y-1.5 text-[#CBD5E1]">
              <p>
                <strong className="text-white">Role:</strong> {bootstrap.role_title}
              </p>
              <p>
                <strong className="text-white">Interviewer:</strong> {bootstrap.interviewer_name} (AI)
              </p>
              <p>
                <strong className="text-white">Privacy:</strong> Audio only is transcribed. Camera
                and screen share stay local in your browser and are never recorded. Final hiring
                decisions are human-made.
              </p>
            </div>
          </div>
        )}

        {/* Debug Overflow Menu (?debug=1 only) */}
        {debugMode && showMoreMenu && (
          <div className="absolute bottom-[78px] left-1/2 z-40 w-60 -translate-x-1/2 rounded-[12px] border border-white/12 bg-[#161920] p-2 text-xs shadow-2xl">
            <button
              type="button"
              onClick={() => {
                setDrawerMode("orchestrator");
                setShowMoreMenu(false);
              }}
              className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-white hover:bg-white/8"
            >
              <Workflow className="h-4 w-4 text-[#818CF8]" />
              Open 7-Node Agent Brain
            </button>
            <button
              type="button"
              onClick={() => {
                triggerBargeIn();
                setShowMoreMenu(false);
              }}
              className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-white hover:bg-white/8"
            >
              <Hand className="h-4 w-4 text-[#818CF8]" />
              Trigger Manual Barge-In
            </button>
            <div className="mt-1 border-t border-white/10 px-3 py-2 font-mono text-[10px] text-[#9AA4B2]">
              {bootstrap.region_code} · Gnani {bootstrap.voice_name}
            </div>
          </div>
        )}
      </footer>

      {/* End Call Confirmation Modal */}
      {showEndConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[14px] border border-white/12 bg-[#161920] p-6 text-white shadow-2xl">
            <div className="flex items-center gap-2 text-red-400">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-base font-semibold">End interview now?</h2>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1]">
              Leaving submits your responses for human review. If you only need to refresh, your
              progress is saved automatically.
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowEndConfirm(false)}
                className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-white hover:bg-white/10"
              >
                Stay in call
              </button>
              <button
                type="button"
                onClick={handleEndInterview}
                className="rounded-full bg-[#EA4335] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D33426]"
              >
                End &amp; Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CandidateRoomPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F7F5] text-[#171918]">
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#254EDB]">
            Clarivox · Round 1 Interview
          </p>
        </div>
      }
    >
      <CandidateRoomContent />
    </Suspense>
  );
}
