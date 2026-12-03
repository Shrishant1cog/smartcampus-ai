# ADR-0013: Authentication, Server-Side Sessions, and Identity Verification

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision ID:** D5
- **Deciders:** engineering
- **Relates to:** [ADR-0003](0003-backend-api-express-typescript.md), [ADR-0008](0008-configuration-and-secrets.md), [ADR-0010](0010-postgresql-and-prisma.md), [ADR-0011](0011-rbac-policy-model.md)

## Context

Phase 1C established the RBAC policy (`packages/auth`) and database-backed
scope resolution (`packages/database/src/principal.ts`), while `apps/api`
intentionally fails closed (`401 UNAUTHORIZED`) until Phase 2 wires real
authentication.

SmartCampus AI serves three surfaces — **Web** (Next.js), **Mobile** (Flutter),
and **WhatsApp** (Meta Cloud API) — from one Express API and one PostgreSQL
database. Identity and access control must satisfy these invariants:

1. **Google OAuth** is the primary identity provider, with **server-side
   validation** of `email_verified === true` and synchronization of the user's
   Google profile photo (`photo_url`).
2. **Sessions must be revocable immediately** on the server (logout, role change,
   account suspension, or compromise) without waiting for stateless token expiry.
3. **Approval and verification are role- and scope-specific**, never a single
   global flag:
   - Account lifecycle (`active | suspended | deactivated`) is distinct from
     academic verification.
   - Students require **enrollment verification** by an authorized Teacher or
     HOD before receiving class/subject scope.
   - Teachers require **scoped branch approval** by an authorized HOD (or Admin)
     before receiving teaching scope.
4. **WhatsApp phone ownership** must be proven by an OTP challenge and stored in
   dedicated verification/account tables — `whatsapp_sessions` is conversational
   state only and must never be treated as proof of ownership.
5. **The plaintext Google OAuth JSON file** on disk must be rotated in Google
   Cloud and deleted before live OAuth testing; credentials are supplied via
   environment variables only ([ADR-0008](0008-configuration-and-secrets.md)).

## Decision

### 1. Google OAuth 2.0 with PKCE, `state`, and `nonce`

Authentication uses the **Authorization Code flow with PKCE** (`S256`),
server-generated `state` (CSRF protection), and `nonce` (ID token replay
protection):

- `GET /auth/google/start` creates a short-lived server-side OAuth transaction
  (or signed `HttpOnly` transaction cookie) storing `state`, `nonce`,
  `codeVerifier`, and client surface (`web` | `mobile`), and redirects to
  Google.
- **Native mobile OAuth** uses **PKCE without exposing client secrets**: the
  Flutter client never embeds `GOOGLE_CLIENT_SECRET` (neither in code nor via
  `--dart-define`). Mobile either uses a public-client PKCE flow or delegates
  the confidential code exchange to `apps/api` (`POST /auth/google/mobile` or
  system-browser redirect back to `apps/api` callback), where `GOOGLE_CLIENT_SECRET`
  lives exclusively on the server.
- `GET /auth/google/callback` verifies `state`, exchanges the authorization code
  with `code_verifier`, validates the Google ID token signature, audience
  (`GOOGLE_CLIENT_ID`), `nonce`, and **`email_verified === true`**.
- Unverified Google emails are rejected (`401` / `403`) and never create or
  link a user.
- On every successful sign-in, `googleId`, `emailVerified`, `emailVerifiedAt`,
  `name`, and `photoUrl` (Google `picture`) are synchronized to `users`.
- Provider calls sit behind an `OAuthProviderAdapter` port so unit and
  integration tests run against a deterministic fake without network access.

### 2. Opaque Server-Side Sessions (Hashed at Rest)

- On successful authentication, `apps/api` generates a **32-byte cryptographically
  random opaque token** (`crypto.randomBytes(32).toString("base64url")`).
- PostgreSQL (`sessions` table) stores **only the SHA-256 hash** of the token
  (`token_hash`), never the plaintext token.
- Each session carries `expires_at` and `revoked_at` (plus `revoked_reason`).
- **Web transport:** `HttpOnly; SameSite=Lax; Path=/` cookie (`Secure` enabled
  in production / HTTPS).
- **Mobile transport:** `Authorization: Bearer <opaque-token>` stored on-device
  using OS-backed secure storage (`flutter_secure_storage`: Keychain on iOS,
  Keystore/EncryptedSharedPreferences on Android), never `SharedPreferences`.
- `POST /auth/logout` revokes the current session; `POST /auth/logout-all`
  revokes all active sessions for the caller.

### 3. Role-Specific Verification & Scoped Approval

- **Account status** (`AccountStatus`: `active | suspended | deactivated`):
  `resolvePrincipal` rejects any user whose `accountStatus !== 'active'`.
- **Student enrollment verification** (`Enrollment.verificationStatus`:
  `pending | verified | rejected`): `resolvePrincipal` grants student section,
  subject, semester, and branch scopes **only** from enrollments where
  `status = 'active'` AND `verificationStatus = 'verified'`.
- **Scoped teacher approval** (`TeacherApproval` per `(teacherId, branchId)`
  with `status: pending | approved | rejected`): an HOD may approve/reject
  teachers **only** for branches in `hod_branches`; `resolvePrincipal` grants
  teacher assignments **only** for branches where the teacher holds an
  `approved` `TeacherApproval`.

### 4. Dedicated WhatsApp Account & OTP Verification

- `WhatsAppAccount` (`whatsapp_accounts`) stores verified phone ownership
  (`userId`, normalized E.164 `phoneE164`, `isVerified`, `verifiedAt`,
  `revokedAt`).
- **Unique active ownership:** PostgreSQL enforces a partial unique index on
  `whatsapp_accounts(phone_e164) WHERE revoked_at IS NULL` (and `is_verified = true`),
  guaranteeing at most one active verified owner per phone number while
  preserving historical records when a number is unlinked.
- **Secure unlinking & audited relinking:** An authenticated user may unlink
  their own WhatsApp number (`POST /auth/whatsapp/unlink`, setting `revokedAt`),
  and an Admin may revoke an account link (`users.manage`). Linking a number
  that was previously unlinked or relinking after revocation requires a fresh
  OTP verification and writes `authorize`/`update` entries to `audit_logs`.
- `WhatsAppVerification` (`whatsapp_verifications`) stores OTP challenges
  (`otpHash`, `channel: whatsapp | sms`, `expiresAt`, `attemptCount`,
  `maxAttempts`, `resendCount`, `lastSentAt`, `consumedAt`).
- **HMAC-SHA-256 OTP hashing:** OTP codes are hashed using **HMAC-SHA-256**
  with a dedicated server-side secret (`OTP_HMAC_SECRET`), never plain SHA-256
  and never plaintext.
- **Atomic, single-use, rate-limited consumption:** Verification uses an atomic
  conditional database update (`WHERE id = ... AND consumed_at IS NULL AND expires_at > NOW() AND attempt_count < max_attempts`)
  so concurrent requests cannot consume the same OTP twice. Requests and
  verification attempts enforce strict rate limits, resend cooldowns, and
  maximum attempt caps.
- Unverified numbers cannot access WhatsApp bot commands. `whatsapp_sessions`
  is never used as proof of phone ownership.

### 5. Audit Trail

- Every `login`, `logout`, `authorize` (role assignment, HOD branch grant,
  teacher approval, student verification, WhatsApp link), and `reject` event
  is written to `audit_logs` with `actorId`, `entityType`, `entityId`,
  `ipAddress`, and sanitized `metadata`.

## Consequences

### Positive

- Compromised or logged-out sessions are invalidated immediately on the server.
- No plaintext session tokens or OTPs exist in PostgreSQL.
- Cross-branch and unverified-user isolation is enforced by `resolvePrincipal`
  and `scopeWhere` before any route handler runs.
- Web and Mobile share one session model with transport-appropriate security.

### Negative / trade-offs

- Every authenticated API request performs a indexed lookup on `sessions`
  (mitigated by primary/unique index on `token_hash` and `PrincipalResolver`).
- Requires a new Prisma migration before Phase 2 routes can run.

## Alternatives Considered

| Alternative                              | Why rejected                                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Stateless JWTs without a session table   | Cannot be revoked immediately on logout, suspension, or role/branch revocation.                                         |
| Single global `User.approvalStatus`      | Conflates account status, teacher branch approval, and student class verification; breaks multi-branch/section scoping. |
| Reusing `whatsapp_sessions` for identity | Mixes conversational bot state with verified phone ownership, risking privilege confusion.                              |
