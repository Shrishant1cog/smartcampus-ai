# ADR-0001: Monorepo layout and npm workspaces

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

SmartCampus AI ships one product across three surfaces (web, mobile, WhatsApp)
plus a backend and an AI understanding service. Several concerns must exist
exactly once — API contracts, configuration validation, the authorization shape,
the storage seam, the ingestion seam — otherwise the surfaces drift apart and
the "one backend, one database" rule in `AGENTS.md` §3.1 starts eroding.

The stack spans three ecosystems: TypeScript/Node, Python, and Dart/Flutter.
A single package manager cannot install all three.

## Decision

Use a **single repository** with npm workspaces for the Node/TypeScript members,
and treat the Python and Dart members as monorepo members with their own
toolchains.

**npm workspaces** (managed by `npm install` at the repository root):

| Path                 | Package                  |
| -------------------- | ------------------------ |
| `packages/contracts` | `@smartcampus/contracts` |
| `packages/config`    | `@smartcampus/config`    |
| `packages/auth`      | `@smartcampus/auth`      |
| `packages/storage`   | `@smartcampus/storage`   |
| `packages/ingest`    | `@smartcampus/ingest`    |
| `apps/api`           | `@smartcampus/api`       |
| `apps/web`           | `@smartcampus/web`       |

**Monorepo members, not npm workspaces:**

| Path          | Toolchain              | Dependency manager |
| ------------- | ---------------------- | ------------------ |
| `services/ai` | Python 3.12+ / FastAPI | `pip` (or `uv`)    |
| `apps/mobile` | Flutter / Dart         | `pub`              |

`services/ai` carries a small `package.json` purely as a **command bridge** so
the root scripts (`npm run dev:ai`, `npm run test:ai`) have one entry point. It
declares no dependencies and is deliberately not listed in `workspaces`.

## Consequences

### Positive

- Shared TypeScript packages are versioned locally (`"@smartcampus/contracts": "*"`),
  so a breaking contract change breaks the build instead of drifting.
- One `npm install` sets up the whole TypeScript stack.
- Each ecosystem keeps its native tooling: `pip` for Python, `pub` for Dart.
- Root scripts give a single command surface across all three ecosystems.

### Negative / trade-offs

- Three dependency ecosystems to keep current and audit.
- Cross-language contracts are duplicated in Python and Dart
  (mitigated by [ADR-0009](0009-service-contracts.md)).
- CI needs separate jobs per ecosystem; a single `npm ci` is not sufficient.
- `apps/mobile` and `services/ai` cannot be imported by TypeScript packages.

### Neutral

- The npm workspace list is explicit rather than a glob over `apps/*`, because a
  glob would try to treat the Flutter app as an npm package.

## Alternatives considered

| Alternative                            | Why rejected                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Polyrepo (one repository per service)  | Contract drift across web/mobile/WhatsApp; shared packages would need versioned publishing before any code exists.   |
| Turborepo / Nx / Lerna                 | Extra toolchain and config for no benefit at this size; npm workspaces already provide linking and topological runs. |
| pnpm workspaces                        | Requires a different package manager than the one selected for the project.                                          |
| One Python service for everything      | The backend decision is Express (ADR-0003); FastAPI is reserved for the AI service (ADR-0004).                       |
| One Flutter repo including the backend | Flutter does not build server code; it would put the backend in the least suitable ecosystem.                        |

## References

- `AGENTS.md` §3 — target architecture
- `docs/BUILD_PLAN.md` — Phase 1, task 1.4
