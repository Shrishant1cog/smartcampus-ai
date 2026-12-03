import { scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import { scopeWhere, type Prisma, type PrismaClient } from "@smartcampus/database";

/**
 * Timetable cells.
 *
 * A cell shows the **subject name only** — no room numbers (AGENTS.md §8) —
 * so `room` is not part of the projection at all. The colour comes from the
 * subject's stable colour slot, which the server owns, so every surface
 * renders the same subject in the same colour.
 */
export interface ListVisibleTimetableOptions {
  readonly sectionId?: string;
  readonly semesterId?: string;
  /** ISO day of week, 1 = Monday .. 7 = Sunday. */
  readonly dayOfWeek?: number;
  readonly limit?: number;
}

const DEFAULT_LIMIT = 200;

const TIMETABLE_SELECT = {
  id: true,
  sectionId: true,
  subjectId: true,
  teacherId: true,
  semesterId: true,
  dayOfWeek: true,
  startsAt: true,
  endsAt: true,
  subject: {
    select: {
      id: true,
      name: true,
      code: true,
      colorSlot: { select: { slot: true, name: true, hexColor: true } },
    },
  },
} satisfies Prisma.TimetableEntrySelect;

/** A timetable cell as the API returns it — without the room. */
export type VisibleTimetableEntry = Prisma.TimetableEntryGetPayload<{
  select: typeof TIMETABLE_SELECT;
}>;

/** Timetable entries the caller is allowed to see. */
export async function listVisibleTimetable(
  prisma: PrismaClient,
  principal: AuthPrincipal,
  options: ListVisibleTimetableOptions = {},
): Promise<VisibleTimetableEntry[]> {
  const scope = scopeFilterFor(principal, "timetable.read");

  const clauses: Prisma.TimetableEntryWhereInput[] = [
    scopeWhere<Prisma.TimetableEntryWhereInput>(scope, {
      branch: "branchId",
      subject: "subjectId",
      section: "sectionId",
      semester: "semesterId",
    }),
  ];
  if (options.sectionId !== undefined) clauses.push({ sectionId: options.sectionId });
  if (options.semesterId !== undefined) clauses.push({ semesterId: options.semesterId });
  if (options.dayOfWeek !== undefined) clauses.push({ dayOfWeek: options.dayOfWeek });

  return prisma.timetableEntry.findMany({
    where: { AND: clauses },
    orderBy: [{ dayOfWeek: "asc" }, { startsAt: "asc" }],
    take: options.limit ?? DEFAULT_LIMIT,
    select: TIMETABLE_SELECT,
  });
}
