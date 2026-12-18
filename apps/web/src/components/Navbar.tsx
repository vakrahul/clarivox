"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Layers, SlidersHorizontal } from "lucide-react";

interface NavbarProps {
  activeSessions?: number;
  p95LatencyMs?: number;
  voiceLabel?: string;
}

export function Navbar({ activeSessions, p95LatencyMs, voiceLabel }: NavbarProps) {
  const pathname = usePathname();

  const navItems = [
    { href: "/", label: "Recruiter Setup", icon: SlidersHorizontal },
    { href: "/architecture", label: "Architecture", icon: Layers },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E4E0] bg-[#F7F7F5]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-[3px] bg-[#171918] font-mono text-xs font-semibold text-[#F7F7F5]">
              CV
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-[#171918]">
              Clarivox
            </span>
            <span className="hidden rounded-[3px] border border-[#E2E4E0] bg-white px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#747A78] sm:inline-block">
              AI Voice Screening
            </span>
          </Link>

          <nav className="flex items-center gap-1">
            {navItems.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-[4px] px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                    active
                      ? "bg-[#171918] text-white"
                      : "text-[#5E6462] hover:bg-[#EAECE8] hover:text-[#171918]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="hidden items-center gap-4 font-mono text-[11px] text-[#5E6462] md:flex">
          {voiceLabel && (
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#166534]" />
              {voiceLabel}
            </span>
          )}
          {typeof activeSessions === "number" && activeSessions > 0 && (
            <span className="flex items-center gap-1 border-l border-[#E2E4E0] pl-4">
              <Activity className="h-3 w-3 text-[#254EDB]" />
              {activeSessions} in progress
            </span>
          )}
          {typeof p95LatencyMs === "number" && p95LatencyMs > 0 && (
            <span className="border-l border-[#E2E4E0] pl-4">
              p95 {Math.round(p95LatencyMs)}ms
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
