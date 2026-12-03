# SmartCampus AI

**AI-powered college information and resource management.**

SmartCampus AI serves one institution through three surfaces — **Web**, **Mobile**, and
**WhatsApp** — all backed by a **single backend and a single database**.

> ### Status: integrated monorepo — Phases 1–8 implemented
>
> The repository now carries the **complete integrated project**: the monorepo and
> shared tooling, the PostgreSQL schema with its six migrations, the server-side
> RBAC layer, the quarantine → validate → AI → promote ingestion pipeline, the
> academic core, the file library, the event calendar with backend-owned expiry,
> notifications, the timetable and its AI-assisted extraction, the WhatsApp bot,
> and the Next.js web client for each of those surfaces. The Flutter client is a
> placeholder shell; the desktop client is not started yet.
>
> - Architecture and product rules → [`AGENTS.md`](./AGENTS.md)
> - Phases, dependencies and status → [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md)
> - Technology decisions → [`docs/adr/`](./docs/adr/README.md)

---

## Architecture at a glance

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

### Invariants

| Rule                                | Meaning                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| One backend, one database           | Web, mobile, and WhatsApp are thin clients over the same API. No client touches the database directly.                                      |
| Server-side authorization           | Roles are **Admin**, **HOD**, **Teacher**, **Student**. Permissions are enforced by the backend, never by hiding UI controls.               |
| Quarantine before permanent storage | Uploads land in temporary storage, pass technical validation **and** AI acceptance, and only then are promoted. Rejected files are deleted. |
| Safe format adapters                | Each supported format is handled by its own processing adapter; unsupported or invalid files are rejected with a clear reason.              |
| AI does the understanding           | Extraction, classification, subject detection, and event understanding. The backend still validates and persists.                           |
| Backend owns expiry                 | Expired events stay in the database and disappear from normal dashboards. The server decides what is expired.                               |
| One subject, one color              | Timetable cells show the **subject name only** (no room numbers), and a subject always renders in the same color across every surface.      |

Full detail: [`AGENTS.md`](./AGENTS.md).

---

## Main features

| Area                      | What it does                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google sign-in & sessions | Server-side PKCE OAuth for web and mobile, hashed sessions, CSRF protection for cookie auth, revocation, and server-verified role resolution.                |
| Onboarding & approvals    | Student registration against the institution catalog, teacher access requests, and a scoped approval queue for HODs and Admins.                              |
| Academic core             | Branches, semesters, sections, subjects with stable server-owned colour slots, enrollments, and teacher assignments.                                         |
| Timetable                 | Conflict-checked scheduling, current/next class resolution, versioned timetable imports, and AI-assisted draft extraction — **no room numbers** in payloads. |
| File intelligence         | Upload to quarantine → magic-byte validation → extraction/OCR → AI analysis → acceptance gate → promote. Rejects are deleted and explained.                  |
| Academic file library     | Notes and resources with search, relevance by enrollment, bookmarks, version history, and scoped metadata corrections.                                       |
| Events & calendar         | Event lifecycle (create, postpone, cancel) with notifications; **expiry is computed by the backend**, and expired events stay out of dashboards.             |
| Notifications             | Per-user notifications driven by approvals, event changes, and timetable updates.                                                                            |
| WhatsApp channel          | OTP-based phone linking, a webhook-driven bot for timetable and academic queries, and unambiguous student targeting.                                         |
| Admin console             | User administration, role assignment, and HOD branch authorization.                                                                                          |
| AI review queue           | Low-confidence uploads are routed to HOD/Admin review instead of being silently accepted or discarded.                                                       |

---

## Stack

| Layer         | Technology                                        | Location            |
| ------------- | ------------------------------------------------- | ------------------- |
| Web client    | Next.js 16 (App Router), React 19, TypeScript     | `apps/web`          |
| Backend API   | Express 5, TypeScript (Node 24, ESM)              | `apps/api`          |
| AI service    | Python 3.12+, FastAPI, Pydantic                   | `services/ai`       |
| Mobile client | Flutter / Dart                                    | `apps/mobile`       |
| Database      | PostgreSQL 16+, Prisma 7 (ORM + migrations)       | `packages/database` |
| Shared code   | TypeScript packages                               | `packages/*`        |
| Tooling       | TypeScript 5.9, ESLint 10, Prettier 3, ruff, mypy | repository root     |

Every choice is recorded with its rationale in [`docs/adr/`](./docs/adr/README.md).

---

## Repository layout

```
smartcampus-ai/
├── apps/
│   ├── api/            @smartcampus/api      Express 5 + TypeScript — the single backend
│   ├── web/            @smartcampus/web      Next.js 16 web client
│   └── mobile/                              Flutter mobile client (Dart, not an npm workspace)
├── packages/
│   ├── contracts/      @smartcampus/contracts Shared API contract types
│   ├── config/         @smartcampus/config   Validated environment configuration
│   ├── auth/           @smartcampus/auth     Auth types + the permission policy (RBAC matrix)
│   ├── database/       @smartcampus/database Prisma schema, migrations, seeds, scope-aware queries
│   ├── storage/        @smartcampus/storage  Storage adapters (quarantine vs permanent) + the promotion gate
│   └── ingest/         @smartcampus/ingest   Validation / extraction / AI adapter seams
├── services/
│   └── ai/                                  Python FastAPI AI understanding service
├── docs/
│   ├── adr/                                  Architecture decision records
│   └── BUILD_PLAN.md                        Phases, dependencies, completion status
├── AGENTS.md                                Architecture and product rules
├── package.json                             npm workspaces + root scripts
├── tsconfig.base.json                       Shared TypeScript configuration
├── eslint.config.mjs                        Single ESLint flat config
└── .prettierrc.json                         Single Prettier config
```

---

## Branch strategy

| Branch    | Purpose                                                    | State                                            |
| --------- | ---------------------------------------------------------- | ------------------------------------------------ |
| `main`    | The complete integrated project. Every surface lives here. | Default branch. Integration target for all work. |
| `web`     | Website development (Next.js client).                      | Contains the same complete monorepo as `main`.   |
| `app`     | Flutter Android development.                               | Contains the same complete monorepo as `main`.   |
| `desktop` | Desktop application development.                           | Contains the same complete monorepo as `main`.   |

All four branches start from the same integrated monorepo so each platform team
works against one backend, one database, and one shared contract package.

- `main` is the default branch and the only integration point. Branch-specific work
  is merged back into `main` once it passes the gates below.
- Never force-push a shared branch, and never rewrite published history.
- Every change reaches `main` through a pull request (see
  [`CONTRIBUTING.md`](./CONTRIBUTING.md)).

---

## Prerequisites

| Tool                                             | Version                   | Needed for                        |
| ------------------------------------------------ | ------------------------- | --------------------------------- |
| Node.js                                          | 24 (`.nvmrc`)             | API, web, packages                |
| npm                                              | 11                        | workspace install                 |
| Python                                           | 3.12+ (3.13.15 installed) | AI service                        |
| Flutter                                          | 3.24+ (Dart >= 3.5)       | Mobile client — **not installed** |
| [gitleaks](https://github.com/gitleaks/gitleaks) | 8.30+                     | Secret scanning                   |

**No PostgreSQL installation is needed.** The local server is provided by the
repository itself: `prisma dev` for development, and a disposable real
PostgreSQL for the database-backed tests. See
[ADR-0010](./docs/adr/0010-postgresql-and-prisma.md).

The OCR engine and the AI provider are still open decisions — see
[`docs/adr/README.md`](./docs/adr/README.md#open-decisions-no-adr-yet). The storage
backend is decided: a local-filesystem adapter in development, an
S3-compatible adapter in production
([ADR-0012](./docs/adr/0012-storage-backends.md)).

---

## Getting started

### TypeScript stack (API, web, packages)

```bash
npm install          # installs and links all workspaces
npm run build        # builds the TS solution, then the Next.js app
npm run verify       # format:check + lint + typecheck + test
```

### Database

```bash
npm run db:dev        # start the local PostgreSQL (Prisma's local server, port 51214)
npm run db:migrate    # apply the migrations
npm run db:seed       # roles + subject colour slots
npm run db:seed:demo  # a demo institution with one user per role
npm run db:dev:stop   # stop the local server
```

The connection string comes from `DATABASE_URL` (see [`.env.example`](./.env.example));
without it the Prisma CLI falls back to the local server above.

**Changing the schema:** edit `packages/database/prisma/schema.prisma`, then

```bash
npm run db:migration:new -- add_notes_index   # writes the SQL of the new migration
npm run db:migrate                             # applies it
```

`prisma migrate dev` is deliberately not used: it needs a separate shadow
database, and the local server keeps a single store for all database names
([ADR-0010](./docs/adr/0010-postgresql-and-prisma.md)).

### File storage

The storage layer has two zones that never overlap: **quarantine** (temporary)
and **permanent**. There is no API call that writes into the permanent zone —
a file is promoted only by an explicit **accepted** processing result
([ADR-0012](./docs/adr/0012-storage-backends.md)).

```bash
# development: two directories under ./var/storage
STORAGE_DRIVER=local
STORAGE_QUARANTINE_DIR=./var/storage/quarantine
STORAGE_PERMANENT_DIR=./var/storage/permanent
```

Set `STORAGE_DRIVER=s3` to use an S3-compatible bucket instead; the two
zones become the `quarantine/` and `permanent/` key prefixes. The credentials
are read by the S3 client itself and are never part of the parsed
configuration.

### AI service (Python)

```bash
cd services/ai
python -m venv .venv
.venv/Scripts/activate          # Windows
# source .venv/bin/activate     # macOS / Linux
pip install -e ".[dev]"
```

### Mobile client (Flutter)

```bash
cd apps/mobile
flutter create --platforms=android,ios,web .   # generates the platform folders
flutter pub get
```

---

## Scripts

Run from the repository root:

| Script                   | What it does                                            |
| ------------------------ | ------------------------------------------------------- |
| `npm run build`          | Builds the TS solution, then the Next.js app            |
| `npm run build:solution` | `tsc -b` over the project-reference solution only       |
| `npm run typecheck`      | Type-checks the whole TS stack (solution + workspaces)  |
| `npm run lint`           | ESLint over all TypeScript                              |
| `npm run format`         | Prettier write                                          |
| `npm run format:check`   | Prettier check (used by `verify`)                       |
| `npm test`               | Node test-runner tests across the workspaces            |
| `npm run verify`         | `format:check` → `lint` → `typecheck` → `test`          |
| `npm run verify:ci`      | The same gates, in the order the CI workflow runs them  |
| `npm run dev:api`        | API in watch mode (`tsx`)                               |
| `npm run dev:web`        | Next.js dev server on port 3000                         |
| `npm run dev:ai`         | FastAPI dev server on port 8000 (needs the venv active) |
| `npm run lint:ai`        | ruff lint + format check for the Python service         |
| `npm run typecheck:ai`   | mypy for the Python service                             |
| `npm run test:ai`        | pytest for the Python service                           |
| `npm run verify:ai`      | lint + typecheck + test for the Python service          |
| `npm run clean`          | Removes build output                                    |

### Database scripts

| Script                     | What it does                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run db:dev`           | Starts the local PostgreSQL server (`prisma dev`)                                                    |
| `npm run db:dev:stop`      | Stops it (the data is kept)                                                                          |
| `npm run db:dev:rm`        | Stops it and removes its data                                                                        |
| `npm run db:create`        | Creates the `smartcampus` database on a PostgreSQL server                                            |
| `npm run db:recreate`      | Drops and recreates that database (development only)                                                 |
| `npm run db:generate`      | Generates the Prisma client from the schema                                                          |
| `npm run db:migrate`       | Applies every pending migration (`prisma migrate deploy`)                                            |
| `npm run db:migration:new` | Creates a migration from the difference between the database and the schema (`-- add_notes_index`)   |
| `npm run db:seed`          | Seeds the roles and the subject colour slots                                                         |
| `npm run db:seed:demo`     | Seeds a demo institution with one user per role                                                      |
| `npm run test:db`          | Runs the database-backed tests against a disposable, isolated database and throws it away afterwards |

`npm run verify` covers the TypeScript stack. `npm run verify:ai` covers the Python
service and requires its virtual environment to be active. `npm run test:db` needs no
running database — it starts its own.

---

## Testing

| Gate              | Command                                                 | What it proves                                                                                 |
| ----------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Everything (CI)   | `npm run verify:ci`                                     | Formatting, lint, the TS solution type-check, and the Node test suites.                        |
| Node unit tests   | `npm test`                                              | Contracts, config, RBAC policy, storage contract, ingestion gate, API middleware.              |
| Database tests    | `npm run test:db`                                       | Real PostgreSQL: migrations, scoped queries, auth sessions, and every phase's API integration. |
| Python AI service | `npm run verify:ai`                                     | ruff (lint + format), mypy, and pytest. Activate `services/ai/.venv` first.                    |
| Production build  | `npm run build`                                         | `tsc -b` over the solution plus a full Next.js production build with type checking.            |
| Secrets           | `gitleaks git . --redact` and `gitleaks dir . --redact` | No credential exists in history or in the working tree.                                        |

Run all of them before opening a pull request:

```bash
npm run verify:ci
npm run test:db
npm run build
npm run verify:ai   # with services/ai/.venv active
```

The database-backed tests are skipped by `npm test` and only run under
`npm run test:db`, which starts a disposable PostgreSQL, applies every migration,
runs the suites, and destroys the database afterwards.

---

## Continuous integration

[` .github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on every push and pull
request:

| Job        | What it runs                                                                           |
| ---------- | -------------------------------------------------------------------------------------- |
| `node`     | `format:check` → `lint` → `typecheck` → `test` (the same gates as `npm run verify:ci`) |
| `database` | `npm run test:db` — the database-backed tests against a disposable PostgreSQL          |
| `ai`       | ruff, mypy, and pytest for the Python service                                          |

The secret scan runs in its own workflow
([`secret-scan.yml`](./.github/workflows/secret-scan.yml)).

---

## Configuration

All configuration is environment-driven and validated at boot. **No secret is committed to
this repository.**

```bash
cp .env.example .env    # then fill in local values
```

See [`.env.example`](./.env.example) for the full variable surface, and
[ADR-0008](./docs/adr/0008-configuration-and-secrets.md) for the rules.

| Rule                                    | Why                                                              |
| --------------------------------------- | ---------------------------------------------------------------- |
| Never commit a credential               | `AGENTS.md` §9; enforced by `.gitignore` and the pre-commit hook |
| Never print a credential                | Scanner output is always redacted                                |
| Never stage a credential file           | The OAuth client secret JSON is ignored and untracked            |
| `NEXT_PUBLIC_*` is public               | It is shipped in the browser bundle — never put a secret in it   |
| `--dart-define` is public               | Anything in a mobile binary is readable by the device owner      |
| Rotate anything that was ever committed | Git history preserves secrets                                    |

### Scanning in place

| Where           | What                          | How                                                                        |
| --------------- | ----------------------------- | -------------------------------------------------------------------------- |
| Pre-commit hook | Staged changes                | `gitleaks git --staged --redact`                                           |
| Local           | Working tree                  | `gitleaks dir . --redact`                                                  |
| Local           | Full history                  | `gitleaks git . --redact`                                                  |
| CI              | Every push and PR             | [`.github/workflows/secret-scan.yml`](./.github/workflows/secret-scan.yml) |
| CI              | Credential-like files tracked | `tracked-file-guard` job in the same workflow                              |

Configuration: [`.gitleaks.toml`](./.gitleaks.toml). The local hook is enabled via
`git config core.hooksPath .githooks` and skips with a warning if `gitleaks` is not on
`PATH`; CI enforces it unconditionally.

Enable GitHub's native **secret scanning and push protection** once the repository is
hosted on GitHub (Settings → Code security and safety → Secret protection). That is a
repository-admin setting and cannot be configured from a file here.

### Known outstanding item

A Google OAuth client secret JSON exists **untracked** in the working tree. It is excluded
from git and is never staged or committed. Because it was previously present in a
plaintext file on disk, it must be **rotated in Google Cloud** and the local file deleted —
tracked as Phase 1B task 1.1 in [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md).

---

## Development workflow

- Follow [`AGENTS.md`](./AGENTS.md) — it holds the architecture and the product rules.
- Check [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md) before starting work; do not implement
  ahead of the current phase.
- Hard-to-reverse decisions are recorded as ADRs under `docs/adr/`. New decisions get a new
  ADR; existing ones are never edited in place.
- Formatting is defined by [`.editorconfig`](./.editorconfig) and
  [`.prettierrc.json`](./.prettierrc.json); line endings are normalized by
  [`.gitattributes`](./.gitattributes).

---

## License

Proprietary — all rights reserved.

<!-- Replace with the actual license once one is chosen (BUILD_PLAN Phase 1C). -->
