import { Router } from "express";
import { z } from "zod";
import {
  ACCOUNT_STATUSES,
  success,
  USER_ROLES,
  type AdminUserSummary,
  type UserRole,
} from "@smartcampus/contracts";
import { resolvePrincipal, revokeAllUserSessions, type PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";

export interface AdminRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
}

const userParamSchema = z.object({ userId: z.string().uuid() });
const roleBodySchema = z.object({ role: z.enum(USER_ROLES) });
const statusBodySchema = z.object({ accountStatus: z.enum(ACCOUNT_STATUSES) });
const hodBranchesBodySchema = z.object({ branchIds: z.array(z.string().uuid()).max(50) });

export function createAdminRouter(options: AdminRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);

  router.get(
    "/admin/users",
    requireCapability({ capability: "users.manage", resolvePrincipal: resolve }),
    async (_req, res) => {
      const users = await options.prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          role: true,
          hodBranches: { select: { branchId: true } },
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
        hodBranchIds: u.hodBranches.map((hb) => hb.branchId),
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

  return router;
}
