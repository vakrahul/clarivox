"use client";

import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  AnamEvent,
  createClient as createAnamClient,
  type AgentAudioInputStream,
  type AnamClient,
} from "@anam-ai/js-sdk";
import { LogLevel, SimliClient } from "simli-client";
import { ShieldCheck, Sparkles, Volume2 } from "lucide-react";
import { api } from "@/lib/api";

export interface SimliAvatarHandle {
  sendPcm16: (buffer: ArrayBuffer) => boolean;
  endTurnAudio: () => void;
  clearBuffer: () => void;
  isSimliActive: () => boolean;
}

interface SimliAvatarStageProps {
  token: string;
  interviewerName: string;
  agentState: "speaking" | "listening" | "thinking" | "evaluating";
  audioLevel: number;
  preferredProvider?: "anam" | "simli" | null;
  onSimliReadyChange: (active: boolean) => void;
  onAvatarSettled?: () => void;
}

export const SimliAvatarStage = forwardRef<SimliAvatarHandle, SimliAvatarStageProps>(
  function SimliAvatarStage(
    {
      token,
      interviewerName,
      agentState,
      audioLevel,
      preferredProvider = null,
      onSimliReadyChange,
      onAvatarSettled,
    },
    ref
  ) {
    const reactId = useId().replace(/:/g, "");
    const videoElementId = `avatar-video-${reactId}`;

    const videoRef = useRef<HTMLVideoElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    const anamRef = useRef<AnamClient | null>(null);
    const anamAudioRef = useRef<AgentAudioInputStream | null>(null);
    const simliRef = useRef<SimliClient | null>(null);
    const activeProviderRef = useRef<"anam" | "simli" | null>(null);
    const settledCalledRef = useRef(false);
    const onSettledRef = useRef(onAvatarSettled);
    onSettledRef.current = onAvatarSettled;

    const notifySettled = () => {
      if (!settledCalledRef.current) {
        settledCalledRef.current = true;
        onSettledRef.current?.();
      }
    };

    const [status, setStatus] = useState<"connecting" | "live" | "fallback">("connecting");

    useImperativeHandle(ref, () => ({
      sendPcm16(buffer: ArrayBuffer): boolean {
        if (activeProviderRef.current === "anam" && anamAudioRef.current) {
          try {
            anamAudioRef.current.sendAudioChunk(buffer);
            return true;
          } catch {
            return false;
          }
        }
        if (activeProviderRef.current === "simli" && simliRef.current) {
          try {
            simliRef.current.sendAudioData(new Uint8Array(buffer));
            return true;
          } catch {
            return false;
          }
        }
        return false;
      },
      endTurnAudio(): void {
        if (activeProviderRef.current === "anam" && anamAudioRef.current) {
          try {
            anamAudioRef.current.endSequence();
          } catch {
            // ignore
          }
        }
      },
      clearBuffer(): void {
        if (activeProviderRef.current === "anam" && anamRef.current) {
          try {
            anamRef.current.interruptPersona();
            anamAudioRef.current?.endSequence();
          } catch {
            // ignore
          }
          return;
        }
        if (activeProviderRef.current === "simli" && simliRef.current) {
          try {
            simliRef.current.ClearBuffer();
          } catch {
            // ignore
          }
        }
      },
      isSimliActive(): boolean {
        return activeProviderRef.current !== null;
      },
    }));

    useEffect(() => {
      let cancelled = false;

      async function startAnam(sessionToken: string): Promise<boolean> {
        if (!videoRef.current) return false;
        try {
          const client = createAnamClient(sessionToken, {
            disableInputAudio: true,
          });
          anamRef.current = client;

          client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
            if (cancelled) return;
            if (activeProviderRef.current === "anam") {
              activeProviderRef.current = null;
              anamAudioRef.current = null;
              setStatus("fallback");
              onSimliReadyChange(false);
            }
          });

          await Promise.race([
            client.streamToVideoElement(videoElementId),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Anam stream timeout")), 18000)
            ),
          ]);

          if (cancelled) {
            client.stopStreaming().catch(() => {});
            return false;
          }

          anamAudioRef.current = client.createAgentAudioInputStream({
            encoding: "pcm_s16le",
            sampleRate: 16000,
            channels: 1,
          });
          activeProviderRef.current = "anam";
          setStatus("live");
          onSimliReadyChange(true);
          notifySettled();
          return true;
        } catch {
          if (anamRef.current) {
            anamRef.current.stopStreaming().catch(() => {});
            anamRef.current = null;
          }
          anamAudioRef.current = null;
          return false;
        }
      }

      async function startSimli(
        sessionToken: string,
        iceServers?: RTCIceServer[] | null
      ): Promise<boolean> {
        if (!videoRef.current || !audioRef.current) return false;
        try {
          const client = new SimliClient(
            sessionToken,
            videoRef.current,
            audioRef.current,
            iceServers ?? null,
            LogLevel.ERROR,
            "livekit",
            "websockets"
          );

          client.on("start", () => {
            if (cancelled) return;
            activeProviderRef.current = "simli";
            setStatus("live");
            onSimliReadyChange(true);
            notifySettled();
          });

          client.on("stop", () => {
            if (cancelled) return;
            if (activeProviderRef.current === "simli") {
              activeProviderRef.current = null;
              setStatus("fallback");
              onSimliReadyChange(false);
            }
          });

          client.on("error", () => {
            if (cancelled) return;
            if (activeProviderRef.current === "simli") {
              activeProviderRef.current = null;
              setStatus("fallback");
              onSimliReadyChange(false);
            }
          });

          client.on("startup_error", () => {
            if (cancelled) return;
            if (activeProviderRef.current === "simli") {
              activeProviderRef.current = null;
              setStatus("fallback");
              onSimliReadyChange(false);
            }
          });

          simliRef.current = client;

          await Promise.race([
            client.start(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("Simli timeout")), 18000)
            ),
          ]);
          return !cancelled;
        } catch {
          if (simliRef.current) {
            simliRef.current.stop().catch(() => {});
            simliRef.current = null;
          }
          return false;
        }
      }

      async function bootAvatar() {
        try {
          const session = await api.createAvatarSession(token, preferredProvider);
          if (cancelled) return;

          if (session.enabled && session.session_token) {
            if (session.provider === "anam") {
              const ok = await startAnam(session.session_token);
              if (ok || cancelled) return;
              // Automatic live failover to Simli if Anam WebRTC couldn't start
              if (!preferredProvider) {
                const backup = await api.createAvatarSession(token, "simli");
                if (!cancelled && backup.enabled && backup.session_token && backup.provider === "simli-trinity2") {
                  const ok2 = await startSimli(backup.session_token, backup.ice_servers);
                  if (ok2 || cancelled) return;
                }
              }
            } else if (session.provider === "simli-trinity2") {
              const ok = await startSimli(session.session_token, session.ice_servers);
              if (ok || cancelled) return;
              // Automatic live failover to Anam if Simli WebRTC couldn't start
              if (!preferredProvider) {
                const backup = await api.createAvatarSession(token, "anam");
                if (!cancelled && backup.enabled && backup.session_token && backup.provider === "anam") {
                  const ok2 = await startAnam(backup.session_token);
                  if (ok2 || cancelled) return;
                }
              }
            }
          }

          if (!cancelled) {
            activeProviderRef.current = null;
            setStatus("fallback");
            onSimliReadyChange(false);
            notifySettled();
          }
        } catch {
          if (!cancelled) {
            activeProviderRef.current = null;
            setStatus("fallback");
            onSimliReadyChange(false);
            notifySettled();
          }
        }
      }

      bootAvatar();

      return () => {
        cancelled = true;
        activeProviderRef.current = null;
        onSimliReadyChange(false);
        if (anamRef.current) {
          anamRef.current.stopStreaming().catch(() => {});
          anamRef.current = null;
        }
        anamAudioRef.current = null;
        if (simliRef.current) {
          simliRef.current.stop().catch(() => {});
          simliRef.current = null;
        }
      };
    }, [token, preferredProvider, videoElementId, onSimliReadyChange]);

    const speakingBorder =
      agentState === "speaking"
        ? "ring-2 ring-[#4F63FF] border-[#4F63FF]/80"
        : "border-white/[0.08]";

    const statePillClass =
      agentState === "speaking"
        ? "bg-[#4F63FF] text-white"
        : agentState === "listening"
        ? "bg-[#15803D] text-white"
        : "bg-[#1F2430]/90 text-white";

    return (
      <div
        className={`relative h-full w-full overflow-hidden rounded-[14px] border bg-[#161920] shadow-2xl transition-all duration-200 ${speakingBorder}`}
      >
        {/* Full-bleed 16:9 HD Photorealistic Video (Anam Audio Passthrough OR Simli WebRTC) */}
        <video
          id={videoElementId}
          ref={videoRef}
          autoPlay
          playsInline
          className={`h-full w-full object-cover object-center transition-opacity duration-300 ${
            status === "live" ? "opacity-100" : "opacity-0"
          }`}
        />
        <audio ref={audioRef} autoPlay />

        {/* Calm connecting state */}
        {status === "connecting" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#151820] px-6 text-center text-white">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-white/12 bg-white/5">
              <Sparkles className="h-6 w-6 animate-pulse text-[#7C8CFF]" />
            </div>
            <p className="text-[15px] font-medium tracking-tight">
              Connecting with {interviewerName} (AI)…
            </p>
            <p className="mt-1 text-xs text-[#9AA4B2]">
              Preparing your live interview session
            </p>
          </div>
        )}

        {/* Calm voice-only fallback */}
        {status === "fallback" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#1B202C] to-[#12151C] px-6 text-center text-white">
            <div
              className="flex h-36 w-36 items-center justify-center rounded-full border-2 bg-[#212736] shadow-xl transition-transform duration-100"
              style={{
                transform: `scale(${1 + (agentState === "speaking" ? audioLevel * 0.14 : 0)})`,
                borderColor: agentState === "speaking" ? "#4F63FF" : "rgba(255,255,255,0.16)",
              }}
            >
              <span className="text-5xl font-semibold tracking-tight text-white">
                {interviewerName.slice(0, 1).toUpperCase()}
              </span>
            </div>
            <p className="mt-5 text-lg font-medium">{interviewerName} (AI)</p>
            <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-[#CBD5E1]">
              <Volume2 className="h-3.5 w-3.5" />
              <span>AI Technical Interviewer · Voice Active</span>
            </p>
          </div>
        )}

        {/* Top-left Persistent AI Interviewer Disclosure + Live State Pill */}
        <div className="absolute left-3.5 top-3.5 flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/20 bg-[#0E1014]/82 px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-white backdrop-blur-md">
            <ShieldCheck className="h-3.5 w-3.5 text-[#7C8CFF]" />
            <span>AI Interviewer</span>
          </div>
          <span
            className={`rounded-[6px] px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider backdrop-blur-md ${statePillClass}`}
          >
            {agentState}
          </span>
        </div>

        {/* Bottom-left frosted nameplate */}
        <div className="pointer-events-none absolute bottom-3.5 left-3.5 rounded-[10px] border border-white/12 bg-[#14171F]/84 px-3.5 py-2 text-white shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#818CF8]" />
            <span className="text-[13px] font-semibold leading-tight text-white">
              {interviewerName} (AI)
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#CBD5E1]">
            AI Technical Interviewer
          </p>
        </div>
      </div>
    );
  }
);
