import { Router } from "express";
import { z } from "zod";
import {
  ACCOUNT_STATUSES,
  success,
  USER_ROLES,
  type AdminTelemetryPayload,
  type AdminUserSummary,
  type AppPerformanceMetric,
  type UserErrorRecord,
  type UserPerformanceSummary,
  type UserRole,
} from "@smartcampus/contracts";
import { resolvePrincipal, revokeAllUserSessions, type PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { NotFoundError } from "../lib/errors.js";
import { runtimeMetrics } from "../lib/runtime-metrics.js";
import { validate, validated } from "../lib/validation.js";

export interface AdminRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
  readonly aiServiceUrl?: string;
}

async function probeService(url: string): Promise<{ ok: boolean; latencyMs: number | null }> {
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    return { ok: res.ok, latencyMs: Date.now() - started };
  } catch {
    return { ok: false, latencyMs: null };
  }
}

const userParamSchema = z.object({ userId: z.string().uuid() });
const roleBodySchema = z.object({ role: z.enum(USER_ROLES) });
const statusBodySchema = z.object({ accountStatus: z.enum(ACCOUNT_STATUSES) });
const verifyEmailBodySchema = z.object({ emailVerified: z.boolean() });
const hodBranchesBodySchema = z.object({ branchIds: z.array(z.string().uuid()).max(50) });

export function createAdminRouter(options: AdminRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);

  router.post("/telemetry/guest-visit", (_req, res) => {
    runtimeMetrics.recordGuestVisit();
    res.status(204).end();
  });

  router.get(
    "/admin/telemetry",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    async (_req, res) => {
      const aiUrl = `${(options.aiServiceUrl ?? "http://127.0.0.1:8000").replace(/\/$/, "")}/health`;
      const [webProbe, aiProbe, users, pendingTeachers, pendingStudents, aiEvents, auditErrors] =
        await Promise.all([
          probeService(options.webOrigin),
          probeService(aiUrl),
          options.prisma.user.findMany({
            orderBy: { createdAt: "desc" },
            include: {
              role: true,
              sessions: {
                select: { createdAt: true },
                orderBy: { createdAt: "desc" },
              },
              _count: {
                select: {
                  sessions: true,
                  uploads: true,
                  events: true,
                },
              },
            },
          }),
          options.prisma.teacherApproval.count({ where: { status: "pending" } }),
          options.prisma.enrollment.count({ where: { verificationStatus: "pending" } }),
          options.prisma.aiUsageLog.findMany({
            orderBy: { createdAt: "desc" },
            take: 250,
            select: {
              id: true,
              taskType: true,
              providerType: true,
              modelId: true,
              success: true,
              errorCategory: true,
              errorCode: true,
              isFallback: true,
              isRateLimit: true,
              latencyMs: true,
              createdAt: true,
            },
          }),
          options.prisma.auditLog.findMany({
            where: { action: "reject" },
            orderBy: { createdAt: "desc" },
            take: 50,
            include: {
              actor: { select: { id: true, name: true, email: true, role: true } },
            },
          }),
        ]);

      const roleCounts = { student: 0, teacher: 0, hod: 0, admin: 0 };
      const statusCounts = { active: 0, suspended: 0, deactivated: 0 };
      const userMap = new Map<string, (typeof users)[number]>();

      for (const u of users) {
        userMap.set(u.id, u);
        const r = u.role.name as UserRole;
        if (r in roleCounts) roleCounts[r] += 1;
        statusCounts[u.accountStatus] += 1;
      }

      const aiByActor = new Map<string, { total: number; errors: number }>();
      let aiSuccess = 0;
      let aiFallbacks = 0;
      let aiRateLimits = 0;
      let aiLatencySum = 0;

      for (const ev of aiEvents) {
        if (ev.success) aiSuccess += 1;
        if (ev.isFallback) aiFallbacks += 1;
        if (
          ev.isRateLimit ||
          ev.errorCategory === "KEY_RATE_LIMITED" ||
          ev.errorCategory === "KEY_QUOTA_EXCEEDED"
        ) {
          aiRateLimits += 1;
        }
        aiLatencySum += ev.latencyMs;
      }

      const auditErrorsByUser = new Map<string, number>();
      for (const ae of auditErrors) {
        if (ae.actorId) {
          auditErrorsByUser.set(ae.actorId, (auditErrorsByUser.get(ae.actorId) ?? 0) + 1);
        }
      }

      const userPerformance: UserPerformanceSummary[] = users.map((u) => {
        const aiStats = aiByActor.get(u.id) ?? { total: 0, errors: 0 };
        const auditErrCount = auditErrorsByUser.get(u.id) ?? 0;
        const latestSession = u.sessions[0]?.createdAt ?? null;
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role.name as UserRole,
          accountStatus: u.accountStatus,
          emailVerified: u.emailVerified,
          sessionsCount: u._count.sessions,
          uploadsCount: u._count.uploads,
          eventsCount: u._count.events,
          aiRequestsCount: aiStats.total,
          errorCount: aiStats.errors + auditErrCount,
          lastActiveAt: latestSession ? latestSession.toISOString() : null,
        };
      });

      const recentErrorsByUser: UserErrorRecord[] = [];
      for (const ae of auditErrors) {
        recentErrorsByUser.push({
          id: ae.id,
          source: "audit",
          userId: ae.actorId,
          userName: ae.actor?.name ?? "Unauthenticated / System",
          userEmail: ae.actor?.email ?? "—",
          userRole: ae.actor?.role.name ?? "guest",
          category: ae.entityType,
          detail: JSON.stringify(ae.metadata ?? {}),
          createdAt: ae.createdAt.toISOString(),
        });
      }
      for (const ev of aiEvents) {
        if (ev.success) continue;
        recentErrorsByUser.push({
          id: ev.id,
          source: "ai",
          userId: null,
          userName: "AI Engine",
          userEmail: "—",
          userRole: "system",
          category: ev.errorCategory ?? ev.errorCode ?? "AI_ERROR",
          detail: `${ev.providerType} (${ev.modelId}) · ${ev.taskType}`,
          createdAt: ev.createdAt.toISOString(),
        });
      }
      recentErrorsByUser.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const apiTraffic = runtimeMetrics.snapshot();
      const apiSuccessRate =
        apiTraffic.requests > 0
          ? Math.round(((apiTraffic.requests - apiTraffic.errors) / apiTraffic.requests) * 100)
          : 100;
      const aiTotal = aiEvents.length;
      const aiSuccessRate = aiTotal > 0 ? Math.round((aiSuccess / aiTotal) * 100) : 100;
      const aiAvgLatency = aiTotal > 0 ? Math.round(aiLatencySum / aiTotal) : 0;

      const apps: AppPerformanceMetric[] = [
        {
          app: "web",
          label: "Next.js Web App",
          status: webProbe.ok ? "healthy" : "offline",
          latencyMs: webProbe.latencyMs,
          requests: apiTraffic.guestVisits + users.reduce((sum, u) => sum + u._count.sessions, 0),
          errors: 0,
          successRatePct: webProbe.ok ? 100 : 0,
        },
        {
          app: "api",
          label: "Node / Express API",
          status: "healthy",
          latencyMs: apiTraffic.avgLatencyMs,
          requests: apiTraffic.requests,
          errors: apiTraffic.errors,
          successRatePct: apiSuccessRate,
        },
        {
          app: "ai",
          label: "Python FastAPI AI",
          status: aiProbe.ok ? "healthy" : "offline",
          latencyMs: aiProbe.latencyMs ?? aiAvgLatency,
          requests: aiTotal,
          errors: aiTotal - aiSuccess,
          successRatePct: aiSuccessRate,
        },
      ];

      const payload: AdminTelemetryPayload = {
        apps,
        roleCounts,
        statusCounts,
        pendingApprovals: {
          teachers: pendingTeachers,
          students: pendingStudents,
        },
        aiSummary: {
          totalRequests: aiTotal,
          successRatePct: aiSuccessRate,
          fallbackCount: aiFallbacks,
          rateLimitCount: aiRateLimits,
          avgLatencyMs: aiAvgLatency,
        },
        userPerformance,
        recentErrorsByUser: recentErrorsByUser.slice(0, 30),
      };

      res.status(200).json(success(payload));
    },
  );

  router.get(
    "/admin/users",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    async (_req, res) => {
      const users = await options.prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          role: true,
          hodBranches: { select: { branchId: true } },
          teacherApprovals: {
            where: { status: "approved" },
            select: { branchId: true },
          },
          whatsappAccounts: {
            where: { isVerified: true, revokedAt: null },
            select: { phoneE164: true },
            take: 1,
          },
        },
      });

      const items: AdminUserSummary[] = users.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        photoUrl: u.photoUrl,
        role: u.role.name as UserRole,
        accountStatus: u.accountStatus,
        emailVerified: u.emailVerified,
        hodBranchIds: u.hodBranches.map((hb) => hb.branchId),
        teacherBranchIds: u.teacherApprovals.map((ta) => ta.branchId),
        whatsappPhoneE164: u.whatsappAccounts[0]?.phoneE164 ?? null,
      }));

      res.status(200).json(success({ users: items }));
    },
  );

  router.patch(
    "/admin/users/:userId/role",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: userParamSchema, body: roleBodySchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof userParamSchema>;
        body: z.infer<typeof roleBodySchema>;
      }>(req);

      const user = await options.prisma.user.findUnique({ where: { id: params.userId } });
      if (user === null) {
        throw new NotFoundError("User not found");
      }

      const role = await options.prisma.role.findUniqueOrThrow({ where: { name: body.role } });

      await options.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { roleId: role.id },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "authorize",
            entityType: "user_role",
            entityId: user.id,
            ipAddress: req.ip ?? null,
            metadata: { role: body.role },
          },
        });
      });

      res.status(200).json(success({ userId: user.id, role: body.role }));
    },
  );

  router.patch(
    "/admin/users/:userId/status",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: userParamSchema, body: statusBodySchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof userParamSchema>;
        body: z.infer<typeof statusBodySchema>;
      }>(req);

      const user = await options.prisma.user.findUnique({ where: { id: params.userId } });
      if (user === null) {
        throw new NotFoundError("User not found");
      }

      const isActive = body.accountStatus === "active";

      await options.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            accountStatus: body.accountStatus,
            isActive,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId,
            action: "update",
            entityType: "user_status",
            entityId: user.id,
            ipAddress: req.ip ?? null,
            metadata: { accountStatus: body.accountStatus },
          },
        });
      });

      if (!isActive) {
        await revokeAllUserSessions(options.prisma, user.id, "account_status_changed");
      }

      res.status(200).json(success({ userId: user.id, accountStatus: body.accountStatus }));
    },
  );

  router.put(
    "/admin/users/:userId/hod-branches",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: userParamSchema, body: hodBranchesBodySchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof userParamSchema>;
        body: z.infer<typeof hodBranchesBodySchema>;
      }>(req);

      const user = await options.prisma.user.findUnique({ where: { id: params.userId } });
      if (user === null) {
        throw new NotFoundError("User not found");
      }

      const uniqueBranchIds = [...new Set(body.branchIds)];
      if (uniqueBranchIds.length > 0) {
        const count = await options.prisma.branch.count({
          where: { id: { in: uniqueBranchIds } },
        });
        if (count !== uniqueBranchIds.length) {
          throw new NotFoundError("One or more branches were not found");
        }
      }

      const hodRole = await options.prisma.role.findUniqueOrThrow({ where: { name: "hod" } });

      await options.prisma.$transaction(async (tx) => {
        await tx.hodBranch.deleteMany({ where: { userId: user.id } });
        if (uniqueBranchIds.length > 0) {
          await tx.hodBranch.createMany({
            data: uniqueBranchIds.map((branchId) => ({ userId: user.id, branchId })),
          });
          await tx.user.update({
            where: { id: user.id },
            data: { roleId: hodRole.id },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId,
            action: "authorize",
            entityType: "hod_branches",
            entityId: user.id,
            ipAddress: req.ip ?? null,
            metadata: { branchIds: uniqueBranchIds },
          },
        });
      });

      res.status(200).json(success({ userId: user.id, branchIds: uniqueBranchIds }));
    },
  );

  router.put(
    "/admin/users/:userId/teacher-branches",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: userParamSchema, body: hodBranchesBodySchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof userParamSchema>;
        body: z.infer<typeof hodBranchesBodySchema>;
      }>(req);

      const user = await options.prisma.user.findUnique({ where: { id: params.userId } });
      if (user === null) {
        throw new NotFoundError("User not found");
      }

      const uniqueBranchIds = [...new Set(body.branchIds)];
      if (uniqueBranchIds.length > 0) {
        const count = await options.prisma.branch.count({
          where: { id: { in: uniqueBranchIds } },
        });
        if (count !== uniqueBranchIds.length) {
          throw new NotFoundError("One or more branches were not found");
        }
      }

      const now = new Date();
      await options.prisma.$transaction(async (tx) => {
        await tx.teacherApproval.deleteMany({ where: { teacherId: user.id } });
        if (uniqueBranchIds.length > 0) {
          await tx.teacherApproval.createMany({
            data: uniqueBranchIds.map((branchId) => ({
              teacherId: user.id,
              branchId,
              status: "approved",
              decidedById: actorId,
              decidedAt: now,
            })),
          });
        }
        await tx.auditLog.create({
          data: {
            actorId,
            action: "authorize",
            entityType: "teacher_branches",
            entityId: user.id,
            ipAddress: req.ip ?? null,
            metadata: { branchIds: uniqueBranchIds },
          },
        });
      });

      res.status(200).json(success({ userId: user.id, branchIds: uniqueBranchIds }));
    },
  );

  router.patch(
    "/admin/users/:userId/verify-email",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    csrf,
    validate({ params: userParamSchema, body: verifyEmailBodySchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params, body } = validated<{
        params: z.infer<typeof userParamSchema>;
        body: z.infer<typeof verifyEmailBodySchema>;
      }>(req);

      const user = await options.prisma.user.findUnique({ where: { id: params.userId } });
      if (user === null) {
        throw new NotFoundError("User not found");
      }

      await options.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            emailVerified: body.emailVerified,
            emailVerifiedAt: body.emailVerified ? new Date() : null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId,
            action: "update",
            entityType: "user_email_verification",
            entityId: user.id,
            ipAddress: req.ip ?? null,
            metadata: { emailVerified: body.emailVerified },
          },
        });
      });

      res.status(200).json(success({ userId: user.id, emailVerified: body.emailVerified }));
    },
  );

  return router;
}
