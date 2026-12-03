"""SmartCampus AI — AI understanding service.

Performs document content extraction (first 3 PDF pages initially, expanding
when needed), classification, subject detection, filename generation, and event
understanding. Never touches the database (ADR-0004).
"""

from __future__ import annotations

import base64
import binascii
import time

from fastapi import FastAPI, HTTPException

from app.analyzer import (
    AiProviderAdapter,
    AiProviderError,
    GeminiAiProviderAdapter,
    UnconfiguredAiProviderAdapter,
    analyze_document_with_adapter,
)
from app.config import get_settings
from app.extractors import ExtractionError
from app.schemas import AnalyzeDocumentRequest, AnalyzeDocumentResponse, HealthPayload

SERVICE_NAME = "ai-service"
VERSION = "0.1.0"

app = FastAPI(
    title="SmartCampus AI Service",
    version=VERSION,
    description="AI understanding for SmartCampus AI.",
)

_started_at = time.monotonic()


def get_ai_adapter() -> AiProviderAdapter:
    """Build the configured AI provider adapter from validated settings."""

    settings = get_settings()
    if settings.ai_provider == "gemini" and settings.ai_api_key:
        return GeminiAiProviderAdapter(
            api_key=settings.ai_api_key,
            model=settings.ai_model or "gemini-2.5-flash",
        )
    return UnconfiguredAiProviderAdapter()


@app.get("/health", response_model=HealthPayload, tags=["ops"])
async def health() -> HealthPayload:
    """Return the service health payload."""

    get_settings()
    uptime = int(time.monotonic() - _started_at)
    return HealthPayload(
        status="ok",
        service=SERVICE_NAME,
        version=VERSION,
        uptime_seconds=uptime,
    )


@app.post("/analyze", response_model=AnalyzeDocumentResponse, tags=["analyze"])
async def analyze_document(request: AnalyzeDocumentRequest) -> AnalyzeDocumentResponse:
    """Extract text from a quarantined document and run AI understanding."""

    try:
        raw_bytes = base64.b64decode(request.content_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 document payload") from exc

    adapter = get_ai_adapter()
    try:
        return await analyze_document_with_adapter(request, raw_bytes, adapter)
    except ExtractionError as exc:
        raise HTTPException(
            status_code=422,
            detail={"reason": exc.reason, "message": exc.message},
        ) from exc
    except AiProviderError as exc:
        raise HTTPException(
            status_code=503,
            detail={"reason": "ai_unavailable", "message": str(exc)},
        ) from exc
