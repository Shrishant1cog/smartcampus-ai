# SmartCampus AI — Security Audit Report

**Audit Date:** 2026-12-04  
**Standards Applied:** OWASP ASVS 5.0, OWASP Top 10 (2025), OWASP API Security Top 10, OWASP MASVS / MASTG, OWASP Cheat Sheet Series

## 1. Scope & Architecture Authority

- **Backend Authority:** `apps/api` (Express 5 + TypeScript) is the sole enforcement point for authentication, RBAC (`packages/auth`), tenant scoping (`packages/database/src/scope-where.ts`), file promotion (`packages/storage`), and persistence.
- **AI Service:** `services/ai` (Python FastAPI) is stateless and never touches PostgreSQL directly.
- **Clients:** `apps/web` (Next.js 16), `apps/mobile` (Flutter/Android), and WhatsApp webhook adapter.

## 2. Area-by-Area Findings

### A. Authentication & Sessions

- **Google OAuth 2.0 + OIDC:** Implements Authorization Code flow with PKCE (`S256`), `state` cookie + DB transaction (`OAuthTransaction` consumed atomically via `$transaction`), `nonce` verification, `iss` validation, `aud` validation, and `email_verified` enforcement.
- **Sessions:** Opaque 32-byte random tokens stored as SHA-256 hashes in PostgreSQL (`sessions`), checked on every request (`createSessionMiddleware`). Suspended/deactivated users fail closed (`401`/`403`) and `PATCH /admin/users/:userId/status` revokes all active sessions.
- **Remediation Applied:** Added `Cache-Control: no-store` on `/auth/*` responses (`apps/api/src/routes/auth.ts`).

### B. Authorization & Multi-Tenant Isolation (RBAC)

- **Capability Matrix:** 19 capabilities across 4 roles (`admin`, `hod`, `teacher`, `student`) in `packages/auth/src/policy.ts`, enforced by `requireCapability` and `assertCanAccess`.
- **Remediation Applied:**
  - `packages/database/src/scope-where.ts`: Fixed empty `collegeIds` edge case so `fields.college` always fails closed (`{ in: [] }`) for non-admin callers.
  - `apps/api/src/routes/events.ts`: Prevented teachers from self-publishing branch-wide events or self-approving `pending_approval` events; added `collegeId`, `ownerId`, and branch-consistency checks.
  - `apps/api/src/routes/timetable.ts`: Added branch-consistency validation on `PATCH /timetable/:id` (`subjectId`) and teacher existence checks.

### C. API Security & Transport Hardening

- **CORS & CSRF:** Strict `WEB_ORIGIN` CORS allowlist with `credentials: true`; `requireCsrfForCookieAuth` enforces `Origin`/`Referer` matching on state-changing cookie-authenticated requests.
- **Remediation Applied (`apps/api/src/app.ts`):**
  - Changed `app.set("trust proxy", true)` to `1` to prevent arbitrary `X-Forwarded-For` spoofing.
  - Added security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
  - Captured `req.rawBody` in `express.json({ verify })` for exact webhook HMAC verification.

### D. File & Document Ingestion Security

- **Quarantine Separation:** `LocalFileSystemStorage` enforces physically non-nested `quarantineRoot` and `permanentRoot` with no `writePermanent` method; promotion requires an explicit accepted result and SHA-256 checksum match.
- **Magic-Byte Validation:** `MagicByteValidationAdapter` validates magic bytes, rejects executables (`MZ`, `ELF`, `#!`), and enforces extension/content consistency.
- **Remediation Applied:**
  - `apps/api/src/routes/files.ts`: Added `Content-Security-Policy: sandbox; default-src 'none'` on `/files/:id/content`.
  - `services/ai/app/extractors.py`: Added ZIP decompression-bomb pre-check (`MAX_ZIP_UNCOMPRESSED_BYTES = 50 MB`, `MAX_ZIP_ENTRIES = 5000`) for DOCX/XLSX/PPTX and capped PPTX slides (`MAX_PPTX_SLIDES = 50`).

### E. AI Security & Cryptography

- **Encryption at Rest:** `packages/config/src/ai-crypto.ts` encrypts provider API keys with AES-256-GCM (`v1:<ivHex>:<tagHex>:<ciphertextHex>`), unique 12-byte IVs, and masked display (`maskAiSecret`). Production requires `AI_CREDENTIALS_ENCRYPTION_KEY` >= 32 characters.
- **Secret Redaction & Rotation:** `redactAiSecrets` strips `Bearer`, `sk-`, `gsk_`, `AIza`, and `?key=` parameters from errors and structured logs; key rotation, error classification (`401`/`402`/`403`/`429`/`5xx`/safety), and admin alerts never expose plaintext secrets in responses, logs, or audit records.
- **SSRF Protection:** `validateProviderBaseUrl` blocks localhost, link-local, metadata (`169.254.0.0/16`), and RFC1918 addresses (with local Ollama permitted only when `providerType === "ollama"` and `AI_ALLOW_LOCAL_OLLAMA=true`).

### F. WhatsApp, FCM & OTP

- **OTP:** 6-digit `randomInt`, HMAC-SHA-256 (`OTP_HMAC_SECRET`), `timingSafeEqual`, TTL, max attempts, resend cooldown, and atomic `$transaction` single-use consumption.
- **Remediation Applied (`apps/api/src/routes/whatsapp-webhook.ts`):**
  - Verified `X-Hub-Signature-256` against raw request bytes (`req.rawBody`).
  - Enforced fail-closed `503` when `isProduction` is true and `WHATSAPP_APP_SECRET` is missing.
  - Added message ID (`msg.id`) deduplication to prevent duplicate webhook replay processing.

### G. Android / Mobile Security (OWASP MASVS)

- **Token Storage:** `SecureTokenStorage` uses `FlutterSecureStorage` (Android Keystore / EncryptedSharedPreferences).
- **Remediation Applied (`apps/mobile/android/app/src/main/AndroidManifest.xml`):** Added `android:allowBackup="false"` to prevent ADB backup extraction of app state.

### H. Secrets & Git Hygiene

- Verified `git ls-files` and `git log --all` contain zero `.env` files, keystores, or OAuth secret JSON files.
- Verified `npm audit --omit=dev --audit-level=high` reports `0 vulnerabilities`.
