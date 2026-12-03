import { scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import { scopeWhere, type Prisma, type PrismaClient } from "@smartcampus/database";

/**
 * Events carry an explicit expiry boundary.
 *
 * Expired events stay in the database (history, audit, reporting) but leave
 * the normal dashboards. The filter lives here, on the server: clients never
 * decide what is expired (AGENTS.md §7).
 */
export interface ListVisibleEventsOptions {
  /**
   * Include expired events. Only for explicit historical or reporting
   * queries — never the default.
   */
  readonly includeExpired?: boolean;
  readonly branchId?: string;
  readonly subjectId?: string;
  readonly sectionId?: string;
  readonly limit?: number;
}

const DEFAULT_LIMIT = 50;

const EVENT_SELECT = {
  id: true,
  title: true,
  description: true,
  type: true,
  branchId: true,
  subjectId: true,
  sectionId: true,
  startsAt: true,
  endsAt: true,
  expiresAt: true,
  createdById: true,
  subject: { select: { id: true, name: true, code: true, colorSlotId: true } },
} satisfies Prisma.EventSelect;

/** An event as the API returns it. */
export type VisibleEvent = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;

/** Events the caller is allowed to see, soonest first. */
export async function listVisibleEvents(
  prisma: PrismaClient,
  principal: AuthPrincipal,
  options: ListVisibleEventsOptions = {},
): Promise<VisibleEvent[]> {
  const scope = scopeFilterFor(principal, "events.read");

  const clauses: Prisma.EventWhereInput[] = [
    scopeWhere<Prisma.EventWhereInput>(scope, {
      owner: "createdById",
      branch: "branchId",
      subject: "subjectId",
      section: "sectionId",
      nullable: ["subject", "section"],
    }),
  ];

  if (options.includeExpired !== true) {
    const now = new Date();
    clauses.push({ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
  }

  if (options.branchId !== undefined) clauses.push({ branchId: options.branchId });
  if (options.subjectId !== undefined) clauses.push({ subjectId: options.subjectId });
  if (options.sectionId !== undefined) clauses.push({ sectionId: options.sectionId });

  return prisma.event.findMany({
    where: { AND: clauses },
    orderBy: { startsAt: "asc" },
    take: options.limit ?? DEFAULT_LIMIT,
    select: EVENT_SELECT,
  });
}
