# SmartCampus AI — Build Plan

**Status date:** 2026-12-03
**Plan owner:** engineering
**Governing rules:** [`AGENTS.md`](../AGENTS.md) at the repository root — this plan implements it.

---

## 1. Current state (verified by inspection)

The repository was inspected end to end on 2026-12-03 and was **empty apart from one file**.
Phase 1A has since added repository hygiene, governance docs, and secret scanning; Phase 1B added the
monorepo and the architecture decisions; Phase 1C added the database and the RBAC enforcement layer.
There is still **no product feature code**.

| Area inspected  | Finding                                                                                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend        | **None.** No `apps/web` product screen — the Next.js 16 placeholder shell only.                                                                                                                                                                                                   |
| Backend         | **Skeleton.** Express 5 app with `GET /health`, the shared failure envelope, and the authorization middleware plus scoped accessors for notes, events, and timetable. No product route.                                                                                           |
| Database        | **Phase 1C.** PostgreSQL + Prisma 7.10.1 (`packages/database`): full relational schema, one migration, reference seeds, demo seed, and an isolated test database runner. No server was installed before — `prisma dev` (development) and `embedded-postgres` (tests) provide one. |
| Dependencies    | npm workspaces with 5 shared packages + `packages/database`; `services/ai` has a `pyproject.toml`; `apps/mobile` has a `pubspec.yaml`.                                                                                                                                            |
| APIs            | **None.** No REST/RPC product endpoints, no OpenAPI spec, no API client.                                                                                                                                                                                                          |
| Tests           | **56 Node tests** (config, auth, API, RBAC policy, scope translation) **+ 19 database-backed tests** against a real PostgreSQL, and 2 Python tests.                                                                                                                               |
| Repo hygiene    | **Done in Phase 1A.** Git initialized on `main`; `.gitignore`, `.editorconfig`, `.gitattributes`, `README.md`, `.gitleaks.toml`, `.githooks/pre-commit`, and a CI secret-scan workflow are in place. No LICENSE yet, no Docker.                                                   |
| Credential file | `client_secret_<project-id>-….apps.googleusercontent.com.json` — a **plaintext Google OAuth client secret**. Present on disk but **git-ignored and untracked** since Phase 1A. Rotation and deletion are still outstanding.                                                       |

### 1.1 Problems identified

| #   | Problem                                                                                                                                                   | Severity | Resolution                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | **Leaked Google OAuth client secret committed in plaintext at the repo root.** Anyone with the file can impersonate the app's OAuth client.               | High     | Rotate the secret in Google Cloud, delete the file from the working tree, add to `.gitignore`, load via env var only (Phase 1, task 1.1). |
| P2  | **No version control.** No git repo, no history, no branches, no reviews, no rollback safety.                                                             | High     | `git init`, `.gitignore`, baseline commit, protected `main` (Phase 1, task 1.2).                                                          |
| P3  | **No stack decision on record.** Web, mobile, backend, database, OCR, and AI provider are all undecided; every downstream phase depends on these choices. | High     | Decide D1–D8 in Phase 1 and record them as ADRs before implementation.                                                                    |
| P4  | **No domain data model.** Branch/semester/subject/section/enrollment/timetable/note/file/event relationships are undefined.                               | High     | Baseline schema + migrations in Phase 1, extended per phase.                                                                              |
| P5  | **No auth/RBAC foundation**, yet role scoping is a core product rule.                                                                                     | High     | Auth + shared policy module with tests in Phases 1–2.                                                                                     |
| P6  | **No ingestion pipeline**, so the "never permanently store before validation + AI acceptance" rule has no enforcement point.                              | High     | Storage abstraction + quarantine in Phase 1; full pipeline in Phase 4.                                                                    |
| P7  | **Folder name does not match the project** (`SkillLab` vs. SmartCampus AI) and the workspace path may be renamed later.                                   | Low      | Decide the canonical repo name/directory in Phase 1; all in-repo paths must not assume the current absolute path.                         |
| P8  | **OCR/processing tooling absent locally** — no Tesseract, no `pdftotext`, no Poppler.                                                                     | Medium   | Keep OCR behind adapters; do not hardwire a local binary as the only path (Phase 4).                                                      |
| P9  | **No local DB/container runtime** — no Docker, no Postgres client installed.                                                                              | Medium   | Resolve with D2; if Postgres is chosen, plan a documented install path or use a hosted/embedded dev instance.                             |
| P10 | **No observability, error envelope, or logging convention** — no way to diagnose failures across three clients.                                           | Medium   | API skeleton with structured errors, request IDs, and logging in Phase 1.                                                                 |

### 1.2 Reusable code identified

**None.** No file-management, OCR, or AI code exists to reuse or preserve. This is the central
finding for the "preserve working implementations" rule: there is nothing to preserve yet, so the
rule translates into _"build the reusable pieces once, behind adapters, and do not replace them
later."_ The architecture reserves those three seams from day one:

- `packages/storage` — file-management seam (quarantine vs. permanent, deletion, cleanup).
- `packages/ingest` — validation + OCR seam (format adapters, safe processing).
- `packages/ai` — AI seam (extraction, classification, subject detection, event understanding).

When these phases land, later phases must **extend the adapters, not fork them**.

### 1.3 Toolchain available on this machine

| Tool                     | Status           |
| ------------------------ | ---------------- |
| Node.js                  | v24.21.0 ✅      |
| npm                      | 11.19.0 ✅       |
| Python                   | 3.13.15 ✅       |
| Git                      | 2.55.0 ✅        |
| Bun                      | ❌ not installed |
| Docker                   | ❌ not installed |
| Postgres client (`psql`) | ❌ not installed |
| SQLite CLI               | ❌ not installed |
| Tesseract OCR            | ❌ not installed |
| Poppler (`pdftotext`)    | ❌ not installed |

---

## 2. Ground rules applied to every phase

From `AGENTS.md`, non-negotiable across all phases:

1. One backend, one database — web, mobile, WhatsApp are clients of the same API.
2. Roles Admin / HOD / Teacher / Student with server-enforced, branch- and enrollment-scoped permissions.
3. Uploaded files live in quarantine until technical validation **and** AI acceptance pass; rejected files are deleted.
4. File formats are supported through safe processing adapters; unsupported/invalid files are rejected clearly.
5. AI performs extraction, classification, subject detection, event understanding — behind the backend's acceptance gate.
6. The backend controls permissions, storage, and event expiry.
7. Expired events stay in the database and vanish from normal dashboards.
8. Student homepage = current/next class + relevant notes + upcoming events.
9. Teacher = Google profile photo + semester selector + simple dashboard.
10. Timetable cells show subject name only (no room numbers); each subject has one stable color.
11. HOD is limited to their authorized branch; Admin covers the platform.
12. Calendar lives in the sidebar, not the homepage.
13. UI stays minimal, responsive, easy to use.

---

## 3. Dependency graph

```mermaid
graph TD
  P0["Phase 0 — Repository hygiene"] --> P1
  P1["Phase 1 — Foundation & architecture decisions"] --> P2
  P1 --> P3
  P2["Phase 2 — Identity, roles & scoped access"] --> P3
  P1 --> P4
  P3["Phase 3 — Academic core (branch/semester/subject/timetable)"] --> P4
  P1 --> P5
  P3 --> P5
  P4["Phase 4 — File ingestion, OCR & AI"] --> P6
  P4 --> P7
  P3 --> P7
  P6["Phase 6 — Notes, resources & events"] --> P8
  P5 --> P8
  P3 --> P8
  P7["Phase 7 — Role dashboards"] --> P9
  P8 --> P9
  P7 --> P10
  P8 --> P10
  P9["Phase 9 — Mobile client"] --> P11
  P8 --> P11
  P10["Phase 10 — WhatsApp channel"] --> P12
  P11["Phase 11 — Hardening, QA & launch"]
  P12["Phase 11 — Hardening, QA & launch"]
```

---

## 4. Phase status overview

| Phase | Name                                                | Depends on | Status                                                                                                                                                                                                                                                                                                                                                                                       |
| ----- | --------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Repository hygiene & secret rotation                | —          | 🟢 **Complete** — Phase 1A: git init, ignore rules, editor config, README, secret scanning. Secret rotation + file deletion outstanding in Phase 1B                                                                                                                                                                                                                                          |
| 1     | Foundation & architecture decisions                 | 0          | 🟡 **In progress** — Phase 1A + 1B done (monorepo, tooling, ADRs); Phase 1C done (PostgreSQL schema + migrations, RBAC policy, scoped API accessors, isolated test database); Phase 1D done (storage adapters with the quarantine/permanent separation, API foundation — request IDs, validation, pagination, structured logging, CI workflow). Task 1.1 (secret rotation) still outstanding |
| 2     | Identity, roles & scoped access                     | 1          | 🟢 **Complete** — P2.1–P2.4 complete: auth contracts/config, Prisma migrations `20261203180000` & `20261203200000`, Google OAuth PKCE/state/nonce, opaque hashed sessions & CSRF, student registration/verification, scoped teacher approval, Admin HOD/user management, WhatsApp OTP linking APIs & minimal web UI                                                                          |
| 3     | Academic core: branch, semester, subject, timetable | 1, 2       | 🟢 **Complete** — Branch/semester/section/subject CRUD, server-owned stable subject color slots, timetable CRUD with conflict detection (no room numbers in payloads), role-scoped current/next class resolution, and minimal `/timetable` web view                                                                                                                                          |
| 4     | File ingestion, validation, OCR & AI pipeline       | 1, 3       | 🟢 **Complete** — Quarantine-first upload pipeline, magic-byte validation, Python extraction (PDF 3-page + adaptive expansion, DOCX/XLSX/PPTX/TXT), AI provider adapter & backend acceptance gate, SHA-256 duplicate & version tracking, review queue, and authenticated content streaming                                                                                                   |
| 5     | Notes & resources library                           | 3, 4       | 🟢 **Complete** — Scoped `/library/*` APIs (search, relevant/recent/bookmarked, version history, metadata correction), `file_bookmarks` migration `20261203220000`, and minimal `/notes` web library with in-browser PDF viewer                                                                                                                                                              |
| 6     | Events, expiry & calendar                           | 3, 4       | ⬜ Not started                                                                                                                                                                                                                                                                                                                                                                               |
| 7     | Role dashboards (Student / Teacher / HOD / Admin)   | 2, 3, 5, 6 | ⬜ Not started                                                                                                                                                                                                                                                                                                                                                                               |
| 8     | WhatsApp channel                                    | 1, 3, 6    | ⬜ Not started                                                                                                                                                                                                                                                                                                                                                                               |
| 9     | Mobile client                                       | 1, 3, 7    | ⬜ Not started                                                                                                                                                                                                                                                                                                                                                                               |
| 10    | QA, security, performance & deployment              | 1–9        | ⬜ Not started                                                                                                                                                                                                                                                                                                                                                                               |

Status legend: ⬜ Not started · 🟡 In progress · 🟢 Complete · 🔴 Blocked

---

## 5. Phase detail

### Phase 0 — Repository hygiene & secret rotation

**Status:** 🟢 Complete (Phase 1A) · **Depends on:** —

Completed:

- Full repository inspection (frontend, backend, database, dependencies, APIs, tests).
- Root [`AGENTS.md`](../AGENTS.md) created with architecture and product rules.
- This build plan created.
- **Phase 1A** — git initialized on `main` with a baseline commit; `.gitignore`, `.editorconfig`,
  `.gitattributes`, `README.md` added; credential file excluded and left untracked; `.gitleaks.toml`
  plus a local pre-commit hook and a CI secret-scan workflow configured; scans clean on tracked
  files and history.

Remaining (Phase 1B, task 1.1):

- **Rotate the Google OAuth secret** in Google Cloud and delete the local file. It is currently
  ignored by git but still present in plaintext on disk, so it must be treated as compromised.

### Phase 1 — Foundation & architecture decisions

**Status:** 🟡 In progress — Phase 1A (repository hygiene), 1B (monorepo + decisions), 1C (database + RBAC enforcement), and 1D (storage + API foundation) complete; 1.1 outstanding · **Depends on:** Phase 0

**Objective:** Turn the empty repository into a runnable, safe, testable foundation with the
architecture decisions locked and recorded — without building product features yet.

**Tasks**

| #    | Task                                                                                                                                                                                                                                                                                                                         | Notes                                                                                       | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1  | **Rotate and untrack the Google OAuth secret.** Rotate in Google Cloud, delete the JSON from the working tree, add `*.apps.googleusercontent.com.json` and `.env*` (except `.env.example`) to `.gitignore`, document env var names.                                                                                          | Closes P1. Highest priority.                                                                | 🟡 **Partial** (Phase 1A): ignore rules + env var names done; **rotation and deletion outstanding** — needs the owner in Google Cloud.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 1.2  | **Initialize git:** `git init`, `.gitignore`, `.editorconfig`, LICENSE, README, baseline commit, protected `main` branch, optional secret scanning in CI.                                                                                                                                                                    | Closes P2.                                                                                  | 🟡 **Partial** (Phase 1A): git init on `main`, `.gitignore`, `.editorconfig`, `.gitattributes`, README, baseline commit, and gitleaks (local hook + CI workflow) done. LICENSE and remote/branch protection still outstanding.                                                                                                                                                                                                                                                                                                                                                              |
| 1.3  | **Resolve open decisions D1–D8** (§6) and write ADRs to `docs/adr/`.                                                                                                                                                                                                                                                         | Closes P3. Blocks all later phases.                                                         | 🟡 **Partial** (Phase 1B + 1C + 1D): D1, D2, D3, D4, and D8 decided with ADRs; D5, D6, D7 still open. 12 ADRs written.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 1.4  | **Scaffold the monorepo** per `AGENTS.md` §3 (`apps/web`, `apps/api`, `apps/mobile`, `services/ai`, `packages/{contracts,config,auth,storage,ingest}`) with workspace tooling, shared TypeScript config, lint/format, consistent naming.                                                                                     | Closes P3.                                                                                  | 🟢 **Done** (Phase 1B): npm workspaces, 5 shared packages, Express API, Next.js web, FastAPI AI service, Flutter shell. ADR-0001.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 1.5  | **Config & secrets module:** schema-validated env loading (e.g. zod), `.env.example`, fail-fast on missing required config, secrets never logged.                                                                                                                                                                            |                                                                                             | 🟢 **Done** (Phase 1B): `packages/config` (zod), root `.env.example`, `redactEnv`, production fail-fast; 7 tests. ADR-0008.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 1.6  | **Database baseline:** migration tool + first migration for `users`, `roles`, `branches`, `semesters`, `subjects`, `subject_color_slots`, `sections`, `enrollments`, `timetable_entries`, `notes`, `files`, `file_ai_results`, `events`, `audit_log`, `whatsapp_sessions`. Seed one Admin/HOD/Teacher/Student for local dev. | Closes P4. Design for event expiry fields from the start.                                   | 🟢 **Done** (Phase 1C): PostgreSQL + Prisma 7.10.1 (`packages/database`). Schema with `universities`, `colleges`, `branches`, `roles`, `users`, `hod_branches`, `semesters`, `subject_color_slots`, `subjects`, `sections`, `section_subjects`, `enrollments`, `teacher_assignments`, `timetable_entries`, `notes`, `files`, `file_ai_results`, `events`, `audit_logs`, `whatsapp_sessions`. First migration applied; roles + colour slots seeded; demo seed with one user per role. `events.expires_at` and the quarantine/permanent file keys are in place from the start. ADR-0010.      |
| 1.7  | **RBAC policy module:** one shared permission module implementing the `AGENTS.md` §4 matrix, with branch/enrollment scoping helpers and unit tests. No UI-only enforcement.                                                                                                                                                  | Closes P5 (backend half).                                                                   | 🟢 **Done** (Phase 1C): `packages/auth` holds the capability × scope-strategy matrix (16 capabilities, 11 strategies) with 34 unit tests. The scope is resolved server-side from the database (`packages/database/src/principal.ts`) and applied inside the query (`scope-where.ts`); `apps/api` enforces it with `requireCapability` (401/403, fail-closed) and scoped accessors. 19 database-backed tests prove branch, college, assignment, and enrollment isolation. ADR-0011.                                                                                                          |
| 1.8  | **Storage abstraction:** `packages/storage` with `quarantine`, `permanent`, `delete`, `cleanupExpired`; local-disk adapter now, object-store adapter later. Quarantine and permanent roots are physically separate paths.                                                                                                    | Closes P6 (backend seam). Makes "never promote before acceptance" structurally enforceable. | 🟢 **Done** (Phase 1D): `packages/storage` holds the `StorageAdapter` port with `writeQuarantine`, `promote`, `read`, `delete`, `exists`, `listQuarantine`, and `cleanupExpired` — **there is no `writePermanent`**. The local-filesystem adapter (two directories) and the S3-compatible adapter (two key prefixes) are held to the same contract tests. A promotion requires an explicit accepted processing result, verifies the checksum, and a rejected file is deleted from quarantine and never reaches permanent storage. ADR-0012.                                                 |
| 1.9  | **API skeleton:** health endpoint, error envelope, request validation, auth middleware stub, request IDs, structured logging, pagination helper.                                                                                                                                                                             | Closes P10.                                                                                 | 🟢 **Done** (Phase 1B + 1C + 1D): Express app, `GET /health`, shared failure envelope, CORS, structured logger with secret-safe error handling. Phase 1C added the authorization middleware (`requireCapability`, fail-closed 401/403) and the scoped accessors for notes, events, and timetable. Phase 1D added request IDs (in the header and in the failure envelope), zod-based input validation, a pagination helper with shared page metadata, one structured log line per request, and the centralized configuration (`packages/config` → `AppConfig`).                              |
| 1.10 | **Test harness & CI skeleton:** unit + integration test setup, isolated test database, CI workflow running lint + tests.                                                                                                                                                                                                     |                                                                                             | 🟢 **Done** (Phase 1B + 1C + 1D): Node test runner + 129 TS tests, pytest + 2 Python tests, ESLint/Prettier/tsc/ruff/mypy gates all green. Phase 1C added the **isolated test database**: `npm run test:db` starts a disposable real PostgreSQL, creates a uniquely named database, applies the migrations, runs the 19 database-backed tests, and drops the database again. Phase 1D added the **CI workflow** (`.github/workflows/ci.yml`): lint, typecheck, and tests for the TypeScript stack, the database-backed tests in their own job, and ruff/mypy/pytest for the Python service. |
| 1.11 | **Docs baseline:** update `AGENTS.md` §2/§3 to reflect the now-decided stack, add `README.md`, `docs/adr/`, environment setup guide.                                                                                                                                                                                         | Environment setup guide lives in the root README plus per-app READMEs.                      | 🟢 **Done** (Phase 1B + 1C + 1D): README rewritten with the real stack, `AGENTS.md` §2/§3 updated, `docs/adr/` with 12 ADRs plus an index.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Exit criteria**

- A clean clone installs and runs; `main` is green in CI.
- No credential is present in the working tree or git history; the old secret is rotated and invalid.
- The schema migration applies and the four roles can be seeded.
- Quarantine storage is proven by a test: a file written to quarantine never appears in permanent
  storage until an explicit promotion call.
- D1–D8 are decided and each has an ADR.

### Phase 2 — Identity, roles & scoped access

**Depends on:** Phase 1 (including Task 1.1 OAuth secret rotation before live OAuth testing) · **Status:** 🟢 Complete (P2.1–P2.4 + minimal web verification/linking UI) · **ADR:** [ADR-0013](../adr/0013-authentication-and-sessions.md)

**Scope & Architecture Rules:**

1. **Google OAuth + Server-Side Email Verification + Photo Sync:**
   - Google OAuth 2.0 Authorization Code flow with PKCE (`S256`), server-generated `state` (CSRF), and `nonce` (ID token replay protection) behind an `OAuthProviderAdapter`.
   - Server-side validation of `email_verified === true` on the verified Google ID token / userinfo; unverified emails are rejected.
   - Automatic synchronization of `photoUrl` (`picture` claim), `name`, `googleId`, `emailVerified`, and `emailVerifiedAt` on login.
2. **Opaque Server-Side Sessions:**
   - Random 32-byte opaque session tokens; PostgreSQL stores **only SHA-256 `tokenHash`** (never plaintext tokens).
   - Configurable TTL (`expiresAt`) and explicit revocation (`revokedAt`, `revokedReason`, single logout and revoke-all).
   - **Web:** `HttpOnly; SameSite=Lax; Path=/` cookie (`Secure` in production/HTTPS).
   - **Mobile:** `Authorization: Bearer <token>` stored in OS-backed secure storage (`flutter_secure_storage`), never `SharedPreferences`.
3. **Separate Account Status, Student Enrollment Verification & Scoped Teacher Approval (no global `approvalStatus`):**
   - **Account status** (`User.accountStatus`: `active | suspended | deactivated`): checked by `resolvePrincipal`.
   - **Student enrollment verification** (`Enrollment.verificationStatus`: `pending | verified | rejected`, `verifiedById`, `verifiedAt`): students submit academic registration (branch, semester, section, `rollNumber` in `StudentProfile`); an authorized Teacher (for their assigned section) or HOD (for their authorized branch) verifies or rejects. `resolvePrincipal` grants student scopes **only** for `active` + `verified` enrollments.
   - **Scoped teacher role approval** (`TeacherApproval` per `(teacherId, branchId)` with `pending | approved | rejected`, `decidedById`, `decidedAt`): an HOD (authorized in `hod_branches`) or Admin approves/rejects teachers for a branch. `resolvePrincipal` grants teacher assignments **only** for branches with an `approved` `TeacherApproval`.
4. **Dedicated WhatsApp Number Linking (separate from `whatsapp_sessions`):**
   - `WhatsAppAccount` (`phoneE164` `@unique`, `isVerified`, `verifiedAt`, `revokedAt`) and `WhatsAppVerification` (`otpHash`, `channel: whatsapp | sms`, `expiresAt`, `attemptCount`, `maxAttempts`, `resendCount`, `lastSentAt`, `consumedAt`).
   - E.164 phone normalization and uniqueness enforcement (`409 CONFLICT` on duplicate verified phone).
   - OTP delivery via `OtpDeliveryAdapter` (WhatsApp / SMS), hashed OTP storage, expiry (10 min), attempt limits (max 5), and resend cooldown/rate limits.
   - Unverified numbers are blocked from WhatsApp bot access; `whatsapp_sessions` is never used as proof of ownership.
5. **Audit Logging:**
   - Append-only `audit_logs` records for `login`, `logout`, `authorize` (role assignments, HOD branch grants, teacher approvals, student verifications, WhatsApp link), and `reject` actions.

**Prisma Schema Plan (New Migration — never edit `20261203140000_init`):**

- `enum AccountStatus { active suspended deactivated }`
- `enum VerificationStatus { pending verified rejected }`
- `enum OtpChannel { whatsapp sms }`
- Alter `User`: add `accountStatus AccountStatus @default(active)`, `emailVerified Boolean @default(false)`, `emailVerifiedAt DateTime?`.
- Add `Session` (`sessions`): `id`, `userId`, `tokenHash` (`@unique`), `surface` (`web | mobile`), `userAgent`, `ipAddress`, `expiresAt`, `revokedAt`, `revokedReason`, `createdAt`.
- Add `OAuthTransaction` (`oauth_transactions` or signed `HttpOnly` cookie): `state` (`@unique`), `nonce`, `codeVerifierHash`/`encrypted`, `surface`, `expiresAt`.
- Add `StudentProfile` (`student_profiles`): `id`, `userId` (`@unique`), `rollNumber`, `branchId`, `createdAt`, `updatedAt` (`@@unique([branchId, rollNumber])`).
- Alter `Enrollment`: add `verificationStatus VerificationStatus @default(pending)`, `verifiedById String?`, `verifiedAt DateTime?`, `rejectionReason String?`.
- Add `TeacherApproval` (`teacher_approvals`): `id`, `teacherId`, `branchId`, `status VerificationStatus @default(pending)`, `decidedById String?`, `decidedAt DateTime?`, `rejectionReason String?`, `createdAt`, `updatedAt` (`@@unique([teacherId, branchId])`).
- Add `WhatsAppAccount` (`whatsapp_accounts`): `id`, `userId`, `phoneE164` (`@unique`), `isVerified Boolean @default(false)`, `verifiedAt DateTime?`, `revokedAt DateTime?`, `createdAt`, `updatedAt`.
- Add `WhatsAppVerification` (`whatsapp_verifications`): `id`, `userId`, `phoneE164`, `channel OtpChannel`, `otpHash`, `expiresAt`, `attemptCount Int @default(0)`, `maxAttempts Int @default(5)`, `resendCount Int @default(0)`, `lastSentAt DateTime`, `verifiedAt DateTime?`, `consumedAt DateTime?`, `createdAt`.

**API Contracts (`packages/contracts` & `apps/api`):**

- `GET /auth/google/start?surface=web|mobile` — issues PKCE + `state` + `nonce`, redirects to Google.
- `GET /auth/google/callback` — validates `state`, PKCE, `nonce`, and `email_verified === true`; syncs `photoUrl`; creates hashed `Session`; sets cookie (web) or issues bearer session (mobile); logs `login`.
- `POST /auth/logout` & `POST /auth/logout-all` — revokes current or all sessions; clears cookie; logs `logout`.
- `GET /auth/me` — returns authenticated user profile (`id`, `email`, `name`, `photoUrl`, `role`, `accountStatus`, `emailVerified`, `whatsappAccount`, scoped summaries).
- `POST /students/register` — authenticated student submits `branchId`, `semesterId`, `sectionId`, `rollNumber` → creates `StudentProfile` + `pending` `Enrollment`.
- `POST /auth/whatsapp/link/request` — authenticated user requests OTP for normalized E.164 phone via `whatsapp` or `sms` (cooldown + rate-limited).
- `POST /auth/whatsapp/link/verify` — verifies OTP within expiry & attempt limit; creates verified `WhatsAppAccount`; rejects duplicate `phoneE164` with `409 CONFLICT`; logs `authorize`.
- `GET /users`, `PATCH /users/:id/role`, `PATCH /users/:id/status`, `PUT /users/:id/hod-branches` — Admin-only (`users.manage`, `platform.manage`); logs `authorize`.
- `POST /teacher-approvals/request`, `POST /teacher-approvals/:id/approve`, `POST /teacher-approvals/:id/reject` — scoped to Admin or HOD (`hod_branches`); logs `authorize`/`reject`.
- `POST /enrollments/:id/verify`, `POST /enrollments/:id/reject` — scoped to Teacher (assigned section + approved teacher) or HOD (authorized branch) or Admin; logs `authorize`/`reject`.

**Phase 2 Acceptance Criteria:**

- Each role sees and acts only within its server-resolved scope; cross-branch HOD actions and unassigned-section teacher actions return `403 FORBIDDEN`.
- Unverified students and unapproved teachers have empty academic scopes and are denied access to class/subject resources (`403 FORBIDDEN`).
- Google OAuth rejects unverified emails (`email_verified: false`), enforces `state`/`nonce`/PKCE, and syncs `photoUrl`.
- Session tokens are stored hashed only; revoked or expired sessions immediately return `401 UNAUTHORIZED`.
- WhatsApp phone linking enforces E.164 normalization, uniqueness (`409` on duplicate), OTP expiry, attempt limits, and resend limits; `whatsapp_sessions` is never used as ownership proof.
- Audit log records exist for `login`, `logout`, role/branch grants, approvals, rejections, and WhatsApp linking.
- Automated tests cover all of the above (unit + `npm run test:db` against PostgreSQL).

### Phase 3 — Academic core

**Depends on:** Phases 1, 2 · **Status:** 🟢 Complete

Branch / semester / section CRUD · subject catalog with **stable per-subject color slots** (server-owned, never computed per render) · timetable CRUD and queries · **timetable cell = subject name only, no room number** · "current class" and "next class" resolution by role (student: own class; teacher: own subjects) · timetable API contract shared by web/mobile/WhatsApp.

**Exit criteria:** the same subject always renders in the same color across all clients; timetable payloads contain no room numbers in cells; current/next class resolution is covered by tests.

### Phase 4 — File ingestion, validation, OCR & AI

**Depends on:** Phases 1, 3 · **Status:** 🟢 Complete · **ADRs:** [ADR-0014](../adr/0014-document-extraction-and-ocr.md), [ADR-0015](../adr/0015-ai-provider-and-acceptance-gate.md)

Upload endpoint (auth, size/type limits, rate limiting) · **quarantine-first** storage path ·
format validation adapters (PDF, DOCX, PPTX, XLSX, TXT/MD, images) with magic-byte checks ·
extraction/OCR adapters (native text preferred, OCR for scans) run with timeouts and size ceilings ·
AI provider adapter covering **extraction, classification, subject detection, event understanding** ·
**AI acceptance gate** (required fields, subject resolution or explicit unresolved flag, confidence
threshold) · promotion to permanent storage on accept · **deletion of rejected files** with clear
rejection reasons (unsupported / invalid / AI-rejected) · scheduled temporary-file cleanup ·
audit trail of AI output, model, prompt version, confidence.

**Exit criteria:** an invalid file is rejected with a specific reason and **no permanent copy
exists**; a valid file is promoted only after the acceptance gate passes; a stalled upload is
reaped by the cleanup job.

### Phase 5 — Notes & resources library

**Depends on:** Phases 3, 4 · **Status:** 🟢 Complete

Notes created from accepted uploads · tagging to subjects/semesters/branches · visibility and
scoping per role · relevance rules powering "relevant notes" for a student · listing, filtering,
and search.

**Exit criteria:** a student's "relevant notes" list is computed server-side and respects class and
subject scope.

### Phase 6 — Events, expiry & calendar

**Depends on:** Phases 3, 4 · **Status:** ⬜ Not started

Event CRUD and schema with explicit expiry fields · events created/updated from AI-understood
uploads · **expiry filtering in every dashboard query** · **expired events retained in the database**
but excluded from normal dashboards · explicit historical/report queries for admins · calendar view
exposed **in the sidebar**, not the homepage · upcoming-events feed for the student homepage.

**Exit criteria:** an event past its expiry is still queryable in the database and by admin
historical queries, but appears in no dashboard or homepage feed; expiry is never decided client-side.

### Phase 7 — Role dashboards

**Depends on:** Phases 2, 3, 5, 6 · **Status:** ⬜ Not started

Student homepage (**current/next class, relevant notes, upcoming events**) · teacher dashboard
(**Google profile photo, semester selector, simple dashboard**) · HOD console scoped to the
authorized branch · admin platform console · shared design tokens and minimal responsive layout ·
empty/loading/error states · accessibility baseline.

**Exit criteria:** each homepage shows exactly its specified blocks; HOD views never leak other
branches; the calendar is reachable from the sidebar and absent from the homepage.

### Phase 8 — WhatsApp channel

**Depends on:** Phases 1, 3, 6 · **Status:** ⬜ Not started

WhatsApp Cloud API webhook adapter · message-to-command routing · **all commands call the same API
and domain services** (no direct DB access) · identity linking by phone number · consent and
opt-out handling · reply formatting for timetable, notes, and events using the same subject colors
and expiry rules.

**Exit criteria:** a WhatsApp user receives the same timetable, notes, and event results as the web
client, with expired events excluded.

### Phase 9 — Mobile client

**Depends on:** Phases 1, 3, 7 · **Status:** ⬜ Not started

Mobile client over the same API (no new backend) · student and teacher home screens · timetable
view with subject names and stable colors · notes and events views with the same expiry rules ·
offline caching / stale-data handling · deep links and push notifications (optional, later).

**Exit criteria:** mobile and web return identical data for the same scope; no business logic is
duplicated on-device.

### Phase 10 — QA, security, performance & deployment

**Depends on:** Phases 1–9 · **Status:** ⬜ Not started

Security review (auth, upload abuse, injection, secret handling, rate limits) · RBAC regression
suite across all roles · ingestion fuzz/negative tests · performance pass on dashboard and timetable
queries · storage lifecycle audit (quarantine TTL, orphan sweep) · database backup/restore ·
observability (logs, metrics, error tracking, alerts) · deployment pipeline and environment
separation · runbooks and user documentation.

**Exit criteria:** documented security and RBAC sign-off; backups restore successfully; every role's
end-to-end journey passes in staging.

---

## 6. Technology decisions

Decided decisions link to their ADR. Open decisions still need one before the phase that
depends on them starts.

| ID  | Decision                     | Outcome                                                                                                                                                         | Status                                                                 |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| D1  | Backend language & framework | **Express 5 + TypeScript** on Node 24 (ESM). FastAPI is reserved for the AI service only.                                                                       | ✅ Decided — [ADR-0003](../adr/0003-backend-api-express-typescript.md) |
| D2  | Database                     | **PostgreSQL + Prisma 7** — relational fit for timetable/enrollment/branch scoping; run locally with `prisma dev` (development) and `embedded-postgres` (tests) | ✅ Decided — [ADR-0010](../adr/0010-postgresql-and-prisma.md)          |
| D3  | Frontend web stack           | **Next.js 16 (App Router) + React 19 + TypeScript**                                                                                                             | ✅ Decided — [ADR-0002](../adr/0002-web-client-nextjs.md)              |
| D4  | Mobile stack                 | **Flutter / Dart** — a thin client over the same API                                                                                                            | ✅ Decided — [ADR-0005](../adr/0005-mobile-client-flutter.md)          |
| D5  | Auth                         | Google OAuth with PKCE + opaque hashed server-side sessions, role-specific verification, and dedicated WhatsApp OTP linking                                     | ✅ Decided — [ADR-0013](../adr/0013-authentication-and-sessions.md)    |
| D6  | OCR / extraction engines     | Native parsers first, OCR adapter for scans, one cloud OCR fallback behind the same interface                                                                   | ⬜ **Open** — needed in Phase 4                                        |
| D7  | AI provider & model          | Provider-agnostic adapter behind the Python AI service; provider chosen in Phase 4                                                                              | ⬜ **Open** — needed in Phase 4                                        |
| D8  | Storage backend              | S3-compatible in production; local-disk adapter in development — one port, two adapters, no write path into permanent storage                                   | ✅ Decided — [ADR-0012](../adr/0012-storage-backends.md)               |

Additional decisions taken in Phase 1B and recorded as ADRs: monorepo layout and npm
workspaces ([0001](../adr/0001-monorepo-layout-and-workspaces.md)), the Python FastAPI AI
service ([0004](../adr/0004-ai-service-fastapi-python.md)), shared TypeScript configuration
([0006](../adr/0006-typescript-shared-configuration.md)), linting and formatting
([0007](../adr/0007-linting-and-formatting.md)), configuration and secret handling
([0008](../adr/0008-configuration-and-secrets.md)), and cross-language API contracts
([0009](../adr/0009-service-contracts.md)). Phase 1C added the database and access-control
decisions: PostgreSQL with Prisma 7 ([0010](../adr/0010-postgresql-and-prisma.md)) and the
RBAC policy model ([0011](../adr/0011-rbac-policy-model.md)). Phase 1D added the storage
decision: one storage port with a local-filesystem and an S3-compatible adapter
([0012](../adr/0012-storage-backends.md)).

Also to confirm: canonical repository/directory name (P7), and whether WhatsApp uses the Cloud API
or a business-provider integration.

---

## 7. Risks

| Risk                                          | Impact | Mitigation                                                                                                  |
| --------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| Scope creep across three clients              | High   | Build the backend once; clients are adapters over it. Phase order enforces this.                            |
| AI output accepted blindly                    | High   | Acceptance gate with required fields, subject resolution, and confidence threshold; rejected files deleted. |
| Stale permanent files from a crashed pipeline | Medium | Quarantine-only upload path; explicit promotion; scheduled cleanup of temporary files.                      |
| Expiry logic drifting between clients         | Medium | Backend computes and filters; clients never decide expiry.                                                  |
| Subject color drift between surfaces          | Medium | Server-owned color slot per subject; a shared color map used by web, mobile, and WhatsApp.                  |
| Secret leakage recurrence                     | High   | Phase 1 secret rotation, `.gitignore`, env-only config, CI secret scanning, pre-commit guard.               |
| Missing local DB/OCR tooling blocking setup   | Medium | Resolve D2/D6 first; provide a documented install path; keep OCR pluggable.                                 |
| Undocumented decisions resurfacing later      | Medium | ADRs for every hard-to-reverse choice; AGENTS.md kept current.                                              |

---

## 8. Current completion summary

| Phase                                   | Completion                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — Repository hygiene                  | 🟢 Complete — Phase 1A: git init on `main`, ignore rules, editor config, README, gitleaks (local hook + CI). **OAuth secret rotation and local file deletion still outstanding.**                                                                                                                                                                                            |
| 1 — Foundation & architecture decisions | 🟡 In progress — **Phase 1A + 1B + 1C + 1D complete** (monorepo, tooling, ADRs, config module, API skeleton, PostgreSQL schema + migrations, RBAC policy, scoped API accessors, isolated test database, storage adapters with the quarantine/permanent separation, request IDs + validation + pagination + structured logging, CI workflow). Remaining: 1.1 secret rotation. |
| 2 — Identity, roles & scoped access     | 🟢 Complete — P2.1–P2.4 (contracts/config, schema/migrations/queries, Google OAuth + sessions + CSRF + `/auth/*`, student/teacher/HOD/Admin verification & WhatsApp OTP linking APIs + minimal web UI)                                                                                                                                                                       |
| 3 — Academic core                       | 🟢 Complete — Branch/semester/section/subject CRUD, server-owned color slots, timetable CRUD + conflict detection (no room numbers), current/next class resolution, `/timetable` web view                                                                                                                                                                                    |
| 4 — File ingestion, OCR & AI            | 🟢 Complete — Quarantine-first upload, magic-byte validation, Python extraction (3-page adaptive PDF, DOCX/XLSX/PPTX/TXT), AI acceptance gate, duplicate/version tracking, review queue, authenticated streaming                                                                                                                                                             |
| 5 — Notes & resources                   | 🟢 Complete — Scoped `/library/*` APIs, `file_bookmarks` migration `20261203220000`, `/notes` web library + inline PDF viewer                                                                                                                                                                                                                                                |
| 6 — Events, expiry & calendar           | ⬜ 0%                                                                                                                                                                                                                                                                                                                                                                        |
| 7 — Role dashboards                     | ⬜ 0%                                                                                                                                                                                                                                                                                                                                                                        |
| 8 — WhatsApp channel                    | ⬜ 0%                                                                                                                                                                                                                                                                                                                                                                        |
| 9 — Mobile client                       | ⬜ 0%                                                                                                                                                                                                                                                                                                                                                                        |
| 10 — QA, security & launch              | ⬜ 0%                                                                                                                                                                                                                                                                                                                                                                        |

**Overall:** the foundation (repository, monorepo, decisions, database, access control) is in place;
no product feature code exists yet.
