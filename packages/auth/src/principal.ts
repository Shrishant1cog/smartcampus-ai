/**
 * Authentication/authorization types.
 *
 * The permission matrix itself lives in `policy.ts` — one shared module that
 * the API enforces server-side. This file only describes *who* the caller is
 * and *what* they may reach.
 *
 * The role list mirrors AGENTS.md §4 exactly.
 */

export const ROLES = ["admin", "hod", "teacher", "student"] as const;

export type Role = (typeof ROLES)[number];

/**
 * The authenticated caller as seen by the backend.
 *
 * Scope arrays are the *only* mechanism by which a caller reaches data:
 *   - admin    → no scope restriction (platform-wide)
 *   - hod      → exactly the branches in `branchIds`
 *   - teacher  → the subjects, sections, and semesters in their scope
 *   - student  → the enrolled class/section (resolved server-side)
 *
 * The arrays are always resolved from the database on the server; a client
 * never supplies them.
 */
export interface AuthPrincipal {
  readonly userId: string;
  readonly role: Role;
  /** Branches the caller may read. Empty for an admin (unrestricted). */
  readonly branchIds: readonly string[];
  /** Colleges the caller may read. Empty for an admin (unrestricted). */
  readonly collegeIds: readonly string[];
  /** Subjects assigned to (teacher) or reachable through enrollment (student). */
  readonly subjectIds: readonly string[];
  /** Sections assigned to (teacher) or enrolled in (student). */
  readonly sectionIds: readonly string[];
  /** Semesters the caller is assigned to or enrolled in. */
  readonly semesterIds: readonly string[];
}

export interface PrincipalInput {
  readonly userId: string;
  readonly role: Role;
  readonly branchIds?: readonly string[];
  readonly collegeIds?: readonly string[];
  readonly subjectIds?: readonly string[];
  readonly sectionIds?: readonly string[];
  readonly semesterIds?: readonly string[];
}

/**
 * Build a principal with empty scope arrays by default.
 *
 * An empty array means "nothing is in scope" — never "everything". Only an
 * admin principal is unrestricted, and that comes from the role alone.
 */
export function createPrincipal(input: PrincipalInput): AuthPrincipal {
  return {
    userId: input.userId,
    role: input.role,
    branchIds: [...(input.branchIds ?? [])],
    collegeIds: [...(input.collegeIds ?? [])],
    subjectIds: [...(input.subjectIds ?? [])],
    sectionIds: [...(input.sectionIds ?? [])],
    semesterIds: [...(input.semesterIds ?? [])],
  };
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
