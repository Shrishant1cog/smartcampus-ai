# ADR-0008: Environment-based configuration with validated secrets

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The platform handles credentials for Google OAuth, the AI provider, and
WhatsApp. Phase 1A already established the hard rules: a credential must never
be committed, never printed, and never staged. A credential also existed on
disk in plaintext before the ignore rules were in place.

Configuration therefore has to be validated — a typo in a port or a missing
secret must fail at boot, not at 2 a.m. on the first request that needs it — and
must be impossible to log by accident.

## Decision

All configuration is supplied through **environment variables**, validated by
**zod** in `@smartcampus/config`, with a committed `.env.example` that contains
variable **names only**.

- `loadEnv()` parses the environment against a schema at process start and
  throws `ConfigError` on an invalid value.
- The **parsed** shape contains no secrets. Secret values are checked for
  _presence_ only, and only in production, where their absence is fatal.
- `redactEnv()` masks any variable whose name looks secret
  (`SECRET`, `TOKEN`, `PASSWORD`, `API_KEY`, `PRIVATE`, `CREDENTIAL`) with
  `[redacted]` before anything is logged.
- `NEXT_PUBLIC_*` variables reach the browser and are therefore **public**.
  A secret must never use that prefix.
- The Python service follows the same pattern with `pydantic-settings`, and
  `describe_settings()` masks `AI_API_KEY`.
- The Dart client receives configuration at build time via `--dart-define`,
  which is public by definition.

`.env` files stay git-ignored; `.env.example` is tracked. The committed
`.env.example` is the documentation of the variable surface.

## Consequences

### Positive

- Invalid configuration fails at boot, with a message that names the offending
  variable but never its value.
- The loggable configuration shape is provably secret-free, because secrets are
  not part of it.
- One tracked file documents the configuration surface for all three
  ecosystems.
- The same environment variables work in local development, CI, and the
  deployment platform's secret store.

### Negative / trade-offs

- Every environment needs its own values; there is no single checked-in
  defaults file beyond `.env.example`.
- Developers must create a local `.env` before running services that need
  credentials (the health-only path needs none).
- Validation is per-service, so a variable used by only one service is only
  validated there.

### Neutral

- `packages/config` deliberately does **not** expose a `getConfig()` singleton
  with eager evaluation, because importing the package would then throw at
  import time in contexts that only need the types.

## Alternatives considered

| Alternative                                                          | Why rejected                                                                                                            |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Committed configuration files                                        | The reason the platform needs validation is to keep secrets out of the repository; committing config reopens that door. |
| `dotenv` at runtime without validation                               | Values would be read unvalidated and errors would surface at first use, not at boot.                                    |
| A central configuration service                                      | A network dependency for every process start; overkill at this size.                                                    |
| Framework-native config (Next.js `env`, FastAPI `BaseSettings`) only | Duplicates validation logic per service and splits the documented variable surface.                                     |
| Reading configuration from the database                              | Makes the database a bootstrap dependency and complicates migrations.                                                   |

## References

- `packages/config/src/env.ts`
- `.env.example`
- `services/ai/app/config.py`
- `AGENTS.md` §9 — engineering rules
