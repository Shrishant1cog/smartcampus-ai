# SmartCampus AI — Business Logic Audit

**Audit Date:** 2026-12-04

## 1. Academic Hierarchy & Onboarding

**Hierarchy:** `University -> College -> Branch -> Semester -> Section -> Subject -> Module`

- **Defect Fixed (`apps/api/src/routes/onboarding.ts`):**
  - `POST /students/register` previously did not verify `college.universityId === body.universityId`, allowing mismatched university/college pairs in `StudentProfile`. Added explicit validation.
  - Re-registering in a new section previously left prior `active` enrollments active. Added `tx.enrollment.updateMany` to mark prior active enrollments in other sections as `withdrawn`.
- **Teacher Onboarding (`apps/api/src/routes/onboarding.ts`, `approvals.ts`):**
  - Teachers request branch access (`TeacherApproval`), and only `hod` (for their authorized branch) or `admin` can approve/reject. Approval promotes `student` -> `teacher` inside a transaction with audit logging.

## 2. Timetable & Subject Colours

- **Room Number Stripping:** `services/timetable.ts` (`TIMETABLE_SELECT` and `toTimetableCellDto`) omits `room` entirely from API responses.
- **Conflict Detection:** `assertNoTimetableConflict` prevents overlapping section or teacher slots on the same `dayOfWeek`.
- **Defect Fixed (`apps/api/src/routes/timetable.ts`):**
  - `PATCH /timetable/:id` now verifies any updated `subjectId` belongs to `existing.branchId` (preventing cross-branch/cross-college subject references) and verifies `teacherId` exists when supplied.

## 3. Events & Calendar

- **Lifecycle:** `draft -> pending_approval -> published -> expired / cancelled`.
- **Expiry Authority:** Students cannot request `includeExpired`, `includeUnpublished`, or `status` filters on `GET /events`; `GET /events/history` is restricted to `teacher`, `hod`, `admin`.
- **Defects Fixed (`apps/api/src/routes/events.ts`):**
  - `GET /events/calendar` previously grouped events using UTC `startsAt.slice(0, 10)`, causing IST events between `00:00` and `05:29` (`Asia/Kolkata`) to appear on the previous UTC day. Replaced with `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" })`.
  - `POST /events` and `PATCH /events/:id` now validate `branch`/`semester`/`subject`/`section` consistency and prevent teachers from self-publishing branch-wide events.

## 4. Reminders & PostgreSQL Advisory Locks

- **Defect Fixed (`apps/api/src/services/notifications.ts`):**
  - `generateDueEventReminders` previously called `pg_try_advisory_lock` and `pg_advisory_unlock` as separate `prisma.$queryRaw` queries outside a transaction, risking lock acquisition and unlock executing on different pooled PostgreSQL connections.
  - Replaced with `prisma.$transaction(async (tx) => ...)` using `pg_try_advisory_xact_lock`, ensuring lock acquisition, reminder sweep, and automatic lock release occur on the exact same PostgreSQL session/connection.
