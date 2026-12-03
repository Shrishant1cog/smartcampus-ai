# ADR-0011: Role-based access control with per-resource scope strategies

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

The platform has four roles — Admin, HOD, Teacher, Student — and their
permissions are not flat. An HOD manages exactly the branches they were
authorized for; a teacher sees the classes they were assigned to; a student
sees the class they are enrolled in. The same role therefore has different
reach on different rows, and the rule differs per resource (AGENTS.md §4).

Three properties are mandatory:

1. **Server-side enforcement.** Hiding a control in the UI is not access
   control. Every read and write must be filtered by the backend.
2. **One implementation.** The web client, the mobile client, and the WhatsApp
   channel call the same API, so the rule exists once — otherwise the three
   surfaces drift.
3. **The scope comes from the database.** A caller never states what it may
   reach. The branch grants, the teaching assignments, and the enrollments are
   the source of truth.

## Decision

**Authorization is split into a pure policy module and a scope-aware data
layer, and both live in shared packages so that no surface can re-implement
them.**

### 1. The policy module — `packages/auth`

`packages/auth/src/policy.ts` is dependency-free: no ORM, no Express, no
database. It defines

- **16 capabilities** — `platform.manage`, `users.manage`, `branches.read`,
  `semesters.read`, `subjects.read`, `sections.read`, `timetable.read`,
  `timetable.manage`, `notes.read`, `notes.write`, `files.write`,
  `events.read`, `events.write`, `ai.queue.read`, `ai.queue.decide`,
  `audit.read`.
- **11 scope strategies** — `platform`, `branch`, `semester`, `section`,
  `subject`, `subject_or_branch`, `assigned`, `enrolled`, `owner`,
  `owner_and_subject`, `owner_or_subject`.
- **The role matrix** (`ROLE_POLICIES`), a direct transcription of the table in
  AGENTS.md §4.

A rule is a pair: _the role has the capability_ **and** _the row is inside the
scope strategy_. The two checks are separate functions with separate tests:

| Function          | Question it answers                   | Used by                       |
| ----------------- | ------------------------------------- | ----------------------------- |
| `hasCapability`   | May this role do this at all?         | Middleware, before any query  |
| `canAccess`       | May this role do this on this row?    | Write paths, per row          |
| `scopeFilterFor`  | Which rows may this role reach?       | Read paths, as a query filter |
| `assertCanAccess` | Refuse the action with a typed error. | Service layer, on failure     |

The matrix, with the scope each role gets:

| Capability                        | Admin | HOD               | Teacher               | Student                       |
| --------------------------------- | ----- | ----------------- | --------------------- | ----------------------------- |
| `platform.manage`, `users.manage` | Full  | —                 | —                     | —                             |
| `branches.read`                   | All   | Authorized branch | Own branch            | Own branch                    |
| `semesters.read`                  | All   | Authorized branch | Assigned semesters    | Own semesters                 |
| `subjects.read`                   | All   | Authorized branch | Assigned subjects     | Enrolled subjects             |
| `sections.read`                   | All   | Authorized branch | Assigned sections     | Enrolled sections             |
| `timetable.read`                  | All   | Authorized branch | Assigned class        | Own class                     |
| `notes.read`                      | All   | Authorized branch | Own subjects + branch | Own class / enrolled subjects |
| `events.read`                     | All   | Authorized branch | Own + own subjects    | Own class / enrolled subjects |
| `ai.queue.*`                      | All   | Authorized branch | —                     | —                             |

College isolation is checked for every non-admin caller: a record of another
college is unreachable whatever the capability.

### 2. The scope-aware data layer — `packages/database`

`packages/database/src/principal.ts` resolves the caller's scope **from the
database on every request**:

| Role    | Scope source                       | Result                                                      |
| ------- | ---------------------------------- | ----------------------------------------------------------- |
| Admin   | —                                  | Platform-wide, no row restrictions                          |
| HOD     | `hod_branches` (explicit grant)    | The authorized branches and their college                   |
| Teacher | `teacher_assignments`              | The assigned subjects, sections, and semesters              |
| Student | `enrollments` + `section_subjects` | The enrolled sections and the subjects those sections offer |

`packages/database/src/scope-where.ts` translates that scope into the `where`
fragment of a query. The translation is aware of the _shape_ of the table: a
table that cannot hold a branch-wide row (a timetable cell always has a
subject and a class) does not get the branch-wide part of the `enrolled`
strategy, so a student never sees the timetable of the whole branch.

The scope is applied **in the query**, never by loading rows and filtering
them afterwards.

### 3. Enforcement — `apps/api`

- `src/authz/authorize.ts` — `requireCapability` middleware. It answers
  `401 UNAUTHORIZED` when the caller is not authenticated (or cannot be
  resolved) and `403 FORBIDDEN` when the role has no such capability, both in
  the shared `ApiFailure` envelope. It **fails closed**: without a session
  middleware, every protected route answers 401.
- `src/services/` — one scoped accessor per resource (`notes`, `events`,
  `timetable`). Each builds its `where` clause from `scopeFilterFor` plus
  `scopeWhere`, so the same rule applies to every query of that resource.
- Event expiry is applied by the backend in `listVisibleEvents`: expired
  events remain in the database but leave the default query; a historical
  query opts in explicitly (AGENTS.md §7).

## Consequences

### Positive

- The rule exists once. A new surface cannot accidentally implement it
  differently, because it cannot reach the database.
- The policy is unit-testable without a database, and the enforcement is
  testable against a real one.
- The scope is resolved server-side from the database, so a client cannot
  widen its own access by asking for another branch.
- Tests cover both halves: the matrix and the strategies (unit), and the
  resulting query results per role (integration against a real database).

### Negative / trade-offs

- The scope has to be translated twice — once for a single record
  (`matchesScope`) and once for a query (`scopeWhere`). Both are covered by
  tests that pin them together, but the duplication is real.
- A new resource needs both a matrix row and a scoped accessor. That is
  deliberate friction: a resource without a scope is not reachable.
- The policy module cannot know the shape of a table, so the caller states it
  when it builds the filter. A wrong statement fails loudly in the
  database-backed tests rather than silently widening the scope.

### Neutral

- Authentication is unchanged: Google OAuth with server-side sessions is still
  open decision D5 and arrives in Phase 2. The authorization layer is
  complete and testable without it.
- The WhatsApp channel is an adapter over the same API (Phase 8) and inherits
  this enforcement unchanged.

## Alternatives considered

| Alternative                           | Why rejected                                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Permissions inside each route handler | Scattered rules; a new route easily forgets the scope. The shared matrix and middleware make the omission visible.                                                 |
| Row-level security in PostgreSQL      | Powerful, but the policies then live in SQL, away from the application rules, and cannot be unit-tested without a database.                                        |
| A third-party authorization library   | The rules are small, specific to this domain, and must be shared with the mobile and WhatsApp surfaces; a generic library adds a dependency without removing work. |
| Checking permissions in the clients   | Explicitly forbidden: the UI is not the enforcement point, and a client-side check is trivially bypassed.                                                          |
| One scope strategy for every resource | The resources genuinely differ: a timetable cell belongs to a class, a branch-wide announcement does not.                                                          |

## References

- `packages/auth/src/policy.ts`, `packages/auth/src/policy.test.ts`
- `packages/database/src/principal.ts`, `packages/database/src/scope-where.ts`
- `apps/api/src/authz/authorize.ts`, `apps/api/src/services/`
- `AGENTS.md` §4, §7, §8
