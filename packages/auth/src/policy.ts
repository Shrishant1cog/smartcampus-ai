/**
 * The shared permission policy.
 *
 * This module is the single source of truth for "who may do what" (AGENTS.md
 * §4). It is deliberately dependency-free so that it can be unit-tested
 * without a database and reused by every surface of the backend.
 *
 * Two decisions live here:
 *
 *  1. **Capability** — *what* an action is. A role either has a capability
 *     or it does not.
 *  2. **Scope strategy** — *which rows* the capability may touch. A teacher
 *     may read notes, but only the ones in their branch; a student may read
 *     notes, but only the ones for their enrolled class.
 *
 * The matrix below is a direct transcription of the table in AGENTS.md §4:
 *
 * | Capability        | Admin        | HOD                   | Teacher              | Student                       |
 * | ----------------- | ------------ | --------------------- | -------------------- | ----------------------------- |
 * | Platform settings | Full         | —                     | —                    | —                             |
 * | Branch scope      | All branches | Authorized branch only| Own subjects/sections| Enrolled class                |
 * | Timetable         | All          | Authorized branch     | Own subjects         | Own class                     |
 * | Notes / resources | All          | Authorized branch     | Own + branch         | Own class / enrolled subjects |
 * | Events            | All          | Authorized branch     | Own                  | Relevant to own class         |
 * | AI review queue   | All          | Authorized branch     | —                    | —                             |
 */

import { AuthorizationError } from "./errors.js";
import type { AuthPrincipal, Role } from "./principal.js";

// -----------------------------------------------------------------------------
// Capabilities
// -----------------------------------------------------------------------------

/** Every action the backend can authorize. */
export const CAPABILITIES = [
  /** Platform settings and feature configuration. */
  "platform.manage",
  /** User accounts and role assignment. */
  "users.manage",
  /** Read branch-scoped directory data (branches). */
  "branches.read",
  /** Read semester-scoped directory data. */
  "semesters.read",
  /** Read the subject catalog. */
  "subjects.read",
  /** Read class (section) directory data. */
  "sections.read",
  /** Read timetable entries. */
  "timetable.read",
  /** Create or change timetable entries. */
  "timetable.manage",
  /** Read notes and resources. */
  "notes.read",
  /** Create or change notes and resources. */
  "notes.write",
  /** Upload a file. */
  "files.write",
  /** Read academic events. */
  "events.read",
  /** Create or change academic events. */
  "events.write",
  /** Read the AI review queue. */
  "ai.queue.read",
  /** Accept or reject an item in the AI review queue. */
  "ai.queue.decide",
  /** Verify or reject student enrollment registrations. */
  "students.verify",
  /** Approve or reject teacher branch access requests. */
  "teachers.approve",
  /** Create or update semesters, sections, and subjects within scope. */
  "academics.manage",
  /** Read the audit trail. */
  "audit.read",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

// -----------------------------------------------------------------------------
// Scope strategies
// -----------------------------------------------------------------------------

/**
 * How a capability is narrowed to a set of rows.
 *
 * - `platform` — no narrowing (admin only).
 * - `branch` — the row belongs to one of the caller's branches.
 * - `semester` — the row belongs to one of the caller's semesters.
 * - `section` — the row belongs to one of the caller's sections.
 * - `subject` — the row belongs to one of the caller's subjects.
 * - `subject_or_branch` — the row's subject is in scope, or the row is a
 *   branch-wide row in one of the caller's branches.
 * - `assigned` — the row's subject, section, and semester are all assigned to
 *   the caller (a teacher sees the timetable of the classes they teach).
 * - `enrolled` — the row targets one of the caller's sections or subjects, or
 *   it is a branch-wide row in one of the caller's branches (only meaningful
 *   on tables that can hold a branch-wide row).
 * - `owner` — the caller owns the row.
 * - `owner_and_subject` — the caller owns the row *and* it targets one of the
 *   caller's subjects or sections (used for writes, where ownership alone
 *   would allow writing into somebody else's class).
 * - `owner_or_subject` — the caller owns the row, or it targets one of the
 *   caller's subjects.
 */
export const SCOPE_STRATEGIES = [
  "platform",
  "branch",
  "semester",
  "section",
  "subject",
  "subject_or_branch",
  "assigned",
  "enrolled",
  "owner",
  "owner_and_subject",
  "owner_or_subject",
] as const;

export type ScopeStrategy = (typeof SCOPE_STRATEGIES)[number];

// -----------------------------------------------------------------------------
// The matrix
// -----------------------------------------------------------------------------

export interface PolicyRule {
  readonly capability: Capability;
  readonly scope: ScopeStrategy;
}

/**
 * The role → capability → scope matrix.
 *
 * Admin is unrestricted for every capability: the platform administrator
 * manages the whole institution.
 */
export const ROLE_POLICIES: Readonly<Record<Role, readonly PolicyRule[]>> = {
  admin: CAPABILITIES.map((capability) => ({ capability, scope: "platform" as const })),
  hod: [
    { capability: "branches.read", scope: "branch" },
    { capability: "semesters.read", scope: "branch" },
    { capability: "subjects.read", scope: "branch" },
    { capability: "sections.read", scope: "branch" },
    { capability: "timetable.read", scope: "branch" },
    { capability: "timetable.manage", scope: "branch" },
    { capability: "notes.read", scope: "branch" },
    { capability: "notes.write", scope: "branch" },
    { capability: "files.write", scope: "branch" },
    { capability: "events.read", scope: "branch" },
    { capability: "events.write", scope: "branch" },
    { capability: "ai.queue.read", scope: "branch" },
    { capability: "ai.queue.decide", scope: "branch" },
    { capability: "students.verify", scope: "branch" },
    { capability: "teachers.approve", scope: "branch" },
    { capability: "academics.manage", scope: "branch" },
  ],
  teacher: [
    { capability: "branches.read", scope: "branch" },
    { capability: "semesters.read", scope: "semester" },
    { capability: "subjects.read", scope: "subject" },
    { capability: "sections.read", scope: "section" },
    { capability: "timetable.read", scope: "assigned" },
    { capability: "notes.read", scope: "subject_or_branch" },
    { capability: "notes.write", scope: "owner_and_subject" },
    { capability: "files.write", scope: "owner" },
    { capability: "events.read", scope: "owner_or_subject" },
    { capability: "events.write", scope: "owner_or_subject" },
    { capability: "students.verify", scope: "section" },
  ],
  student: [
    { capability: "branches.read", scope: "branch" },
    { capability: "semesters.read", scope: "semester" },
    { capability: "subjects.read", scope: "enrolled" },
    { capability: "sections.read", scope: "section" },
    { capability: "timetable.read", scope: "section" },
    { capability: "notes.read", scope: "enrolled" },
    { capability: "notes.write", scope: "enrolled" },
    { capability: "files.write", scope: "enrolled" },
    { capability: "events.read", scope: "enrolled" },
  ],
};

// -----------------------------------------------------------------------------
// Lookups
// -----------------------------------------------------------------------------

const POLICY_INDEX: ReadonlyMap<Role, ReadonlyMap<Capability, ScopeStrategy>> = new Map(
  (Object.keys(ROLE_POLICIES) as Role[]).map((role) => [
    role,
    new Map(ROLE_POLICIES[role].map((rule) => [rule.capability, rule.scope])),
  ]),
);

export function isCapability(value: unknown): value is Capability {
  return typeof value === "string" && (CAPABILITIES as readonly string[]).includes(value);
}

/** The scope strategy a role uses for a capability, or `undefined` when the role has no such capability. */
export function scopeStrategyFor(role: Role, capability: Capability): ScopeStrategy | undefined {
  return POLICY_INDEX.get(role)?.get(capability);
}

/** Whether the role has the capability at all (ignoring row scope). */
export function hasCapability(role: Role, capability: Capability): boolean {
  return scopeStrategyFor(role, capability) !== undefined;
}

// -----------------------------------------------------------------------------
// Resource scope
// -----------------------------------------------------------------------------

/**
 * The scope-bearing attributes of a single record.
 *
 * Every field is optional because not every table has every attribute; a
 * missing attribute simply cannot satisfy a scope rule (except `owner`, where
 * "not owned by the caller" means "not accessible").
 */
export interface ResourceScope {
  /** Branch the record belongs to. */
  readonly branchId?: string | null;
  /** College the record belongs to (checked for college isolation). */
  readonly collegeId?: string | null;
  /** Subject the record targets. */
  readonly subjectId?: string | null;
  /** Section the record targets. */
  readonly sectionId?: string | null;
  /** Semester the record belongs to. */
  readonly semesterId?: string | null;
  /** User id of the record's owner (author, uploader, creator...). */
  readonly ownerId?: string | null;
}

function includes(ids: readonly string[], value: string | null | undefined): boolean {
  return typeof value === "string" && ids.includes(value);
}

/**
 * Whether a resource falls inside the caller's college scope.
 *
 * College isolation is checked for every non-admin caller: a record that
 * belongs to another college is never reachable, whatever the capability.
 */
function withinCollege(principal: AuthPrincipal, resource: ResourceScope): boolean {
  if (principal.role === "admin") return true;
  if (resource.collegeId === null || resource.collegeId === undefined) return true;
  return principal.collegeIds.includes(resource.collegeId);
}

/** Whether a branch-wide record (no subject, no section) is in the caller's branch. */
function isBranchWide(resource: ResourceScope): boolean {
  return (
    (resource.subjectId === null || resource.subjectId === undefined) &&
    (resource.sectionId === null || resource.sectionId === undefined)
  );
}

/**
 * Whether a resource satisfies a scope strategy.
 *
 * This is the single-record counterpart of {@link scopeFilterFor}; both must
 * agree, and the unit tests assert that they do.
 */
export function matchesScope(
  strategy: ScopeStrategy,
  principal: AuthPrincipal,
  resource: ResourceScope,
): boolean {
  if (!withinCollege(principal, resource)) return false;

  const owner = resource.ownerId === principal.userId;
  const branch = includes(principal.branchIds, resource.branchId);
  const subject = includes(principal.subjectIds, resource.subjectId);
  const section = includes(principal.sectionIds, resource.sectionId);
  const semester = includes(principal.semesterIds, resource.semesterId);

  switch (strategy) {
    case "platform":
      return true;
    case "branch":
      return branch;
    case "semester":
      return semester;
    case "section":
      return section;
    case "subject":
      return subject;
    case "subject_or_branch":
      return subject || branch;
    case "assigned":
      return subject && section && semester;
    case "enrolled":
      return section || subject || (isBranchWide(resource) && branch);
    case "owner":
      return owner;
    case "owner_and_subject":
      return owner && (subject || section);
    case "owner_or_subject":
      return owner || subject;
  }
}

/**
 * Whether the principal may perform the capability, optionally on a specific
 * record.
 *
 * Without a resource this answers "does the role have the capability at
 * all"; with one it also applies the scope strategy.
 */
export function canAccess(
  principal: AuthPrincipal,
  capability: Capability,
  resource?: ResourceScope,
): boolean {
  const strategy = scopeStrategyFor(principal.role, capability);
  if (strategy === undefined) return false;
  if (resource === undefined) return true;
  return matchesScope(strategy, principal, resource);
}

/**
 * Assert that the principal may perform the capability.
 *
 * @throws {AuthorizationError} when the capability is missing or the record
 * is outside the caller's scope.
 */
export function assertCanAccess(
  principal: AuthPrincipal,
  capability: Capability,
  resource?: ResourceScope,
): void {
  const strategy = scopeStrategyFor(principal.role, capability);
  if (strategy === undefined) {
    throw new AuthorizationError(capability, `role "${principal.role}" has no such capability`);
  }
  if (resource !== undefined && !matchesScope(strategy, principal, resource)) {
    throw new AuthorizationError(capability, `outside the "${strategy}" scope of this caller`);
  }
}

// -----------------------------------------------------------------------------
// Query filters
// -----------------------------------------------------------------------------

/**
 * The scope of a caller, ready to be turned into a database filter.
 *
 * The database layer maps this onto the `where` clause of a query; the policy
 * module stays free of any ORM type.
 */
export interface ScopeFilter {
  readonly strategy: ScopeStrategy;
  readonly branchIds: readonly string[];
  readonly collegeIds: readonly string[];
  readonly subjectIds: readonly string[];
  readonly sectionIds: readonly string[];
  readonly semesterIds: readonly string[];
  readonly ownerId: string;
}

/**
 * Build the scope filter for a capability.
 *
 * @throws {AuthorizationError} when the role does not have the capability.
 */
export function scopeFilterFor(principal: AuthPrincipal, capability: Capability): ScopeFilter {
  const strategy = scopeStrategyFor(principal.role, capability);
  if (strategy === undefined) {
    throw new AuthorizationError(capability, `role "${principal.role}" has no such capability`);
  }
  return {
    strategy,
    branchIds: [...principal.branchIds],
    collegeIds: [...principal.collegeIds],
    subjectIds: [...principal.subjectIds],
    sectionIds: [...principal.sectionIds],
    semesterIds: [...principal.semesterIds],
    ownerId: principal.userId,
  };
}
