# AGENTS.md — SmartCampus AI

## 1. Project

**SmartCampus AI** is an AI-powered college information and resource management platform.
It serves one institution through three surfaces — **Web**, **Mobile**, and **WhatsApp** — all
sharing a single backend and a single database.

Core capabilities: timetable and class scheduling, notes/resources library, academic events and
calendar, role-scoped administration, and AI-assisted ingestion of uploaded documents.

## 2. Current repository state (verified 2026-12-03, after Phase 1D)

The monorepo foundation is in place. There is **still no product feature code**.

| Area                                | State                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend                            | `apps/web` — Next.js 16 placeholder shell. No product screen.                                                                                                                                                                                                                      |
| Backend / API                       | `apps/api` — Express 5 skeleton with `GET /health`, the shared failure envelope, request IDs, input validation, pagination, structured request logging, the `requireCapability` authorization middleware, and scoped accessors for notes, events, and timetable. No product route. |
| AI service                          | `services/ai` — Python FastAPI skeleton with `GET /health`. No provider wired up, no analysis endpoint.                                                                                                                                                                            |
| Mobile client                       | `apps/mobile` — Flutter placeholder shell. Flutter SDK not installed; platform folders not generated.                                                                                                                                                                              |
| Shared packages                     | `packages/{contracts,config,auth,storage,ingest,database}` — contracts, the centralized configuration, the RBAC policy, the storage adapters, adapter seams, and the Prisma data layer. No domain services yet.                                                                    |
| Database / schema / migrations      | PostgreSQL + Prisma 7.10.1 (`packages/database`): full relational schema, one applied migration, role/colour-slot seeds, and a demo seed. ADR-0010.                                                                                                                                |
| Storage                             | `packages/storage` — one `StorageAdapter` port with **no write path into permanent storage**; a local-filesystem adapter (two directories) and an S3-compatible adapter (two key prefixes), both held to the same contract tests. ADR-0012.                                        |
| Dependencies / manifests / lockfile | npm workspaces + `package-lock.json`; `services/ai` has a `pyproject.toml`; `apps/mobile` has a `pubspec.yaml`.                                                                                                                                                                    |
| API surface                         | `GET /health` on the API and on the AI service, plus the shared `ApiResult` envelope in `packages/contracts`.                                                                                                                                                                      |
| Tests                               | 129 Node tests (config, contracts, auth, API, RBAC policy, scope translation, storage) + 19 database-backed tests against a real PostgreSQL, and 2 Python tests (AI service). Flutter tests written but not run.                                                                   |
| CI, Docker, README, docs            | README, `docs/BUILD_PLAN.md`, `docs/adr/` (12 ADRs), a CI workflow (lint, typecheck, tests, database tests, Python gates), and a CI **secret-scan** workflow present. No Docker.                                                                                                   |
| Source control                      | Git on `main`, with a local pre-commit secret-scan hook.                                                                                                                                                                                                                           |
| Credential file                     | `client_secret_<project-id>-….apps.googleusercontent.com.json` — a plaintext Google OAuth secret present on disk, **git-ignored and untracked** since Phase 1A. Rotation and deletion are outstanding.                                                                             |

Rules for agents working in this repo today:

- **There is no working product implementation to preserve yet.** The packages and services
  exist but are scaffolds. Do not assume a feature exists. Verify before you reference one.
- The architecture in §3 is now the **baselined target** and is implemented as a scaffold.
  Decisions are recorded in `docs/adr/`; read the relevant ADR before changing a stack choice.
- **Never hardcode the Google OAuth client secret.** Load credentials from environment variables.
  The secret file is excluded from version control as of Phase 1A, but it must still be treated as
  compromised: **rotate it in Google Cloud and delete it from the working tree** (Phase 1 task 1.1).
- Never commit a credential, never print one, and never stage a credential file. Scanner output is
  always redacted. If a secret reaches a commit, rotate it — removing it from the working tree is
  not enough, because git history preserves it.
- Do not introduce a second backend, second database, or client-side copy of domain rules.
- **Do not change the Prisma schema without a migration.** `packages/database/prisma/schema.prisma`
  is the source of truth; every change needs a migration in `packages/database/prisma/migrations/`.
- **Do not hand-edit an applied migration.** Add a new one instead.
- **Never query the database without a scope.** Every read goes through the scoped accessors in
  `apps/api/src/services/`; the policy in `packages/auth` decides the scope. A new query without a
  scope leaks another branch, class, or role.

## 3. Target architecture

```
                      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
   Users ────────────▶│  Web client  │  │ Mobile client│  │ WhatsApp     │
                      │   Next.js    │  │   Flutter    │  │  channel     │
                      └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
                             │  HTTP/JSON    │                   │ webhook
                             └───────────────┴─────────┬─────────┘
                                                       ▼
                                  ┌──────────────────────────────────┐
                                  │      Single Backend API          │
                                  │  apps/api — Express 5 + TS       │
                                  │  auth · RBAC · domain services   │
                                  ├──┬─────────┬─────────┬──────────┤
                                  ▼  ▼         ▼         ▼          ▼
                              ┌────┐ ┌───────┐ ┌───────┐ ┌───────┐ ┌────────┐
                              │ DB │ │Storage│ │ Ingest│ │  AI   │ │WhatsApp│
                              │    │ │adapters│ │pipeline│ │service│ │adapter │
                              └────┘ └───────┘ └───────┘ └───┬───┘ └────────┘
                                   one database              │
                                                  Python FastAPI (services/ai)
```

The AI service is called over HTTP by the API. It performs extraction,
classification, subject detection, and event understanding, and it never touches
the database — the backend validates, gates, and persists (ADR-0004).

Monorepo layout (baselined in Phase 1B; see `docs/adr/`):

```
apps/
  api/          Express 5 + TypeScript — THE single backend (auth, RBAC, domain services)
  web/          Next.js 16 web client
  mobile/       Flutter mobile client (Dart; not an npm workspace)
packages/
  contracts/    Shared API contract types (ApiResult envelope, HealthPayload)
  config/       Validated environment configuration (zod)
  auth/         Auth types + THE permission policy (capability × scope strategy matrix)
  database/     PostgreSQL + Prisma 7 — schema, migrations, seeds, scope-aware queries
  storage/      Storage adapter seam — quarantine vs. permanent
  ingest/       Validation / extraction / AI adapter seams
services/
  ai/           Python FastAPI AI understanding service (own toolchain)
docs/
  adr/          architecture decision records
```

The WhatsApp channel (Phase 8) is an adapter over `apps/api` — it calls the same
services and never re-implements a rule.

### 3.0 The database and the access-control layer (Phase 1C)

- **The database is PostgreSQL**, reached through Prisma 7.10.1 in
  `packages/database` (ADR-0010). `packages/database/prisma/schema.prisma` is the
  source of truth; migrations live in `packages/database/prisma/migrations/`.
- **Permissions are decided in `packages/auth`** (ADR-0011): a capability matrix
  (16 capabilities) × scope strategies (11), with the scope of a caller resolved
  from the database on every request. `packages/database/src/scope-where.ts`
  turns that scope into the `where` clause of a query.
- **The API is the enforcement point.** `requireCapability` answers 401/403 and
  fails closed; the scoped accessors in `apps/api/src/services/` apply the scope
  inside the query. Hiding a control in the UI is never access control.
- **Local database:** `npm run db:dev` starts a local PostgreSQL for development,
  `npm run db:migrate` applies the migrations, `npm run db:seed:demo` fills the
  database with a demo institution. `npm run test:db` runs the database-backed
  tests against a disposable, isolated database and throws it away afterwards.

### 3.1 The storage layer (Phase 1D)

- **Storage lives in `packages/storage`** (ADR-0012). One `StorageAdapter` port, two
  adapters: a local-filesystem adapter (two directories) and an S3-compatible adapter
  (one bucket, two key prefixes). The S3 client is a small port of its own, so the
  package has no hard dependency on the AWS SDK.
- **There is no write path into permanent storage.** The `StorageAdapter` has no
  `writePermanent`. The only way into the permanent zone is `promote`, and it refuses
  to act without an explicit **accepted** processing result. A rejected decision deletes
  the quarantined copy and throws — the permanent zone is never touched.
- **The zones are physically separate.** The local adapter refuses a configuration in
  which one root contains the other; the S3 adapter uses the prefixes `quarantine/` and
  `permanent/`. A temporary path can never be a permanent path.
- **Promotion verifies the content.** When the accepted result carries a checksum, the
  adapter checks it: the file that was validated must be the file that is stored.
- **Cleanup only sweeps the quarantine.** `cleanupExpired` deletes the quarantined
  objects that outlived `STORAGE_TEMP_TTL_HOURS`; it never deletes a permanent file.
- **Both adapters answer to the same contract tests** (`packages/storage/src/storage.test.ts`),
  so a new backend cannot be weaker than the one before it.

### 3.2 Non-negotiable architecture rules

1. **One backend, one database.** Web, mobile, and WhatsApp are thin clients over the same API.
   No client reads or writes the database directly. WhatsApp and mobile never re-implement
   business logic.
2. **The backend is the sole authority** for permissions, storage decisions, and event expiry.
   Clients render what the API returns; they never decide access, visibility, or expiry.
3. **Domain rules live in the backend**, once. Role scoping, timetable shaping, event filtering,
   and note relevance are server responsibilities so all three surfaces behave identically.
4. **Extend via adapters**, not conditionals sprinkled through core logic. New file formats, OCR
   engines, AI providers, or storage backends plug into an existing interface.
5. **The AI service is a separate process, not a second backend.** `services/ai` returns
   structured findings and never touches the database; `apps/api` validates, gates, and
   persists (ADR-0004).

## 4. Roles and scoped permissions

Roles: **Admin**, **HOD**, **Teacher**, **Student**.

| Capability                                | Admin        | HOD                        | Teacher               | Student                       |
| ----------------------------------------- | ------------ | -------------------------- | --------------------- | ----------------------------- |
| Platform settings, users, role assignment | Full         | —                          | —                     | —                             |
| Branch scope                              | All branches | **Only authorized branch** | Own subjects/sections | Enrolled class                |
| Timetable                                 | All          | Authorized branch          | Own subjects          | Own class                     |
| Notes / resources                         | All          | Authorized branch          | Own + branch          | Own class / enrolled subjects |
| Events                                    | All          | Authorized branch          | Own                   | Relevant to own class         |
| AI review queue                           | All          | Authorized branch          | —                     | —                             |

- **Admin manages the platform** (whole institution).
- **HOD manages only their authorized branch.** Branch scoping is enforced server-side on every
  read and write, including nested resources (e.g. a subject belongs to a branch; an HOD may only
  touch subjects in their branch).
- Teacher permissions are scoped to their assigned subjects/sections; student permissions to their
  enrollment.
- Every authorization decision is implemented in one shared policy module and covered by tests.
  Never rely on hiding UI controls as enforcement.

## 5. File ingestion: validate before permanent storage

**Uploaded files must never be permanently stored before technical validation and AI acceptance.**

Pipeline (backend-owned, in order):

1. **Quarantine** — the upload lands in temporary/quarantine storage only. Permanent storage is
   never the upload target.
2. **Technical validation** — a safe processing adapter checks real file type (magic bytes, not
   just the extension/MIME header), size limits, and structural integrity.
3. **Extraction / OCR** — a format-specific adapter produces text. OCR is used for image/scanned
   input; native text extraction is preferred when available.
4. **AI processing** — extraction, classification, subject detection, and event understanding
   (§6).
5. **AI acceptance gate** — the AI result is validated against acceptance rules (required fields
   present, subject resolved against the subject catalog or explicitly flagged for review,
   confidence threshold met). This gate is a decision point, not a suggestion.
6. **Outcome** —
   - **Accepted:** promote the file to permanent storage, then persist the domain records.
   - **Rejected:** delete the temporary file, record the rejection reason, and surface it clearly.
7. **Cleanup** — temporary files are also removed by a scheduled expiry job if a pipeline stalls,
   so a crash never leaves an orphan in permanent storage.

Supporting rules:

- **Support formats through safe processing adapters; reject unsupported or invalid files clearly.**
  Unsupported type, invalid/corrupt file, and failed AI acceptance each produce a distinct,
  human-readable rejection reason. Adapters are sandboxed from the request path: they run with
  timeouts, size ceilings, and never execute embedded content.
- Temporary processing paths are separate from permanent paths by construction, so a bug cannot
  silently promote a file. Promotion is the only write to permanent storage.
- Upload endpoints enforce size/type limits, rate limits, and authentication before the first byte
  is written.

## 6. AI responsibilities

AI is the component that handles:

- **Extraction** — turning processed document content into structured fields.
- **Classification** — deciding what kind of resource the upload is (notes, timetable, notice,
  assignment, event material, etc.).
- **Subject detection** — mapping content to a subject in the catalog, with an explicit
  "unresolved" outcome rather than a silent guess.
- **Event understanding** — recognising dates, times, deadlines, and event semantics from text.

AI output is **input to the acceptance gate**, never the final authority: the backend validates,
rejects, and persists. AI provider calls are isolated behind an adapter so the provider can be
changed, mocked, or rate-limited in one place. AI results needed for audit (raw output, model,
prompt version, confidence) are retained with the upload record.

## 7. Events and expiry

- Events live in the database with explicit time fields and an expiry boundary.
- **Expired events remain in the database** (history, audit, reporting) but **disappear from normal
  dashboards** — they are excluded by default from dashboard, home, and list queries.
- Expiry is computed and applied **by the backend**. Clients must not filter expired events
  themselves or decide whether something is expired.
- Default queries are expiry-filtered; explicit historical/reporting queries opt in.
- **The calendar stays in the sidebar, not the homepage.** The homepage shows upcoming events only;
  the full calendar is reached from the sidebar navigation.

## 8. UI rules

Keep the UI **minimal, responsive, and easy to use**.

**Student homepage** shows exactly three things:

1. Current and next class
2. Relevant notes
3. Upcoming academic events

**Teacher experience**:

1. Google profile photo (from the Google account)
2. Semester selector
3. A simple dashboard

**Timetable cells**:

- Show the **subject name only** — **no room numbers** in timetable cells.
- **The same subject always uses the same color.** The color is derived from a stable,
  server-owned subject color slot so web, mobile, and WhatsApp render identical colors. Never
  assign colors by position, by load order, or randomly.

The same subject color mapping is applied wherever a subject is shown (timetable, notes, events).

## 9. Engineering rules

- **Preserve working implementations.** Do not rewrite or "clean up" code that works, and do not
  swap frameworks, databases, or build tooling without a stated need and a recorded decision.
- **Do not implement features ahead of their phase** in `docs/BUILD_PLAN.md`.
- New behavior needs a test. Authorization, ingestion, expiry, and timetable shaping are
  high-priority test targets.
- Keep secrets out of the repository: environment variables, `.env.example` for shape only.
- Prefer additive, reviewable changes: one concern per change, with the reason stated.
- Record decisions that are hard to reverse (stack, database, AI provider, storage backend) as ADRs
  under `docs/adr/`.

## 10. Agent checklist before changing code

- [ ] Read `docs/BUILD_PLAN.md` and confirm the change belongs to the current phase.
- [ ] Verify the modules involved actually exist (this repo started empty).
- [ ] Confirm the change respects: one backend/database, server-side RBAC, quarantine-before-store,
      backend-owned expiry, timetable display rules.
- [ ] Keep UI changes minimal, responsive, and consistent with the shared tokens.
- [ ] Add or update tests, then run them.
- [ ] Report honestly what was verified and what was not.
