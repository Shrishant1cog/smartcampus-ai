import type { ScopeFilter } from "@smartcampus/auth";

/**
 * Translation of a {@link ScopeFilter} into a database query filter.
 *
 * The policy module in `@smartcampus/auth` knows *what* a caller may reach;
 * this module knows *how* a table names its scope columns. Keeping the two
 * apart means the policy stays free of ORM types and can be unit-tested
 * without a database.
 */
export interface ScopeFields {
  /** Column holding the owner (author, uploader, creator...). */
  readonly owner?: string;
  /** Column holding the branch. */
  readonly branch?: string;
  /** Column holding the college (only on the institution tables). */
  readonly college?: string;
  /** Column holding the subject. */
  readonly subject?: string;
  /** Column holding the section. */
  readonly section?: string;
  /** Column holding the semester. */
  readonly semester?: string;
  /**
   * The scope columns that may hold NULL on this table.
   *
   * The `enrolled` strategy can only match a branch-wide row when the table
   * actually stores rows without a subject and without a section. A timetable
   * cell always has both, so the branch-wide part does not exist there and is
   * left out — otherwise a student would see the whole branch timetable.
   */
  readonly nullable?: readonly ("subject" | "section")[];
}

/** A filter that matches nothing. Used when a scope cannot be expressed on a table. */
const MATCH_NOTHING: Record<string, unknown> = { id: { in: [] } };

function in_(ids: readonly string[]): { in: readonly string[] } {
  return { in: ids };
}

/**
 * Build the `where` fragment that narrows a query to the caller's scope.
 *
 * The fragment is returned as a plain object so it can be composed with the
 * caller's own filters (`{ AND: [scopeWhere(...), ownFilter] }`).
 *
 * The generic parameter lets a caller state the Prisma input type the
 * fragment is meant for; the shape itself is produced by this function.
 */
export function scopeWhere<TWhere = Record<string, unknown>>(
  filter: ScopeFilter,
  fields: ScopeFields,
): TWhere {
  if (filter.strategy === "platform") return {} as TWhere;

  const clauses: Record<string, unknown>[] = [];

  // College isolation applies to every non-admin caller whenever the table
  // carries a college column. Branch-scoped tables inherit it through their
  // branch foreign key.
  if (fields.college !== undefined && filter.collegeIds.length > 0) {
    clauses.push({ [fields.college]: in_(filter.collegeIds) });
  }

  const ownerClause = fields.owner === undefined ? undefined : { [fields.owner]: filter.ownerId };
  const branchClause =
    fields.branch === undefined ? undefined : { [fields.branch]: in_(filter.branchIds) };
  const subjectClause =
    fields.subject === undefined ? undefined : { [fields.subject]: in_(filter.subjectIds) };
  const sectionClause =
    fields.section === undefined ? undefined : { [fields.section]: in_(filter.sectionIds) };
  const semesterClause =
    fields.semester === undefined ? undefined : { [fields.semester]: in_(filter.semesterIds) };

  const requireClause = (clause: Record<string, unknown> | undefined): Record<string, unknown> => {
    if (clause === undefined) return MATCH_NOTHING;
    return clause;
  };

  switch (filter.strategy) {
    case "branch":
      clauses.push(requireClause(branchClause));
      break;
    case "semester":
      clauses.push(requireClause(semesterClause));
      break;
    case "section":
      clauses.push(requireClause(sectionClause));
      break;
    case "subject":
      clauses.push(requireClause(subjectClause));
      break;
    case "subject_or_branch":
      clauses.push({
        OR: [requireClause(subjectClause), requireClause(branchClause)],
      });
      break;
    case "assigned":
      // Subject, section, and semester must all be assigned to the caller.
      clauses.push({
        AND: [
          requireClause(subjectClause),
          requireClause(sectionClause),
          requireClause(semesterClause),
        ],
      });
      break;
    case "enrolled": {
      // A branch-wide row (no subject, no section) is visible to the members
      // of that branch; everything else needs an enrollment match. The
      // branch-wide part only exists on tables that can store such a row.
      const parts: Record<string, unknown>[] = [];
      if (sectionClause !== undefined) parts.push(sectionClause);
      if (subjectClause !== undefined) parts.push(subjectClause);

      const supportsBranchWide =
        fields.subject !== undefined &&
        fields.section !== undefined &&
        fields.branch !== undefined &&
        fields.nullable?.includes("subject") === true &&
        fields.nullable?.includes("section") === true;

      if (supportsBranchWide) {
        parts.push({
          AND: [
            { [fields.subject as string]: null },
            { [fields.section as string]: null },
            requireClause(branchClause),
          ],
        });
      }

      clauses.push(parts.length === 1 ? (parts[0] as Record<string, unknown>) : { OR: parts });
      break;
    }
    case "owner":
      clauses.push(requireClause(ownerClause));
      break;
    case "owner_and_subject":
      clauses.push({
        AND: [
          requireClause(ownerClause),
          { OR: [requireClause(subjectClause), requireClause(sectionClause)] },
        ],
      });
      break;
    case "owner_or_subject":
      clauses.push({
        OR: [requireClause(ownerClause), requireClause(subjectClause)],
      });
      break;
  }

  if (clauses.length === 0) return {} as TWhere;
  if (clauses.length === 1) return clauses[0] as TWhere;
  return { AND: clauses } as TWhere;
}
