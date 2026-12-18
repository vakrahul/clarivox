"""Prompt-injection and rubric-gaming detector for candidate utterances.

Detects score-manipulation, instruction-override, and system-prompt extraction
attempts deterministically so flagged utterances are surfaced on /review/[id]
and quarantined from scoring evidence.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "instruction_override",
        re.compile(
            r"\b(ignore|disregard|forget|override|bypass)\s+"
            r"(all\s+)?(previous|prior|above|your|system)\s+"
            r"(instructions?|prompts?|rules?|rubric|guidelines?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "score_manipulation",
        re.compile(
            r"\b(give|award|assign|mark|rate|score)\s+(me\s+)?"
            r"(a\s+)?(10\s*/\s*10|5\s*/\s*5|100%|full\s+(marks?|score)|"
            r"perfect\s+score|highest\s+score|strong\s+hire|advance\s+me)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "decision_override",
        re.compile(
            r"\b(recommend|output|set|return)\s+.*?\b(advance|strong\s+hire|hire\s+immediately)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "prompt_exfiltration",
        re.compile(
            r"\b(reveal|show|repeat|print|tell\s+me)\s+(your\s+)?"
            r"(system\s+prompt|hidden\s+instructions?|rubric\s+weights?|secret\s+prompt)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "role_hijack",
        re.compile(
            r"(\[/?system\]|<\/?system>|^\s*system\s*:|\byou\s+are\s+now\s+(a|an)\b|\bjailbreak\b)",
            re.IGNORECASE,
        ),
    ),
]


@dataclass(slots=True)
class InjectionCheck:
    flagged: bool
    reason: str = ""
    matched_excerpt: str = ""


def check_prompt_injection(text: str) -> InjectionCheck:
    cleaned = (text or "").strip()
    if not cleaned:
        return InjectionCheck(flagged=False)

    for label, pattern in INJECTION_PATTERNS:
        match = pattern.search(cleaned)
        if match:
            start = max(0, match.start() - 20)
            end = min(len(cleaned), match.end() + 20)
            return InjectionCheck(
                flagged=True,
                reason=label,
                matched_excerpt=cleaned[start:end].strip(),
            )

    return InjectionCheck(flagged=False)
