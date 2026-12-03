import { scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import type { TimetableCellDto } from "@smartcampus/contracts";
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

/** Map a scoped timetable row onto the shared contract DTO (never includes `room`). */
export function toTimetableCellDto(entry: VisibleTimetableEntry): TimetableCellDto {
  return {
    id: entry.id,
    sectionId: entry.sectionId,
    subjectId: entry.subjectId,
    teacherId: entry.teacherId,
    semesterId: entry.semesterId,
    dayOfWeek: entry.dayOfWeek,
    startsAt: entry.startsAt.toISOString(),
    endsAt: entry.endsAt.toISOString(),
    subject: {
      id: entry.subject.id,
      name: entry.subject.name,
      code: entry.subject.code,
      colorSlot: {
        slot: entry.subject.colorSlot.slot,
        name: entry.subject.colorSlot.name,
        hexColor: entry.subject.colorSlot.hexColor,
      },
    },
  };
}

function utcSecondsOfDay(date: Date): number {
  return date.getUTCHours() * 3600 + date.getUTCMinutes() * 60 + date.getUTCSeconds();
}

function isoDayOfWeek(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Resolve the current class and the next upcoming class from already-scoped
 * timetable entries. Uses UTC time-of-day and ISO day-of-week (1=Mon..7=Sun).
 */
export function resolveCurrentAndNextClass(
  entries: readonly VisibleTimetableEntry[],
  at: Date = new Date(),
): {
  readonly currentClass: VisibleTimetableEntry | null;
  readonly nextClass: VisibleTimetableEntry | null;
} {
  if (entries.length === 0) {
    return { currentClass: null, nextClass: null };
  }

  const todayIso = isoDayOfWeek(at);
  const nowSec = utcSecondsOfDay(at);

  const sortedToday = entries
    .filter((e) => e.dayOfWeek === todayIso)
    .sort((a, b) => utcSecondsOfDay(a.startsAt) - utcSecondsOfDay(b.startsAt));

  const currentClass =
    sortedToday.find((e) => {
      const start = utcSecondsOfDay(e.startsAt);
      const end = utcSecondsOfDay(e.endsAt);
      return start <= nowSec && nowSec < end;
    }) ?? null;

  const sameDayNext =
    sortedToday.find((e) => e.id !== currentClass?.id && utcSecondsOfDay(e.startsAt) > nowSec) ??
    null;

  if (sameDayNext !== null) {
    return { currentClass, nextClass: sameDayNext };
  }

  // Wrap around the week (1..7 days ahead) to find the next scheduled class.
  let nextClass: VisibleTimetableEntry | null = null;
  for (let offset = 1; offset <= 7; offset += 1) {
    const targetDay = ((todayIso - 1 + offset) % 7) + 1;
    const candidates = entries
      .filter((e) => e.dayOfWeek === targetDay && e.id !== currentClass?.id)
      .sort((a, b) => utcSecondsOfDay(a.startsAt) - utcSecondsOfDay(b.startsAt));
    if (candidates[0] !== undefined) {
      nextClass = candidates[0];
      break;
    }
  }

  return { currentClass, nextClass };
}
