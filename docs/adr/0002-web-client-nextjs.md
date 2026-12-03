# ADR-0002: Web client on Next.js

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The web client is the primary surface for all four roles (Admin, HOD, Teacher,
Student). `AGENTS.md` §8 requires a minimal, responsive, easy-to-use interface,
and the Student and Teacher homepages are composed of several server-provided
blocks (current/next class, relevant notes, upcoming events).

The web client must never contain business logic: the backend owns
permissions, storage, and event expiry, and the client renders what the API
returns.

## Decision

Build the web client with **Next.js 16 (App Router)**, **React 19**, and
**TypeScript** in strict mode, at `apps/web`.

- React Server Components are available for the role dashboards.
- The client is a **thin client**: it calls `apps/api` and renders the result.
- It never talks to the database and never re-implements a domain rule.
- Shared response shapes come from `@smartcampus/contracts`.

Configuration follows the rule in [ADR-0008](0008-configuration-and-secrets.md):
only `NEXT_PUBLIC_*` variables reach the browser, and **no secret may use that
prefix**, because everything prefixed that way is shipped in the client bundle.

## Consequences

### Positive

- One framework covers routing, layouts, metadata, and the build pipeline.
- Server rendering is available later without a second rendering stack.
- Strict TypeScript catches contract mismatches at build time.

### Negative / trade-offs

- Next.js is a larger dependency surface than a plain React SPA.
- `next build` type-checks and prerenders, so it is slower than a bundler-only
  build and is not run on every save.
- The web build depends on `@smartcampus/contracts` being built first; this is
  handled by `prebuild` / `predev` / `pretypecheck` hooks in `apps/web`.

### Neutral

- `eslint-config-next` is **not** installed yet — it is deferred to avoid
  flat-config conflicts with the single root ESLint setup
  ([ADR-0007](0007-linting-and-formatting.md)).
- The placeholder page renders statically. Any future dashboard that reads live
  data must be dynamic; that decision belongs to Phase 7.

## Alternatives considered

| Alternative                                           | Why rejected                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| React + Vite SPA                                      | Also viable; rejected because Next.js was the selected stack and it provides SSR/routing without a second framework. |
| Remix / React Router 7 framework mode                 | Same category as Next; rejected in favour of the selected Next.js.                                                   |
| Angular                                               | Different ecosystem from the rest of the monorepo; rejected.                                                         |
| Server-rendered templates (e.g. Django/Express views) | Would put UI rendering in the backend and split the UI across two languages.                                         |

## References

- `AGENTS.md` §8 — UI rules
- `AGENTS.md` §3.1 — clients are thin
- `apps/web/README.md` is covered by the root `README.md`
