"""Server-side verbatim transcript quote validator.

Every rubric criterion score MUST be backed by a real verbatim quote spoken by
the candidate in the persisted transcript. Fabricated or paraphrased quotes are
rejected so the evaluator regenerates grounded evidence.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


def normalize_for_match(text: str) -> str:
    """Normalize punctuation, quotes, and spacing without altering words."""
    lowered = (text or "").lower()
    lowered = lowered.replace("\u2019", "'").replace("\u2018", "'")
    lowered = lowered.replace("\u201c", '"').replace("\u201d", '"')
    # Replace punctuation with spaces except apostrophes inside contractions
    lowered = re.sub(r"[^a-z0-9'\s]", " ", lowered)
    lowered = re.sub(r"\s+", " ", lowered).strip()
    return lowered


@dataclass(slots=True)
class QuoteValidationResult:
    verified: bool
    matched_turn_id: str | None = None
    matched_timestamp_sec: float | None = None
    canonical_quote: str = ""
    reason: str = ""


def validate_evidence_quote(
    quote: str,
    claimed_turn_id: str | None,
    candidate_turns: list[dict[str, Any]],
) -> QuoteValidationResult:
    """Verify `quote` exists verbatim in a non-quarantined candidate turn."""
    norm_quote = normalize_for_match(quote)
    if not norm_quote or len(norm_quote.split()) < 3:
        return QuoteValidationResult(
            verified=False,
            reason="Quote is empty or too short (minimum 3 words required).",
        )

    eligible = [
        t for t in candidate_turns
        if t.get("speaker") == "candidate" and not t.get("injection_flagged", False)
    ]
    if not eligible:
        return QuoteValidationResult(
            verified=False,
            reason="No eligible candidate utterances exist in transcript.",
        )

    # 1. Prioritize the turn_id explicitly cited by the evaluator
    ordered = sorted(
        eligible,
        key=lambda t: 0 if str(t.get("id")) == str(claimed_turn_id) else 1,
    )

    for turn in ordered:
        raw_text = str(turn.get("text") or "")
        norm_turn = normalize_for_match(raw_text)
        if norm_quote in norm_turn:
            # Extract original-casing slice when directly present, else keep verified quote
            idx = raw_text.lower().find(quote.strip().lower())
            canonical = (
                raw_text[idx : idx + len(quote.strip())]
                if idx != -1
                else quote.strip()
            )
            return QuoteValidationResult(
                verified=True,
                matched_turn_id=str(turn["id"]),
                matched_timestamp_sec=float(turn.get("timestamp_sec", 0.0)),
                canonical_quote=canonical,
                reason="Verified verbatim against persisted candidate transcript.",
            )

    return QuoteValidationResult(
        verified=False,
        reason="Quote not found verbatim in any non-flagged candidate turn.",
    )
