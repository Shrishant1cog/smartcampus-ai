# ADR-0014: Document Extraction and OCR Strategy

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision ID:** D6
- **Deciders:** engineering
- **Relates to:** [ADR-0004](0004-ai-service-fastapi-python.md), AGENTS.md §5

## Context

Phase 4 requires extracting text from uploaded academic documents (PDF, DOCX,
XLSX, PPTX, TXT, images) before AI analysis. The host environment has no
preinstalled Tesseract or Poppler binaries, and uploaded files must never be
executed or trusted by extension alone.

## Decision

1. **Magic-byte validation in `packages/ingest` (`apps/api`)** runs before
   extraction: empty, oversized, executable, or mismatched files are rejected in
   quarantine immediately.
2. **Native Python extractors in `services/ai`** run in-process without shell
   execution:
   - **PDF:** `pypdf` extracts pages `1..3` initially (`max_pages=3`), and
     expands to additional pages when extracted text is sparse or AI subject
     resolution / confidence is below threshold.
   - **DOCX / XLSX / PPTX:** `python-docx`, `openpyxl`, and `python-pptx`.
   - **TXT / MD / CSV:** safe UTF-8 / Latin-1 decoding.
3. **OCR / Vision fallback** sits behind an `OcrAdapter` port for scanned PDFs
   and images (JPG/PNG), allowing local Tesseract or multimodal AI vision
   without changing core pipeline logic.
