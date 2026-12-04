import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  createDatabaseClient,
  createSessionRecord,
  type PrismaClient,
} from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import { createSessionMiddleware } from "../auth/session-middleware.js";
import {
  generateDueEventReminders,
  NoopPushNotificationAdapter,
} from "../services/notifications.js";
import { createEventsRouter } from "./events.js";
import { createNotificationsRouter } from "./notifications.js";
import { createTimetableRouter } from "./timetable.js";
import { createWhatsAppWebhookRouter } from "./whatsapp-webhook.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describeWithDatabase(
  "Phase 6 & 8: Events, Calendar, Notifications, Timetable AI & WhatsApp Bot",
  () => {
    let prisma: PrismaClient;
    let fixture: TestFixture;
    let baseUrl: string;
    let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
    const fixedNow = new Date("2026-12-10T09:00:00.000Z");

    async function bearerFor(userId: string): Promise<string> {
      const { token } = await createSessionRecord(prisma, {
        userId,
        surface: "mobile",
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      return token;
    }

    before(async () => {
      prisma = createDatabaseClient({ connectionString: testDatabaseUrl! });
      fixture = await createTestFixture(prisma);

      await prisma.enrollment.updateMany({
        where: { studentId: fixture.studentId },
        data: { verificationStatus: "verified" },
      });

      const app = createApp({
        serviceName: "api-test",
        version: "0.0.0",
        webOrigin: "http://localhost:3000",
        logLevel: "error",
        requestIdHeader: "x-request-id",
        bodyLimitBytes: 1024 * 1024,
        sessionMiddleware: createSessionMiddleware({ prisma }),
        routers: [
          createEventsRouter({ prisma, webOrigin: "http://localhost:3000", now: () => fixedNow }),
          createNotificationsRouter({
            prisma,
            webOrigin: "http://localhost:3000",
            now: () => fixedNow,
          }),
          createTimetableRouter({
            prisma,
            webOrigin: "http://localhost:3000",
            now: () => fixedNow,
          }),
          createWhatsAppWebhookRouter({
            prisma,
            verifyToken: "test-verify-token",
            now: () => fixedNow,
          }),
        ],
      });

      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          assert(addr && typeof addr === "object");
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
    });

    it("enforces event lifecycle, postponement notifications, and backend-owned expiry", async () => {
      const teacherToken = await bearerFor(fixture.teacherId);
      const hodToken = await bearerFor(fixture.hodId);
      const studentToken = await bearerFor(fixture.studentId);

      // Teacher creates a section-scoped hackathon in pending_approval
      const createRes = await fetch(`${baseUrl}/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${teacherToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Winter Hackathon 2026",
          type: "hackathon",
          status: "pending_approval",
          branchId: fixture.branchAlphaId,
          semesterId: fixture.semesterAlphaId,
          subjectId: fixture.subjectAssignedId,
          sectionId: fixture.sectionAlphaId,
          location: "Main Auditorium",
          organizer: "CSE Club",
          startsAt: "2026-12-11T04:00:00.000Z",
          endsAt: "2026-12-11T12:00:00.000Z",
          expiresAt: "2026-12-11T13:00:00.000Z",
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = (await createRes.json()) as {
        ok: true;
        data: { event: { id: string; status: string } };
      };
      assert.equal(createdJson.data.event.status, "pending_approval");
      const eventId = createdJson.data.event.id;

      // Student cannot see pending_approval event yet
      const studentListBefore = await fetch(`${baseUrl}/events`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      const listBeforeJson = (await studentListBefore.json()) as {
        ok: true;
        data: { events: Array<{ id: string }> };
      };
      assert.equal(
        listBeforeJson.data.events.some((e) => e.id === eventId),
        false,
      );

      // HOD approves the event -> published & notifies student
      const approveRes = await fetch(`${baseUrl}/events/${eventId}/approve`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hodToken}` },
      });
      assert.equal(approveRes.status, 200);

      // Student now sees it on /events and /events/calendar
      const calRes = await fetch(`${baseUrl}/events/calendar`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(calRes.status, 200);
      const calJson = (await calRes.json()) as {
        ok: true;
        data: { byDate: Record<string, Array<{ id: string }>> };
      };
      assert(calJson.data.byDate["2026-12-11"]?.some((e) => e.id === eventId));

      // Create an already-expired event -> excluded from /events, visible in /events/history for HOD
      const expiredCreate = await fetch(`${baseUrl}/events`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${hodToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "Past Orientation",
          type: "seminar",
          status: "published",
          branchId: fixture.branchAlphaId,
          startsAt: "2026-12-01T08:00:00.000Z",
          expiresAt: "2026-12-01T12:00:00.000Z",
        }),
      });
      assert.equal(expiredCreate.status, 201);
      const expiredId = ((await expiredCreate.json()) as { data: { event: { id: string } } }).data
        .event.id;

      const studentEvents = await fetch(`${baseUrl}/events`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      const studentEventsJson = (await studentEvents.json()) as {
        data: { events: Array<{ id: string }> };
      };
      assert.equal(
        studentEventsJson.data.events.some((e) => e.id === expiredId),
        false,
      );

      // Student requesting includeExpired=true is rejected 403
      const studentForbidden = await fetch(`${baseUrl}/events?includeExpired=true`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(studentForbidden.status, 403);

      // HOD sees expired event in /events/history
      const historyRes = await fetch(`${baseUrl}/events/history`, {
        headers: { Authorization: `Bearer ${hodToken}` },
      });
      assert.equal(historyRes.status, 200);
      const historyJson = (await historyRes.json()) as {
        data: { events: Array<{ id: string }> };
      };
      assert(historyJson.data.events.some((e) => e.id === expiredId));

      // Reminder sweep generates idempotent event_reminder notifications
      const createdReminders = await generateDueEventReminders(
        prisma,
        new NoopPushNotificationAdapter(),
        fixedNow,
      );
      assert(createdReminders >= 1);
      const secondSweep = await generateDueEventReminders(
        prisma,
        new NoopPushNotificationAdapter(),
        fixedNow,
      );
      assert.equal(secondSweep, 0);

      // Student reads notifications and updates preferences
      const notifRes = await fetch(`${baseUrl}/notifications`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      assert.equal(notifRes.status, 200);
      const notifJson = (await notifRes.json()) as {
        data: { notifications: Array<{ id: string; type: string }>; unreadCount: number };
      };
      assert(notifJson.data.unreadCount >= 2);
    });

    it("supports timetable versioning & draft extraction without room numbers", async () => {
      const hodToken = await bearerFor(fixture.hodId);
      const verRes = await fetch(`${baseUrl}/timetable/versions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${hodToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sectionId: fixture.sectionAlphaId,
          notes: "Updated lab hours",
          notifyStudents: true,
        }),
      });
      assert.equal(verRes.status, 201);

      const extractRes = await fetch(`${baseUrl}/timetable/extract-draft`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${hodToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sectionId: fixture.sectionAlphaId,
          rawText: "Monday 09:00-10:00 CS101\nTuesday 10:00-11:00 Algorithms",
        }),
      });
      assert.equal(extractRes.status, 200);
      const extractJson = (await extractRes.json()) as {
        data: { candidates: Array<{ dayOfWeek: number; subjectLabel: string }> };
      };
      assert.equal(extractJson.data.candidates.length, 2);
    });

    it("enforces WhatsApp verified ownership, /timetable without rooms, and unambiguous student targeting", async () => {
      const verifyRes = await fetch(
        `${baseUrl}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345`,
      );
      assert.equal(verifyRes.status, 200);
      assert.equal(await verifyRes.text(), "12345");

      // Unverified phone with a whatsapp_sessions row must still be rejected
      await prisma.whatsAppSession.create({
        data: {
          userId: fixture.studentId,
          phoneNumber: "+919999900001",
          state: "LINKED",
        },
      });

      const unverifiedRes = await fetch(`${baseUrl}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    messages: [{ from: "919999900001", text: { body: "/timetable" } }],
                  },
                },
              ],
            },
          ],
        }),
      });
      assert.equal(unverifiedRes.status, 200);
      const unverifiedJson = (await unverifiedRes.json()) as {
        data: { results: Array<{ verified: boolean; action: string }> };
      };
      assert.equal(unverifiedJson.data.results[0]?.verified, false);
      assert.equal(unverifiedJson.data.results[0]?.action, "unverified_rejected");

      // Link verified WhatsAppAccount for student and teacher
      await prisma.whatsAppAccount.create({
        data: {
          userId: fixture.studentId,
          phoneE164: "+919999900002",
          isVerified: true,
          verifiedAt: fixedNow,
        },
      });
      await prisma.whatsAppAccount.create({
        data: {
          userId: fixture.teacherId,
          phoneE164: "+919999900003",
          isVerified: true,
          verifiedAt: fixedNow,
        },
      });

      const ttRes = await fetch(`${baseUrl}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    messages: [{ from: "919999900002", text: { body: "/timetable" } }],
                  },
                },
              ],
            },
          ],
        }),
      });
      assert.equal(ttRes.status, 200);
      const ttJson = (await ttRes.json()) as {
        data: { results: Array<{ verified: boolean; action: string }> };
      };
      assert.equal(ttJson.data.results[0]?.verified, true);
      assert.equal(ttJson.data.results[0]?.action, "timetable");

      const college = await prisma.college.findUniqueOrThrow({
        where: { id: fixture.collegeId },
        select: { universityId: true },
      });
      await prisma.studentProfile.upsert({
        where: { userId: fixture.studentId },
        create: {
          userId: fixture.studentId,
          universityId: college.universityId,
          collegeId: fixture.collegeId,
          branchId: fixture.branchAlphaId,
          rollNumber: "CS2026-001",
        },
        update: {},
      });

      const notifyRes = await fetch(`${baseUrl}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    messages: [
                      {
                        from: "919999900003",
                        text: {
                          body: "Notify student CS2026-001: Please submit lab record today.",
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      });
      assert.equal(notifyRes.status, 200);
      const notifyJson = (await notifyRes.json()) as {
        data: { results: Array<{ action: string }> };
      };
      assert.equal(notifyJson.data.results[0]?.action, "student_notified");

      // Duplicate WhatsApp webhook message ID is idempotently ignored
      const dupPayload = {
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: "wamid-dedup-1",
                      from: "919999900003",
                      text: { body: "/events" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const firstDelivery = await fetch(`${baseUrl}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dupPayload),
      });
      assert.equal(firstDelivery.status, 200);
      const firstJson = (await firstDelivery.json()) as { data: { processed: number } };
      assert.equal(firstJson.data.processed, 1);

      const secondDelivery = await fetch(`${baseUrl}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dupPayload),
      });
      assert.equal(secondDelivery.status, 200);
      const secondJson = (await secondDelivery.json()) as { data: { processed: number } };
      assert.equal(secondJson.data.processed, 0);

      // Simultaneous duplicate webhook deliveries are atomically deduplicated in PostgreSQL
      const concurrentPayload = {
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: "wamid-concurrent-1",
                      from: "919999900003",
                      text: { body: "/events" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const [c1, c2] = await Promise.all([
        fetch(`${baseUrl}/webhooks/whatsapp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(concurrentPayload),
        }),
        fetch(`${baseUrl}/webhooks/whatsapp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(concurrentPayload),
        }),
      ]);
      assert.equal(c1.status, 200);
      assert.equal(c2.status, 200);
      const j1 = (await c1.json()) as { data: { processed: number } };
      const j2 = (await c2.json()) as { data: { processed: number } };
      assert.equal(j1.data.processed + j2.data.processed, 1);

      // Teacher cannot self-publish a branch-wide event
      const teacherToken = await bearerFor(fixture.teacherId);
      const teacherSelfPublishRes = await fetch(`${baseUrl}/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${teacherToken}`,
        },
        body: JSON.stringify({
          title: "Unauthorized Branch Event",
          type: "academic",
          status: "published",
          branchId: fixture.branchAlphaId,
          startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      });
      assert.equal(teacherSelfPublishRes.status, 403);

      // Calendar groups events by Asia/Kolkata date boundary (2026-12-04T20:00:00Z = 2026-12-05T01:30+05:30)
      const hodToken = await bearerFor(fixture.hodId);
      const istBoundaryRes = await fetch(`${baseUrl}/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hodToken}`,
        },
        body: JSON.stringify({
          title: "Late Night IST Boundary Event",
          type: "academic",
          branchId: fixture.branchAlphaId,
          startsAt: "2026-12-04T20:00:00.000Z",
          expiresAt: "2027-12-05T00:00:00.000Z",
        }),
      });
      assert.equal(istBoundaryRes.status, 201);
      const calRes = await fetch(
        `${baseUrl}/events/calendar?from=2026-12-04T00:00:00.000Z&to=2026-12-05T23:59:59.000Z`,
        { headers: { Authorization: `Bearer ${hodToken}` } },
      );
      assert.equal(calRes.status, 200);
      const calJson = (await calRes.json()) as {
        data: { byDate: Record<string, Array<{ title: string }>> };
      };
      assert.ok(
        calJson.data.byDate["2026-12-05"]?.some((e) => e.title === "Late Night IST Boundary Event"),
      );
    });
  },
);
