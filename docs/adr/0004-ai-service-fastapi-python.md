# ADR-0004: AI understanding service on Python FastAPI

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

`AGENTS.md` §6 assigns four responsibilities to AI:

- **extraction** — structured fields from processed document content,
- **classification** — what kind of resource an upload is,
- **subject detection** — mapping content to a subject in the catalog,
- **event understanding** — dates, times, deadlines, and event semantics.

These are provider-bound, slow, and failure-prone compared to the rest of the
request path. They also have a different ecosystem: the leading document-AI
and OCR Python packages are not available in the Node ecosystem.

## Decision

Build the AI responsibilities as an **independent Python 3.12+ FastAPI
service** at `services/ai`, called over HTTP by `apps/api`.

- The service is **provider-agnostic**: the provider choice (open decision D7)
  lives behind an adapter inside this service and is not visible to the API.
- The service **never touches the database**. It receives text or bytes and
  returns structured findings; `apps/api` validates, gates, and persists.
- The service owns no business rules. The acceptance gate, the subject catalog
  lookup, and event persistence stay in the backend, so the rule "AI output is
  input to the gate, never the final authority" (`AGENTS.md` §6) is structurally
  enforced by process boundary.
- Quality gate: `ruff` (lint + format), `mypy --strict` (types), `pytest` (tests).

## Consequences

### Positive

- AI provider churn is contained in one service; the API and clients never see
  it.
- A slow or failing provider degrades one service instead of the whole backend,
  and the quarantine→reject path can simply fail closed.
- Python gives access to the document-AI and OCR ecosystem when Phase 4 starts.

### Negative / trade-offs

- Two runtimes to deploy, observe, and secure.
- Two configuration surfaces, both environment-driven
  ([ADR-0008](0008-configuration-and-secrets.md)).
- Cross-language contract duplication — see
  [ADR-0009](0009-service-contracts.md).
- A network hop on the ingestion path, so timeouts and retries must be explicit.

### Neutral

- Phase 1B creates the service with configuration validation and a health
  probe only. No provider is called and no analysis endpoint exists yet.
- The health payload mirrors `HealthPayload` from `@smartcampus/contracts`.

## Alternatives considered

| Alternative                                   | Why rejected                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Call the AI provider directly from TypeScript | Keeps provider SDK specifics in the request path and forfeits the Python document-AI ecosystem.                                                 |
| One Python service for the whole backend      | The backend decision is Express (ADR-0003); splitting the AI concern out keeps the product API in one language.                                 |
| Queue-based (Celery/RQ) AI workers            | A better fit once ingestion volume is real; deferred. Phase 4 can add a queue behind the same adapter interface without changing this decision. |
| Serverless functions per AI task              | Harder to keep one contract surface and local development parity; rejected for now.                                                             |

## References

- `AGENTS.md` §5 — ingestion pipeline
- `AGENTS.md` §6 — AI responsibilities
- `services/ai/README.md`
