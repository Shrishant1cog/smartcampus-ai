# ADR-0006: Shared TypeScript configuration

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

Seven TypeScript projects must compile with the same strictness, the same
module system, and the same module-resolution rules, or contracts will break in
one workspace and pass in another. They also have to build in dependency order
(`contracts` → `config` → `auth`/`storage`/`ingest` → `api`) without a
hand-maintained build script.

## Decision

Use a **shared base config plus project references**.

| File                       | Purpose                                                                        |
| -------------------------- | ------------------------------------------------------------------------------ |
| `tsconfig.base.json`       | Shared compiler options. Every project extends it.                             |
| `tsconfig.json` (root)     | Solution file: `files: []` plus `references` in dependency order.              |
| `<pkg>/tsconfig.json`      | Build config — `composite: true`, emits to `dist/`, **excludes** `*.test.ts`.  |
| `<pkg>/tsconfig.test.json` | Type-check config — `noEmit: true`, **includes** tests, no project references. |
| `apps/web/tsconfig.json`   | Next.js config — `moduleResolution: Bundler`, `jsx: preserve`, `noEmit`.       |

Shared strictness in `tsconfig.base.json`:

- `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`
- `verbatimModuleSyntax` + `isolatedModules` (type-only imports must be explicit)
- `module`/`moduleResolution`: `NodeNext` for Node packages, overridden to
  `ESNext`/`Bundler` for `apps/web`
- `declaration`, `declarationMap`, `sourceMap` for published package types

**TypeScript is pinned to 5.9.x.** `typescript-eslint@8` declares
`typescript: ">=4.8.4 <6.1.0"`, so TypeScript 7.x cannot be used with the
selected lint stack. This is a deliberate trade-off, not an oversight.

## Consequences

### Positive

- One place to change compiler behaviour for the whole TypeScript stack.
- Project references give a topological build order from a single
  `tsc -b tsconfig.json`.
- Test files are type-checked but never emitted into `dist/`.
- `apps/web` keeps its own Next.js-required settings without polluting the
  server-side packages.

### Negative / trade-offs

- `tsc -b` on a composite project emits declarations. The "typecheck" script
  therefore has an emit side effect (the artefacts land in git-ignored `dist/`).
  A pure no-emit type check of the whole graph is not possible while
  `composite` is enabled.
- `tsconfig.test.json` resolves cross-package imports through `node_modules`
  (the built `dist/*.d.ts`) rather than project references, so the solution
  must be built before the per-package type check runs. The root `typecheck`
  script enforces that order.
- Two config files per package is one more file than a single config.

### Neutral

- `apps/mobile` and `services/ai` are outside this configuration entirely —
  Dart and Python have their own toolchains.

## Alternatives considered

| Alternative                                       | Why rejected                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `paths` mapping to sibling `src`                  | Conflicts with `rootDir` when emitting, and breaks the published `dist` layout.                         |
| Independent per-package configs                   | Guarantees drift in strictness and module resolution.                                                   |
| `tsup`/`unbuild`/`tsup` bundlers instead of `tsc` | Faster builds, but adds a second build tool to reason about; plain `tsc` is sufficient here.            |
| TypeScript 7.x                                    | Incompatible with `typescript-eslint@8` (peer range `<6.1.0`). Revisit when the lint stack supports it. |
| Babel/SWC for type stripping only                 | Strips types without checking them; type checking would still need `tsc`.                               |

## References

- `tsconfig.base.json`
- `package.json` — `build:solution`, `typecheck:solution`
