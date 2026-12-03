"""SmartCampus AI — AI understanding service.

This service performs the AI responsibilities listed in AGENTS.md §6:
extraction, classification, subject detection, and event understanding.

Phase 1B scope: the service exists, validates its configuration, and exposes a
health probe. No AI provider is called yet — the analysis endpoints are added
with the ingestion pipeline (Phase 4).
"""

from __future__ import annotations

import time

from fastapi import FastAPI

from app.config import get_settings
from app.schemas import HealthPayload

SERVICE_NAME = "ai-service"
VERSION = "0.1.0"

app = FastAPI(
    title="SmartCampus AI Service",
    version=VERSION,
    description="AI understanding for SmartCampus AI (Phase 1B scaffold).",
)

_started_at = time.monotonic()


@app.get("/health", response_model=HealthPayload, tags=["ops"])
async def health() -> HealthPayload:
    """Return the service health payload."""

    # Touch the settings so an invalid configuration fails this probe loudly,
    # instead of surfacing later as a confusing runtime error.
    get_settings()

    uptime = int(time.monotonic() - _started_at)
    return HealthPayload(
        status="ok",
        service=SERVICE_NAME,
        version=VERSION,
        uptime_seconds=uptime,
    )
