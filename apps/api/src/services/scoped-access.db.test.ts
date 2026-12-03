import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { AuthPrincipal } from "@smartcampus/auth";
import { createDatabaseClient, resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { listVisibleEvents } from "./events.js";
import { listVisibleNotes } from "./notes.js";
import { listVisibleTimetable } from "./timetable.js";

/**
 * Server-side scope enforcement against a real database.
 *
 * The suite only runs when `TEST_DATABASE_URL` points at a disposable
 * database — `npm run test:db` creates one, applies the migrations, and
 * drops it afterwards.
 */
const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describeWithDatabase("scoped access", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let admin: AuthPrincipal;
  let hod: AuthPrincipal;
  let teacher: AuthPrincipal;
  let student: AuthPrincipal;

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
    admin = await resolvePrincipal(prisma, fixture.adminId);
    hod = await resolvePrincipal(prisma, fixture.hodId);
    teacher = await resolvePrincipal(prisma, fixture.teacherId);
    student = await resolvePrincipal(prisma, fixture.studentId);
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  describe("notes", () => {
    it("lets the admin see every note", async () => {
      const notes = await listVisibleNotes(prisma, admin);
      const ids = notes.map((note) => note.id);
      assert.ok(ids.includes(fixture.noteAssignedId));
      assert.ok(ids.includes(fixture.noteSameBranchId));
      assert.ok(ids.includes(fixture.noteBranchWideId));
      assert.ok(ids.includes(fixture.noteOtherBranchId));
    });

    it("lets the HOD see the notes of the authorized branch only", async () => {
      const notes = await listVisibleNotes(prisma, hod);
      const ids = notes.map((note) => note.id);
      assert.ok(ids.includes(fixture.noteAssignedId));
      assert.ok(ids.includes(fixture.noteSameBranchId));
      assert.ok(ids.includes(fixture.noteBranchWideId));
      assert.ok(!ids.includes(fixture.noteOtherBranchId), "another branch must stay hidden");
    });

    it("lets the teacher see its own branch but not another one", async () => {
      const notes = await listVisibleNotes(prisma, teacher);
      const ids = notes.map((note) => note.id);
      assert.ok(ids.includes(fixture.noteAssignedId));
      assert.ok(ids.includes(fixture.noteSameBranchId));
      assert.ok(ids.includes(fixture.noteBranchWideId));
      assert.ok(!ids.includes(fixture.noteOtherBranchId));
    });

    it("lets the student see the notes of the enrolled class", async () => {
      const notes = await listVisibleNotes(prisma, student);
      const ids = notes.map((note) => note.id);
      assert.ok(ids.includes(fixture.noteAssignedId));
      assert.ok(ids.includes(fixture.noteSameBranchId));
      assert.ok(ids.includes(fixture.noteBranchWideId));
      assert.ok(!ids.includes(fixture.noteOtherBranchId));
    });

    it("never returns the notes of another branch, whatever the caller asks for", async () => {
      const notes = await listVisibleNotes(prisma, student, {
        branchId: fixture.branchBetaId,
      });
      assert.deepEqual(notes, []);
    });
  });

  describe("events", () => {
    it("hides expired events by default", async () => {
      const events = await listVisibleEvents(prisma, hod);
      const ids = events.map((event) => event.id);
      assert.ok(ids.includes(fixture.eventUpcomingId));
      assert.ok(ids.includes(fixture.eventBranchWideId));
      assert.ok(!ids.includes(fixture.eventExpiredId), "expired events leave the dashboard");
      assert.ok(!ids.includes(fixture.eventOtherBranchId));
    });

    it("includes expired events only when the query asks for history", async () => {
      const events = await listVisibleEvents(prisma, hod, { includeExpired: true });
      const ids = events.map((event) => event.id);
      assert.ok(ids.includes(fixture.eventExpiredId));
      assert.ok(!ids.includes(fixture.eventOtherBranchId));
    });

    it("lets the student see the events of the enrolled class and the branch", async () => {
      const events = await listVisibleEvents(prisma, student);
      const ids = events.map((event) => event.id);
      assert.ok(ids.includes(fixture.eventUpcomingId));
      assert.ok(ids.includes(fixture.eventBranchWideId));
      assert.ok(!ids.includes(fixture.eventOtherBranchId));
    });
  });

  describe("timetable", () => {
    it("lets the HOD see the cells of the authorized branch", async () => {
      const cells = await listVisibleTimetable(prisma, hod);
      const ids = cells.map((cell) => cell.id);
      assert.ok(ids.includes(fixture.cellAssignedId));
      assert.ok(ids.includes(fixture.cellSameBranchId));
      assert.ok(!ids.includes(fixture.cellOtherBranchId));
    });

    it("lets the teacher see only the cells of the assigned class", async () => {
      const cells = await listVisibleTimetable(prisma, teacher);
      const ids = cells.map((cell) => cell.id);
      assert.ok(ids.includes(fixture.cellAssignedId));
      assert.ok(!ids.includes(fixture.cellSameBranchId), "a subject the teacher does not teach");
      assert.ok(!ids.includes(fixture.cellOtherBranchId));
    });

    it("lets the student see the cells of the enrolled class", async () => {
      const cells = await listVisibleTimetable(prisma, student);
      const ids = cells.map((cell) => cell.id);
      assert.ok(ids.includes(fixture.cellAssignedId));
      assert.ok(ids.includes(fixture.cellSameBranchId));
      assert.ok(!ids.includes(fixture.cellOtherBranchId));
    });

    it("never returns the room of a cell", async () => {
      const cells = await listVisibleTimetable(prisma, admin);
      assert.ok(cells.length > 0);
      for (const cell of cells) {
        assert.equal("room" in cell, false, "timetable cells show the subject name only");
      }
    });

    it("returns the stable colour slot of the subject", async () => {
      const cells = await listVisibleTimetable(prisma, admin);
      const cell = cells.find((entry) => entry.id === fixture.cellAssignedId);
      assert.ok(cell !== undefined);
      assert.ok(cell.subject !== null);
      assert.equal(typeof cell.subject.colorSlot.hexColor, "string");
      assert.match(cell.subject.colorSlot.hexColor, /^#[0-9A-Fa-f]{6}$/);
    });
  });
});
