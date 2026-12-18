"""Fairness-safe resume text extraction & technical probe-hook analyzer.

Supports PDF (.pdf via pypdf), Word (.docx via stdlib XML extraction), and
plain text/Markdown (.txt, .md). Redacts direct contact PII (emails, phones)
before passing resume context to the LangGraph Interviewer Agent so questions
focus strictly on technical projects, architecture claims, and stack depth.
"""
from __future__ import annotations

import io
import logging
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from pydantic import BaseModel, Field
from pypdf import PdfReader

from app.llm.gateway import get_llm_gateway

logger = logging.getLogger(__name__)

MAX_RESUME_CHARS = 8000

EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PHONE_RE = re.compile(r"(?:\+?\d[\d\s\-()]{8,16}\d)")


class ResumeProfileOutput(BaseModel):
    summary: str = Field(
        min_length=15,
        max_length=450,
        description="Concise 2-sentence engineering summary of the candidate's technical background (no personal/demographic details).",
    )
    skills: list[str] = Field(
        default_factory=list,
        max_length=12,
        description="Core technical languages, frameworks, infrastructure, and AI tools found on the resume.",
    )
    key_projects: list[str] = Field(
        default_factory=list,
        max_length=4,
        description="Top 2-4 concrete projects or production systems the candidate claims to have built.",
    )
    probe_hooks: list[str] = Field(
        default_factory=list,
        max_length=4,
        description="2-4 sharp technical interview questions grounded directly in claims on this resume.",
    )


def redact_contact_pii(raw_text: str) -> str:
    text = EMAIL_RE.sub("[redacted-email]", raw_text or "")
    text = PHONE_RE.sub("[redacted-phone]", text)
    # Normalize excessive whitespace while keeping paragraph breaks
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:MAX_RESUME_CHARS]


def extract_text_from_upload(filename: str, content: bytes) -> str:
    lower = (filename or "").lower()
    if lower.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(content))
        pages = [page.extract_text() or "" for page in reader.pages[:10]]
        return "\n\n".join(p.strip() for p in pages if p.strip())

    if lower.endswith(".docx"):
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        paragraphs: list[str] = []
        for p in root.iter():
            if p.tag.endswith("}p"):
                chunks = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                if chunks:
                    paragraphs.append("".join(chunks))
        return "\n".join(paragraphs)

    # Plain text / markdown fallback
    return content.decode("utf-8", errors="ignore")


def _heuristic_profile(redacted_text: str) -> dict[str, Any]:
    known_skills = [
        "Python", "TypeScript", "JavaScript", "React", "Next.js", "FastAPI", "Node.js",
        "PostgreSQL", "Redis", "Kafka", "Docker", "Kubernetes", "AWS", "GCP",
        "LangGraph", "LangChain", "PyTorch", "WebRTC", "WebSockets", "GraphQL",
        "Go", "Rust", "Java", "MongoDB", "SQL", "STT", "TTS", "LLM", "RAG",
    ]
    lower = redacted_text.lower()
    skills = [s for s in known_skills if re.search(rf"\b{re.escape(s.lower())}\b", lower)][:10]

    lines = [ln.strip("•-* \t") for ln in redacted_text.splitlines() if len(ln.strip()) > 24]
    projects = lines[:3]
    summary = (
        f"Candidate resume highlights experience with {', '.join(skills[:5]) or 'software engineering'}."
    )
    probes = [
        f"Walk me through the architecture and biggest scaling bottleneck in your project: '{projects[0][:90]}'."
        if projects
        else "Walk me through the most complex production system listed on your resume and the trade-offs you made."
    ]
    return {
        "summary": summary,
        "skills": skills,
        "key_projects": projects,
        "probe_hooks": probes,
    }


async def analyze_resume(
    raw_text: str,
    role_title: str = "Software Engineer",
    use_llm: bool = True,
) -> dict[str, Any]:
    redacted = redact_contact_pii(raw_text)
    if len(redacted) < 20:
        raise ValueError("Resume content is too short to analyze (minimum 20 characters).")

    profile = _heuristic_profile(redacted)

    if use_llm:
        try:
            gateway = get_llm_gateway()
            res = await gateway.generate_structured(
                tier="fast",
                system_prompt=(
                    "You are a fair, bias-free technical recruiting analyst extracting ONLY verifiable "
                    "engineering projects, technologies, and technical probe questions from a candidate resume.\n"
                    "RULES:\n"
                    "1. Ignore personal details, school prestige, demographics, age, or gender.\n"
                    "2. Focus strictly on concrete systems built, scale claims, architecture choices, and technical trade-offs.\n"
                    "3. Write concise probe_hooks the AI interviewer can ask directly in voice."
                ),
                user_prompt=(
                    f"Target Role: {role_title}\n\n"
                    f"Redacted Resume Text:\n{redacted[:5000]}"
                ),
                response_model=ResumeProfileOutput,
                temperature=0.15,
                max_tokens=550,
            )
            profile = res.data.model_dump()
        except Exception as exc:
            logger.warning("Resume LLM extraction fell back to heuristic parser: %s", exc)

    return {
        "resume_text": redacted,
        "resume_summary": profile["summary"],
        "skills": profile["skills"],
        "key_projects": profile["key_projects"],
        "probe_hooks": profile["probe_hooks"],
    }
