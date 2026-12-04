import { createHash, randomUUID } from "node:crypto";
import { assertCanAccess, type AuthPrincipal } from "@smartcampus/auth";
import type {
  FileIngestionOutcomePayload,
  FileRecordDto,
  FileReviewDecisionRequest,
  FileStatusDto,
} from "@smartcampus/contracts";
import type { PrismaClient, File as PrismaFile } from "@smartcampus/database";
import {
  evaluateAcceptanceGate,
  type AiAnalyzeContext,
  type DocumentAnalyzerPort,
  type UploadPayload,
  type ValidationAdapter,
  AiServiceExtractionError,
} from "@smartcampus/ingest";
import type { FileStorageService } from "@smartcampus/storage";
import { BadRequestError, NotFoundError } from "../lib/errors.js";
import type { AiRouterService } from "./ai-router.js";

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 64) : "general";
}

export function toFileRecordDto(file: PrismaFile): FileRecordDto {
  return {
    id: file.id,
    originalName: file.originalName,
    generatedName: file.generatedName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    status: file.status as FileStatusDto,
    rejectionReason: file.rejectionReason,
    branchId: file.branchId,
    semesterId: file.semesterId,
    subjectId: file.subjectId,
    moduleName: file.moduleName,
    category: file.category,
    version: file.version,
    parentFileId: file.parentFileId,
    createdAt: file.createdAt.toISOString(),
  };
}

export interface IngestionPipelineOptions {
  readonly prisma: PrismaClient;
  readonly storage: FileStorageService;
  readonly validator: ValidationAdapter;
  readonly analyzer: DocumentAnalyzerPort;
  readonly aiRouter?: AiRouterService;
  readonly confidenceThreshold?: number;
  readonly now?: () => Date;
}

export class IngestionPipelineService {
  private readonly prisma: PrismaClient;
  private readonly storage: FileStorageService;
  private readonly validator: ValidationAdapter;
  private readonly analyzer: DocumentAnalyzerPort;
  private readonly aiRouter?: AiRouterService;
  private readonly confidenceThreshold: number;
  private readonly now: () => Date;

  constructor(options: IngestionPipelineOptions) {
    this.prisma = options.prisma;
    this.storage = options.storage;
    this.validator = options.validator;
    this.analyzer = options.analyzer;
    this.aiRouter = options.aiRouter;
    this.confidenceThreshold = options.confidenceThreshold ?? 0.7;
    this.now = options.now ?? (() => new Date());
  }

  private async loadAcademicContext(
    principal: AuthPrincipal,
    requestedBranchId?: string,
  ): Promise<{
    readonly branchId: string;
    readonly collegeId: string;
    readonly semesterId: string | null;
    readonly collegeCode: string;
    readonly branchCode: string;
    readonly semesterCode: string;
    readonly aiContext: AiAnalyzeContext;
    readonly subjectMap: Map<string, { id: string; code: string; semesterId: string | null }>;
  }> {
    const allowedBranches =
      principal.role === "admin"
        ? await this.prisma.branch.findMany({
            ...(requestedBranchId === undefined ? {} : { where: { id: requestedBranchId } }),
            include: { college: true },
            take: 1,
          })
        : await this.prisma.branch.findMany({
            where: {
              id:
                requestedBranchId !== undefined
                  ? requestedBranchId
                  : { in: [...principal.branchIds] },
            },
            include: { college: true },
            take: 1,
          });

    const branch = allowedBranches[0];
    if (branch === undefined) {
      throw new BadRequestError("No authorized academic branch found for this upload");
    }

    if (principal.role !== "admin" && !principal.branchIds.includes(branch.id)) {
      throw new BadRequestError("Requested branch is outside your authorized scope");
    }

    const semesterId = principal.semesterIds[0] ?? null;
    const semester =
      semesterId !== null
        ? await this.prisma.semester.findUnique({ where: { id: semesterId } })
        : await this.prisma.semester.findFirst({
            where: { branchId: branch.id, isActive: true },
            orderBy: { startsAt: "desc" },
          });

    const subjectWhere =
      principal.role === "admin" || principal.role === "hod"
        ? { branchId: branch.id }
        : {
            branchId: branch.id,
            ...(principal.subjectIds.length > 0 ? { id: { in: [...principal.subjectIds] } } : {}),
          };

    const subjects = await this.prisma.subject.findMany({
      where: subjectWhere,
      select: { id: true, code: true, name: true, semesterId: true },
    });

    const subjectMap = new Map(subjects.map((s) => [s.id, s]));

    return {
      branchId: branch.id,
      collegeId: branch.collegeId,
      semesterId: semester?.id ?? null,
      collegeCode: sanitizeSegment(branch.college.code),
      branchCode: sanitizeSegment(branch.code),
      semesterCode: sanitizeSegment(semester?.code ?? "general"),
      aiContext: {
        collegeName: branch.college.name,
        branchName: branch.name,
        ...(semester?.name === undefined ? {} : { semesterName: semester.name }),
        subjects: subjects.map((s) => ({ id: s.id, code: s.code, name: s.name })),
      },
      subjectMap,
    };
  }

  async ingest(
    principal: AuthPrincipal,
    payload: UploadPayload,
    options: { readonly branchId?: string; readonly ipAddress?: string } = {},
  ): Promise<FileIngestionOutcomePayload> {
    const context = await this.loadAcademicContext(principal, options.branchId);
    const fileId = randomUUID();
    const sha256 = sha256Hex(payload.bytes);
    const quarantineKey = `${fileId}/${sanitizeSegment(payload.filename)}`;

    // 1. Quarantine first — never write straight to permanent storage.
    await this.storage.storeUpload(quarantineKey, payload.bytes, {
      contentType: payload.declaredMimeType,
      checksumSha256: sha256,
    });

    const initialFile = await this.prisma.file.create({
      data: {
        id: fileId,
        uploadedById: principal.userId,
        originalName: payload.filename,
        mimeType: payload.declaredMimeType,
        sizeBytes: payload.bytes.byteLength,
        sha256,
        branchId: context.branchId,
        semesterId: context.semesterId,
        quarantineKey,
        status: "quarantined",
      },
    });

    // 2. Technical validation (magic bytes, size, executables, spoofing).
    const validation = await this.validator.validate(payload);
    if (!validation.accepted) {
      const reason = validation.reason ?? "validation_failed";
      const message = validation.message ?? "File failed technical validation.";
      const rejected = await this.rejectAndCleanup(
        initialFile.id,
        quarantineKey,
        principal.userId,
        reason,
        options.ipAddress,
      );
      return { outcome: "rejected", file: toFileRecordDto(rejected), message };
    }

    // 3. Exact SHA-256 duplicate check within the branch.
    const duplicate = await this.prisma.file.findFirst({
      where: {
        sha256,
        branchId: context.branchId,
        status: "accepted",
      },
      select: { id: true, generatedName: true },
    });
    if (duplicate !== null) {
      const rejected = await this.rejectAndCleanup(
        initialFile.id,
        quarantineKey,
        principal.userId,
        "exact_duplicate",
        options.ipAddress,
      );
      return {
        outcome: "rejected",
        file: toFileRecordDto(rejected),
        duplicateOfFileId: duplicate.id,
        message: `Exact duplicate of already accepted file "${duplicate.generatedName ?? duplicate.id}".`,
      };
    }

    await this.prisma.file.update({
      where: { id: initialFile.id },
      data: {
        status: "processing",
        ...(validation.detectedMimeType === undefined
          ? {}
          : { mimeType: validation.detectedMimeType }),
      },
    });

    // 4. AI understanding (PDFs analyze first 3 pages initially, expanding if unclear).
    const taskType = validation.kind === "pdf" ? "pdf_understanding" : "document_classification";
    const runtimeProvider = this.aiRouter
      ? await this.aiRouter.resolveRuntimeTargetForTask(taskType).catch(() => null)
      : null;

    let analysis;
    try {
      analysis = await this.analyzer.analyzeDocument({
        filename: payload.filename,
        kind: validation.kind,
        mimeType: validation.detectedMimeType ?? payload.declaredMimeType,
        bytes: payload.bytes,
        context: context.aiContext,
        runtimeProvider,
      });
    } catch (err) {
      if (err instanceof AiServiceExtractionError) {
        const rejected = await this.rejectAndCleanup(
          initialFile.id,
          quarantineKey,
          principal.userId,
          err.reason,
          options.ipAddress,
        );
        return { outcome: "rejected", file: toFileRecordDto(rejected), message: err.message };
      }
      await this.rejectAndCleanup(
        initialFile.id,
        quarantineKey,
        principal.userId,
        "processing_failed",
        options.ipAddress,
      ).catch(() => undefined);
      throw err;
    }

    await this.prisma.fileAiResult.create({
      data: {
        fileId: initialFile.id,
        isAcademicRelevant: analysis.isAcademicRelevant,
        classification: analysis.classification ?? null,
        subjectId: analysis.subjectId ?? null,
        moduleName: analysis.moduleName,
        generatedFilename: analysis.generatedFilename,
        pagesAnalyzed: analysis.pagesAnalyzed,
        totalPages: analysis.totalPages,
        summary: analysis.summary,
        model: analysis.model,
        promptVersion: analysis.promptVersion,
        confidence: analysis.confidence ?? null,
        rawOutput: analysis.rawOutput as object,
      },
    });

    // 5. Backend AI acceptance gate.
    const gate = evaluateAcceptanceGate({
      analysis,
      catalogSubjectIds: new Set(context.subjectMap.keys()),
      confidenceThreshold: this.confidenceThreshold,
    });

    if (gate.status === "rejected") {
      const rejected = await this.rejectAndCleanup(
        initialFile.id,
        quarantineKey,
        principal.userId,
        gate.reason,
        options.ipAddress,
      );
      return { outcome: "rejected", file: toFileRecordDto(rejected), message: gate.message };
    }

    if (gate.status === "needs_review") {
      const reviewFile = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.file.update({
          where: { id: initialFile.id },
          data: {
            status: "needs_review",
            generatedName: analysis.generatedFilename,
            moduleName: analysis.moduleName,
            category: analysis.classification ?? null,
            subjectId: analysis.subjectId ?? null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "ingest",
            entityType: "file",
            entityId: updated.id,
            ipAddress: options.ipAddress ?? null,
            metadata: { status: "needs_review", reason: gate.reason },
          },
        });
        return updated;
      });
      return {
        outcome: "needs_review",
        file: toFileRecordDto(reviewFile),
        message: gate.message,
      };
    }

    // 6. Accepted: detect possible version, promote to permanent storage, and persist metadata.
    const subjectMeta = context.subjectMap.get(gate.subjectId)!;
    const subjectCode = sanitizeSegment(subjectMeta.code);
    const permanentKey = `${context.collegeCode}/${context.branchCode}/${context.semesterCode}/${subjectCode}/${initialFile.id}-${sanitizeSegment(gate.generatedFilename)}`;

    const accepted = await this.promoteAndPersist({
      fileId: initialFile.id,
      quarantineKey,
      permanentKey,
      sha256,
      actorId: principal.userId,
      branchId: context.branchId,
      semesterId: subjectMeta.semesterId ?? context.semesterId,
      subjectId: gate.subjectId,
      moduleName: analysis.moduleName,
      category: analysis.classification ?? "notes",
      generatedName: gate.generatedFilename,
      ...(options.ipAddress === undefined ? {} : { ipAddress: options.ipAddress }),
    });

    return {
      outcome: "accepted",
      file: toFileRecordDto(accepted),
      message: "File validated, classified, and stored permanently.",
    };
  }

  async decideReview(
    principal: AuthPrincipal,
    fileId: string,
    decision: FileReviewDecisionRequest,
    ipAddress?: string,
  ): Promise<FileRecordDto> {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    if (file === null) throw new NotFoundError("File not found");
    if (file.status !== "needs_review") {
      throw new BadRequestError("Only files awaiting review can be decided");
    }
    if (file.branchId === null || file.quarantineKey === null) {
      throw new BadRequestError("File is missing branch or quarantine metadata");
    }

    const branch = await this.prisma.branch.findUniqueOrThrow({
      where: { id: file.branchId },
      include: { college: true },
    });

    assertCanAccess(principal, "ai.queue.decide", {
      branchId: branch.id,
      collegeId: branch.collegeId,
    });

    if (decision.decision === "reject") {
      const rejected = await this.rejectAndCleanup(
        file.id,
        file.quarantineKey,
        principal.userId,
        decision.reason ?? "rejected_in_review",
        ipAddress,
      );
      return toFileRecordDto(rejected);
    }

    const subjectId = decision.subjectId ?? file.subjectId;
    if (subjectId === null) {
      throw new BadRequestError("A valid subjectId is required to accept this file");
    }

    const subject = await this.prisma.subject.findUnique({ where: { id: subjectId } });
    if (subject === null || subject.branchId !== branch.id) {
      throw new BadRequestError("Subject does not belong to the file's branch");
    }

    const semesterId = decision.semesterId ?? subject.semesterId ?? file.semesterId;
    const semester =
      semesterId !== null
        ? await this.prisma.semester.findUnique({ where: { id: semesterId } })
        : null;
    const generatedName = decision.generatedName ?? file.generatedName ?? file.originalName;
    const permanentKey = `${sanitizeSegment(branch.college.code)}/${sanitizeSegment(branch.code)}/${sanitizeSegment(semester?.code ?? "general")}/${sanitizeSegment(subject.code)}/${file.id}-${sanitizeSegment(generatedName)}`;

    const accepted = await this.promoteAndPersist({
      fileId: file.id,
      quarantineKey: file.quarantineKey,
      permanentKey,
      ...(file.sha256 === null ? {} : { sha256: file.sha256 }),
      actorId: principal.userId,
      branchId: branch.id,
      semesterId,
      subjectId: subject.id,
      moduleName: decision.moduleName ?? file.moduleName,
      category: decision.category ?? file.category ?? "notes",
      generatedName,
      reviewedById: principal.userId,
      ...(ipAddress === undefined ? {} : { ipAddress }),
    });

    return toFileRecordDto(accepted);
  }

  private async rejectAndCleanup(
    fileId: string,
    quarantineKey: string,
    actorId: string,
    reason: string,
    ipAddress?: string,
  ): Promise<PrismaFile> {
    await this.storage.discardRejected(quarantineKey);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.file.update({
        where: { id: fileId },
        data: {
          status: "rejected",
          rejectionReason: reason,
          quarantineKey: null,
          permanentKey: null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "reject",
          entityType: "file",
          entityId: fileId,
          ipAddress: ipAddress ?? null,
          metadata: { reason },
        },
      });
      return updated;
    });
  }

  private async promoteAndPersist(params: {
    readonly fileId: string;
    readonly quarantineKey: string;
    readonly permanentKey: string;
    readonly sha256?: string;
    readonly actorId: string;
    readonly branchId: string;
    readonly semesterId: string | null;
    readonly subjectId: string;
    readonly moduleName: string | null;
    readonly category: string;
    readonly generatedName: string;
    readonly reviewedById?: string;
    readonly ipAddress?: string;
  }): Promise<PrismaFile> {
    const previousVersion = await this.prisma.file.findFirst({
      where: {
        branchId: params.branchId,
        subjectId: params.subjectId,
        category: params.category,
        moduleName: params.moduleName,
        status: "accepted",
        id: { not: params.fileId },
      },
      orderBy: { version: "desc" },
      select: { id: true, version: true },
    });

    await this.storage.promoteAccepted(
      params.quarantineKey,
      {
        outcome: "accepted",
        fileId: params.fileId,
        decidedAt: this.now(),
        ...(params.sha256 === undefined ? {} : { checksumSha256: params.sha256 }),
      },
      params.permanentKey,
    );

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.file.update({
        where: { id: params.fileId },
        data: {
          status: "accepted",
          permanentKey: params.permanentKey,
          quarantineKey: null,
          generatedName: params.generatedName,
          branchId: params.branchId,
          semesterId: params.semesterId,
          subjectId: params.subjectId,
          moduleName: params.moduleName,
          category: params.category,
          version: previousVersion !== null ? previousVersion.version + 1 : 1,
          parentFileId: previousVersion?.id ?? null,
          ...(params.reviewedById === undefined
            ? {}
            : { reviewedById: params.reviewedById, reviewedAt: this.now() }),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action: "promote",
          entityType: "file",
          entityId: updated.id,
          ipAddress: params.ipAddress ?? null,
          metadata: {
            permanentKey: params.permanentKey,
            subjectId: params.subjectId,
            version: updated.version,
          },
        },
      });

      return updated;
    });
  }
}
