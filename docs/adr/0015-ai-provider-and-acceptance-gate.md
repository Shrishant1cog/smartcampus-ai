# ADR-0015: AI Provider Adapter and Backend Acceptance Gate

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision ID:** D7
- **Deciders:** engineering
- **Relates to:** [ADR-0004](0004-ai-service-fastapi-python.md), [ADR-0012](0012-storage-backends.md), AGENTS.md §5, §6

## Context

`services/ai` must understand academic documents, predict subject/module/category,
generate clean filenames, and detect events — while remaining provider-agnostic
and never bypassing backend permissions or storage safety.

## Decision

1. **`AiProviderAdapter` in `services/ai`**: isolates LLM provider calls (Google
   Gemini REST API when `AI_PROVIDER=gemini` and `AI_API_KEY` are configured;
   deterministic test/mock adapters in automated tests).
2. **Backend Acceptance Gate in `packages/ingest` + `apps/api`**:
   - **Rejected** (`!isAcademicRelevant` or invalid): quarantined file is deleted
     immediately and `rejectionReason` is recorded.
   - **Needs Review** (`isAcademicRelevant` but unresolved subject or
     `confidence < 0.70`): file remains in quarantine (`status = needs_review`,
     `permanentKey = NULL`) until an authorized reviewer confirms or rejects it.
   - **Accepted** (`isAcademicRelevant`, resolved `subjectId` in caller's
     catalog, `confidence >= 0.70`): promoted via `FileStorageService.promoteAccepted`
     with SHA-256 verification and version/duplicate tracking.
