"""Request and response schemas for the AI service.

The source of truth for shared API contracts is ``packages/contracts``
(TypeScript). These models mirror that contract until a schema-generation step
is added — see ``docs/adr/0009-service-contracts.md``.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

HealthStatus = Literal["ok", "degraded"]
UploadKind = Literal[
    "pdf",
    "image",
    "word_document",
    "spreadsheet",
    "presentation",
    "text",
    "unknown",
]


class HealthPayload(BaseModel):
    """Liveness payload, matching ``HealthPayload`` in ``packages/contracts``."""

    status: HealthStatus
    service: str
    version: str
    uptime_seconds: int


class SubjectCatalogItem(BaseModel):
    """A subject in the caller's authorized academic catalog."""

    id: str
    code: str
    name: str


class AcademicContext(BaseModel):
    """Registered user's academic context used to guide classification."""

    college_name: str | None = None
    branch_name: str | None = None
    semester_name: str | None = None
    subjects: list[SubjectCatalogItem] = Field(default_factory=list)


class RuntimeProviderConfig(BaseModel):
    """Runtime AI provider configuration resolved by the backend Admin AI Router."""

    provider_type: str
    api_key: str = ""
    base_url: str | None = None
    organization_id: str | None = None
    model_id: str


class AnalyzeDocumentRequest(BaseModel):
    """Payload sent by ``apps/api`` to analyze a quarantined upload."""

    filename: str
    kind: UploadKind
    mime_type: str
    content_base64: str
    context: AcademicContext = Field(default_factory=AcademicContext)
    initial_pdf_pages: int = Field(default=3, ge=1, le=10)
    expanded_pdf_pages: int = Field(default=10, ge=1, le=25)
    runtime_provider: RuntimeProviderConfig | None = None


class DetectedEvent(BaseModel):
    """An academic event or deadline detected inside the document."""

    title: str
    event_type: str = "academic"
    starts_at: str | None = None
    ends_at: str | None = None
    location: str | None = None


class AnalyzeDocumentResponse(BaseModel):
    """Structured AI understanding returned to the backend acceptance gate."""

    is_academic_relevant: bool
    classification: str
    subject_id: str | None = None
    subject_resolved: bool = False
    module_name: str | None = None
    generated_filename: str
    confidence: float = Field(ge=0.0, le=1.0)
    summary: str
    events: list[DetectedEvent] = Field(default_factory=list)
    pages_analyzed: int = Field(default=0, ge=0)
    total_pages: int | None = None
    extracted_text_preview: str = ""
    model: str
    prompt_version: str
    raw_output: dict[str, Any] = Field(default_factory=dict)
