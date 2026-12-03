# Architecture Decision Records

Decisions for SmartCampus AI. Each ADR records **one** decision: context, the
decision itself, its consequences, and the alternatives that were rejected.

- Newest decision first in the index below.
- An ADR is immutable once accepted. To change a decision, write a new ADR that
  supersedes it and update the status of the old one.
- Status values: `Proposed` · `Accepted` · `Superseded by ADR-XXXX` · `Rejected`.

| ADR                                             | Decision                                                           | Status   | Date       |
| ----------------------------------------------- | ------------------------------------------------------------------ | -------- | ---------- |
| [0011](0011-rbac-policy-model.md)               | Role-based access control with per-resource scope strategies       | Accepted | 2026-12-03 |
| [0010](0010-postgresql-and-prisma.md)           | PostgreSQL as the single database, with Prisma 7 as the data layer | Accepted | 2026-12-03 |
| [0001](0001-monorepo-layout-and-workspaces.md)  | Monorepo layout and npm workspaces                                 | Accepted | 2026-12-03 |
| [0002](0002-web-client-nextjs.md)               | Web client on Next.js                                              | Accepted | 2026-12-03 |
| [0003](0003-backend-api-express-typescript.md)  | Backend API on Express + TypeScript                                | Accepted | 2026-12-03 |
| [0004](0004-ai-service-fastapi-python.md)       | AI understanding service on Python FastAPI                         | Accepted | 2026-12-03 |
| [0005](0005-mobile-client-flutter.md)           | Mobile client on Flutter                                           | Accepted | 2026-12-03 |
| [0006](0006-typescript-shared-configuration.md) | Shared TypeScript configuration                                    | Accepted | 2026-12-03 |
| [0007](0007-linting-and-formatting.md)          | ESLint + Prettier for the TypeScript workspaces                    | Accepted | 2026-12-03 |
| [0008](0008-configuration-and-secrets.md)       | Environment-based configuration with validated secrets             | Accepted | 2026-12-03 |
| [0009](0009-service-contracts.md)               | Shared API contracts and how they cross language boundaries        | Accepted | 2026-12-03 |

## Open decisions (no ADR yet)

These were deliberately **not** decided in Phase 1B. They need an ADR before the
phase that depends on them starts.

| ID  | Decision                                            | Blocks                     | Recommendation                                                  | Status |
| --- | --------------------------------------------------- | -------------------------- | --------------------------------------------------------------- | ------ |
| D8  | Storage backend (local disk vs. S3-compatible)      | Phase 1C (storage adapter) | Local-disk adapter in development, S3-compatible in production  | Open   |
| D6  | OCR / document extraction engines                   | Phase 4                    | Native parsers first, OCR adapter for scans, one cloud fallback | Open   |
| D7  | AI provider and model                               | Phase 4                    | Provider-agnostic adapter behind `services/ai`                  | Open   |
| D5  | Auth mechanism beyond Google OAuth                  | Phase 2                    | Google OAuth with server-side sessions                          | Open   |
| —   | WhatsApp provider (Cloud API vs. business provider) | Phase 8                    | WhatsApp Cloud API                                              | Open   |
| —   | CI runner and deployment target                     | Phase 10                   | GitHub Actions; provider TBD                                    | Open   |

The Phase 1 recommendation for each was recorded in `docs/BUILD_PLAN.md` §6.

## Decided

| ID  | Decision        | ADR                                       | Date       |
| --- | --------------- | ----------------------------------------- | ---------- |
| D2  | Database engine | [ADR-0010](0010-postgresql-and-prisma.md) | 2026-12-03 |
