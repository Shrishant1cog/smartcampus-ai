---
name: python-fastapi-ai-engineering
description: Python FastAPI AI service engineering for services/ai, covering document extraction, OCR, prompt-injection resilience, SSRF protection, structured JSON output, and service-to-service auth. Activate when auditing or editing services/ai.
---

# Python FastAPI AI Engineering

## Activation Criteria

- Auditing or editing `services/ai/app/` or `services/ai/tests/`.
- Reviewing PDF/image extraction, OCR, FastAPI endpoints, or Pydantic schemas.

## Project-Specific Architecture & Conventions

- **Role:** `services/ai` is a stateless extraction/classification HTTP service called by `apps/api`. It never touches PostgreSQL directly (ADR-0004).
- **Toolchain:** Managed via `pyproject.toml`, `.venv`, `npm run lint:ai`, `npm run typecheck:ai`, `npm run test:ai`, and `npm run verify:ai`.

## Standards & Implementation Guidance

- **Untrusted Document Input:** Uploaded PDFs, images, and office docs may contain prompt injection, malformed structures, decompression bombs, or oversized payloads. Enforce strict byte/page/pixel limits, parser timeouts, and delimit untrusted document text cleanly from system instructions.
- **Service Auth & Network:** Require shared internal auth/token if exposed beyond loopback; validate any outbound URLs against SSRF (block loopback, link-local, metadata `169.254.169.254`, private CIDRs unless explicitly configured for local Ollama).
- **Output Validation:** Validate all AI outputs with strict Pydantic models before returning to `apps/api`. Never `eval`/`exec` or execute model-generated code/commands.

## Testing Checklist

- [ ] `npm run verify:ai` (`lint:ai`, `typecheck:ai`, `test:ai`) passes cleanly.
- [ ] Corrupt/oversized PDFs or images fail gracefully with structured HTTP errors, not unhandled 500 crashes.
- [ ] Prompt-injection strings in document text do not override classification schema or leak system prompts.

## Boundaries

- For TypeScript AI provider routing, encrypted keys, and fallback logic in `apps/api`, use `multi-provider-ai-engineering`.
- For quarantine storage and promotion, use `secure-file-ingestion`.
