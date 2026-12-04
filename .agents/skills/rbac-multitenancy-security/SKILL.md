---
name: rbac-multitenancy-security
description: Role-based access control (Admin, HOD, Teacher, Student) and multi-tenant isolation (University, College, Branch, Semester, Section, Subject) for SmartCampus AI. Activate when auditing or modifying packages/auth, packages/database/src/scope-where.ts, requireCapability, or any tenant-scoped route/query.
---

# RBAC & Multi-Tenancy Security

## Activation Criteria

- Auditing or changing `packages/auth` capability matrix or scope strategies.
- Auditing or writing routes in `apps/api/src/routes/` or services in `apps/api/src/services/` that read/write academic or user data.
- Verifying college, branch, semester, section, and subject isolation.

## Project-Specific Architecture & Conventions

- **Roles:** `admin`, `hod`, `teacher`, `student`.
- **Academic Hierarchy:** `University -> College -> Branch -> Semester -> Section -> Subject -> Module`.
- **Policy Engine:** `packages/auth` defines the capability x scope strategy matrix. `requireCapability(...)` middleware in `apps/api` resolves caller scope from DB per request and fails closed (`401`/`403`).
- **Database Scoping:** `packages/database/src/scope-where.ts` translates resolved caller scope into Prisma `where` clauses.

## Standards & Implementation Guidance

- **BOLA / IDOR Prevention:** Never trust client-supplied `collegeId`, `branchId`, `sectionId`, `subjectId`, or `userId` without verifying ownership/membership against the caller's DB-resolved scope.
- **BFLA Prevention:** Every route must declare `requireCapability(...)` (or explicit public/webhook auth) — never rely on frontend UI hiding.
- **Cross-Tenant Isolation:** An HOD must only manage their authorized branch(es); a Teacher only assigned subjects/sections; a Student only enrolled class/branch; one college must never read or mutate another college's records.
- **No Room Numbers for Students:** Timetable responses for students must strip/omit `roomNumber`.

## Testing Checklist

- [ ] Positive and negative authorization tests for all 4 roles on every endpoint.
- [ ] Cross-college ID manipulation tests return `403` or `404` (never another tenant's data).
- [ ] HOD cannot approve teachers or modify subjects/events in an unauthorized branch.
- [ ] Teacher cannot upload notes or alter timetables for unassigned subjects/sections.
- [ ] Mass assignment attempts (`role`, `accountStatus`, `collegeId`, `emailVerified`) are rejected or stripped by Zod schemas.

## Boundaries

- For general Express middleware, rate limiting, and error handling, use `node-express-api-engineering`.
- For Prisma transactions, indexes, and advisory locks, use `prisma-postgres-engineering`.
