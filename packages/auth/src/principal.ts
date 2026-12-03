/**
 * Authentication/authorization types.
 *
 * SCOPE OF THIS PACKAGE (Phase 1B): type shapes only.
 *
 * The permission matrix itself is NOT implemented here — it is a later task
 * (BUILD_PLAN Phase 1, task 1.7). It must land as one shared policy module
 * that the API enforces server-side, never as UI-level hiding.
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
 *   - teacher  → the subjects in `subjectIds` (and their sections)
 *   - student  → the enrolled class/section (resolved server-side)
 */
export interface AuthPrincipal {
  readonly userId: string;
  readonly role: Role;
  readonly branchIds: readonly string[];
  readonly subjectIds: readonly string[];
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
