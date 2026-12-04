import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { assertCanAccess, scopeFilterFor } from "@smartcampus/auth";
import { DOCUMENT_CATEGORIES, success } from "@smartcampus/contracts";
import {
  resolvePrincipal,
  scopeWhere,
  type Prisma,
  type PrismaClient,
} from "@smartcampus/database";
import type { FileStorageService } from "@smartcampus/storage";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { BadRequestError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";
import { toFileRecordDto, type IngestionPipelineService } from "../services/ingestion.js";

export interface FilesRouterOptions {
  readonly prisma: PrismaClient;
  readonly storage: FileStorageService;
  readonly ingestion: IngestionPipelineService;
  readonly maxUploadBytes: number;
  readonly webOrigin: string;
}

const idParamSchema = z.object({ id: z.string().uuid() });

const listFilesQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  subjectId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
  category: z.string().trim().max(64).optional(),
});

const reviewDecisionSchema = z.object({
  decision: z.enum(["accept", "reject"]),
  subjectId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
  moduleName: z.string().trim().min(1).max(120).optional(),
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  generatedName: z.string().trim().min(1).max(160).optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export function createFilesRouter(options: FilesRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const webOriginOrigin = new URL(options.webOrigin).origin;
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: options.maxUploadBytes, files: 1 },
  });

  router.post(
    "/files/upload",
    requireCapability({ capability: "files.write", resolvePrincipal: resolve }),
    csrf,
    upload.single("file"),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const uploaded = req.file;
      if (uploaded === undefined) {
        throw new BadRequestError('Missing multipart file field "file"');
      }

      const branchId =
        typeof (req.body as { branchId?: unknown })?.branchId === "string"
          ? (req.body as { branchId: string }).branchId
          : undefined;

      const outcome = await options.ingestion.ingest(
        principal,
        {
          filename: uploaded.originalname,
          declaredMimeType: uploaded.mimetype || "application/octet-stream",
          bytes: uploaded.buffer,
        },
        {
          ...(branchId === undefined ? {} : { branchId }),
          ...(req.ip === undefined ? {} : { ipAddress: req.ip }),
        },
      );

      if (outcome.outcome === "rejected") {
        res.status(422).json(success(outcome));
        return;
      }
      if (outcome.outcome === "needs_review") {
        res.status(202).json(success(outcome));
        return;
      }
      res.status(201).json(success(outcome));
    },
  );

  router.get(
    "/files",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    validate({ query: listFilesQuerySchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "notes.read");
      const { query } = validated<{ query: z.infer<typeof listFilesQuerySchema> }>(req);

      const clauses: Prisma.FileWhereInput[] = [
        { status: "accepted" },
        scopeWhere<Prisma.FileWhereInput>(scope, {
          owner: "uploadedById",
          branch: "branchId",
          subject: "subjectId",
          nullable: ["subject"],
        }),
      ];

      if (query.subjectId !== undefined) clauses.push({ subjectId: query.subjectId });
      if (query.semesterId !== undefined) clauses.push({ semesterId: query.semesterId });
      if (query.category !== undefined) clauses.push({ category: query.category });
      if (query.q !== undefined && query.q !== "") {
        clauses.push({
          OR: [
            { generatedName: { contains: query.q, mode: "insensitive" } },
            { originalName: { contains: query.q, mode: "insensitive" } },
            { moduleName: { contains: query.q, mode: "insensitive" } },
          ],
        });
      }

      const files = await options.prisma.file.findMany({
        where: { AND: clauses },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      res.status(200).json(success({ files: files.map(toFileRecordDto) }));
    },
  );

  router.get(
    "/files/review-queue",
    requireCapability({ capability: "ai.queue.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "ai.queue.read");

      const files = await options.prisma.file.findMany({
        where: {
          AND: [
            { status: "needs_review" },
            scopeWhere<Prisma.FileWhereInput>(scope, { branch: "branchId" }),
          ],
        },
        orderBy: { createdAt: "asc" },
        take: 100,
      });

      res.status(200).json(success({ files: files.map(toFileRecordDto) }));
    },
  );

  router.post(
    "/files/:id/decide",
    requireCapability({ capability: "ai.queue.decide", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema, body: reviewDecisionSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params, body } = validated<{
        params: z.infer<typeof idParamSchema>;
        body: z.infer<typeof reviewDecisionSchema>;
      }>(req);

      const updated = await options.ingestion.decideReview(
        principal,
        params.id,
        body,
        req.ip ?? undefined,
      );
      res.status(200).json(success({ file: updated }));
    },
  );

  router.get(
    "/files/:id/content",
    requireCapability({ capability: "notes.read", resolvePrincipal: resolve }),
    validate({ params: idParamSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);

      const file = await options.prisma.file.findUnique({ where: { id: params.id } });
      if (file === null || file.status !== "accepted" || file.permanentKey === null) {
        throw new NotFoundError("File not found");
      }

      assertCanAccess(principal, "notes.read", {
        branchId: file.branchId,
        subjectId: file.subjectId,
        ownerId: file.uploadedById,
      });

      const stream = await options.storage.adapter.read("permanent", file.permanentKey);
      const displayName = (file.generatedName ?? file.originalName).replace(/["\r\n]/g, "_");
      const isInlineSafe =
        file.mimeType === "application/pdf" ||
        file.mimeType === "image/png" ||
        file.mimeType === "image/jpeg" ||
        file.mimeType === "image/webp";
      res.removeHeader("X-Frame-Options");
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader(
        "Content-Disposition",
        `${isInlineSafe ? "inline" : "attachment"}; filename="${displayName}"`,
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self' ${webOriginOrigin}`,
      );
      stream.pipe(res);
    },
  );

  router.post(
    "/files/cleanup-quarantine",
    requireCapability({ capability: "platform.manage", resolvePrincipal: resolve }),
    csrf,
    async (_req, res) => {
      const result = await options.storage.cleanupExpired();
      res.status(200).json(success(result));
    },
  );

  return router;
}
