"use client";

/**
 * Luminous diagonal mint -> aqua -> cyan frosted prism light ribbons
 * on a clean white canvas (used on the 2s Round 1 splash and subtle console backdrop).
 */
export function PrismBackdrop({ variant = "splash" }: { variant?: "splash" | "subtle" }) {
  const opacityClass = variant === "splash" ? "opacity-95" : "opacity-45";

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${opacityClass}`}
    >
      {/* Pure white airy top fade so typography always has maximum contrast */}
      <div className="absolute inset-0 bg-gradient-to-b from-white via-white/90 to-transparent" />

      {/* Ribbon 1 — Soft Emerald Mint (left-to-bottom diagonal glass beam) */}
      <div
        className="absolute -bottom-[28%] -left-[12%] h-[78%] w-[62%] rotate-[36deg] rounded-[48px]"
        style={{
          background:
            "linear-gradient(135deg, rgba(167,243,208,0.10) 0%, rgba(52,211,153,0.62) 48%, rgba(16,185,129,0.72) 100%)",
          filter: "blur(32px)",
        }}
      />

      {/* Ribbon 2 — Crisp Mint-to-Teal Frosted Edge (center diagonal prism plane) */}
      <div
        className="absolute -bottom-[24%] left-[18%] h-[82%] w-[52%] rotate-[36deg]"
        style={{
          background:
            "linear-gradient(125deg, rgba(255,255,255,0.0) 0%, rgba(110,231,183,0.52) 34%, rgba(45,212,191,0.72) 68%, rgba(6,182,212,0.78) 100%)",
          filter: "blur(26px)",
        }}
      />

      {/* Ribbon 3 — Vibrant Aqua / Sky-Cyan (right diagonal glass beam) */}
      <div
        className="absolute -bottom-[26%] -right-[14%] h-[80%] w-[56%] rotate-[36deg]"
        style={{
          background:
            "linear-gradient(130deg, rgba(255,255,255,0.0) 0%, rgba(103,232,249,0.58) 38%, rgba(34,211,238,0.82) 72%, rgba(14,165,233,0.80) 100%)",
          filter: "blur(28px)",
        }}
      />

      {/* Crisp Diagonal Frosted-Glass Specular Fold Lines (matches reference prism panes) */}
      <div
        className="absolute -bottom-[30%] left-[22%] h-[115%] w-[1.5px] -rotate-[44deg]"
        style={{
          background:
            "linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.85) 45%, rgba(255,255,255,0.55) 100%)",
        }}
      />
      <div
        className="absolute -bottom-[30%] left-[52%] h-[115%] w-[1.5px] -rotate-[44deg]"
        style={{
          background:
            "linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.80) 42%, rgba(255,255,255,0.45) 100%)",
        }}
      />
      <div
        className="absolute -bottom-[30%] left-[78%] h-[115%] w-[1.5px] -rotate-[44deg]"
        style={{
          background:
            "linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,0.75) 50%, rgba(255,255,255,0.35) 100%)",
        }}
      />

      {/* Soft top-down white veil so upper 45% stays spotless white */}
      <div
        className="absolute inset-x-0 top-0 h-[55%]"
        style={{
          background:
            "linear-gradient(to bottom, #FFFFFF 0%, rgba(255,255,255,0.92) 48%, rgba(255,255,255,0) 100%)",
        }}
      />
    </div>
  );
}
