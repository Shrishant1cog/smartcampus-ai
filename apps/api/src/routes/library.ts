import { Router } from "express";
import { z } from "zod";
import { assertCanAccess, scopeFilterFor, type AuthPrincipal } from "@smartcampus/auth";
import {
  DOCUMENT_CATEGORIES,
  success,
  type LibraryResourceDto,
  type RelevantResourcesPayload,
} from "@smartcampus/contracts";
import {
  resolvePrincipal,
  scopeWhere,
  type Prisma,
  type PrismaClient,
} from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { BadRequestError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";
import { toFileRecordDto } from "../services/ingestion.js";

export interface LibraryRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
}

const idParamSchema = z.object({ id: z.string().uuid() });

const listResourcesQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  branchId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  category: z.string().trim().max(64).optional(),
  bookmarked: z.enum(["true", "false"]).optional(),
});

const updateResourceSchema = z.object({
  subjectId: z.string().uuid().optional(),
  semesterId: z.string().uuid().nullable().optional(),
  moduleName: z.string().trim().min(1).max(120).nullable().optional(),
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  generatedName: z.string().trim().min(1).max(160).optional(),
});

async function hydrateResources(
  prisma: PrismaClient,
  principal: AuthPrincipal,
  files: Awaited<ReturnType<PrismaClient["file"]["findMany"]>>,
): Promise<LibraryResourceDto[]> {
  if (files.length === 0) return [];

  const fileIds = files.map((f) => f.id);
  const uploaderIds = [...new Set(files.map((f) => f.uploadedById))];
  const subjectIds = [
    ...new Set(files.map((f) => f.subjectId).filter((id): id is string => id !== null)),
  ];

  const [uploaders, aiResults, subjects, bookmarks] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: uploaderIds } },
      select: { id: true, name: true },
    }),
    prisma.fileAiResult.findMany({
      where: { fileId: { in: fileIds } },
      select: { fileId: true, summary: true },
    }),
    subjectIds.length === 0
      ? Promise.resolve([])
      : prisma.subject.findMany({
          where: { id: { in: subjectIds } },
          select: {
            id: true,
            name: true,
            code: true,
            colorSlot: { select: { hexColor: true } },
          },
        }),
    prisma.fileBookmark.findMany({
      where: { userId: principal.userId, fileId: { in: fileIds } },
      select: { fileId: true },
    }),
  ]);

  const uploaderMap = new Map(uploaders.map((u) => [u.id, u.name]));
  const summaryMap = new Map(aiResults.map((a) => [a.fileId, a.summary]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const bookmarkedSet = new Set(bookmarks.map((b) => b.fileId));

  return files.map((f) => {
    const sub = f.subjectId !== null ? subjectMap.get(f.subjectId) : undefined;
    return {
      ...toFileRecordDto(f),
      uploadedByName: uploaderMap.get(f.uploadedById) ?? "Unknown",
      summary: summaryMap.get(f.id) ?? null,
      isBookmarked: bookmarkedSet.has(f.id),
      subjectName: sub?.name ?? null,
      subjectCode: sub?.code ?? null,
      colorHex: sub?.colorSlot.hexColor ?? null,
    };
  });
}

export function createLibraryRouter(options: LibraryRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);

  router.get(
    "/library/resources",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    validate({ query: listResourcesQuerySchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "notes.read");
      const { query } = validated<{ query: z.infer<typeof listResourcesQuerySchema> }>(req);

      const clauses: Prisma.FileWhereInput[] = [
        { status: "accepted" },
        scopeWhere<Prisma.FileWhereInput>(scope, {
          owner: "uploadedById",
          branch: "branchId",
          subject: "subjectId",
          nullable: ["subject"],
        }),
      ];

      if (query.branchId !== undefined) clauses.push({ branchId: query.branchId });
      if (query.semesterId !== undefined) clauses.push({ semesterId: query.semesterId });
      if (query.subjectId !== undefined) clauses.push({ subjectId: query.subjectId });
      if (query.category !== undefined) clauses.push({ category: query.category });
      if (query.bookmarked === "true") {
        clauses.push({ bookmarks: { some: { userId: principal.userId } } });
      }
      if (query.q !== undefined && query.q !== "") {
        const matchingSubjects = await options.prisma.subject.findMany({
          where: {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { code: { contains: query.q, mode: "insensitive" } },
            ],
          },
          select: { id: true },
        });
        const matchedSubjectIds = matchingSubjects.map((s) => s.id);

        clauses.push({
          OR: [
            { generatedName: { contains: query.q, mode: "insensitive" } },
            { originalName: { contains: query.q, mode: "insensitive" } },
            { moduleName: { contains: query.q, mode: "insensitive" } },
            { aiResult: { summary: { contains: query.q, mode: "insensitive" } } },
            ...(matchedSubjectIds.length > 0 ? [{ subjectId: { in: matchedSubjectIds } }] : []),
          ],
        });
      }

      const files = await options.prisma.file.findMany({
        where: { AND: clauses },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      const resources = await hydrateResources(options.prisma, principal, files);
      res.status(200).json(success({ resources }));
    },
  );

  router.get(
    "/library/relevant",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "notes.read");

      const baseWhere: Prisma.FileWhereInput = {
        AND: [
          { status: "accepted" },
          scopeWhere<Prisma.FileWhereInput>(scope, {
            owner: "uploadedById",
            branch: "branchId",
            subject: "subjectId",
            nullable: ["subject"],
          }),
        ],
      };

      const [recentRows, relevantRows, bookmarkedRows] = await Promise.all([
        options.prisma.file.findMany({
          where: baseWhere,
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        options.prisma.file.findMany({
          where: {
            AND: [
              baseWhere,
              ...(principal.subjectIds.length > 0
                ? [{ subjectId: { in: [...principal.subjectIds] } }]
                : []),
              ...(principal.semesterIds.length > 0
                ? [
                    {
                      OR: [
                        { semesterId: { in: [...principal.semesterIds] } },
                        { semesterId: null },
                      ],
                    },
                  ]
                : []),
            ],
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
        options.prisma.file.findMany({
          where: {
            AND: [baseWhere, { bookmarks: { some: { userId: principal.userId } } }],
          },
          orderBy: { createdAt: "desc" },
          take: 20,
        }),
      ]);

      const [relevant, recent, bookmarked] = await Promise.all([
        hydrateResources(options.prisma, principal, relevantRows),
        hydrateResources(options.prisma, principal, recentRows),
        hydrateResources(options.prisma, principal, bookmarkedRows),
      ]);

      const payload: RelevantResourcesPayload = { relevant, recent, bookmarked };
      res.status(200).json(success(payload));
    },
  );

  router.get(
    "/library/resources/:id/versions",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    validate({ params: idParamSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);

      const file = await options.prisma.file.findUnique({ where: { id: params.id } });
      if (file === null || file.status !== "accepted") {
        throw new NotFoundError("Resource not found");
      }

      assertCanAccess(principal, "notes.read", {
        branchId: file.branchId,
        subjectId: file.subjectId,
        ownerId: file.uploadedById,
      });

      const versions = await options.prisma.file.findMany({
        where: {
          status: "accepted",
          branchId: file.branchId,
          subjectId: file.subjectId,
          category: file.category,
          moduleName: file.moduleName,
        },
        orderBy: { version: "desc" },
      });

      const hydrated = await hydrateResources(options.prisma, principal, versions);
      res.status(200).json(success({ versions: hydrated }));
    },
  );

  router.patch(
    "/library/resources/:id",
    requireCapability({ capability: "notes.write", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema, body: updateResourceSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params, body } = validated<{
        params: z.infer<typeof idParamSchema>;
        body: z.infer<typeof updateResourceSchema>;
      }>(req);

      const file = await options.prisma.file.findUnique({ where: { id: params.id } });
      if (file === null || file.status !== "accepted") {
        throw new NotFoundError("Resource not found");
      }

      assertCanAccess(principal, "notes.write", {
        branchId: file.branchId,
        subjectId: file.subjectId,
        ownerId: file.uploadedById,
      });

      if (body.subjectId !== undefined) {
        const subject = await options.prisma.subject.findUnique({ where: { id: body.subjectId } });
        if (subject === null || (file.branchId !== null && subject.branchId !== file.branchId)) {
          throw new BadRequestError("Target subject does not belong to the resource's branch");
        }
      }

      const updated = await options.prisma.$transaction(async (tx) => {
        const record = await tx.file.update({
          where: { id: file.id },
          data: {
            ...(body.subjectId === undefined ? {} : { subjectId: body.subjectId }),
            ...(body.semesterId === undefined ? {} : { semesterId: body.semesterId }),
            ...(body.moduleName === undefined ? {} : { moduleName: body.moduleName }),
            ...(body.category === undefined ? {} : { category: body.category }),
            ...(body.generatedName === undefined ? {} : { generatedName: body.generatedName }),
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "update",
            entityType: "library_resource",
            entityId: record.id,
            ipAddress: req.ip ?? null,
            metadata: {
              subjectId: record.subjectId,
              moduleName: record.moduleName,
              category: record.category,
            },
          },
        });

        return record;
      });

      const [hydrated] = await hydrateResources(options.prisma, principal, [updated]);
      res.status(200).json(success({ resource: hydrated }));
    },
  );

  router.post(
    "/library/resources/:id/bookmark",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);

      const file = await options.prisma.file.findUnique({ where: { id: params.id } });
      if (file === null || file.status !== "accepted") {
        throw new NotFoundError("Resource not found");
      }

      assertCanAccess(principal, "notes.read", {
        branchId: file.branchId,
        subjectId: file.subjectId,
        ownerId: file.uploadedById,
      });

      await options.prisma.fileBookmark.upsert({
        where: { userId_fileId: { userId: principal.userId, fileId: file.id } },
        update: {},
        create: { userId: principal.userId, fileId: file.id },
      });

      res.status(200).json(success({ bookmarked: true, fileId: file.id }));
    },
  );

  router.delete(
    "/library/resources/:id/bookmark",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);

      await options.prisma.fileBookmark.deleteMany({
        where: { userId: principal.userId, fileId: params.id },
      });

      res.status(200).json(success({ bookmarked: false, fileId: params.id }));
    },
  );

  return router;
}
