---
name: multi-provider-ai-engineering
description: Multi-provider AI engine, encrypted API key storage (AES-256-GCM), dynamic model discovery, capability routing, rate-limit fallback, and Admin AI Portal security for SmartCampus AI. Activate when auditing or modifying ai-drivers.ts, ai-router.ts, admin-ai.ts, or /admin/settings/ai.
---

# Multi-Provider AI Engineering

## Activation Criteria

- Auditing or editing `apps/api/src/services/ai-drivers.ts`, `ai-router.ts`, `apps/api/src/routes/admin-ai.ts`, or `apps/web/src/app/admin/settings/ai/page.tsx`.
- Reviewing AES-256-GCM credential encryption, SSRF on custom provider base URLs, task routing, or provider fallback logic.

## Project-Specific Architecture & Conventions

- **Supported Providers:** Groq (first-class default), Gemini, OpenAI, Anthropic, OpenRouter, Together AI, Mistral, DeepSeek, Ollama, and Custom OpenAI-compatible endpoints.
- **Credential Security:** Provider API keys are encrypted at rest with AES-256-GCM using `AI_CREDENTIALS_ENCRYPTION_KEY`. Decrypted keys and master keys must NEVER be returned to the browser or logged.
- **Admin Only:** All AI provider/key/model/routing configuration endpoints must be restricted to `admin` via `requireCapability`.

## Standards & Implementation Guidance

- **SSRF Protection:** Custom/Ollama provider base URLs must be validated (HTTPS required in production, block cloud metadata `169.254.169.254`, link-local, and internal hostnames unless explicitly allowlisted for local Ollama).
- **AES-256-GCM Hygiene:** Use unique 12-byte random IVs per encryption, verify GCM auth tags on decryption, and support key version/rotation cleanly.
- **Untrusted Output & Usage Limits:** Validate structured JSON outputs with Zod before persistence; track token/request usage and enforce rate-limit/outage fallback across healthy keys without leaking cross-college data.

## Testing Checklist

- [ ] Only `admin` can read/write AI provider configs; `hod`, `teacher`, `student` receive `403`.
- [ ] API responses mask keys and never expose ciphertext, IV, authTag, or `AI_CREDENTIALS_ENCRYPTION_KEY`.
- [ ] Tampered AES-256-GCM ciphertext/tag fails decryption cleanly.
- [ ] SSRF URLs (e.g., `http://169.254.169.254/...`) are rejected when configuring custom providers.
- [ ] Rate-limited or failing key triggers fallback to next healthy key/provider and records audit/usage telemetry.

## Boundaries

- For Python FastAPI extraction/OCR, use `python-fastapi-ai-engineering`.
- For upload quarantine and promotion, use `secure-file-ingestion`.
