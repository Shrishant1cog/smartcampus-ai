import crypto from "node:crypto";
import fs from "node:fs";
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

export interface FcmServiceAccount {
  readonly project_id: string;
  readonly client_email: string;
  readonly private_key: string;
}

/**
 * Firebase Cloud Messaging HTTP v1 adapter using a Google service account JSON.
 * Exchanges an RS256 JWT assertion for a short-lived OAuth2 access token.
 */
export class FcmPushNotificationAdapter implements PushNotificationAdapter {
  private readonly serviceAccount: FcmServiceAccount;
  private cachedToken: string | null = null;
  private cachedExpiresAtMs = 0;

  constructor(serviceAccount: FcmServiceAccount) {
    this.serviceAccount = serviceAccount;
  }

  static fromEnv(source: NodeJS.ProcessEnv = process.env): FcmPushNotificationAdapter | null {
    const rawJson = source["FCM_SERVICE_ACCOUNT_JSON"]?.trim();
    const filePath = source["GOOGLE_APPLICATION_CREDENTIALS"]?.trim();

    let jsonString: string | undefined;
    if (rawJson) {
      jsonString = rawJson;
    } else if (filePath && fs.existsSync(filePath)) {
      jsonString = fs.readFileSync(filePath, "utf8");
    }

    if (!jsonString) return null;
    try {
      const parsed = JSON.parse(jsonString) as Partial<FcmServiceAccount>;
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return new FcmPushNotificationAdapter({
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: parsed.private_key,
        });
      }
      return null;
    } catch {
      return null;
    }
  }

  private async getAccessToken(): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedToken && nowMs < this.cachedExpiresAtMs - 60_000) {
      return this.cachedToken;
    }

    const iat = Math.floor(nowMs / 1000);
    const exp = iat + 3600;
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const claims = Buffer.from(
      JSON.stringify({
        iss: this.serviceAccount.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: "https://oauth2.googleapis.com/token",
        iat,
        exp,
      }),
    ).toString("base64url");

    const signingInput = `${header}.${claims}`;
    const signature = crypto
      .createSign("RSA-SHA256")
      .update(signingInput)
      .sign(this.serviceAccount.private_key, "base64url");
    const assertion = `${signingInput}.${signature}`;

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!tokenRes.ok) {
      throw new Error(`FCM OAuth token exchange failed (${tokenRes.status})`);
    }
    const tokenJson = (await tokenRes.json()) as { access_token: string; expires_in?: number };
    this.cachedToken = tokenJson.access_token;
    this.cachedExpiresAtMs = nowMs + (tokenJson.expires_in ?? 3600) * 1000;
    return this.cachedToken;
  }

  async send(message: PushMessagePayload): Promise<{ delivered: boolean }> {
    try {
      const accessToken = await this.getAccessToken();
      const url = `https://fcm.googleapis.com/v1/projects/${this.serviceAccount.project_id}/messages:send`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token: message.fcmToken,
            notification: {
              title: message.title,
              body: message.body,
            },
            ...(message.data ? { data: message.data } : {}),
          },
        }),
      });
      return { delivered: res.ok };
    } catch {
      return { delivered: false };
    }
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
  prisma: PrismaClient | Prisma.TransactionClient,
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
  prisma: PrismaClient | Prisma.TransactionClient,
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

const REMINDER_ADVISORY_LOCK_KEY = 72839104;

export async function generateDueEventReminders(
  prisma: PrismaClient,
  pushAdapter: PushNotificationAdapter,
  now = new Date(),
): Promise<number> {
  // Multi-instance guard: transaction-scoped advisory lock guarantees lock
  // acquisition, execution, and automatic release occur on the exact same
  // PostgreSQL session/connection.
  return prisma.$transaction(async (tx) => {
    const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${REMINDER_ADVISORY_LOCK_KEY}) AS locked
    `;
    if (!lockRows[0]?.locked) {
      return 0;
    }

    const maxWindowEnd = new Date(now.getTime() + 72 * 60 * 60 * 1000);
    const upcomingEvents = await tx.event.findMany({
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
      const studentIds = await resolveTargetStudentIds(tx, {
        branchId: event.branchId,
        semesterId: event.semesterId,
        sectionId: event.sectionId,
      });
      if (studentIds.length === 0) continue;

      const existing = await tx.notification.findMany({
        where: {
          eventId: event.id,
          type: "event_reminder",
          userId: { in: studentIds },
        },
        select: { userId: true },
      });
      const alreadyReminded = new Set(existing.map((n) => n.userId));

      const prefs = await tx.notificationPreference.findMany({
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
        created += await dispatchNotificationToUsers(tx, pushAdapter, {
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
  });
}

export interface ReminderSchedulerHandle {
  stop(): void;
}

/**
 * Starts a periodic background worker that dispatches due event reminders.
 * Unref'd so it does not keep short-lived scripts or test processes alive.
 */
export function startReminderScheduler(options: {
  readonly prisma: PrismaClient;
  readonly pushAdapter: PushNotificationAdapter;
  readonly intervalMs?: number;
  readonly onError?: (err: unknown) => void;
}): ReminderSchedulerHandle {
  const intervalMs = options.intervalMs ?? 15 * 60 * 1000;
  let running = false;

  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await generateDueEventReminders(options.prisma, options.pushAdapter, new Date());
    } catch (err) {
      options.onError?.(err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
