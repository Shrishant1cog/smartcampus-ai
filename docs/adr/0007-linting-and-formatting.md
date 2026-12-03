# ADR-0007: ESLint + Prettier for the TypeScript workspaces

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The repository contains TypeScript, Python, and Dart. Each needs a lint and
format gate, and the gates must run from the repository root so a single
command can verify the whole tree. Formatting disagreements between
contributors and machines are the most common source of review noise.

## Decision

Use **one root ESLint flat config** and **one root Prettier config** for all
TypeScript, plus the native tools for the other ecosystems.

| Ecosystem                                         | Lint                              | Format        | Type check                                                  |
| ------------------------------------------------- | --------------------------------- | ------------- | ----------------------------------------------------------- |
| TypeScript (`packages/*`, `apps/api`, `apps/web`) | ESLint 10 + `typescript-eslint` 8 | Prettier 3    | `tsc` ([ADR-0006](0006-typescript-shared-configuration.md)) |
| Python (`services/ai`)                            | `ruff check`                      | `ruff format` | `mypy --strict`                                             |
| Dart (`apps/mobile`)                              | `flutter analyze`                 | `dart format` | included in `flutter analyze`                               |

ESLint details:

- Flat config (`eslint.config.mjs`), one config for the whole repository.
- `js.configs.recommended` + `typescript-eslint`'s `recommended` ruleset.
- Type-aware rules are **not** enabled. They require `projectService` or
  per-project `parserOptions.project`, which adds fragility across a monorepo
  with mixed project layouts. `tsc` already performs the authoritative type
  check.
- `consistent-type-imports` is enforced to match `verbatimModuleSyntax`.
- `eslint-config-next` is deliberately **not** installed yet: it is a large
  dependency whose flat-config support varies by version, and the root config
  already covers the Next.js sources. Reintroduce it when a Next.js-specific
  rule is actually needed.

Prettier details:

- `printWidth: 100`, double quotes, semicolons, trailing commas, LF endings.
- `proseWrap: "preserve"` for Markdown so documentation prose is not reflowed.
- `.prettierignore` excludes build output, dependencies, virtual environments,
  Dart build artefacts, and lockfiles.

## Consequences

### Positive

- `npm run lint`, `npm run format:check`, `npm run typecheck`, and
  `npm run test` all run from the repository root.
- Prettier owns formatting; ESLint owns correctness and the rules Prettier
  cannot express. The two do not fight.
- The Python and Dart gates use the tools native to those ecosystems, so no
  JavaScript linting is imposed on them.

### Negative / trade-offs

- No type-aware ESLint rules (e.g. `no-floating-promises`) yet. These are
  valuable in an async codebase and should be enabled once the project layout
  is stable enough for `projectService` to resolve every file.
- Prettier and `ruff format` have slightly different defaults; the Python and
  TypeScript halves of the repository are formatted by their own tools, which
  is intentional but means `npm run format` does not touch Python files.
- `eslint-config-next` is absent, so Next.js-specific React rules are not
  enforced yet.

### Neutral

- Prettier formats Markdown tables, which realigns them. Prose itself is left
  alone by `proseWrap: "preserve"`.

## Alternatives considered

| Alternative                                | Why rejected                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Biome (one tool for lint + format)         | Attractive for simplicity, but it replaces rather than complements ESLint, and the selected stack is ESLint + Prettier.  |
| ESLint only (with Prettier rules disabled) | Formatter disagreements return.                                                                                          |
| Prettier only, no ESLint                   | Loses correctness rules such as unused variables and unsafe promise handling.                                            |
| Per-package lint configs                   | Guarantees drift; one root config is simpler to reason about.                                                            |
| Type-aware ESLint rules immediately        | Adds `projectService` fragility across mixed TS/TSX/Next.js projects before the codebase exists. Deferred, not rejected. |

## References

- `eslint.config.mjs`
- `.prettierrc.json`, `.prettierignore`
- `services/ai/pyproject.toml` — ruff and mypy configuration
