"use client";

import { useEffect, useRef } from "react";

interface WaveformCanvasProps {
  level: number; // 0..1
  mode: "speaking" | "listening" | "thinking" | "evaluating";
}

export function WaveformCanvas({ level, mode }: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelRef = useRef(level);
  const modeRef = useRef(mode);

  levelRef.current = level;
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const bars = 36;
    const heights = new Float32Array(bars).fill(0.08);
    let rafId = 0;
    let phase = 0;

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      phase += 0.08;
      const lvl = levelRef.current;
      const m = modeRef.current;

      const color =
        m === "speaking"
          ? "#60A5FA"
          : m === "listening"
          ? "#34D399"
          : "#94A3B8";

      const gap = 4;
      const barWidth = Math.max(2, (w - gap * (bars - 1)) / bars);

      for (let i = 0; i < bars; i++) {
        const centerDist = Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2);
        const envelope = Math.max(0.15, 1 - centerDist * 0.85);
        let target = 0.08;

        if (m === "thinking" || m === "evaluating") {
          target = 0.14 + 0.12 * Math.sin(phase + i * 0.35) * envelope;
        } else {
          const wave = 0.55 + 0.45 * Math.sin(phase * 1.6 + i * 0.55);
          target = Math.max(0.08, Math.min(0.96, (0.08 + lvl * 1.45 * wave) * envelope));
        }

        heights[i] += (target - heights[i]) * 0.24;
        const barH = Math.max(3, heights[i] * (h - 6));
        const x = i * (barWidth + gap);
        const y = (h - barH) / 2;

        ctx.fillStyle = color;
        ctx.fillRect(x, y, barWidth, barH);
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={340}
      height={44}
      className="h-11 w-full max-w-[340px]"
      aria-hidden="true"
    />
  );
}
