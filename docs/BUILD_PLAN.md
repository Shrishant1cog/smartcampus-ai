# SmartCampus AI — Build Plan

**Status date:** 2026-12-03
**Plan owner:** engineering
**Governing rules:** [`AGENTS.md`](../AGENTS.md) at the repository root — this plan implements it.

---

## 1. Current state (verified by inspection)

The repository was inspected end to end on 2026-12-03 and was **empty apart from one file**.
Phase 1A has since added repository hygiene, governance docs, and secret scanning — there is still
**no application code**.

| Area inspected | Finding |
|---|---|
| Frontend | **None.** No `apps/`, no React/Vue/Next project, no components, no styles, no build config. |
| Backend | **None.** No server entry point, no route handlers, no service layer, no `package.json`, no lockfile, no `.env`. |
| Database | **None.** No schema, migrations, ORM config, or connection code. No DB server reachable (no `psql`, no `sqlite3`, no Docker). |
| Dependencies | **None.** No manifest of any kind (`package.json`, `pyproject.toml`, `requirements.txt`, `pom.xml`). |
| APIs | **None.** No REST/RPC endpoints, no OpenAPI spec, no API client. |
| Tests | **None.** No test files, no test runner config, no CI workflow. |
| Repo hygiene | **Done in Phase 1A.** Git initialized on `main`; `.gitignore`, `.editorconfig`, `.gitattributes`, `README.md`, `.gitleaks.toml`, `.githooks/pre-commit`, and a CI secret-scan workflow are in place. No LICENSE yet, no Docker. |
| Credential file | `client_secret_<project-id>-….apps.googleusercontent.com.json` — a **plaintext Google OAuth client secret**. Present on disk but **git-ignored and untracked** since Phase 1A. Rotation and deletion are still outstanding. |

### 1.1 Problems identified

| # | Problem | Severity | Resolution |
|---|---|---|---|
| P1 | **Leaked Google OAuth client secret committed in plaintext at the repo root.** Anyone with the file can impersonate the app's OAuth client. | High | Rotate the secret in Google Cloud, delete the file from the working tree, add to `.gitignore`, load via env var only (Phase 1, task 1.1). |
| P2 | **No version control.** No git repo, no history, no branches, no reviews, no rollback safety. | High | `git init`, `.gitignore`, baseline commit, protected `main` (Phase 1, task 1.2). |
| P3 | **No stack decision on record.** Web, mobile, backend, database, OCR, and AI provider are all undecided; every downstream phase depends on these choices. | High | Decide D1–D8 in Phase 1 and record them as ADRs before implementation. |
| P4 | **No domain data model.** Branch/semester/subject/section/enrollment/timetable/note/file/event relationships are undefined. | High | Baseline schema + migrations in Phase 1, extended per phase. |
| P5 | **No auth/RBAC foundation**, yet role scoping is a core product rule. | High | Auth + shared policy module with tests in Phases 1–2. |
| P6 | **No ingestion pipeline**, so the "never permanently store before validation + AI acceptance" rule has no enforcement point. | High | Storage abstraction + quarantine in Phase 1; full pipeline in Phase 4. |
| P7 | **Folder name does not match the project** (`SkillLab` vs. SmartCampus AI) and the workspace path may be renamed later. | Low | Decide the canonical repo name/directory in Phase 1; all in-repo paths must not assume the current absolute path. |
| P8 | **OCR/processing tooling absent locally** — no Tesseract, no `pdftotext`, no Poppler. | Medium | Keep OCR behind adapters; do not hardwire a local binary as the only path (Phase 4). |
| P9 | **No local DB/container runtime** — no Docker, no Postgres client installed. | Medium | Resolve with D2; if Postgres is chosen, plan a documented install path or use a hosted/embedded dev instance. |
| P10 | **No observability, error envelope, or logging convention** — no way to diagnose failures across three clients. | Medium | API skeleton with structured errors, request IDs, and logging in Phase 1. |

### 1.2 Reusable code identified

**None.** No file-management, OCR, or AI code exists to reuse or preserve. This is the central
finding for the "preserve working implementations" rule: there is nothing to preserve yet, so the
rule translates into *"build the reusable pieces once, behind adapters, and do not replace them
later."* The architecture reserves those three seams from day one:

- `packages/storage` — file-management seam (quarantine vs. permanent, deletion, cleanup).
- `packages/ingest` — validation + OCR seam (format adapters, safe processing).
- `packages/ai` — AI seam (extraction, classification, subject detection, event understanding).

When these phases land, later phases must **extend the adapters, not fork them**.

### 1.3 Toolchain available on this machine

| Tool | Status |
|---|---|
| Node.js | v24.21.0 ✅ |
| npm | 11.19.0 ✅ |
| Python | 3.13.15 ✅ |
| Git | 2.55.0 ✅ |
| Bun | ❌ not installed |
| Docker | ❌ not installed |
| Postgres client (`psql`) | ❌ not installed |
| SQLite CLI | ❌ not installed |
| Tesseract OCR | ❌ not installed |
| Poppler (`pdftotext`) | ❌ not installed |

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

| Phase | Name | Depends on | Status |
|---|---|---|---|
| 0 | Repository hygiene & secret rotation | — | 🟢 **Complete** — Phase 1A: git init, ignore rules, editor config, README, secret scanning. Secret rotation + file deletion outstanding in Phase 1B |
| 1 | Foundation & architecture decisions | 0 | ⬜ Not started |
| 2 | Identity, roles & scoped access | 1 | ⬜ Not started |
| 3 | Academic core: branch, semester, subject, timetable | 1, 2 | ⬜ Not started |
| 4 | File ingestion, validation, OCR & AI pipeline | 1, 3 | ⬜ Not started |
| 5 | Notes & resources library | 3, 4 | ⬜ Not started |
| 6 | Events, expiry & calendar | 3, 4 | ⬜ Not started |
| 7 | Role dashboards (Student / Teacher / HOD / Admin) | 2, 3, 5, 6 | ⬜ Not started |
| 8 | WhatsApp channel | 1, 3, 6 | ⬜ Not started |
| 9 | Mobile client | 1, 3, 7 | ⬜ Not started |
| 10 | QA, security, performance & deployment | 1–9 | ⬜ Not started |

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
**Status:** 🟡 In progress — Phase 1A (repository hygiene) complete; 1B onward not started · **Depends on:** Phase 0

**Objective:** Turn the empty repository into a runnable, safe, testable foundation with the
architecture decisions locked and recorded — without building product features yet.

**Tasks**

| # | Task | Notes | State |
|---|---|---|---|
| 1.1 | **Rotate and untrack the Google OAuth secret.** Rotate in Google Cloud, delete the JSON from the working tree, add `*.apps.googleusercontent.com.json` and `.env*` (except `.env.example`) to `.gitignore`, document env var names. | Closes P1. Highest priority. | 🟡 **Partial** (Phase 1A): ignore rules + env var names done; **rotation and deletion outstanding** — needs the owner in Google Cloud. |
| 1.2 | **Initialize git:** `git init`, `.gitignore`, `.editorconfig`, LICENSE, README, baseline commit, protected `main` branch, optional secret scanning in CI. | Closes P2. | 🟡 **Partial** (Phase 1A): git init on `main`, `.gitignore`, `.editorconfig`, `.gitattributes`, README, baseline commit, and gitleaks (local hook + CI workflow) done. LICENSE and remote/branch protection still outstanding. |
| 1.3 | **Resolve open decisions D1–D8** (§6) and write ADRs to `docs/adr/`. | Closes P3. Blocks all later phases. | ⬜ |
| 1.4 | **Scaffold the monorepo** per `AGENTS.md` §3 (`apps/web`, `apps/mobile`, `apps/whatsapp`, `packages/{api,db,ai,ingest,storage,ui}`) with workspace tooling, shared TypeScript config, lint/format, consistent naming. | Mobile/WhatsApp folders may start as thin placeholders to keep the layout honest. | ⬜ |
| 1.5 | **Config & secrets module:** schema-validated env loading (e.g. zod), `.env.example`, fail-fast on missing required config, secrets never logged. | | ⬜ |
| 1.6 | **Database baseline:** migration tool + first migration for `users`, `roles`, `branches`, `semesters`, `subjects`, `subject_color_slots`, `sections`, `enrollments`, `timetable_entries`, `notes`, `files`, `file_ai_results`, `events`, `audit_log`, `whatsapp_sessions`. Seed one Admin/HOD/Teacher/Student for local dev. | Closes P4. Design for event expiry fields from the start. | ⬜ |
| 1.7 | **RBAC policy module:** one shared permission module implementing the `AGENTS.md` §4 matrix, with branch/enrollment scoping helpers and unit tests. No UI-only enforcement. | Closes P5 (backend half). | ⬜ |
| 1.8 | **Storage abstraction:** `packages/storage` with `quarantine`, `permanent`, `delete`, `cleanupExpired`; local-disk adapter now, object-store adapter later. Quarantine and permanent roots are physically separate paths. | Closes P6 (backend seam). Makes "never promote before acceptance" structurally enforceable. | ⬜ |
| 1.9 | **API skeleton:** health endpoint, error envelope, request validation, auth middleware stub, request IDs, structured logging, pagination helper. | Closes P10. | ⬜ |
| 1.10 | **Test harness & CI skeleton:** unit + integration test setup, isolated test database, CI workflow running lint + tests. | | ⬜ |
| 1.11 | **Docs baseline:** update `AGENTS.md` §2/§3 to reflect the now-decided stack, add `README.md`, `docs/adr/`, environment setup guide. | README added in Phase 1A; stack sections still to update after 1.3. | 🟡 Partial |

**Exit criteria**
- A clean clone installs and runs; `main` is green in CI.
- No credential is present in the working tree or git history; the old secret is rotated and invalid.
- The schema migration applies and the four roles can be seeded.
- Quarantine storage is proven by a test: a file written to quarantine never appears in permanent
  storage until an explicit promotion call.
- D1–D8 are decided and each has an ADR.

### Phase 2 — Identity, roles & scoped access
**Depends on:** Phase 1 · **Status:** ⬜ Not started

Google OAuth sign-in (web) · account linking for students · role assignment and HOD branch
authorization · server-side session/token handling · teacher Google profile photo retrieval and
display · permission enforcement middleware applied to every route · denial tests per role ·
account/admin screens for role assignment.

**Exit criteria:** each role sees only its scope; a teacher outside the branch and a student from
another class are rejected by the API, not merely hidden in the UI.

### Phase 3 — Academic core
**Depends on:** Phases 1, 2 · **Status:** ⬜ Not started

Branch / semester / section CRUD · subject catalog with **stable per-subject color slots** (server-owned, never computed per render) · timetable CRUD and queries · **timetable cell = subject name only, no room number** · "current class" and "next class" resolution by role (student: own class; teacher: own subjects) · timetable API contract shared by web/mobile/WhatsApp.

**Exit criteria:** the same subject always renders in the same color across all clients; timetable payloads contain no room numbers in cells; current/next class resolution is covered by tests.

### Phase 4 — File ingestion, validation, OCR & AI
**Depends on:** Phases 1, 3 · **Status:** ⬜ Not started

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
**Depends on:** Phases 3, 4 · **Status:** ⬜ Not started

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

## 6. Open decisions (must be resolved in Phase 1)

| ID | Decision | Options | Recommendation | Status |
|---|---|---|---|---|
| D1 | Backend language & framework | Node + Fastify / NestJS; Python + FastAPI | Node + Fastify (or NestJS) — shares the TypeScript toolchain with the web client | ⬜ Open |
| D2 | Database | PostgreSQL; MySQL; SQLite (dev only) | PostgreSQL — relational fit for timetable/enrollment/branch scoping; note: no local server or Docker currently installed (P9) | ⬜ Open |
| D3 | Frontend web stack | React + Vite + TypeScript; Next.js | React + Vite SPA — lighter, and the API is already a separate backend | ⬜ Open |
| D4 | Mobile stack | React Native (Expo); Flutter | React Native/Expo — reuses the web TypeScript types and shared `packages/ui` | ⬜ Open |
| D5 | Auth | Google OAuth (required) + server sessions; add password/OTP later | Google OAuth with server-side sessions and role lookup | ⬜ Open |
| D6 | OCR / extraction engines | Tesseract; PaddleOCR; cloud OCR (Google Document AI, Textract); native parsers | Native parsers first, OCR adapter for scans, one cloud OCR fallback behind the same interface | ⬜ Open |
| D7 | AI provider & model | Google Gemini; Anthropic; OpenAI-compatible; local | Gemini — aligns with the existing Google integration; keep the provider behind `packages/ai` | ⬜ Open |
| D8 | Storage backend | Local disk (dev); S3-compatible object storage (prod) | S3-compatible in production; local-disk adapter in development | ⬜ Open |

Also to confirm: canonical repository/directory name (P7), and whether WhatsApp uses the Cloud API
or a business-provider integration.

---

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope creep across three clients | High | Build the backend once; clients are adapters over it. Phase order enforces this. |
| AI output accepted blindly | High | Acceptance gate with required fields, subject resolution, and confidence threshold; rejected files deleted. |
| Stale permanent files from a crashed pipeline | Medium | Quarantine-only upload path; explicit promotion; scheduled cleanup of temporary files. |
| Expiry logic drifting between clients | Medium | Backend computes and filters; clients never decide expiry. |
| Subject color drift between surfaces | Medium | Server-owned color slot per subject; a shared color map used by web, mobile, and WhatsApp. |
| Secret leakage recurrence | High | Phase 1 secret rotation, `.gitignore`, env-only config, CI secret scanning, pre-commit guard. |
| Missing local DB/OCR tooling blocking setup | Medium | Resolve D2/D6 first; provide a documented install path; keep OCR pluggable. |
| Undocumented decisions resurfacing later | Medium | ADRs for every hard-to-reverse choice; AGENTS.md kept current. |

---

## 8. Current completion summary

| Phase | Completion |
|---|---|
| 0 — Repository hygiene | 🟢 Complete — Phase 1A: git init on `main`, ignore rules, editor config, README, gitleaks (local hook + CI). **OAuth secret rotation and local file deletion still outstanding.** |
| 1 — Foundation & architecture decisions | ⬜ 0% |
| 2 — Identity, roles & scoped access | ⬜ 0% |
| 3 — Academic core | ⬜ 0% |
| 4 — File ingestion, OCR & AI | ⬜ 0% |
| 5 — Notes & resources | ⬜ 0% |
| 6 — Events, expiry & calendar | ⬜ 0% |
| 7 — Role dashboards | ⬜ 0% |
| 8 — WhatsApp channel | ⬜ 0% |
| 9 — Mobile client | ⬜ 0% |
| 10 — QA, security & launch | ⬜ 0% |

**Overall:** documentation and planning complete; no product code exists yet.
