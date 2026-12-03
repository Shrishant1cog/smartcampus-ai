import { Router } from "express";
import { z } from "zod";
import { assertCanAccess, scopeFilterFor } from "@smartcampus/auth";
import {
  success,
  type BranchDto,
  type ColorSlotDto,
  type SectionDto,
  type SemesterDto,
  type SubjectDto,
} from "@smartcampus/contracts";
import {
  resolvePrincipal,
  scopeWhere,
  type Prisma,
  type PrismaClient,
} from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { BadRequestError, ConflictError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";

export interface AcademicRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
}

const idParamSchema = z.object({ id: z.string().uuid() });
const sectionIdParamSchema = z.object({ sectionId: z.string().uuid() });

const createBranchSchema = z.object({
  collegeId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(32),
});

const updateBranchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  code: z.string().trim().min(1).max(32).optional(),
});

const createSemesterSchema = z.object({
  branchId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(32),
  academicYear: z.string().trim().min(4).max(16),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  isActive: z.boolean().optional(),
});

const updateSemesterSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  isActive: z.boolean().optional(),
  startsAt: z.iso.datetime().optional(),
  endsAt: z.iso.datetime().optional(),
});

const createSectionSchema = z.object({
  branchId: z.string().uuid(),
  semesterId: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  code: z.string().trim().min(1).max(32).optional(),
  capacity: z.number().int().positive().max(1000).optional(),
});

const createSubjectSchema = z.object({
  branchId: z.string().uuid(),
  semesterId: z.string().uuid().optional(),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(160),
  colorSlotId: z.string().uuid().optional(),
});

const linkSectionSubjectSchema = z.object({
  subjectId: z.string().uuid(),
});

const teacherAssignmentSchema = z.object({
  teacherId: z.string().uuid(),
  subjectId: z.string().uuid(),
  sectionId: z.string().uuid(),
  semesterId: z.string().uuid(),
});

export function createAcademicRouter(options: AcademicRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);

  // ---------------------------------------------------------------------------
  // Branches
  // ---------------------------------------------------------------------------

  router.get(
    "/academic/branches",
    requireCapability({ capability: "branches.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "branches.read");

      const branches = await options.prisma.branch.findMany({
        where: scopeWhere<Prisma.BranchWhereInput>(scope, {
          branch: "id",
          college: "collegeId",
        }),
        orderBy: { name: "asc" },
        select: { id: true, collegeId: true, name: true, code: true },
      });

      const items: BranchDto[] = branches;
      res.status(200).json(success({ branches: items }));
    },
  );

  router.post(
    "/academic/branches",
    requireCapability({ capability: "platform.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ body: createBranchSchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { body } = validated<{ body: z.infer<typeof createBranchSchema> }>(req);

      const college = await options.prisma.college.findUnique({ where: { id: body.collegeId } });
      if (college === null) throw new NotFoundError("College not found");

      const existing = await options.prisma.branch.findUnique({ where: { code: body.code } });
      if (existing !== null) throw new ConflictError("Branch code already exists");

      const branch = await options.prisma.$transaction(async (tx) => {
        const created = await tx.branch.create({
          data: { collegeId: body.collegeId, name: body.name, code: body.code },
          select: { id: true, collegeId: true, name: true, code: true },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: "create",
            entityType: "branch",
            entityId: created.id,
            ipAddress: req.ip ?? null,
            metadata: { code: created.code },
          },
        });
        return created;
      });

      res.status(201).json(success<BranchDto>(branch));
    },
  );

  router.patch(
    "/academic/branches/:id",
    requireCapability({ capability: "platform.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema, body: updateBranchSchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof idParamSchema>;
        body: z.infer<typeof updateBranchSchema>;
      }>(req);

      const existing = await options.prisma.branch.findUnique({ where: { id: params.id } });
      if (existing === null) throw new NotFoundError("Branch not found");

      const updated = await options.prisma.$transaction(async (tx) => {
        const record = await tx.branch.update({
          where: { id: params.id },
          data: {
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.code === undefined ? {} : { code: body.code }),
          },
          select: { id: true, collegeId: true, name: true, code: true },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: "update",
            entityType: "branch",
            entityId: record.id,
            ipAddress: req.ip ?? null,
          },
        });
        return record;
      });

      res.status(200).json(success<BranchDto>(updated));
    },
  );

  // ---------------------------------------------------------------------------
  // Semesters
  // ---------------------------------------------------------------------------

  router.get(
    "/academic/semesters",
    requireCapability({ capability: "semesters.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "semesters.read");

      const rows = await options.prisma.semester.findMany({
        where: scopeWhere<Prisma.SemesterWhereInput>(scope, {
          branch: "branchId",
          semester: "id",
        }),
        orderBy: { startsAt: "desc" },
      });

      const semesters: SemesterDto[] = rows.map((s) => ({
        id: s.id,
        branchId: s.branchId,
        name: s.name,
        code: s.code,
        academicYear: s.academicYear,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        isActive: s.isActive,
      }));
      res.status(200).json(success({ semesters }));
    },
  );

  router.post(
    "/academic/semesters",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ body: createSemesterSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { body } = validated<{ body: z.infer<typeof createSemesterSchema> }>(req);

      const branch = await options.prisma.branch.findUnique({ where: { id: body.branchId } });
      if (branch === null) throw new NotFoundError("Branch not found");

      assertCanAccess(principal, "academics.manage", {
        branchId: branch.id,
        collegeId: branch.collegeId,
      });

      const startsAt = new Date(body.startsAt);
      const endsAt = new Date(body.endsAt);
      if (startsAt >= endsAt) {
        throw new BadRequestError("Semester start date must be before end date");
      }

      const duplicate = await options.prisma.semester.findUnique({
        where: { branchId_code: { branchId: body.branchId, code: body.code } },
      });
      if (duplicate !== null) throw new ConflictError("Semester code already exists in branch");

      const semester = await options.prisma.$transaction(async (tx) => {
        const created = await tx.semester.create({
          data: {
            branchId: body.branchId,
            name: body.name,
            code: body.code,
            academicYear: body.academicYear,
            startsAt,
            endsAt,
            isActive: body.isActive ?? true,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "create",
            entityType: "semester",
            entityId: created.id,
            ipAddress: req.ip ?? null,
            metadata: { branchId: created.branchId, code: created.code },
          },
        });
        return created;
      });

      res.status(201).json(
        success<SemesterDto>({
          id: semester.id,
          branchId: semester.branchId,
          name: semester.name,
          code: semester.code,
          academicYear: semester.academicYear,
          startsAt: semester.startsAt.toISOString(),
          endsAt: semester.endsAt.toISOString(),
          isActive: semester.isActive,
        }),
      );
    },
  );

  router.patch(
    "/academic/semesters/:id",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: idParamSchema, body: updateSemesterSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params, body } = validated<{
        params: z.infer<typeof idParamSchema>;
        body: z.infer<typeof updateSemesterSchema>;
      }>(req);

      const existing = await options.prisma.semester.findUnique({
        where: { id: params.id },
        include: { branch: { select: { collegeId: true } } },
      });
      if (existing === null) throw new NotFoundError("Semester not found");

      assertCanAccess(principal, "academics.manage", {
        branchId: existing.branchId,
        collegeId: existing.branch.collegeId,
      });

      const updated = await options.prisma.semester.update({
        where: { id: existing.id },
        data: {
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.isActive === undefined ? {} : { isActive: body.isActive }),
          ...(body.startsAt === undefined ? {} : { startsAt: new Date(body.startsAt) }),
          ...(body.endsAt === undefined ? {} : { endsAt: new Date(body.endsAt) }),
        },
      });

      res.status(200).json(
        success<SemesterDto>({
          id: updated.id,
          branchId: updated.branchId,
          name: updated.name,
          code: updated.code,
          academicYear: updated.academicYear,
          startsAt: updated.startsAt.toISOString(),
          endsAt: updated.endsAt.toISOString(),
          isActive: updated.isActive,
        }),
      );
    },
  );

  // ---------------------------------------------------------------------------
  // Sections
  // ---------------------------------------------------------------------------

  router.get(
    "/academic/sections",
    requireCapability({ capability: "sections.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "sections.read");

      const rows = await options.prisma.section.findMany({
        where: scopeWhere<Prisma.SectionWhereInput>(scope, {
          branch: "branchId",
          section: "id",
          semester: "semesterId",
        }),
        orderBy: { name: "asc" },
      });

      const sections: SectionDto[] = rows.map((s) => ({
        id: s.id,
        branchId: s.branchId,
        semesterId: s.semesterId,
        name: s.name,
        code: s.code,
        capacity: s.capacity,
      }));
      res.status(200).json(success({ sections }));
    },
  );

  router.post(
    "/academic/sections",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ body: createSectionSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { body } = validated<{ body: z.infer<typeof createSectionSchema> }>(req);

      const semester = await options.prisma.semester.findUnique({
        where: { id: body.semesterId },
        include: { branch: { select: { collegeId: true } } },
      });
      if (semester === null) throw new NotFoundError("Semester not found");
      if (semester.branchId !== body.branchId) {
        throw new BadRequestError("Semester does not belong to the specified branch");
      }

      assertCanAccess(principal, "academics.manage", {
        branchId: semester.branchId,
        collegeId: semester.branch.collegeId,
      });

      const dup = await options.prisma.section.findUnique({
        where: { semesterId_name: { semesterId: body.semesterId, name: body.name } },
      });
      if (dup !== null) throw new ConflictError("Section name already exists in this semester");

      const section = await options.prisma.$transaction(async (tx) => {
        const created = await tx.section.create({
          data: {
            branchId: body.branchId,
            semesterId: body.semesterId,
            name: body.name,
            ...(body.code === undefined ? {} : { code: body.code }),
            ...(body.capacity === undefined ? {} : { capacity: body.capacity }),
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "create",
            entityType: "section",
            entityId: created.id,
            ipAddress: req.ip ?? null,
            metadata: { branchId: created.branchId, semesterId: created.semesterId },
          },
        });
        return created;
      });

      res.status(201).json(
        success<SectionDto>({
          id: section.id,
          branchId: section.branchId,
          semesterId: section.semesterId,
          name: section.name,
          code: section.code,
          capacity: section.capacity,
        }),
      );
    },
  );

  // ---------------------------------------------------------------------------
  // Subjects & Stable Server-Owned Color Slots
  // ---------------------------------------------------------------------------

  router.get(
    "/academic/color-slots",
    requireCapability({ capability: "subjects.read", resolvePrincipal: resolve }),
    async (_req, res) => {
      const slots = await options.prisma.subjectColorSlot.findMany({
        orderBy: { slot: "asc" },
        select: { id: true, slot: true, name: true, hexColor: true },
      });
      const colorSlots: ColorSlotDto[] = slots;
      res.status(200).json(success({ colorSlots }));
    },
  );

  router.get(
    "/academic/subjects",
    requireCapability({ capability: "subjects.read", resolvePrincipal: resolve }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const scope = scopeFilterFor(principal, "subjects.read");

      const rows = await options.prisma.subject.findMany({
        where: scopeWhere<Prisma.SubjectWhereInput>(scope, {
          branch: "branchId",
          subject: "id",
        }),
        orderBy: { code: "asc" },
        include: {
          colorSlot: { select: { id: true, slot: true, name: true, hexColor: true } },
        },
      });

      const subjects: SubjectDto[] = rows.map((sub) => ({
        id: sub.id,
        branchId: sub.branchId,
        semesterId: sub.semesterId,
        code: sub.code,
        name: sub.name,
        colorSlot: sub.colorSlot,
      }));
      res.status(200).json(success({ subjects }));
    },
  );

  router.post(
    "/academic/subjects",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ body: createSubjectSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { body } = validated<{ body: z.infer<typeof createSubjectSchema> }>(req);

      const branch = await options.prisma.branch.findUnique({ where: { id: body.branchId } });
      if (branch === null) throw new NotFoundError("Branch not found");

      assertCanAccess(principal, "academics.manage", {
        branchId: branch.id,
        collegeId: branch.collegeId,
      });

      if (body.semesterId !== undefined) {
        const semester = await options.prisma.semester.findUnique({
          where: { id: body.semesterId },
        });
        if (semester === null || semester.branchId !== body.branchId) {
          throw new BadRequestError("Semester does not belong to the specified branch");
        }
      }

      const dup = await options.prisma.subject.findUnique({
        where: { branchId_code: { branchId: body.branchId, code: body.code } },
      });
      if (dup !== null) throw new ConflictError("Subject code already exists in this branch");

      let resolvedColorSlotId = body.colorSlotId;
      if (resolvedColorSlotId !== undefined) {
        const slot = await options.prisma.subjectColorSlot.findUnique({
          where: { id: resolvedColorSlotId },
        });
        if (slot === null) throw new NotFoundError("Color slot not found");
      } else {
        const slots = await options.prisma.subjectColorSlot.findMany({
          orderBy: { slot: "asc" },
          select: { id: true },
        });
        if (slots.length === 0) {
          throw new BadRequestError("No subject color slots are seeded");
        }
        const existingCount = await options.prisma.subject.count({
          where: { branchId: body.branchId },
        });
        resolvedColorSlotId = slots[existingCount % slots.length]!.id;
      }

      const subject = await options.prisma.$transaction(async (tx) => {
        const created = await tx.subject.create({
          data: {
            branchId: body.branchId,
            ...(body.semesterId === undefined ? {} : { semesterId: body.semesterId }),
            code: body.code,
            name: body.name,
            colorSlotId: resolvedColorSlotId,
          },
          include: {
            colorSlot: { select: { id: true, slot: true, name: true, hexColor: true } },
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "create",
            entityType: "subject",
            entityId: created.id,
            ipAddress: req.ip ?? null,
            metadata: { branchId: created.branchId, code: created.code },
          },
        });
        return created;
      });

      res.status(201).json(
        success<SubjectDto>({
          id: subject.id,
          branchId: subject.branchId,
          semesterId: subject.semesterId,
          code: subject.code,
          name: subject.name,
          colorSlot: subject.colorSlot,
        }),
      );
    },
  );

  router.post(
    "/academic/sections/:sectionId/subjects",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: sectionIdParamSchema, body: linkSectionSubjectSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { params, body } = validated<{
        params: z.infer<typeof sectionIdParamSchema>;
        body: z.infer<typeof linkSectionSubjectSchema>;
      }>(req);

      const [section, subject] = await Promise.all([
        options.prisma.section.findUnique({
          where: { id: params.sectionId },
          include: { branch: { select: { collegeId: true } } },
        }),
        options.prisma.subject.findUnique({ where: { id: body.subjectId } }),
      ]);

      if (section === null || subject === null) {
        throw new NotFoundError("Section or subject not found");
      }
      if (section.branchId !== subject.branchId) {
        throw new BadRequestError("Section and subject must belong to the same branch");
      }

      assertCanAccess(principal, "academics.manage", {
        branchId: section.branchId,
        collegeId: section.branch.collegeId,
      });

      await options.prisma.sectionSubject.upsert({
        where: { sectionId_subjectId: { sectionId: section.id, subjectId: subject.id } },
        update: {},
        create: { sectionId: section.id, subjectId: subject.id },
      });

      res.status(200).json(success({ sectionId: section.id, subjectId: subject.id }));
    },
  );

  router.post(
    "/academic/teacher-assignments",
    requireCapability({ capability: "academics.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ body: teacherAssignmentSchema }),
    async (req, res) => {
      const principal = (req as AuthenticatedRequest).principal!;
      const { body } = validated<{ body: z.infer<typeof teacherAssignmentSchema> }>(req);

      const [section, subject, teacherApproval] = await Promise.all([
        options.prisma.section.findUnique({
          where: { id: body.sectionId },
          include: { branch: { select: { collegeId: true } } },
        }),
        options.prisma.subject.findUnique({ where: { id: body.subjectId } }),
        options.prisma.teacherApproval.findFirst({
          where: { teacherId: body.teacherId, status: "approved" },
        }),
      ]);

      if (section === null || subject === null) {
        throw new NotFoundError("Section or subject not found");
      }
      if (section.branchId !== subject.branchId || section.semesterId !== body.semesterId) {
        throw new BadRequestError("Section, subject, and semester must align within the branch");
      }

      assertCanAccess(principal, "academics.manage", {
        branchId: section.branchId,
        collegeId: section.branch.collegeId,
      });

      if (teacherApproval === null || teacherApproval.branchId !== section.branchId) {
        throw new BadRequestError("Teacher must have approved access in this branch");
      }

      const assignment = await options.prisma.teacherAssignment.upsert({
        where: {
          teacherId_subjectId_sectionId: {
            teacherId: body.teacherId,
            subjectId: body.subjectId,
            sectionId: body.sectionId,
          },
        },
        update: { semesterId: body.semesterId },
        create: {
          teacherId: body.teacherId,
          subjectId: body.subjectId,
          sectionId: body.sectionId,
          semesterId: body.semesterId,
        },
      });

      res.status(201).json(success({ id: assignment.id }));
    },
  );

  return router;
}
