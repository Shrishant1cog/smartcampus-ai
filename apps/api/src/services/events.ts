import { scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import type { EventDto, EventStatusDto, EventTypeDto } from "@smartcampus/contracts";
import { scopeWhere, type Prisma, type PrismaClient } from "@smartcampus/database";

export interface ListVisibleEventsOptions {
  readonly includeExpired?: boolean;
  readonly includeUnpublished?: boolean;
  readonly type?: EventTypeDto;
  readonly status?: EventStatusDto;
  readonly branchId?: string;
  readonly semesterId?: string;
  readonly subjectId?: string;
  readonly sectionId?: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly limit?: number;
  readonly now?: Date;
}

const EVENT_SELECT = {
  id: true,
  title: true,
  description: true,
  type: true,
  status: true,
  branchId: true,
  semesterId: true,
  subjectId: true,
  sectionId: true,
  location: true,
  organizer: true,
  isPostponed: true,
  startsAt: true,
  endsAt: true,
  expiresAt: true,
  createdById: true,
  approvedById: true,
  approvedAt: true,
  subject: {
    select: {
      id: true,
      name: true,
      code: true,
      colorSlotId: true,
    },
  },
} satisfies Prisma.EventSelect;

export type RawVisibleEvent = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;

export function toEventDto(row: RawVisibleEvent, now = new Date()): EventDto {
  const isExpired = row.status === "expired" || (row.expiresAt !== null && row.expiresAt <= now);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: row.type,
    status: row.status,
    branchId: row.branchId,
    semesterId: row.semesterId,
    subjectId: row.subjectId,
    sectionId: row.sectionId,
    location: row.location,
    organizer: row.organizer,
    isPostponed: row.isPostponed,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    isExpired,
    createdById: row.createdById,
    approvedById: row.approvedById,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    subject: row.subject,
  };
}

export async function listVisibleEvents(
  prisma: PrismaClient,
  principal: AuthPrincipal,
  options: ListVisibleEventsOptions = {},
): Promise<EventDto[]> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const scope = scopeWhere<Prisma.EventWhereInput>(scopeFilterFor(principal, "events.read"), {
    branch: "branchId",
    subject: "subjectId",
    section: "sectionId",
    semester: "semesterId",
    nullable: ["subject", "section"],
  });

  const andClauses: Prisma.EventWhereInput[] = [scope];

  if (options.includeExpired !== true) {
    andClauses.push({
      status: { not: "expired" },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    });
  }

  if (options.status !== undefined) {
    andClauses.push({ status: options.status });
  } else if (options.includeUnpublished !== true) {
    andClauses.push({ status: "published" });
  }

  if (options.type !== undefined) {
    andClauses.push({ type: options.type });
  }
  if (options.branchId !== undefined) {
    andClauses.push({ branchId: options.branchId });
  }
  if (options.semesterId !== undefined) {
    andClauses.push({ semesterId: options.semesterId });
  }
  if (options.subjectId !== undefined) {
    andClauses.push({ subjectId: options.subjectId });
  }
  if (options.sectionId !== undefined) {
    andClauses.push({ sectionId: options.sectionId });
  }
  if (options.from !== undefined) {
    andClauses.push({ startsAt: { gte: options.from } });
  }
  if (options.to !== undefined) {
    andClauses.push({ startsAt: { lte: options.to } });
  }

  const rows = await prisma.event.findMany({
    where: { AND: andClauses },
    select: EVENT_SELECT,
    orderBy: { startsAt: "asc" },
    take: limit,
  });

  return rows.map((row) => toEventDto(row, now));
}
