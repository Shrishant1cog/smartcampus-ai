# SmartCampus AI

**AI-powered college information and resource management.**

SmartCampus AI serves one institution through three surfaces — **Web**, **Mobile**, and
**WhatsApp** — all backed by a **single backend and a single database**.

> ### Status: greenfield — Phase 1A (repository hygiene)
> No application code exists yet. The repository currently contains project governance
> documentation, repository hygiene configuration, and secret-scanning setup only.
> Feature work begins in **Phase 1B** (foundation & architecture decisions).
>
> - Architecture and product rules → [`AGENTS.md`](./AGENTS.md)
> - Phases, dependencies and status → [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md)

---

## Architecture at a glance

```
                      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
   Users ────────────▶│  Web client  │  │ Mobile client│  │ WhatsApp     │
                      └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
                             │  HTTP/JSON    │                   │ webhook
                             └───────────────┴─────────┬─────────┘
                                                       ▼
                                  ┌──────────────────────────────────┐
                                  │        Single Backend API        │
                                  │  auth · RBAC · domain services   │
                                  ├──┬─────────┬─────────┬──────────┤
                                  ▼  ▼         ▼         ▼          ▼
                              ┌────┐ ┌───────┐ ┌───────┐ ┌───────┐ ┌────────┐
                              │ DB │ │Storage│ │  AI   │ │Ingest │ │Notif/  │
                              │    │ │adapters│ │provider│ │pipeline│ │WhatsApp│
                              └────┘ └───────┘ └───────┘ └───────┘ └────────┘
                                   one database      one source of domain truth
```

### Invariants

| Rule | Meaning |
|---|---|
| One backend, one database | Web, mobile, and WhatsApp are thin clients over the same API. No client touches the database directly. |
| Server-side authorization | Roles are **Admin**, **HOD**, **Teacher**, **Student**. Permissions are enforced by the backend, never by hiding UI controls. |
| Quarantine before permanent storage | Uploads land in temporary storage, pass technical validation **and** AI acceptance, and only then are promoted. Rejected files are deleted. |
| Safe format adapters | Each supported format is handled by its own processing adapter; unsupported or invalid files are rejected with a clear reason. |
| AI does the understanding | Extraction, classification, subject detection, and event understanding. The backend still validates and persists. |
| Backend owns expiry | Expired events stay in the database and disappear from normal dashboards. The server decides what is expired. |
| One subject, one color | Timetable cells show the **subject name only** (no room numbers), and a subject always renders in the same color across every surface. |

Full detail: [`AGENTS.md`](./AGENTS.md).

---

## Repository layout

Planned monorepo layout (workspace-based), confirmed in Phase 1B:

```
apps/
  web/          React web client
  mobile/       Mobile client
  whatsapp/     WhatsApp channel adapter (webhook -> same API/services)
packages/
  api/          HTTP API, auth, RBAC, domain services, job scheduling
  db/           schema, migrations, repositories
  ai/           AI provider adapters
  ingest/       upload pipeline, validation + OCR adapters, acceptance gate
  storage/      storage adapters (quarantine/temp, permanent), cleanup jobs
  ui/           shared tokens & components (web/mobile parity)
docs/
  adr/          architecture decision records
  BUILD_PLAN.md phases, dependencies, completion status
```

---

## Prerequisites

Available on the current development machine:

| Tool | Version |
|---|---|
| Node.js | v24.21.0 |
| npm | 11.19.0 |
| Python | 3.13.15 |
| Git | 2.55.0 |
| [gitleaks](https://github.com/gitleaks/gitleaks) | 8.30.1 (secret scanning) |

Not yet installed — required decisions are tracked as D1–D8 in
[`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md): a database server (PostgreSQL candidate),
Docker, and OCR engines (Tesseract / PaddleOCR / cloud OCR).

---

## Getting started

There is nothing to run yet. Today the repository supports only:

```bash
# clone
git clone <repository-url>
cd SmartCampus

# verify the working tree is clean and no credential is tracked
git status
git ls-files
```

Application setup instructions will be added in Phase 1B once the stack is decided.

---

## Configuration

All configuration is supplied through environment variables. **No secret is committed to this
repository.** The expected variable names are listed below; values live in your local `.env` file
(git-ignored) and in the deployment platform's secret store.

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID` | Google OAuth client identifier (not a secret, still env-provided) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret — **never commit** |
| `GOOGLE_REDIRECT_URI` | OAuth callback URL |
| `DATABASE_URL` | Database connection string |
| `STORAGE_ROOT` | Root path for local storage (quarantine + permanent) |
| `AI_PROVIDER` | AI provider identifier (`gemini`, `anthropic`, …) |
| `AI_API_KEY` | AI provider API key — **never commit** |
| `WHATSAPP_TOKEN` | WhatsApp Cloud API token — **never commit** |
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp sender number identifier |

Copy `.env.example` to `.env` once it exists. `.env` and `.env.*` are git-ignored;
`.env.example` and `.env.*.example` are tracked.

---

## Security & secret handling

### Rules

1. **Never commit a credential.** Everything sensitive is environment-provided.
2. **Never print a credential.** Scanner output is always redacted (`--redact`).
3. **Never stage a credential file.** OAuth client secret JSON, service-account JSON, `.env`
   files, key material, and package-manager credential stores are git-ignored.
4. **Rotate anything that was ever committed.** Git history preserves secrets; removal from the
   working tree is not enough.

### Scanning in place

| Where | What | How |
|---|---|---|
| Local pre-commit hook | Staged changes | `gitleaks git --staged --redact` |
| Local manual scan | Working tree | `gitleaks dir . --redact` |
| Local manual scan | Full history | `gitleaks git . --redact` |
| CI | Every push and pull request | [`.github/workflows/secret-scan.yml`](./.github/workflows/secret-scan.yml) |
| CI | Credential-like files tracked | `tracked-file-guard` job in the same workflow |

Configuration: [`.gitleaks.toml`](./.gitleaks.toml) (default rule set plus Google OAuth / API key /
private key rules).

### Local hook setup

The repository uses a custom hooks path:

```bash
git config core.hooksPath .githooks
```

The hook skips gracefully with a warning if `gitleaks` is not on `PATH`; CI remains the
backstop. Point the hook at a specific binary with `GITLEAKS_BIN=/path/to/gitleaks`.

### Known outstanding item

A Google OAuth client secret JSON exists **untracked** in the working tree. It is excluded from
git by `.gitignore` and is never staged or committed. Because it was previously present in a
plaintext file on disk, it must be **rotated in Google Cloud** and the local file deleted —
tracked as Phase 1B task 1.1 in [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md).

Enabling GitHub's native **secret scanning and push protection** requires repository-admin
settings (Settings → Code security and safety → Secret protection) and cannot be configured from
a file in this repository. Do this once the repository is hosted on GitHub.

---

## Development workflow

- Follow [`AGENTS.md`](./AGENTS.md) — it holds the architecture and the product rules.
- Check [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md) before starting work; do not implement ahead of
  the current phase.
- Hard-to-reverse decisions (stack, database, AI provider, storage backend) are recorded as ADRs
  under `docs/adr/`.
- Formatting is defined by [`.editorconfig`](./.editorconfig); line endings are normalized by
  [`.gitattributes`](./.gitattributes).

---

## License

Proprietary — all rights reserved.

<!-- Replace with the actual license once one is chosen (BUILD_PLAN Phase 1B). -->
