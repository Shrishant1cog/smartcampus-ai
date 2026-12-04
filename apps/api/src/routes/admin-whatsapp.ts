import { Router } from "express";
import { z } from "zod";
import { success } from "@smartcampus/contracts";
import { resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";
import type { BaileysWhatsAppManager } from "../services/baileys-whatsapp.js";

export interface AdminWhatsAppRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
  readonly manager: BaileysWhatsAppManager;
}

const groupSettingsSchema = z.object({
  groupsEnabled: z.boolean(),
});

const addGroupSchema = z.object({
  groupJid: z
    .string()
    .trim()
    .min(5)
    .max(120)
    .regex(/^[0-9-]+@g\.us$/, "Group JID must end with @g.us (e.g. 120363012345678901@g.us)"),
  name: z.string().trim().min(2).max(120),
});

const idParamSchema = z.object({
  id: z.string().uuid(),
});

export function createAdminWhatsAppRouter(options: AdminWhatsAppRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);
  const adminOnly = requireCapability({
    capability: "platform.manage",
    resolvePrincipal: resolve,
  });

  router.get("/admin/whatsapp/status", adminOnly, async (_req, res) => {
    const status = await options.manager.getAdminStatus();
    res.status(200).json(success(status));
  });

  router.post("/admin/whatsapp/connect", adminOnly, csrf, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).principal!.userId;
    await options.manager.connect();
    await options.prisma.auditLog.create({
      data: {
        actorId,
        action: "authorize",
        entityType: "whatsapp_channel_connect",
        ipAddress: req.ip ?? null,
      },
    });
    const status = await options.manager.getAdminStatus();
    res.status(200).json(success(status));
  });

  router.post("/admin/whatsapp/disconnect", adminOnly, csrf, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).principal!.userId;
    await options.manager.disconnect();
    await options.prisma.auditLog.create({
      data: {
        actorId,
        action: "update",
        entityType: "whatsapp_channel_disconnect",
        ipAddress: req.ip ?? null,
      },
    });
    const status = await options.manager.getAdminStatus();
    res.status(200).json(success(status));
  });

  router.post("/admin/whatsapp/logout", adminOnly, csrf, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).principal!.userId;
    await options.manager.logout();
    await options.prisma.auditLog.create({
      data: {
        actorId,
        action: "delete",
        entityType: "whatsapp_channel_logout",
        ipAddress: req.ip ?? null,
      },
    });
    const status = await options.manager.getAdminStatus();
    res.status(200).json(success(status));
  });

  router.patch(
    "/admin/whatsapp/groups/settings",
    adminOnly,
    csrf,
    validate({ body: groupSettingsSchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { body } = validated<{ body: z.infer<typeof groupSettingsSchema> }>(req);

      await options.prisma.whatsAppChannelConfig.upsert({
        where: { accountKey: "primary" },
        create: {
          accountKey: "primary",
          groupsEnabled: body.groupsEnabled,
        },
        update: {
          groupsEnabled: body.groupsEnabled,
        },
      });

      await options.prisma.auditLog.create({
        data: {
          actorId,
          action: "update",
          entityType: "whatsapp_group_policy",
          ipAddress: req.ip ?? null,
          metadata: { groupsEnabled: body.groupsEnabled },
        },
      });

      const status = await options.manager.getAdminStatus();
      res.status(200).json(success(status));
    },
  );

  router.post(
    "/admin/whatsapp/groups",
    adminOnly,
    csrf,
    validate({ body: addGroupSchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { body } = validated<{ body: z.infer<typeof addGroupSchema> }>(req);

      const group = await options.prisma.whatsAppAllowedGroup.upsert({
        where: { groupJid: body.groupJid },
        create: {
          groupJid: body.groupJid,
          name: body.name,
          isEnabled: true,
          addedById: actorId,
        },
        update: {
          name: body.name,
          isEnabled: true,
        },
      });

      await options.prisma.auditLog.create({
        data: {
          actorId,
          action: "create",
          entityType: "whatsapp_allowed_group",
          entityId: group.id,
          ipAddress: req.ip ?? null,
          metadata: { name: group.name },
        },
      });

      const status = await options.manager.getAdminStatus();
      res.status(201).json(success(status));
    },
  );

  router.delete(
    "/admin/whatsapp/groups/:id",
    adminOnly,
    csrf,
    validate({ params: idParamSchema }),
    async (req, res) => {
      const actorId = (req as AuthenticatedRequest).principal!.userId;
      const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);

      const existing = await options.prisma.whatsAppAllowedGroup.findUnique({
        where: { id: params.id },
      });
      if (!existing) {
        throw new NotFoundError("Allowed group not found");
      }

      await options.prisma.whatsAppAllowedGroup.delete({ where: { id: params.id } });
      await options.prisma.auditLog.create({
        data: {
          actorId,
          action: "delete",
          entityType: "whatsapp_allowed_group",
          entityId: params.id,
          ipAddress: req.ip ?? null,
        },
      });

      const status = await options.manager.getAdminStatus();
      res.status(200).json(success(status));
    },
  );

  return router;
}
