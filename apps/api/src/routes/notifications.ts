import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { failure, success } from "@smartcampus/contracts";
import { resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import type { AuthenticatedRequest } from "../authz/authorize.js";
import { ApiError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";
import {
  generateDueEventReminders,
  NoopPushNotificationAdapter,
  toNotificationDto,
  type PushNotificationAdapter,
} from "../services/notifications.js";

export interface NotificationsRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
  readonly pushAdapter?: PushNotificationAdapter;
  readonly now?: () => Date;
}

const idParamSchema = z.object({ id: z.string().uuid() });

const listQuerySchema = z.object({
  unreadOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const updatePreferencesSchema = z.object({
  eventReminderHours: z.number().int().min(1).max(168).optional(),
  pushEnabled: z.boolean().optional(),
  fcmToken: z.string().trim().min(10).max(512).nullable().optional(),
});

function requireAuthenticatedPrincipal(prisma: PrismaClient) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const request = req as AuthenticatedRequest;
    const userId = request.auth?.userId;
    if (userId === undefined) {
      res.status(401).json(failure("UNAUTHORIZED", "Authentication is required"));
      return;
    }
    try {
      request.principal = await resolvePrincipal(prisma, userId);
      next();
    } catch {
      res.status(401).json(failure("UNAUTHORIZED", "Authentication is required"));
    }
  };
}

export function createNotificationsRouter(options: NotificationsRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const pushAdapter = options.pushAdapter ?? new NoopPushNotificationAdapter();
  const nowFn = options.now ?? (() => new Date());
  const requireAuth = requireAuthenticatedPrincipal(options.prisma);

  router.get(
    "/notifications",
    requireAuth,
    validate({ query: listQuerySchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { query: q } = validated<{ query: z.infer<typeof listQuerySchema> }>(req);
        const [rows, unreadCount] = await Promise.all([
          options.prisma.notification.findMany({
            where: {
              userId: principal.userId,
              ...(q.unreadOnly ? { readAt: null } : {}),
            },
            orderBy: { createdAt: "desc" },
            take: q.limit ?? 50,
          }),
          options.prisma.notification.count({
            where: { userId: principal.userId, readAt: null },
          }),
        ]);

        res.status(200).json(
          success({
            notifications: rows.map(toNotificationDto),
            unreadCount,
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/notifications/:id/read",
    requireAuth,
    csrf,
    validate({ params: idParamSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);
        const existing = await options.prisma.notification.findUnique({
          where: { id: params.id },
        });
        if (!existing || existing.userId !== principal.userId) {
          throw new NotFoundError("Notification not found");
        }
        const updated = await options.prisma.notification.update({
          where: { id: params.id },
          data: { readAt: existing.readAt ?? nowFn() },
        });
        res.status(200).json(success({ notification: toNotificationDto(updated) }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post("/notifications/read-all", requireAuth, csrf, async (req, res, next) => {
    try {
      const principal = (req as AuthenticatedRequest).principal!;
      const result = await options.prisma.notification.updateMany({
        where: { userId: principal.userId, readAt: null },
        data: { readAt: nowFn() },
      });
      res.status(200).json(success({ updatedCount: result.count }));
    } catch (err) {
      next(err);
    }
  });

  router.get("/notifications/preferences", requireAuth, async (req, res, next) => {
    try {
      const principal = (req as AuthenticatedRequest).principal!;
      const pref = await options.prisma.notificationPreference.findUnique({
        where: { userId: principal.userId },
      });
      res.status(200).json(
        success({
          preferences: {
            eventReminderHours: pref?.eventReminderHours ?? 24,
            pushEnabled: pref?.pushEnabled ?? true,
            hasFcmToken: Boolean(pref?.fcmToken),
          },
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.put(
    "/notifications/preferences",
    requireAuth,
    csrf,
    validate({ body: updatePreferencesSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { body } = validated<{ body: z.infer<typeof updatePreferencesSchema> }>(req);
        const pref = await options.prisma.notificationPreference.upsert({
          where: { userId: principal.userId },
          create: {
            userId: principal.userId,
            eventReminderHours: body.eventReminderHours ?? 24,
            pushEnabled: body.pushEnabled ?? true,
            fcmToken: body.fcmToken ?? null,
          },
          update: {
            ...(body.eventReminderHours === undefined
              ? {}
              : { eventReminderHours: body.eventReminderHours }),
            ...(body.pushEnabled === undefined ? {} : { pushEnabled: body.pushEnabled }),
            ...(body.fcmToken === undefined ? {} : { fcmToken: body.fcmToken }),
          },
        });
        res.status(200).json(
          success({
            preferences: {
              eventReminderHours: pref.eventReminderHours,
              pushEnabled: pref.pushEnabled,
              hasFcmToken: Boolean(pref.fcmToken),
            },
          }),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post("/notifications/reminders/run", requireAuth, csrf, async (req, res, next) => {
    try {
      const principal = (req as AuthenticatedRequest).principal!;
      if (principal.role !== "admin" && principal.role !== "hod") {
        throw new ApiError(403, "FORBIDDEN", "Only Admin or HOD can trigger reminder sweeps");
      }
      const createdCount = await generateDueEventReminders(options.prisma, pushAdapter, nowFn());
      res.status(200).json(success({ createdCount }));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
