---
name: webhooks-integrations-security
description: Security and reliability for WhatsApp webhooks, OTP verification, FCM push notifications, and scheduled reminder delivery in SmartCampus AI. Activate when auditing or editing whatsapp-webhook.ts, whatsapp-link.ts, whatsapp-bot.ts, otp-delivery.ts, or notifications/reminders.
---

# Webhooks, OTP & Integrations Security

## Activation Criteria

- Auditing or editing `apps/api/src/routes/whatsapp-webhook.ts`, `whatsapp-link.ts`, `apps/api/src/services/whatsapp-bot.ts`, `apps/api/src/auth/otp-delivery.ts`, `apps/api/src/routes/notifications.ts`, or `apps/api/src/services/notifications.ts`.

## Project-Specific Architecture & Conventions

- **WhatsApp Channel:** Thin adapter over `apps/api` services; never bypasses backend RBAC or exposes room numbers on `/timetable`.
- **OTP Linking:** Uses `OTP_HMAC_SECRET` to HMAC-hash OTPs; links WhatsApp accounts with explicit expiry, attempt limits, and phone ownership checks.
- **FCM & Reminders:** Scheduled in `Asia/Kolkata` timezone with multi-instance coordination.

## Standards & Implementation Guidance

- **Webhook Security:** Verify Meta/WhatsApp `X-Hub-Signature-256` using raw request body and `crypto.timingSafeEqual`; reject missing/invalid signatures in non-dev environments; protect against replay and duplicate webhook event IDs (idempotency).
- **OTP Hardening:** Enforce short TTL, single-use atomic consumption (`$transaction` / conditional `updateMany`), max verification attempts, resend cooldowns/rate limits, and constant-time HMAC comparison.
- **Notification & FCM Privacy:** Bind FCM tokens strictly to authenticated `userId`; revoke on logout/invalid token; avoid leaking sensitive academic/personal details in lock-screen push payloads.

## Testing Checklist

- [ ] Forged or missing webhook signature is rejected (`401`/`403`).
- [ ] Duplicate webhook message IDs are idempotently ignored.
- [ ] Expired, replayed, or brute-forced OTPs are rejected and locked after max attempts.
- [ ] One user cannot hijack another user's phone number or unregister another user's FCM token.

## Boundaries

- For PostgreSQL advisory locks in reminder schedulers, use `prisma-postgres-engineering`.
- For RBAC scope on events/timetable returned to WhatsApp, use `rbac-multitenancy-security`.
