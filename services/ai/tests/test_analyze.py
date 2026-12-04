"""Tests for document extraction, adaptive 3-page PDF analysis, and /analyze endpoint."""

from __future__ import annotations

import base64
import io
from collections.abc import Generator

import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient
from openpyxl import Workbook
from pptx import Presentation
from pypdf import PdfWriter

from app.analyzer import ProviderAnalysisInput, ProviderAnalysisOutput
from app.extractors import ExtractionResult
from app.main import app, get_ai_adapter
from app.schemas import SubjectCatalogItem


class _FakeAiAdapter:
    def __init__(self, outputs: list[ProviderAnalysisOutput]) -> None:
        self._outputs = outputs
        self.calls: list[ProviderAnalysisInput] = []

    async def analyze(self, request: ProviderAnalysisInput) -> ProviderAnalysisOutput:
        self.calls.append(request)
        idx = min(len(self.calls) - 1, len(self._outputs) - 1)
        return self._outputs[idx]


def _make_blank_pdf_bytes(num_pages: int) -> bytes:
    writer = PdfWriter()
    for _ in range(num_pages):
        writer.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


@pytest.fixture
def client() -> Generator[TestClient]:
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


def test_analyze_pdf_initial_three_pages_and_adaptive_expansion(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    pdf_bytes = _make_blank_pdf_bytes(5)
    fake = _FakeAiAdapter(
        [
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="notes",
                subject_id=None,
                subject_resolved=False,
                module_name="Module 1",
                generated_filename="doc_v1.pdf",
                confidence=0.4,
                summary="Unclear from first 3 pages.",
                events=[],
                model="fake-gemini",
                raw_output={"attempt": 1},
            ),
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="module",
                subject_id="sub-math-1",
                subject_resolved=True,
                module_name="Module 1",
                generated_filename="Mathematics_Module_1.pdf",
                confidence=0.92,
                summary="Mathematics Module 1 lecture notes.",
                events=[],
                model="fake-gemini",
                raw_output={"attempt": 2},
            ),
        ]
    )
    monkeypatch.setattr("app.main.get_ai_adapter", lambda *_args: fake)

    resp = client.post(
        "/analyze",
        json={
            "filename": "scan001.pdf",
            "kind": "pdf",
            "mime_type": "application/pdf",
            "content_base64": base64.b64encode(pdf_bytes).decode("ascii"),
            "context": {
                "college_name": "School of Computing",
                "branch_name": "CSE",
                "semester_name": "Semester 1",
                "subjects": [
                    SubjectCatalogItem(
                        id="sub-math-1", code="MA101", name="Mathematics"
                    ).model_dump()
                ],
            },
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    # Blank pages produce empty text, so adaptive expansion skips empty extra text;
    # initial 3 pages are analyzed and total_pages=5 is reported.
    assert body["pages_analyzed"] == 3
    assert body["total_pages"] == 5
    assert body["generated_filename"] == "doc_v1.pdf"


def test_analyze_docx_and_xlsx_extract_text(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc = DocxDocument()
    doc.add_paragraph("CS101 Data Structures Module 2 Trees and Graphs")
    doc_buf = io.BytesIO()
    doc.save(doc_buf)

    fake = _FakeAiAdapter(
        [
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="notes",
                subject_id="sub-ds",
                subject_resolved=True,
                module_name="Module 2",
                generated_filename="Data_Structures_Module_2.docx",
                confidence=0.95,
                summary="Trees and graphs lecture notes.",
                events=[],
                model="fake-gemini",
                raw_output={},
            )
        ]
    )
    monkeypatch.setattr("app.main.get_ai_adapter", lambda *_args: fake)

    resp = client.post(
        "/analyze",
        json={
            "filename": "untitled.docx",
            "kind": "word_document",
            "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content_base64": base64.b64encode(doc_buf.getvalue()).decode("ascii"),
        },
    )
    assert resp.status_code == 200
    assert "Trees and Graphs" in fake.calls[0].extracted_text
    assert resp.json()["generated_filename"] == "Data_Structures_Module_2.docx"

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.append(["Topic", "Marks"])
    ws.append(["Algorithms", "100"])
    xl_buf = io.BytesIO()
    wb.save(xl_buf)

    resp_xl = client.post(
        "/analyze",
        json={
            "filename": "marks.xlsx",
            "kind": "spreadsheet",
            "mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content_base64": base64.b64encode(xl_buf.getvalue()).decode("ascii"),
        },
    )
    assert resp_xl.status_code == 200
    assert "Algorithms | 100" in fake.calls[1].extracted_text


def test_analyze_pdf_expands_pages_when_initial_confidence_is_low(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fake_extract(
        _data: bytes,
        kind: str,
        filename: str,
        start_page: int = 0,
        max_pages: int = 3,
    ) -> ExtractionResult:
        assert kind == "pdf"
        assert filename == "notes.pdf"
        if start_page == 0:
            return ExtractionResult(
                text="Cover page only",
                pages_extracted=3,
                total_pages=5,
                has_more_pages=True,
            )
        return ExtractionResult(
            text="Page 4: CS101 Operating Systems Process Scheduling",
            pages_extracted=2,
            total_pages=5,
            has_more_pages=False,
        )

    fake = _FakeAiAdapter(
        [
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="notes",
                subject_id=None,
                subject_resolved=False,
                module_name=None,
                generated_filename="draft.pdf",
                confidence=0.35,
                summary="Unclear cover",
                events=[],
                model="fake-gemini",
                raw_output={},
            ),
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="notes",
                subject_id="sub-os",
                subject_resolved=True,
                module_name="Module 2",
                generated_filename="Operating_Systems_Module_2.pdf",
                confidence=0.91,
                summary="OS Process Scheduling",
                events=[],
                model="fake-gemini",
                raw_output={},
            ),
        ]
    )
    monkeypatch.setattr("app.analyzer.extract_document", fake_extract)
    monkeypatch.setattr("app.main.get_ai_adapter", lambda *_args: fake)

    resp = client.post(
        "/analyze",
        json={
            "filename": "notes.pdf",
            "kind": "pdf",
            "mime_type": "application/pdf",
            "content_base64": base64.b64encode(b"%PDF-1.7\nplaceholder").decode("ascii"),
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["pages_analyzed"] == 5
    assert body["total_pages"] == 5
    assert body["subject_resolved"] is True
    assert body["generated_filename"] == "Operating_Systems_Module_2.pdf"


def test_analyze_pptx_and_image_inputs(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[0])
    if slide.shapes.title is not None:
        slide.shapes.title.text = "Computer Networks Slide 1"
    ppt_buf = io.BytesIO()
    prs.save(ppt_buf)

    fake = _FakeAiAdapter(
        [
            ProviderAnalysisOutput(
                is_academic_relevant=True,
                classification="notes",
                subject_id="sub-cn",
                subject_resolved=True,
                module_name="Module 1",
                generated_filename="Computer_Networks_Module_1.pptx",
                confidence=0.90,
                summary="CN slides",
                events=[],
                model="fake-gemini",
                raw_output={},
            )
        ]
    )
    monkeypatch.setattr("app.main.get_ai_adapter", lambda *_args: fake)

    ppt_resp = client.post(
        "/analyze",
        json={
            "filename": "deck.pptx",
            "kind": "presentation",
            "mime_type": (
                "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            ),
            "content_base64": base64.b64encode(ppt_buf.getvalue()).decode("ascii"),
        },
    )
    assert ppt_resp.status_code == 200
    assert "Computer Networks Slide 1" in fake.calls[0].extracted_text

    png_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
    img_resp = client.post(
        "/analyze",
        json={
            "filename": "board.png",
            "kind": "image",
            "mime_type": "image/png",
            "content_base64": png_b64,
        },
    )
    assert img_resp.status_code == 200
    assert fake.calls[1].image_base64 == png_b64


def test_analyze_corrupted_pdf_returns_422(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = _FakeAiAdapter([])
    monkeypatch.setattr("app.main.get_ai_adapter", lambda *_args: fake)

    resp = client.post(
        "/analyze",
        json={
            "filename": "broken.pdf",
            "kind": "pdf",
            "mime_type": "application/pdf",
            "content_base64": base64.b64encode(b"%PDF-1.4\ncorrupt-bytes").decode("ascii"),
        },
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["reason"] == "corrupted_file"
    assert get_ai_adapter() is not None


def test_runtime_provider_selection() -> None:
    from app.analyzer import (
        AnthropicAiProviderAdapter,
        GeminiAiProviderAdapter,
        OpenAiCompatibleAiProviderAdapter,
    )
    from app.schemas import RuntimeProviderConfig

    groq_adapter = get_ai_adapter(
        RuntimeProviderConfig(
            provider_type="groq",
            api_key="gsk_test",
            model_id="llama-3.3-70b-versatile",
        )
    )
    assert isinstance(groq_adapter, OpenAiCompatibleAiProviderAdapter)

    claude_adapter = get_ai_adapter(
        RuntimeProviderConfig(
            provider_type="anthropic",
            api_key="sk-ant-test",
            model_id="claude-3-5-sonnet-latest",
        )
    )
    assert isinstance(claude_adapter, AnthropicAiProviderAdapter)

    gemini_adapter = get_ai_adapter(
        RuntimeProviderConfig(
            provider_type="gemini",
            api_key="gem-test",
            model_id="gemini-2.5-flash",
        )
    )
    assert isinstance(gemini_adapter, GeminiAiProviderAdapter)


def test_zip_bomb_office_document_is_rejected(client: TestClient) -> None:
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        # 55 MB zero-filled payload expands beyond MAX_ZIP_UNCOMPRESSED_BYTES (50 MB)
        zf.writestr("word/document.xml", b"0" * (55 * 1024 * 1024))

    resp = client.post(
        "/analyze",
        json={
            "filename": "bomb.docx",
            "kind": "word_document",
            "mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "content_base64": base64.b64encode(buf.getvalue()).decode("ascii"),
        },
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["reason"] == "unsafe_file"
