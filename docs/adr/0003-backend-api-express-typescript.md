# ADR-0003: Backend API on Express + TypeScript

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

`AGENTS.md` §3.1 requires **one backend and one database** serving the web,
mobile, and WhatsApp surfaces. The backend must be the sole authority for:

- permissions (role- and branch-scoped),
- storage decisions (quarantine vs. permanent),
- event expiry (expired events stay in the database but leave dashboards).

That means all three clients speak to the same API, and the WhatsApp channel
must be an adapter over the same services rather than a parallel implementation.

## Decision

Build the backend with **Express 5** and **TypeScript** in strict mode on
**Node.js 24**, at `apps/api`.

- One Express application, one route surface, one set of domain services.
- ESM (`"type": "module"`) with `module: NodeNext`; relative imports use the
  `.js` extension.
- Responses use the shared envelope from `@smartcampus/contracts`
  (`{ ok: true, data }` / `{ ok: false, error }`).
- The WhatsApp channel will be a separate adapter package that calls these same
  services over the same API — never a second implementation of the rules.
- The AI service (`services/ai`) is called over HTTP and is **not** part of this
  process ([ADR-0004](0004-ai-service-fastapi-python.md)).

## Consequences

### Positive

- TypeScript shares types, tooling, and lint rules with the web client and the
  shared packages.
- The express middleware model gives one obvious place to enforce auth, request
  validation, and rate limits for every surface at once.
- Express 5 propagates rejected promises from async handlers to the error
  middleware automatically.

### Negative / trade-offs

- Express 5 changes several behaviours from Express 4 (notably path-to-regexp
  syntax for wildcards, and a read-only `req.query`). Route code written later
  must follow Express 5 semantics.
- The backend must grow a real auth middleware, a request-validation layer, and
  pagination before it carries product data — planned for Phase 1C/Phase 2.
- A hand-rolled error envelope and logger are maintained here rather than
  inherited from a framework.

### Neutral

- CORS is configured from `WEB_ORIGIN`. Native mobile and WhatsApp callers do
  not need CORS, but the web client does.
- The 404 and 500 handlers return the shared failure envelope with a generic
  message. The error _message_ is deliberately not logged, because it can echo
  request content.

## Alternatives considered

| Alternative                   | Why rejected                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fastify                       | Faster and schema-first, but Express was the selected stack; the performance difference is irrelevant at this scale.                                                |
| NestJS                        | More framework structure, decorators, and DI than this project needs; would add a large learning and upgrade surface.                                               |
| FastAPI for the whole backend | Express was selected for the backend; FastAPI is retained only for the AI service.                                                                                  |
| Next.js API routes            | Would split the backend across the web app and make "one backend" untrue; also couples backend uptime to the frontend deployment.                                   |
| tRPC / GraphQL                | A typed RPC layer is attractive, but the WhatsApp webhook surface and the mobile client are easier to serve over plain HTTP/JSON with the shared contract envelope. |

## References

- `AGENTS.md` §3.1 — non-negotiable architecture rules
- `AGENTS.md` §4 — roles and scoped permissions
- `AGENTS.md` §7 — events and expiry
