"""Safe in-process document content extractors (D6 / ADR-0014).

Supports PDF (page-bounded via pypdf), DOCX, XLSX, PPTX, and plain text.
Images are routed to the OCR/vision adapter when no embedded text exists.
Corrupted or encrypted files raise ``ExtractionError`` with a clear reason.
"""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass

from docx import Document as DocxDocument
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader

from app.schemas import UploadKind


class ExtractionError(Exception):
    """Raised when a file cannot be safely parsed or is corrupted."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


@dataclass(frozen=True)
class ExtractionResult:
    """Extracted text plus pagination metadata."""

    text: str
    pages_extracted: int
    total_pages: int | None
    has_more_pages: bool


def extract_pdf_pages(data: bytes, start_page: int = 0, max_pages: int = 3) -> ExtractionResult:
    """Extract text from a bounded range of PDF pages (0-indexed)."""

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ExtractionError(
                "encrypted_pdf",
                "The uploaded PDF is password-protected and cannot be analyzed.",
            )
        total_pages = len(reader.pages)
        if total_pages == 0:
            raise ExtractionError("empty_pdf", "The uploaded PDF has no pages.")
    except ExtractionError:
        raise
    except Exception as exc:
        raise ExtractionError(
            "corrupted_file",
            "The PDF structure is invalid or corrupted.",
        ) from exc

    end_page = min(total_pages, start_page + max_pages)
    chunks: list[str] = []
    for index in range(start_page, end_page):
        page_text = reader.pages[index].extract_text() or ""
        cleaned = page_text.strip()
        if cleaned:
            chunks.append(f"--- Page {index + 1} ---\n{cleaned}")

    return ExtractionResult(
        text="\n\n".join(chunks),
        pages_extracted=max(0, end_page - start_page),
        total_pages=total_pages,
        has_more_pages=end_page < total_pages,
    )


MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
MAX_ZIP_ENTRIES = 5000
MAX_PPTX_SLIDES = 50


def _assert_safe_zip_archive(data: bytes) -> None:
    """Reject ZIP-based Office archives that exceed safe entry or uncompressed size limits."""

    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            infos = zf.infolist()
            if len(infos) > MAX_ZIP_ENTRIES:
                raise ExtractionError(
                    "unsafe_file",
                    "The document archive contains too many entries to process safely.",
                )
            total_uncompressed = 0
            for info in infos:
                total_uncompressed += max(0, info.file_size)
                if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                    raise ExtractionError(
                        "unsafe_file",
                        "The document expands beyond the maximum allowed size.",
                    )
    except ExtractionError:
        raise
    except Exception as exc:
        raise ExtractionError(
            "corrupted_file",
            "The Office document archive is invalid or corrupted.",
        ) from exc


def extract_docx(data: bytes) -> ExtractionResult:
    """Extract paragraph and table text from a DOCX file."""

    _assert_safe_zip_archive(data)
    try:
        doc = DocxDocument(io.BytesIO(data))
        parts: list[str] = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells if c.text.strip()]
                if cells:
                    parts.append(" | ".join(cells))
        text = "\n".join(parts)
        return ExtractionResult(text=text, pages_extracted=1, total_pages=1, has_more_pages=False)
    except Exception as exc:
        raise ExtractionError("corrupted_file", "The DOCX file is invalid or corrupted.") from exc


def extract_xlsx(data: bytes) -> ExtractionResult:
    """Extract cell text from an XLSX workbook (bounded to first 50 rows per sheet)."""

    _assert_safe_zip_archive(data)
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        parts: list[str] = []
        for sheet in wb.worksheets[:10]:
            parts.append(f"--- Sheet: {sheet.title} ---")
            for row_idx, row in enumerate(sheet.iter_rows(values_only=True)):
                if row_idx >= 50:
                    break
                values = [str(v).strip() for v in row if v is not None and str(v).strip()]
                if values:
                    parts.append(" | ".join(values))
        wb.close()
        return ExtractionResult(
            text="\n".join(parts),
            pages_extracted=1,
            total_pages=1,
            has_more_pages=False,
        )
    except Exception as exc:
        raise ExtractionError("corrupted_file", "The XLSX file is invalid or corrupted.") from exc


def extract_pptx(data: bytes) -> ExtractionResult:
    """Extract slide text from a PPTX presentation."""

    _assert_safe_zip_archive(data)
    try:
        prs = Presentation(io.BytesIO(data))
        parts: list[str] = []
        for idx, slide in enumerate(prs.slides):
            if idx >= MAX_PPTX_SLIDES:
                break
            slide_texts: list[str] = []
            for shape in slide.shapes:
                if shape.has_text_frame:
                    txt = shape.text_frame.text.strip()
                    if txt:
                        slide_texts.append(txt)
            if slide_texts:
                parts.append(f"--- Slide {idx + 1} ---\n" + "\n".join(slide_texts))
        total = len(prs.slides)
        return ExtractionResult(
            text="\n\n".join(parts),
            pages_extracted=total,
            total_pages=total,
            has_more_pages=False,
        )
    except Exception as exc:
        raise ExtractionError("corrupted_file", "The PPTX file is invalid or corrupted.") from exc


def extract_text(data: bytes) -> ExtractionResult:
    """Decode plain text / markdown / CSV safely."""

    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("latin-1", errors="replace")
    return ExtractionResult(
        text=text.strip(), pages_extracted=1, total_pages=1, has_more_pages=False
    )


def extract_document(
    data: bytes,
    kind: UploadKind,
    filename: str,
    start_page: int = 0,
    max_pages: int = 3,
) -> ExtractionResult:
    """Dispatch extraction by validated upload kind."""

    lower_name = filename.lower()
    if kind == "pdf":
        return extract_pdf_pages(data, start_page=start_page, max_pages=max_pages)
    if kind == "word_document" and lower_name.endswith(".docx"):
        return extract_docx(data)
    if kind == "spreadsheet" and lower_name.endswith(".xlsx"):
        return extract_xlsx(data)
    if kind == "presentation" and lower_name.endswith(".pptx"):
        return extract_pptx(data)
    if kind == "text":
        return extract_text(data)
    if kind == "image":
        # Images require OCR/multimodal vision; return empty text so the AI/OCR adapter handles it.
        return ExtractionResult(text="", pages_extracted=1, total_pages=1, has_more_pages=False)

    # Legacy OLE2 (.doc/.xls/.ppt) or other formats without native Python XML parser.
    return ExtractionResult(text="", pages_extracted=0, total_pages=None, has_more_pages=False)
