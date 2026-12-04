---
name: smartcampus-security-audit
description: Full-stack security audit methodology for SmartCampus AI covering OWASP ASVS 5.0, Top 10 2025, API Security Top 10, MASVS, and Cheat Sheet Series across API, web, mobile, AI, and database layers. Activate when performing security reviews, threat modeling, secret scanning, or verifying security controls.
---

# SmartCampus Security Audit

## Activation Criteria

- Performing end-to-end security audits or threat modeling on SmartCampus AI.
- Auditing authentication (Google OAuth, PKCE, state/nonce, sessions, bearer tokens), cryptography (AES-256-GCM, OTP HMAC), CORS/CSRF, headers, or secret hygiene.
- Reviewing git history, `.gitignore`, `.gitleaks.toml`, and build artifacts for secret leakage.

## Project-Specific Architecture & Conventions

- **Single Backend Authority:** `apps/api` (Express 5 + TypeScript) is the sole enforcement point for auth, RBAC, storage promotion, and persistence.
- **Credentials & Secrets:** Root `.env` (git-ignored) holds `DATABASE_URL`, `OTP_HMAC_SECRET`, `AI_CREDENTIALS_ENCRYPTION_KEY`, OAuth client secrets, and service tokens. Never print or commit secrets.
- **Auth Surfaces:** Web uses `HttpOnly` session cookies (`smartcampus_session`) + CSRF protection; Mobile uses bearer tokens stored in `FlutterSecureStorage`; WhatsApp uses signed webhook verification.

## Standards & Implementation Guidance

- **OWASP Top 10 2025 & ASVS 5.0:** Verify fail-closed defaults, server-side session revocation, account suspension checks on every request, and absence of mass assignment.
- **OWASP API Security Top 10:** Check BOLA, BFLA, broken object property level authorization, unrestricted resource consumption (rate limits, body limits, AI cost abuse), and SSRF.
- **OWASP Cheat Sheet Series:** Enforce constant-time comparisons for HMAC/OTP/tokens, `HttpOnly`/`SameSite`/`Secure` cookie flags, and strict redirect URI allowlisting.

## Testing Checklist

- [ ] Unauthenticated requests to protected routes return `401`.
- [ ] Suspended or unverified accounts cannot access protected resources.
- [ ] OAuth `state`, `nonce`, PKCE, and `aud`/`iss`/`email_verified` checks fail closed on tampering.
- [ ] `gitleaks` / `git log` / `git ls-files` contain zero plaintext secrets or keystores.
- [ ] Error responses never leak stack traces, SQL errors, or decrypted credentials.

## Boundaries

- For RBAC capability matrix and Prisma tenant `where` scoping, use `rbac-multitenancy-security`.
- For upload quarantine, magic bytes, and AI acceptance gates, use `secure-file-ingestion`.
- For Android/Flutter MASVS checks, use `flutter-mobile-engineering`.
