"""Optional API-key guard for recruiter and hiring-manager endpoints.

When RECRUITER_API_KEY is unset (default for public demo deployments), requests
pass through cleanly. When set in production, recruiter/review endpoints require
a matching `X-Recruiter-Key` header or `Authorization: Bearer <key>` verified in
constant time. Candidate interview links remain gated by their 144-bit token.
"""
from __future__ import annotations

import hmac
from fastapi import Header, HTTPException

from app.config import get_settings


def require_recruiter_auth(
    x_recruiter_key: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> None:
    expected = (get_settings().recruiter_api_key or "").strip()
    if not expected:
        return

    provided = (x_recruiter_key or "").strip()
    if not provided and authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail="Recruiter authentication required (provide X-Recruiter-Key).",
        )
