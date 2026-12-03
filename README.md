# SmartCampus AI

**AI-powered college information and resource management.**

SmartCampus AI serves one institution through three surfaces — **Web**, **Mobile**, and
**WhatsApp** — all backed by a **single backend and a single database**.

> ### Status: greenfield — Phase 1B complete (monorepo foundation)
>
> The monorepo, shared tooling, and architecture decisions are in place. **No product
> feature is implemented yet** — the services contain a health probe and nothing else.
> Next up is **Phase 1C** (database, schema, RBAC policy, storage adapter, request
> validation).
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

## Stack

| Layer         | Technology                                        | Location        |
| ------------- | ------------------------------------------------- | --------------- |
| Web client    | Next.js 16 (App Router), React 19, TypeScript     | `apps/web`      |
| Backend API   | Express 5, TypeScript (Node 24, ESM)              | `apps/api`      |
| AI service    | Python 3.12+, FastAPI, Pydantic                   | `services/ai`   |
| Mobile client | Flutter / Dart                                    | `apps/mobile`   |
| Shared code   | TypeScript packages                               | `packages/*`    |
| Tooling       | TypeScript 5.9, ESLint 10, Prettier 3, ruff, mypy | repository root |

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
│   ├── auth/           @smartcampus/auth     Auth/authz types (policy not yet implemented)
│   ├── storage/        @smartcampus/storage  Storage adapter seam (quarantine vs permanent)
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

## Prerequisites

| Tool                                             | Version                   | Needed for                        |
| ------------------------------------------------ | ------------------------- | --------------------------------- |
| Node.js                                          | 24 (`.nvmrc`)             | API, web, packages                |
| npm                                              | 11                        | workspace install                 |
| Python                                           | 3.12+ (3.13.15 installed) | AI service                        |
| Flutter                                          | 3.24+ (Dart >= 3.5)       | Mobile client — **not installed** |
| [gitleaks](https://github.com/gitleaks/gitleaks) | 8.30+                     | Secret scanning                   |

Database, storage backend, OCR engine, and AI provider are still open decisions — see
[`docs/adr/README.md`](./docs/adr/README.md#open-decisions-no-adr-yet).

---

## Getting started

### TypeScript stack (API, web, packages)

```bash
npm install          # installs and links all workspaces
npm run build        # builds the TS solution, then the Next.js app
npm run verify       # format:check + lint + typecheck + test
```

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
| `npm run dev:api`        | API in watch mode (`tsx`)                               |
| `npm run dev:web`        | Next.js dev server on port 3000                         |
| `npm run dev:ai`         | FastAPI dev server on port 8000 (needs the venv active) |
| `npm run lint:ai`        | ruff lint + format check for the Python service         |
| `npm run typecheck:ai`   | mypy for the Python service                             |
| `npm run test:ai`        | pytest for the Python service                           |
| `npm run verify:ai`      | lint + typecheck + test for the Python service          |
| `npm run clean`          | Removes build output                                    |

`npm run verify` covers the TypeScript stack. `npm run verify:ai` covers the Python
service and requires its virtual environment to be active.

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
