"""Provider-agnostic AI document analysis and adaptive PDF paging (D7 / ADR-0015)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from app.extractors import extract_document
from app.schemas import (
    AcademicContext,
    AnalyzeDocumentRequest,
    AnalyzeDocumentResponse,
    DetectedEvent,
)

PROMPT_VERSION = "v1.0.0"


@dataclass(frozen=True)
class ProviderAnalysisInput:
    """Input passed to an AI provider adapter."""

    filename: str
    mime_type: str
    extracted_text: str
    context: AcademicContext
    image_base64: str | None = None


@dataclass(frozen=True)
class ProviderAnalysisOutput:
    """Structured output returned by an AI provider adapter."""

    is_academic_relevant: bool
    classification: str
    subject_id: str | None
    subject_resolved: bool
    module_name: str | None
    generated_filename: str
    confidence: float
    summary: str
    events: list[DetectedEvent]
    model: str
    raw_output: dict[str, Any]


class AiProviderError(Exception):
    """Raised when the configured AI provider fails or is unavailable."""


class AiProviderAdapter(Protocol):
    """Port for pluggable LLM / multimodal document understanding."""

    async def analyze(self, request: ProviderAnalysisInput) -> ProviderAnalysisOutput: ...


def sanitize_generated_filename(raw: str, original_filename: str) -> str:
    """Normalize an AI-suggested filename while preserving the original extension."""

    ext = ""
    if "." in original_filename:
        ext = "." + original_filename.rsplit(".", 1)[-1].lower()
    stem = raw.rsplit(".", 1)[0] if "." in raw else raw
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
    if not cleaned:
        cleaned = "academic_document"
    return f"{cleaned[:96]}{ext}"


class GeminiAiProviderAdapter:
    """Google Gemini REST adapter for structured document understanding."""

    def __init__(self, api_key: str, model: str = "gemini-2.5-flash") -> None:
        self._api_key = api_key
        self._model = model

    async def analyze(self, request: ProviderAnalysisInput) -> ProviderAnalysisOutput:
        subjects_text = "\n".join(
            f"- id={s.id} code={s.code} name={s.name}" for s in request.context.subjects
        )
        prompt = (
            "You are SmartCampus AI academic document classifier.\n"
            "Return strict JSON with keys: is_academic_relevant (bool), "
            "classification (notes|module|assignment|question_paper|lab_manual|"
            "reference|syllabus|announcement|other), "
            "subject_id (string from catalog or null), subject_resolved (bool), "
            "module_name (string or null), generated_filename (clean filename without path), "
            "confidence (float 0..1), summary (short string), "
            "events (list of {title, event_type, starts_at, ends_at, location}).\n"
            "Never guess a subject_id not in the catalog. "
            "If unclear, set subject_resolved=false and subject_id=null.\n\n"
            f"Context: college={request.context.college_name}, "
            f"branch={request.context.branch_name}, "
            f"semester={request.context.semester_name}\n"
            f"Subject Catalog:\n{subjects_text or '(none)'}\n\n"
            f"Original filename: {request.filename}\n"
            f"Extracted content:\n{request.extracted_text[:12000]}"
        )

        parts: list[dict[str, Any]] = [{"text": prompt}]
        if request.image_base64 is not None:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": request.mime_type,
                        "data": request.image_base64,
                    }
                }
            )

        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self._model}:generateContent"
        )
        try:
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(
                    url,
                    params={"key": self._api_key},
                    json={
                        "contents": [{"parts": parts}],
                        "generationConfig": {"responseMimeType": "application/json"},
                    },
                )
                resp.raise_for_status()
                body = resp.json()
        except Exception as exc:
            raise AiProviderError("Gemini API request failed") from exc

        try:
            text_out = body["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text_out)
        except Exception as exc:
            raise AiProviderError("Gemini API returned invalid JSON output") from exc

        events = [DetectedEvent.model_validate(e) for e in parsed.get("events", [])]
        return ProviderAnalysisOutput(
            is_academic_relevant=bool(parsed.get("is_academic_relevant", False)),
            classification=str(parsed.get("classification", "other")),
            subject_id=parsed.get("subject_id"),
            subject_resolved=bool(parsed.get("subject_resolved", False)),
            module_name=parsed.get("module_name"),
            generated_filename=sanitize_generated_filename(
                str(parsed.get("generated_filename", request.filename)),
                request.filename,
            ),
            confidence=float(parsed.get("confidence", 0.0)),
            summary=str(parsed.get("summary", "")),
            events=events,
            model=self._model,
            raw_output=parsed,
        )


class UnconfiguredAiProviderAdapter:
    """Fail-closed placeholder when no AI provider key is configured."""

    async def analyze(self, request: ProviderAnalysisInput) -> ProviderAnalysisOutput:
        raise AiProviderError("AI provider is not configured (set AI_PROVIDER and AI_API_KEY)")


async def analyze_document_with_adapter(
    request: AnalyzeDocumentRequest,
    raw_bytes: bytes,
    adapter: AiProviderAdapter,
) -> AnalyzeDocumentResponse:
    """Extract content (first 3 PDF pages, expanding if unclear) and run AI analysis."""

    extraction = extract_document(
        raw_bytes,
        kind=request.kind,
        filename=request.filename,
        start_page=0,
        max_pages=request.initial_pdf_pages,
    )

    image_b64 = request.content_base64 if request.kind == "image" else None
    result = await adapter.analyze(
        ProviderAnalysisInput(
            filename=request.filename,
            mime_type=request.mime_type,
            extracted_text=extraction.text,
            context=request.context,
            image_base64=image_b64,
        )
    )
    pages_analyzed = extraction.pages_extracted
    combined_text = extraction.text

    # Adaptive PDF expansion: if pages remain and subject/confidence is unclear, analyze more pages.
    needs_expansion = (
        request.kind == "pdf"
        and extraction.has_more_pages
        and (
            not result.subject_resolved
            or result.confidence < 0.70
            or len(combined_text.strip()) < 150
        )
    )
    if needs_expansion:
        extra_count = max(0, request.expanded_pdf_pages - request.initial_pdf_pages)
        if extra_count > 0:
            more = extract_document(
                raw_bytes,
                kind="pdf",
                filename=request.filename,
                start_page=request.initial_pdf_pages,
                max_pages=extra_count,
            )
            if more.text.strip():
                combined_text = f"{combined_text}\n\n{more.text}".strip()
                pages_analyzed += more.pages_extracted
                result = await adapter.analyze(
                    ProviderAnalysisInput(
                        filename=request.filename,
                        mime_type=request.mime_type,
                        extracted_text=combined_text,
                        context=request.context,
                    )
                )

    return AnalyzeDocumentResponse(
        is_academic_relevant=result.is_academic_relevant,
        classification=result.classification,
        subject_id=result.subject_id,
        subject_resolved=result.subject_resolved,
        module_name=result.module_name,
        generated_filename=result.generated_filename,
        confidence=result.confidence,
        summary=result.summary,
        events=result.events,
        pages_analyzed=pages_analyzed,
        total_pages=extraction.total_pages,
        extracted_text_preview=combined_text[:500],
        model=result.model,
        prompt_version=PROMPT_VERSION,
        raw_output=result.raw_output,
    )
