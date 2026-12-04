---
name: prisma-postgres-engineering
description: PostgreSQL and Prisma 7 engineering standards for packages/database and apps/api, covering schema integrity, migrations, transactions, advisory locks, indexing, N+1 prevention, and concurrency safety. Activate when auditing or editing Prisma schema, migrations, seeds, or DB queries.
---

# Prisma & PostgreSQL Engineering

## Activation Criteria

- Auditing or modifying `packages/database/prisma/schema.prisma`, migrations, `packages/database/src/`, or transactional/lock logic in `apps/api`.
- Investigating connection pool usage, advisory locks, race conditions, or N+1 queries.

## Project-Specific Architecture & Conventions

- **Database:** PostgreSQL via Prisma 7 (`packages/database`), `DATABASE_URL` loaded from root `.env` without overriding shell env vars.
- **Schema Rules:** Never hand-edit applied migrations; every schema change requires a new migration. Never delete or reset user databases; `npm run test:db` uses an isolated disposable DB.
- **Advisory Locks:** Used for multi-instance reminder/scheduler safety.

## Standards & Implementation Guidance

- **Advisory Lock Session Safety:** `pg_try_advisory_lock` and `pg_advisory_unlock` MUST run on the **same PostgreSQL session/connection** (e.g., inside `prisma.$transaction` with `pg_advisory_xact_lock`, or pinning a single connection from the pool). Calling `pg_try_advisory_lock` and `pg_advisory_unlock` via separate `prisma.$executeRaw` / `$queryRaw` calls outside a transaction or pinned connection can hit different pool connections, leaking locks or failing to synchronize!
- **Transactions & Concurrency:** Wrap multi-step state transitions (e.g., OTP verification, approval workflows, timetable versioning, file promotion + DB persistence) in `$transaction` with atomic conditional updates or row locks to prevent TOCTOU races.
- **Query Discipline:** Use bounded pagination (`take`/`skip` or cursor), proper composite indexes for tenant filters, and avoid raw SQL string interpolation.

## Testing Checklist

- [ ] `npm run test:db` passes against isolated PostgreSQL.
- [ ] Advisory lock acquisition and release execute on the same DB session/transaction.
- [ ] Concurrent OTP / approval / scheduler runs cannot double-process the same record.
- [ ] `npm run db:seed` preserves existing shell env vars and seeds idempotently without demo records.

## Boundaries

- For RBAC `scope-where.ts` rules, use `rbac-multitenancy-security`.
- For general API routing/validation, use `node-express-api-engineering`.
