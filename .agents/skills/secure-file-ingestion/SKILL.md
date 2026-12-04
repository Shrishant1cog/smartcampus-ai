---
name: secure-file-ingestion
description: Secure file upload, quarantine isolation, magic-byte validation, extraction/OCR, AI acceptance gating, and promotion to permanent storage for SmartCampus AI. Activate when auditing or modifying packages/storage, packages/ingest, apps/api/src/routes/files.ts, or apps/api/src/services/ingestion.ts.
---

# Secure File Ingestion

## Activation Criteria

- Auditing or modifying file upload endpoints (`apps/api/src/routes/files.ts`), `apps/api/src/services/ingestion.ts`, `packages/storage`, or `packages/ingest`.
- Reviewing PDF, image, or document parsing, quarantine cleanup, or file download authorization.

## Project-Specific Architecture & Conventions

- **Quarantine-First Pipeline:** Uploads land in quarantine (`StorageAdapter` quarantine zone). There is no `writePermanent` method; `promote` requires an explicit `accepted` decision and verifies content checksum.
- **Zone Separation:** Local adapter enforces distinct, non-nested `quarantine` and `permanent` directories; S3 adapter uses `quarantine/` and `permanent/` prefixes.
- **Cleanup:** Rejected or failed uploads must delete quarantined files; `cleanupExpired` sweeps stale quarantine objects after `STORAGE_TEMP_TTL_HOURS`.

## Standards & Implementation Guidance

- **File Type Validation:** Validate magic bytes / file signatures, never trust `Content-Type` or filename extension alone.
- **Path Traversal & Filenames:** Generate server-side storage keys (UUID/hash); sanitize or ignore client filenames in filesystem paths; set `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` on downloads.
- **Resource & Parser Safety:** Enforce upload size limits, PDF page/decompression limits, and parser timeouts; treat corrupt PDFs/images and parser errors as rejections with guaranteed quarantine cleanup.
- **Download Authorization:** Every file download/preview endpoint must enforce `requireCapability` and tenant/subject/visibility scope.

## Testing Checklist

- [ ] MIME-spoofed file (e.g., HTML/EXE renamed `.pdf`) is rejected and deleted from quarantine.
- [ ] Path traversal filename (`../../etc/passwd`) cannot escape storage root.
- [ ] AI rejection or unexpected AI error cleans up temporary quarantine files without touching permanent storage.
- [ ] Unauthorized user / cross-college user cannot download permanent files.

## Boundaries

- For Python FastAPI extraction/OCR and prompt-injection defenses, use `python-fastapi-ai-engineering`.
- For AI provider routing and JSON output validation, use `multi-provider-ai-engineering`.
