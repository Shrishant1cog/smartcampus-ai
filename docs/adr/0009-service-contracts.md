# ADR-0009: Shared API contracts and how they cross language boundaries

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The same API is consumed by three clients in three languages (TypeScript web
client, TypeScript API, Dart mobile client, plus the WhatsApp channel). If each
client invents its own response shape, the "one backend" rule quietly breaks:
the WhatsApp channel would start formatting errors differently from the web
client, and the mobile client would drift from the web client.

`packages/contracts` is the natural home for shared TypeScript types, but it
cannot be imported by Python or Dart.

## Decision

**`packages/contracts` is the single source of truth for shared API shapes**,
written as framework-agnostic TypeScript types with no runtime dependency on
Express, Next.js, or any database library.

It currently defines:

- `ApiResult<T>` — the success/failure envelope (`{ ok: true, data }` /
  `{ ok: false, error }`) with a stable `ErrorCode` union.
- `HealthPayload` — the liveness payload.

Cross-language boundaries, in order of preference:

| Boundary                | Mechanism                                                                                                | Status                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| TypeScript ↔ TypeScript | Direct import of `@smartcampus/contracts`                                                                | In place                                                           |
| TypeScript ↔ Python     | Mirror the contract in Pydantic; add a **contract test** that compares the two schemas                   | Mirrored now (`services/ai/app/schemas.py`); contract test planned |
| TypeScript ↔ Dart       | Mirror the contract in Dart; generate from a JSON Schema when the mobile client starts consuming the API | Deferred until Phase 9                                             |

The end state is **OpenAPI-first with code generation**: the Express app
publishes an OpenAPI document, and the Python and Dart clients generate their
types from it. That step is deliberately not taken in Phase 1B, because there
are no product endpoints yet and the generator choice should follow from a
stable route surface.

The **error envelope is a contract, not an implementation detail**. Every
surface must render the same error code for the same condition, so a rejection
reason from the ingestion pipeline (for example "unsupported_type") reaches the
user identically in the web UI, the mobile app, and WhatsApp.

## Consequences

### Positive

- One place defines the response shapes, so TypeScript clients cannot drift.
- Contracts carry no framework or database dependency, so they stay valid when
  the surrounding frameworks change.
- The envelope gives every surface a consistent way to show a failure.

### Negative / trade-offs

- The Python and Dart mirrors are manual, so they can drift. The planned
  contract test is the mitigation, and the contract shapes are deliberately
  small.
- The interim state has three descriptions of the same health payload.

### Neutral

- Contract types are compile-time only. Nothing enforces that an endpoint
  actually returns the declared shape — that needs runtime validation, which
  arrives with the request-validation layer in Phase 1C.

## Alternatives considered

| Alternative                                          | Why rejected                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No shared package; each client defines its own types | Maximum drift risk, and it directly undermines the "one backend" rule.                                                                                            |
| Protobuf / gRPC                                      | Strong typing across languages, but adds a code-generation toolchain and a transport that is harder for the WhatsApp webhook surface to use than plain HTTP/JSON. |
| GraphQL                                              | A schema-first fit, but it does not suit webhook-driven or file-upload traffic, and adds a second API style alongside REST.                                       |
| OpenAPI-first from day one                           | The right end state, but with no product endpoints the schema would be near-empty and the generator choice premature. Deferred, not rejected.                     |

## References

- `packages/contracts/src/result.ts`, `packages/contracts/src/health.ts`
- `services/ai/app/schemas.py`
- `AGENTS.md` §5 — reject unsupported or invalid files clearly
