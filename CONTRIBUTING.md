# Contributing to SmartCampus AI

Thanks for working on SmartCampus AI. This document covers the branch workflow, the
commit convention, what a pull request must contain, the tests it must pass, and the
rules for handling secrets.

Read [`AGENTS.md`](./AGENTS.md) first — it holds the architecture and product rules that
every change must respect — and check [`docs/BUILD_PLAN.md`](./docs/BUILD_PLAN.md) before
starting work.

---

## 1. Branch workflow

The repository has four long-lived branches:

| Branch    | Purpose                                   |
| --------- | ----------------------------------------- |
| `main`    | The complete integrated project (default) |
| `web`     | Website development (Next.js client)      |
| `app`     | Flutter Android development               |
| `desktop` | Desktop application development           |

All four branches start from the same integrated monorepo. Work on a short-lived topic
branch cut from the branch that owns the area you are changing:

```bash
git checkout main
git pull --ff-only
git checkout -b feat/timetable-conflict-check
```

Rules:

- **Never force-push** a shared branch (`main`, `web`, `app`, `desktop`) and never rewrite
  published history.
- **Never force-reset** a branch that contains independent work. Inspect it first and
  preserve what is there.
- Keep `main` green. Merge platform work from `web`, `app`, and `desktop` back into `main`
  as soon as it passes the gates.
- Rebase or merge the target branch into your topic branch before opening a pull request,
  so the review sees the final state.
- One concern per change. Unrelated refactors belong in their own pull request.

Branch name prefixes: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`.

---

## 2. Commit conventions

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <subject>

<body — why the change is needed>

<footer — refs, breaking changes>
```

| Type       | Use for                                          |
| ---------- | ------------------------------------------------ |
| `feat`     | A new capability                                 |
| `fix`      | A bug fix                                        |
| `docs`     | Documentation only                               |
| `refactor` | A change that alters neither behaviour nor tests |
| `test`     | Adding or correcting tests                       |
| `chore`    | Tooling, dependencies, repository hygiene        |
| `perf`     | A performance improvement                        |
| `build`    | Build system or dependency changes               |

Scopes match the package or area: `api`, `web`, `mobile`, `ai`, `database`, `auth`,
`storage`, `ingest`, `contracts`, `config`, `docs`.

Guidelines:

- Subject in the imperative mood, lower case, no trailing period, 72 characters or fewer.
- The body explains **why**, not what — the diff already shows what changed.
- Reference the phase (`BUILD_PLAN Phase 4`) or the issue when it clarifies intent.
- Never commit a generated file, build output, or a credential. See §5.

---

## 3. Pull requests

Before opening a pull request:

1. Rebase or merge the target branch into your topic branch.
2. Run the full gate set locally (§4) and make sure it is green.
3. Confirm the working tree is clean (`git status`) and contains no ignored credential.

A pull request must contain:

- **What and why.** One paragraph on the problem and the approach.
- **Scope.** The packages and routes touched, and anything explicitly left out.
- **Rules respected.** A short note on how the change keeps the invariants: one
  backend/one database, server-side RBAC, quarantine-before-permanent-store,
  backend-owned expiry, and the timetable display rules.
- **Evidence.** The exact commands you ran and their outcome. Paste the summary lines, not
  a claim that "tests pass".
- **Migration note.** If the Prisma schema changed, the new migration file is included in
  the same pull request.
- **Screenshots** for anything user-visible.

Review expectations:

- CI must be green before merge — the `node`, `database`, and `ai` jobs and the secret
  scan.
- At least one reviewer approves, and every review comment is resolved or answered.
- Squash-merge into the target branch; the squashed subject follows the commit convention.
- Never merge a pull request that weakens or deletes a test to make the gate pass.

---

## 4. Testing requirements

New behaviour needs a test. Authorization, ingestion, expiry, and timetable shaping are
high-priority targets.

| Change                 | Required evidence                                                |
| ---------------------- | ---------------------------------------------------------------- |
| Shared package logic   | Unit test in the package (`src/**/*.test.ts`)                    |
| API route or service   | Integration test; a database-backed test if it queries           |
| Prisma schema or query | `*.db.test.ts` against the disposable database                   |
| Authorization or scope | A test that proves the denial as well as the allow               |
| AI service (Python)    | pytest under `services/ai/tests`                                 |
| Ingestion / storage    | A test proving nothing reaches permanent storage unless accepted |

Run the full set:

```bash
npm run verify:ci    # format:check → lint → typecheck → test
npm run test:db      # disposable real PostgreSQL, migrations, and DB-backed suites
npm run build        # tsc -b + Next.js production build (type-checks the web app)
npm run verify:ai    # ruff + mypy + pytest (activate services/ai/.venv first)
```

Notes:

- Do not weaken, skip, or delete an existing test to make a change pass. Fix the change.
- Do not silence a lint or type error with a blanket disable. If a suppression is truly
  needed, scope it to the line and say why in a comment.
- `npm run test:db` starts and destroys its own database; it never touches development or
  production data.

---

## 5. Secret handling

**No credential is ever committed.** Not in source, not in a fixture, not in a test, not in
a commit message, not in a screenshot.

Rules:

1. **Never commit** `.env`, `.env.*` (other than `*.example`), `client_secret_*.json`,
   `*apps.googleusercontent.com.json`, service-account JSON, private keys (`*.pem`,
   `*.key`, `*.p12`, `*.pfx`), keystores (`*.jks`, `*.keystore`), or API tokens.
2. **Never commit Android signing keys or keystores.** They stay outside the repository and
   are referenced from CI secrets.
3. **Never print a credential.** Scanner output is always run with `--redact`.
4. **Never stage a credential file**, and do not `git add -f` an ignored path.
5. **Configuration is environment-driven.** `.env.example` documents the variable _shape_
   only, with empty or placeholder values. Real values live in the local `.env` or in the
   CI secret store.
6. **`NEXT_PUBLIC_*` and `--dart-define` values are public.** They ship in the client
   bundle. Never put a secret there.
7. **If a secret reaches a commit, stop.** Rotate the credential first — removing the file
   in a later commit is not enough, because git history preserves it. Then report it; do not
   silently rewrite history.

Before pushing:

```bash
gitleaks git . --redact     # full history
gitleaks dir . --redact     # working tree
```

The pre-commit hook runs `gitleaks git --staged --redact`. Enable it with
`git config core.hooksPath .githooks`. CI enforces the scan unconditionally.

Configuration: [`.gitleaks.toml`](./.gitleaks.toml). Never add a real credential path to its
allowlist.

---

## 6. Local setup

```bash
npm install                 # install and link all workspaces
cp .env.example .env        # then fill in local values
npm run db:dev              # local PostgreSQL (Prisma's local server)
npm run db:migrate          # apply the migrations
npm run db:seed:demo        # demo institution, one user per role
```

Python service:

```bash
cd services/ai
python -m venv .venv
.venv/Scripts/activate      # Windows; source .venv/bin/activate elsewhere
pip install -e ".[dev]"
```

Full detail, including the storage zones and the script reference, is in
[`README.md`](./README.md).
