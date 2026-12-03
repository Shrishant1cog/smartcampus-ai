# ADR-0010: PostgreSQL as the single database, with Prisma 7 as the data layer

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The repository had no database at all: the API, the AI service, and the
packages were scaffolds. Phase 1C needs a relational schema for the academic
structure (university → college → branch → semester → subject → section), for
the identity of the four roles, and for the resources that are scoped by
branch, class, and enrollment.

Three constraints shaped the choice:

1. **One backend, one database.** Web, mobile, and WhatsApp all go through
   `apps/api`; no client reads or writes the database directly.
2. **The backend is the sole authority** for permissions, storage decisions,
   and event expiry (AGENTS.md §3.1). That means the database has to express
   the academic hierarchy with real foreign keys, not with conventions.
3. **The environment has no PostgreSQL, no Docker, and no administrator
   rights.** Whatever is chosen must be runnable and testable here, today, by
   anyone who clones the repository.

The schema also has to survive the phases ahead: ingestion with quarantine
storage (Phase 4), the AI review queue (Phase 4), and the audit trail
(Phase 5) all need transactions and foreign keys.

## Decision

**PostgreSQL is the single database, accessed through Prisma 7.10.1.**

### The schema

`packages/database/prisma/schema.prisma` is the source of truth. It holds the
full relational model:

| Area         | Models                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------- |
| Institution  | `universities`, `colleges`, `branches`                                                        |
| Identity     | `users`, `roles`, `hod_branches`                                                              |
| Academics    | `semesters`, `subjects`, `sections`, `section_subjects`, `enrollments`, `teacher_assignments` |
| Presentation | `subject_color_slots`                                                                         |
| Resources    | `timetable_entries`, `notes`, `files`, `file_ai_results`, `events`                            |
| Operations   | `audit_logs`, `whatsapp_sessions`                                                             |

Every branch-scoped table carries its `branch_id` with a foreign key, and the
hierarchy is enforced by the database: a college belongs to a university, a
branch to a college, a semester and a subject to a branch, a section to a
semester, and a timetable cell to a branch, a section, a subject, and a
semester. Deleting a branch cascades to the academic data below it.

Two rules that belong to the backend are additionally enforced as database
constraints, so that no code path can violate them (AGENTS.md §5):

```sql
CHECK (("status" = 'accepted') OR ("permanent_key" IS NULL))
CHECK (("status" <> 'rejected') OR (("rejection_reason" IS NOT NULL) AND ("rejection_reason" <> '')))
```

A file can only have a permanent storage key once it was accepted, and a
rejected file always carries a human-readable reason.

### Prisma 7 specifics

- The version is **pinned to 7.10.1** for the CLI, the client, and the
  PostgreSQL driver adapter. `prisma@latest` is an 8.0 release candidate with a
  different CLI and must not be used.
- The client is generated with the modern `prisma-client` generator
  (`runtime = "nodejs"`, `moduleFormat = "esm"`), because the legacy
  `prisma-client-js` provider does not produce model delegates in v7.
- The generated client lives in `packages/database/generated/` and is compiled
  by the package's own `tsc` build; it is **not** committed.
- The CLI is configured through `packages/database/prisma.config.ts`. The
  datasource URL comes from `DATABASE_URL` and falls back to the local
  development server, so the CLI works without a `.env` file.
- The database is reached through `@prisma/adapter-pg` with a `pg` pool; the
  pool size comes from `DATABASE_POOL_SIZE`.

### Running PostgreSQL locally

Two different PostgreSQL servers are used, for two different purposes:

| Purpose     | Tool                                           | Why                                                                                                                               |
| ----------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Development | `prisma dev` (Prisma's local PostgreSQL)       | One command, no installation, no Docker, no administrator rights. The CLI owns the lifecycle (`npm run db:dev`).                  |
| Tests       | `embedded-postgres` (a real PostgreSQL binary) | A real PostgreSQL engine, on a free port, with a throwaway data directory. The tests need a database that is _actually_ isolated. |

`npm run test:db` starts the disposable server, creates a database with a
unique name, applies every migration with `prisma migrate deploy`, runs the
database-backed test suites of the workspaces against it, and then drops the
database and stops the server — whatever the outcome.

The distinction matters: the `prisma dev` server keeps **one** data store for
all database names, so a "second database" on it is not a second database.
That is acceptable for development but not for tests, where the migrations must
be applied to an empty database and two suites must not see each other's rows.
The test path therefore uses real PostgreSQL.

The same limitation applies to the **shadow database**: `prisma migrate dev`
needs a second, empty database to replay the migrations in, and the shadow
database of the local server is not empty — it is the same store. Creating a
migration therefore does not use `prisma migrate dev`, but a diff between the
live database and the schema:

```bash
npm run db:migration:new -- add_notes_index   # writes the SQL of the new migration
npm run db:migrate                             # applies it
```

`prisma migrate deploy` applies the migrations everywhere — development, tests,
and production — and it is the only command the deployment pipeline needs.

## Consequences

### Positive

- Real foreign keys and `CHECK` constraints protect the academic hierarchy and
  the storage invariants, even against a buggy service.
- The schema is written once and generates the client, so the types of the
  data access layer cannot drift from the schema.
- `prisma migrate deploy` applies the same migrations in development, in the
  tests, and in production.
- The database-backed tests run against the same engine as production, and
  never touch the development database.

### Negative / trade-offs

- Prisma 7 is a moving target: the pinned version, the modern generator, and
  the `prisma.config.ts` layout are all version-specific. The pin is
  deliberate, and the version is recorded here and in `package.json`.
- `embedded-postgres` is a beta release of a third-party package. It is a
  development dependency only; it is never shipped and never used by the API.
- The local development server and the test server behave differently (one
  shared store vs. one store per run). The commands are documented so that the
  difference is never a surprise.

### Neutral

- The AI service still never touches the database (ADR-0004); it is reached
  over HTTP and the API persists what it returns.
- Storage of file _contents_ is not decided here; the database only stores the
  quarantine and permanent keys. The storage backend itself remains open
  decision D8.

## Alternatives considered

| Alternative                                       | Why rejected                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite                                            | No concurrent writers, weaker type system, and a different dialect — the production engine would not be the tested engine.                               |
| Drizzle ORM                                       | A good fit, but Prisma's schema language and migration tooling are the more established choice here, and `prisma dev` removes the server setup.          |
| MongoDB                                           | The academic structure is genuinely relational; a document store would push the hierarchy into application code and lose the foreign keys.               |
| Prisma 8 release candidate                        | An RC with a different CLI. Pinning a release candidate for the production data layer is not worth the earlier features.                                 |
| Docker for PostgreSQL                             | Not available in this environment, and it would add a prerequisite to every contributor's machine for no gain over `prisma dev` and `embedded-postgres`. |
| Running the tests against the `prisma dev` server | The server shares one store across database names, so an "isolated" test database would not be isolated.                                                 |

## References

- `packages/database/prisma/schema.prisma`
- `packages/database/prisma/migrations/20261203140000_init/migration.sql`
- `packages/database/prisma.config.ts`
- `packages/database/scripts/test-db.ts`
- `AGENTS.md` §3.1, §5, §7
