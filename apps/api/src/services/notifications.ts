import type { NotificationDto, NotificationTypeDto } from "@smartcampus/contracts";
import type { Prisma, PrismaClient } from "@smartcampus/database";

export interface PushMessagePayload {
  readonly fcmToken: string;
  readonly title: string;
  readonly body: string;
  readonly data?: Record<string, string>;
}

export interface PushNotificationAdapter {
  send(message: PushMessagePayload): Promise<{ delivered: boolean }>;
}

export class NoopPushNotificationAdapter implements PushNotificationAdapter {
  async send(): Promise<{ delivered: boolean }> {
    return { delivered: false };
  }
}

export function toNotificationDto(row: {
  id: string;
  userId: string;
  type: NotificationTypeDto;
  title: string;
  body: string;
  branchId: string | null;
  semesterId: string | null;
  sectionId: string | null;
  eventId: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationDto {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    title: row.title,
    body: row.body,
    branchId: row.branchId,
    semesterId: row.semesterId,
    sectionId: row.sectionId,
    eventId: row.eventId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function dispatchNotificationToUsers(
  prisma: PrismaClient,
  pushAdapter: PushNotificationAdapter,
  input: {
    readonly userIds: readonly string[];
    readonly type: NotificationTypeDto;
    readonly title: string;
    readonly body: string;
    readonly branchId?: string | null;
    readonly semesterId?: string | null;
    readonly sectionId?: string | null;
    readonly eventId?: string | null;
    readonly metadata?: Record<string, unknown>;
  },
): Promise<number> {
  const uniqueUserIds = [...new Set(input.userIds)];
  if (uniqueUserIds.length === 0) {
    return 0;
  }

  const prefs = await prisma.notificationPreference.findMany({
    where: {
      userId: { in: uniqueUserIds },
      pushEnabled: true,
      fcmToken: { not: null },
    },
    select: {
      userId: true,
      fcmToken: true,
    },
  });
  const tokenByUser = new Map<string, string>();
  for (const pref of prefs) {
    if (pref.fcmToken) {
      tokenByUser.set(pref.userId, pref.fcmToken);
    }
  }

  const now = new Date();
  let createdCount = 0;

  for (const userId of uniqueUserIds) {
    const fcmToken = tokenByUser.get(userId);
    let sentPushAt: Date | null = null;
    if (fcmToken) {
      const pushResult = await pushAdapter
        .send({
          fcmToken,
          title: input.title,
          body: input.body,
          data: {
            type: input.type,
            ...(input.eventId ? { eventId: input.eventId } : {}),
          },
        })
        .catch(() => ({ delivered: false }));
      if (pushResult.delivered) {
        sentPushAt = now;
      }
    }

    await prisma.notification.create({
      data: {
        userId,
        type: input.type,
        title: input.title,
        body: input.body,
        branchId: input.branchId ?? null,
        semesterId: input.semesterId ?? null,
        sectionId: input.sectionId ?? null,
        eventId: input.eventId ?? null,
        metadata: (input.metadata ?? null) as Prisma.InputJsonValue,
        sentPushAt,
      },
    });
    createdCount += 1;
  }

  return createdCount;
}

export async function resolveTargetStudentIds(
  prisma: PrismaClient,
  scope: {
    readonly branchId: string;
    readonly semesterId?: string | null;
    readonly sectionId?: string | null;
  },
): Promise<string[]> {
  const enrollments = await prisma.enrollment.findMany({
    where: {
      status: "active",
      verificationStatus: "verified",
      ...(scope.sectionId
        ? { sectionId: scope.sectionId }
        : {
            section: {
              branchId: scope.branchId,
              ...(scope.semesterId ? { semesterId: scope.semesterId } : {}),
            },
          }),
    },
    select: { studentId: true },
  });
  return enrollments.map((e) => e.studentId);
}

export async function generateDueEventReminders(
  prisma: PrismaClient,
  pushAdapter: PushNotificationAdapter,
  now = new Date(),
): Promise<number> {
  const maxWindowEnd = new Date(now.getTime() + 72 * 60 * 60 * 1000);
  const upcomingEvents = await prisma.event.findMany({
    where: {
      status: "published",
      startsAt: { gt: now, lte: maxWindowEnd },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: {
      id: true,
      title: true,
      startsAt: true,
      branchId: true,
      semesterId: true,
      sectionId: true,
    },
  });

  let created = 0;
  for (const event of upcomingEvents) {
    const studentIds = await resolveTargetStudentIds(prisma, {
      branchId: event.branchId,
      semesterId: event.semesterId,
      sectionId: event.sectionId,
    });
    if (studentIds.length === 0) continue;

    const existing = await prisma.notification.findMany({
      where: {
        eventId: event.id,
        type: "event_reminder",
        userId: { in: studentIds },
      },
      select: { userId: true },
    });
    const alreadyReminded = new Set(existing.map((n) => n.userId));

    const prefs = await prisma.notificationPreference.findMany({
      where: { userId: { in: studentIds } },
      select: { userId: true, eventReminderHours: true },
    });
    const hoursByUser = new Map(prefs.map((p) => [p.userId, p.eventReminderHours]));

    const dueUserIds = studentIds.filter((uid) => {
      if (alreadyReminded.has(uid)) return false;
      const hours = hoursByUser.get(uid) ?? 24;
      const threshold = new Date(event.startsAt.getTime() - hours * 60 * 60 * 1000);
      return now >= threshold;
    });

    if (dueUserIds.length > 0) {
      created += await dispatchNotificationToUsers(prisma, pushAdapter, {
        userIds: dueUserIds,
        type: "event_reminder",
        title: `Reminder: ${event.title}`,
        body: `Starts at ${event.startsAt.toISOString()}`,
        branchId: event.branchId,
        semesterId: event.semesterId,
        sectionId: event.sectionId,
        eventId: event.id,
      });
    }
  }
  return created;
}
