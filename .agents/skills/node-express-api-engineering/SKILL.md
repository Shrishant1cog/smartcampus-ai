---
name: node-express-api-engineering
description: Express 5 + TypeScript API engineering standards for apps/api in SmartCampus AI, covering Zod validation, error envelopes, CORS, CSRF, rate limiting, security headers, pagination, and background workers. Activate when auditing or editing apps/api.
---

# Node & Express 5 API Engineering

## Activation Criteria

- Auditing or modifying `apps/api/src/app.ts`, routes, middleware, schedulers/workers, or `packages/config` / `packages/contracts`.

## Project-Specific Architecture & Conventions

- **Framework:** Express 5 + TypeScript ESM (`apps/api`).
- **Response Envelope:** All responses use `ApiResult` from `packages/contracts` (`{ ok: true, data }` or `{ ok: false, error: { code, message }, requestId }`).
- **Validation:** Strict Zod schemas via `apps/api/src/lib/validation.ts`; avoid `any` and silent coercion.
- **Timezone:** Institution scheduling and reminders operate in `Asia/Kolkata` (IST).

## Standards & Implementation Guidance

- **HTTP Hardening:** Enforce Helmet/security headers, strict CORS origin allowlist (`WEB_ORIGIN`), `trust proxy` configuration accuracy, body size limits, and `Cache-Control: no-store` on sensitive auth/user responses.
- **Rate Limiting & Abuse Prevention:** Rate limit auth, OTP, AI-triggering, and upload endpoints per IP and/or user.
- **Async & Worker Safety:** Express 5 forwards rejected async promises; ensure background jobs (reminder scheduler, quarantine cleanup) catch errors, log redacted metadata, and handle graceful shutdown.
- **CSRF:** Cookie-authenticated state-changing web requests must enforce CSRF protection (`Origin`/`Referer` + CSRF token/header).

## Testing Checklist

- [ ] Invalid payloads return `400` with structured `ApiResult` error and no stack trace.
- [ ] Oversized JSON/multipart payloads are rejected cleanly (`413`).
- [ ] CORS rejects untrusted origins; sensitive endpoints include `no-store` caching headers.
- [ ] `npm run typecheck:solution` and `npm run lint` pass with zero errors.

## Boundaries

- For RBAC and tenant scoping, use `rbac-multitenancy-security`.
- For Prisma queries, transactions, and advisory locks, use `prisma-postgres-engineering`.
