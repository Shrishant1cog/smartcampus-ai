import { Router } from "express";
import { z } from "zod";
import {
  success,
  type AcademicCatalogPayload,
  type ApprovalStatus,
  type EnrollmentStatus,
  type StudentRegistrationPayload,
  type TeacherAccessStatusPayload,
  type VerificationStatus,
} from "@smartcampus/contracts";
import type { PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireAuth } from "../auth/session-middleware.js";
import type { AuthenticatedRequest } from "../authz/authorize.js";
import { BadRequestError, ConflictError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";

export interface OnboardingRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
}

const studentRegisterSchema = z.object({
  universityId: z.string().uuid(),
  collegeId: z.string().uuid(),
  branchId: z.string().uuid(),
  semesterId: z.string().uuid(),
  sectionId: z.string().uuid(),
  rollNumber: z.string().trim().min(1).max(64),
});

const teacherRequestSchema = z.object({
  branchId: z.string().uuid(),
});

export function createOnboardingRouter(options: OnboardingRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);

  router.get("/onboarding/catalog", requireAuth(), async (_req, res) => {
    const [universities, colleges, branches, semesters, sections] = await Promise.all([
      options.prisma.university.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true },
      }),
      options.prisma.college.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true, universityId: true },
      }),
      options.prisma.branch.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true, collegeId: true },
      }),
      options.prisma.semester.findMany({
        where: { isActive: true },
        orderBy: { startsAt: "desc" },
        select: { id: true, name: true, code: true, academicYear: true, branchId: true },
      }),
      options.prisma.section.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true, semesterId: true, branchId: true },
      }),
    ]);

    const payload: AcademicCatalogPayload = {
      universities,
      colleges,
      branches,
      semesters,
      sections,
    };
    res.status(200).json(success(payload));
  });

  router.get("/students/registration-status", requireAuth(), async (req, res) => {
    const userId = (req as AuthenticatedRequest).auth!.userId;
    const [profile, enrollment] = await Promise.all([
      options.prisma.studentProfile.findUnique({ where: { userId } }),
      options.prisma.enrollment.findFirst({
        where: { studentId: userId, status: "active" },
        orderBy: { enrolledAt: "desc" },
      }),
    ]);

    const payload: StudentRegistrationPayload = {
      profile:
        profile === null
          ? null
          : {
              id: profile.id,
              userId: profile.userId,
              universityId: profile.universityId,
              collegeId: profile.collegeId,
              branchId: profile.branchId,
              rollNumber: profile.rollNumber,
            },
      enrollment:
        enrollment === null
          ? null
          : {
              id: enrollment.id,
              studentId: enrollment.studentId,
              sectionId: enrollment.sectionId,
              status: enrollment.status as EnrollmentStatus,
              verificationStatus: enrollment.verificationStatus as VerificationStatus,
              verifiedAt: enrollment.verifiedAt?.toISOString() ?? null,
              rejectionReason: enrollment.rejectionReason,
            },
    };
    res.status(200).json(success(payload));
  });

  router.post(
    "/students/register",
    requireAuth(),
    csrf,
    validate({ body: studentRegisterSchema }),
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).auth!.userId;
      const { body } = validated<{ body: z.infer<typeof studentRegisterSchema> }>(req);

      const [university, college, section] = await Promise.all([
        options.prisma.university.findUnique({ where: { id: body.universityId } }),
        options.prisma.college.findUnique({ where: { id: body.collegeId } }),
        options.prisma.section.findUnique({
          where: { id: body.sectionId },
          include: { branch: true },
        }),
      ]);

      if (university === null || college === null || section === null) {
        throw new NotFoundError("Selected university, college, or section was not found");
      }

      if (college.universityId !== body.universityId) {
        throw new BadRequestError("College does not belong to the selected university");
      }

      if (section.branchId !== body.branchId || section.semesterId !== body.semesterId) {
        throw new BadRequestError("Section does not belong to the selected branch and semester");
      }

      if (section.branch.collegeId !== body.collegeId) {
        throw new BadRequestError("Branch does not belong to the selected college");
      }

      const rollOwner = await options.prisma.studentProfile.findUnique({
        where: {
          branchId_rollNumber: {
            branchId: body.branchId,
            rollNumber: body.rollNumber,
          },
        },
      });
      if (rollOwner !== null && rollOwner.userId !== userId) {
        throw new ConflictError("Roll number is already registered in this branch");
      }

      const result = await options.prisma.$transaction(async (tx) => {
        const profile = await tx.studentProfile.upsert({
          where: { userId },
          update: {
            universityId: body.universityId,
            collegeId: body.collegeId,
            branchId: body.branchId,
            rollNumber: body.rollNumber,
          },
          create: {
            userId,
            universityId: body.universityId,
            collegeId: body.collegeId,
            branchId: body.branchId,
            rollNumber: body.rollNumber,
          },
        });

        await tx.enrollment.updateMany({
          where: {
            studentId: userId,
            status: "active",
            sectionId: { not: body.sectionId },
          },
          data: { status: "withdrawn" },
        });

        const enrollment = await tx.enrollment.upsert({
          where: { studentId_sectionId: { studentId: userId, sectionId: body.sectionId } },
          update: {
            status: "active",
            verificationStatus: "pending",
            verifiedById: null,
            verifiedAt: null,
            rejectionReason: null,
          },
          create: {
            studentId: userId,
            sectionId: body.sectionId,
            status: "active",
            verificationStatus: "pending",
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "create",
            entityType: "student_registration",
            entityId: enrollment.id,
            ipAddress: req.ip ?? null,
            metadata: {
              branchId: body.branchId,
              semesterId: body.semesterId,
              sectionId: body.sectionId,
            },
          },
        });

        return { profile, enrollment };
      });

      const payload: StudentRegistrationPayload = {
        profile: {
          id: result.profile.id,
          userId: result.profile.userId,
          universityId: result.profile.universityId,
          collegeId: result.profile.collegeId,
          branchId: result.profile.branchId,
          rollNumber: result.profile.rollNumber,
        },
        enrollment: {
          id: result.enrollment.id,
          studentId: result.enrollment.studentId,
          sectionId: result.enrollment.sectionId,
          status: result.enrollment.status as EnrollmentStatus,
          verificationStatus: result.enrollment.verificationStatus as VerificationStatus,
          verifiedAt: result.enrollment.verifiedAt?.toISOString() ?? null,
          rejectionReason: result.enrollment.rejectionReason,
        },
      };

      res.status(201).json(success(payload));
    },
  );

  router.get("/teachers/access-status", requireAuth(), async (req, res) => {
    const userId = (req as AuthenticatedRequest).auth!.userId;
    const [approvals, assignments] = await Promise.all([
      options.prisma.teacherApproval.findMany({
        where: { teacherId: userId },
        include: { branch: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      }),
      options.prisma.teacherAssignment.findMany({
        where: { teacherId: userId },
        include: {
          semester: { select: { id: true, name: true } },
          subject: { select: { id: true, code: true, name: true } },
          section: {
            select: { id: true, name: true, branchId: true, branch: { select: { name: true } } },
          },
        },
      }),
    ]);

    const approvedBranchIds = new Set(
      approvals.filter((a) => a.status === "approved").map((a) => a.branchId),
    );

    const payload: TeacherAccessStatusPayload = {
      approvals: approvals.map((a) => ({
        id: a.id,
        teacherId: a.teacherId,
        branchId: a.branchId,
        branchName: a.branch.name,
        status: a.status as ApprovalStatus,
        decidedAt: a.decidedAt?.toISOString() ?? null,
        rejectionReason: a.rejectionReason,
      })),
      assignments: assignments
        .filter((asgn) => approvedBranchIds.has(asgn.section.branchId))
        .map((asgn) => ({
          id: asgn.id,
          branchName: asgn.section.branch.name,
          semesterId: asgn.semester.id,
          semesterName: asgn.semester.name,
          subjectId: asgn.subject.id,
          subjectCode: asgn.subject.code,
          subjectName: asgn.subject.name,
          sectionId: asgn.section.id,
          sectionName: asgn.section.name,
        })),
    };

    res.status(200).json(success(payload));
  });

  router.post(
    "/teachers/request-access",
    requireAuth(),
    csrf,
    validate({ body: teacherRequestSchema }),
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).auth!.userId;
      const { body } = validated<{ body: z.infer<typeof teacherRequestSchema> }>(req);

      const branch = await options.prisma.branch.findUnique({ where: { id: body.branchId } });
      if (branch === null) {
        throw new NotFoundError("Branch not found");
      }

      const existing = await options.prisma.teacherApproval.findUnique({
        where: { teacherId_branchId: { teacherId: userId, branchId: body.branchId } },
      });

      if (existing !== null && existing.status === "approved") {
        throw new ConflictError("Teacher access is already approved for this branch");
      }

      const approval = await options.prisma.$transaction(async (tx) => {
        const record = await tx.teacherApproval.upsert({
          where: { teacherId_branchId: { teacherId: userId, branchId: body.branchId } },
          update: {
            status: "pending",
            decidedById: null,
            decidedAt: null,
            rejectionReason: null,
          },
          create: {
            teacherId: userId,
            branchId: body.branchId,
            status: "pending",
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "create",
            entityType: "teacher_approval_request",
            entityId: record.id,
            ipAddress: req.ip ?? null,
            metadata: { branchId: body.branchId },
          },
        });

        return record;
      });

      res.status(201).json(
        success({
          id: approval.id,
          teacherId: approval.teacherId,
          branchId: approval.branchId,
          status: approval.status as ApprovalStatus,
          decidedAt: approval.decidedAt?.toISOString() ?? null,
          rejectionReason: approval.rejectionReason,
        }),
      );
    },
  );

  return router;
}
