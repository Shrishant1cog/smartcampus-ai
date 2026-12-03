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
import { createAcademicRouter } from "./academic.js";
import { createTimetableRouter } from "./timetable.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describeWithDatabase("Phase 3 academic core & timetable (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

  async function bearerFor(userId: string): Promise<string> {
    const { token } = await createSessionRecord(prisma, {
      userId,
      surface: "mobile",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return token;
  }

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);

    const app = createApp({
      serviceName: "api-p3-test",
      version: "0.1.0",
      webOrigin: "http://localhost:3000",
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
      }),
      routers: [
        createAcademicRouter({ prisma, webOrigin: "http://localhost:3000" }),
        createTimetableRouter({ prisma, webOrigin: "http://localhost:3000" }),
      ],
    });

    server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    server?.close();
    await prisma?.$disconnect();
  });

  it("enforces branch-scoped academic CRUD and stable server-owned subject color slots", async () => {
    const adminToken = await bearerFor(fixture.adminId);
    const hodToken = await bearerFor(fixture.hodId);

    // HOD cannot create branches (Admin only)
    const hodBranch = await fetch(`${baseUrl}/academic/branches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        collegeId: fixture.collegeId,
        name: "Mech",
        code: `ME-${fixture.suffix}`,
      }),
    });
    assert.equal(hodBranch.status, 403);

    // Admin can create a branch
    const adminBranch = await fetch(`${baseUrl}/academic/branches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        collegeId: fixture.collegeId,
        name: "Mechanical",
        code: `ME-${fixture.suffix}`,
      }),
    });
    assert.equal(adminBranch.status, 201);

    // HOD cannot create a semester in unauthorized Beta branch
    const crossSem = await fetch(`${baseUrl}/academic/semesters`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        branchId: fixture.branchBetaId,
        name: "Beta Sem 2",
        code: `BS2-${fixture.suffix}`,
        academicYear: "2026",
        startsAt: "2026-07-01T00:00:00.000Z",
        endsAt: "2026-12-01T00:00:00.000Z",
      }),
    });
    assert.equal(crossSem.status, 403);

    // HOD creates a semester, section, and subject in authorized Alpha branch
    const semRes = await fetch(`${baseUrl}/academic/semesters`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        branchId: fixture.branchAlphaId,
        name: "Alpha Sem 2",
        code: `AS2-${fixture.suffix}`,
        academicYear: "2026",
        startsAt: "2026-07-01T00:00:00.000Z",
        endsAt: "2026-12-01T00:00:00.000Z",
      }),
    });
    assert.equal(semRes.status, 201);
    const semId = ((await semRes.json()) as { data: { id: string } }).data.id;

    const secRes = await fetch(`${baseUrl}/academic/sections`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        branchId: fixture.branchAlphaId,
        semesterId: semId,
        name: "B",
        code: `A2B-${fixture.suffix}`,
      }),
    });
    assert.equal(secRes.status, 201);

    const subRes = await fetch(`${baseUrl}/academic/subjects`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        branchId: fixture.branchAlphaId,
        semesterId: semId,
        code: `CS201-${fixture.suffix}`,
        name: "Operating Systems",
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = (await subRes.json()) as {
      data: { id: string; colorSlot: { hexColor: string } };
    };
    assert.ok(subBody.data.colorSlot.hexColor.startsWith("#"));

    // Color slot stays identical across subsequent reads
    const listSubRes = await fetch(`${baseUrl}/academic/subjects`, {
      headers: { Authorization: `Bearer ${hodToken}` },
    });
    assert.equal(listSubRes.status, 200);
    const listSubBody = (await listSubRes.json()) as {
      data: { subjects: Array<{ id: string; colorSlot: { hexColor: string } }> };
    };
    const found = listSubBody.data.subjects.find((s) => s.id === subBody.data.id);
    assert.equal(found?.colorSlot.hexColor, subBody.data.colorSlot.hexColor);
  });

  it("manages timetable with conflict detection, no room numbers in payloads, and current/next class resolution", async () => {
    const hodToken = await bearerFor(fixture.hodId);
    const teacherToken = await bearerFor(fixture.teacherId);
    const studentToken = await bearerFor(fixture.studentId);

    // Student & Teacher cannot mutate timetable
    const stuCreate = await fetch(`${baseUrl}/timetable`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        sectionId: fixture.sectionAlphaId,
        subjectId: fixture.subjectAssignedId,
        dayOfWeek: 2,
        startsAt: "2026-06-02T10:00:00.000Z",
        endsAt: "2026-06-02T11:00:00.000Z",
      }),
    });
    assert.equal(stuCreate.status, 403);

    // HOD creates a Tuesday slot with an administrative `room`
    const createRes = await fetch(`${baseUrl}/timetable`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        sectionId: fixture.sectionAlphaId,
        subjectId: fixture.subjectSameBranchId,
        teacherId: fixture.teacherId,
        dayOfWeek: 2,
        startsAt: "2026-06-02T11:00:00.000Z",
        endsAt: "2026-06-02T12:00:00.000Z",
        room: "SECRET-ROOM-404",
      }),
    });
    assert.equal(createRes.status, 201);
    const createText = await createRes.text();
    assert.equal(createText.includes("SECRET-ROOM-404"), false);
    assert.equal(createText.includes('"room"'), false);

    // Overlapping section slot is rejected with 409 CONFLICT
    const conflictRes = await fetch(`${baseUrl}/timetable`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        sectionId: fixture.sectionAlphaId,
        subjectId: fixture.subjectAssignedId,
        dayOfWeek: 2,
        startsAt: "2026-06-02T11:30:00.000Z",
        endsAt: "2026-06-02T12:30:00.000Z",
      }),
    });
    assert.equal(conflictRes.status, 409);

    // GET /timetable and GET /timetable/now never expose room numbers
    const ttRes = await fetch(`${baseUrl}/timetable`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(ttRes.status, 200);
    const ttText = await ttRes.text();
    assert.equal(ttText.includes("SECRET-ROOM-404"), false);
    assert.equal(ttText.includes('"room"'), false);

    // 2026-06-01T09:30:00Z is Monday during fixture's 09:00-10:00 cellAssignedId
    const stuNowRes = await fetch(
      `${baseUrl}/timetable/now?at=${encodeURIComponent("2026-06-01T09:30:00.000Z")}`,
      { headers: { Authorization: `Bearer ${studentToken}` } },
    );
    assert.equal(stuNowRes.status, 200);
    const stuNow = (await stuNowRes.json()) as {
      data: {
        currentClass: { id: string } | null;
        nextClass: { dayOfWeek: number } | null;
      };
    };
    assert.equal(stuNow.data.currentClass?.id, fixture.cellAssignedId);
    assert.equal(stuNow.data.nextClass?.dayOfWeek, 2);

    // Teacher also sees their assigned current class
    const teaNowRes = await fetch(
      `${baseUrl}/timetable/now?at=${encodeURIComponent("2026-06-01T09:30:00.000Z")}`,
      { headers: { Authorization: `Bearer ${teacherToken}` } },
    );
    assert.equal(teaNowRes.status, 200);
    const teaNow = (await teaNowRes.json()) as {
      data: { currentClass: { id: string } | null };
    };
    assert.equal(teaNow.data.currentClass?.id, fixture.cellAssignedId);
  });
});
