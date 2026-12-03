import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createDatabaseClient } from "./client.js";
import { PrincipalResolutionError, resolvePrincipal } from "./principal.js";
import { createTestFixture, type TestFixture } from "./testing/fixtures.js";
import type { PrismaClient } from "../generated/prisma/client.js";

/**
 * These tests need a real database. They only run when `TEST_DATABASE_URL`
 * points at a disposable database — `npm run test:db` creates one, applies
 * the migrations, and drops it afterwards. Without that variable the suite is
 * skipped, so a normal `npm test` can never touch a development database.
 */
const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describeWithDatabase("resolvePrincipal", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  it("resolves an admin without any scope rows", async () => {
    const principal = await resolvePrincipal(prisma, fixture.adminId);
    assert.equal(principal.role, "admin");
    assert.deepEqual([...principal.branchIds], []);
    assert.deepEqual([...principal.subjectIds], []);
  });

  it("resolves a HOD with only the authorized branch and its college", async () => {
    const principal = await resolvePrincipal(prisma, fixture.hodId);
    assert.equal(principal.role, "hod");
    assert.deepEqual([...principal.branchIds], [fixture.branchAlphaId]);
    assert.deepEqual([...principal.collegeIds], [fixture.collegeId]);
  });

  it("resolves a teacher with the assigned subject, section and semester", async () => {
    const principal = await resolvePrincipal(prisma, fixture.teacherId);
    assert.equal(principal.role, "teacher");
    assert.deepEqual([...principal.subjectIds], [fixture.subjectAssignedId]);
    assert.deepEqual([...principal.sectionIds], [fixture.sectionAlphaId]);
    assert.deepEqual([...principal.semesterIds], [fixture.semesterAlphaId]);
    assert.deepEqual([...principal.branchIds], [fixture.branchAlphaId]);
    assert.deepEqual([...principal.collegeIds], [fixture.collegeId]);
  });

  it("resolves a student with the enrolled section and the subjects it offers", async () => {
    const principal = await resolvePrincipal(prisma, fixture.studentId);
    assert.equal(principal.role, "student");
    assert.deepEqual([...principal.sectionIds], [fixture.sectionAlphaId]);
    assert.deepEqual([...principal.semesterIds], [fixture.semesterAlphaId]);
    assert.deepEqual([...principal.branchIds], [fixture.branchAlphaId]);
    assert.deepEqual([...principal.collegeIds], [fixture.collegeId]);
    assert.equal(principal.subjectIds.length, 2);
    assert.ok(principal.subjectIds.includes(fixture.subjectAssignedId));
    assert.ok(principal.subjectIds.includes(fixture.subjectSameBranchId));
  });

  it("rejects an unknown user", async () => {
    await assert.rejects(
      () => resolvePrincipal(prisma, "00000000-0000-4000-8000-000000000000"),
      PrincipalResolutionError,
    );
  });

  it("rejects a deactivated user", async () => {
    const deactivated = await prisma.user.create({
      data: {
        email: `deactivated-${fixture.suffix}@test.local`,
        name: "Deactivated",
        roleId: (await prisma.role.findUniqueOrThrow({ where: { name: "student" } })).id,
        isActive: false,
      },
    });
    await assert.rejects(() => resolvePrincipal(prisma, deactivated.id), PrincipalResolutionError);
  });

  it("rejects a suspended user", async () => {
    const suspended = await prisma.user.create({
      data: {
        email: `suspended-${fixture.suffix}@test.local`,
        name: "Suspended",
        roleId: (await prisma.role.findUniqueOrThrow({ where: { name: "teacher" } })).id,
        accountStatus: "suspended",
      },
    });
    await assert.rejects(() => resolvePrincipal(prisma, suspended.id), PrincipalResolutionError);
  });

  it("gives an unverified student empty academic scope", async () => {
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "student" } });
    const unverifiedStudent = await prisma.user.create({
      data: {
        email: `unverified-student-${fixture.suffix}@test.local`,
        name: "Unverified Student",
        roleId: studentRole.id,
      },
    });
    await prisma.enrollment.create({
      data: {
        studentId: unverifiedStudent.id,
        sectionId: fixture.sectionAlphaId,
        verificationStatus: "pending",
      },
    });

    const principal = await resolvePrincipal(prisma, unverifiedStudent.id);
    assert.equal(principal.role, "student");
    assert.deepEqual([...principal.sectionIds], []);
    assert.deepEqual([...principal.subjectIds], []);
    assert.deepEqual([...principal.branchIds], []);
  });

  it("gives an unapproved teacher empty academic scope", async () => {
    const teacherRole = await prisma.role.findUniqueOrThrow({ where: { name: "teacher" } });
    const unapprovedTeacher = await prisma.user.create({
      data: {
        email: `unapproved-teacher-${fixture.suffix}@test.local`,
        name: "Unapproved Teacher",
        roleId: teacherRole.id,
      },
    });
    await prisma.teacherAssignment.create({
      data: {
        teacherId: unapprovedTeacher.id,
        subjectId: fixture.subjectAssignedId,
        sectionId: fixture.sectionAlphaId,
        semesterId: fixture.semesterAlphaId,
      },
    });

    const principal = await resolvePrincipal(prisma, unapprovedTeacher.id);
    assert.equal(principal.role, "teacher");
    assert.deepEqual([...principal.subjectIds], []);
    assert.deepEqual([...principal.sectionIds], []);
    assert.deepEqual([...principal.branchIds], []);
  });
});
