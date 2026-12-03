import { scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import { scopeWhere, type Prisma, type PrismaClient } from "@smartcampus/database";

/**
 * Notes are a branch-scoped resource: a note belongs to a branch and may
 * target a subject, a section, and a semester.
 *
 * The scope is applied in the query itself — the service never loads rows
 * and filters them afterwards.
 */
export interface ListVisibleNotesOptions {
  /** Restrict to one branch (still intersected with the caller's scope). */
  readonly branchId?: string;
  readonly subjectId?: string;
  readonly sectionId?: string;
  readonly limit?: number;
}

const DEFAULT_LIMIT = 50;

const NOTE_SELECT = {
  id: true,
  title: true,
  description: true,
  branchId: true,
  subjectId: true,
  sectionId: true,
  semesterId: true,
  authorId: true,
  createdAt: true,
  updatedAt: true,
  subject: { select: { id: true, name: true, code: true, colorSlotId: true } },
} satisfies Prisma.NoteSelect;

/** A note as the API returns it. */
export type VisibleNote = Prisma.NoteGetPayload<{ select: typeof NOTE_SELECT }>;

/** Notes the caller is allowed to see, newest first. */
export async function listVisibleNotes(
  prisma: PrismaClient,
  principal: AuthPrincipal,
  options: ListVisibleNotesOptions = {},
): Promise<VisibleNote[]> {
  const scope = scopeFilterFor(principal, "notes.read");

  const clauses: Prisma.NoteWhereInput[] = [
    scopeWhere<Prisma.NoteWhereInput>(scope, {
      owner: "authorId",
      branch: "branchId",
      subject: "subjectId",
      section: "sectionId",
      nullable: ["subject", "section"],
    }),
  ];

  if (options.branchId !== undefined) clauses.push({ branchId: options.branchId });
  if (options.subjectId !== undefined) clauses.push({ subjectId: options.subjectId });
  if (options.sectionId !== undefined) clauses.push({ sectionId: options.sectionId });

  return prisma.note.findMany({
    where: { AND: clauses },
    orderBy: { createdAt: "desc" },
    take: options.limit ?? DEFAULT_LIMIT,
    select: NOTE_SELECT,
  });
}
