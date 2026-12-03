import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { seedReferenceData } from "../seed.js";

/**
 * Fixture builder for the database-backed tests.
 *
 * It creates a small institution with two branches so that branch and college
 * isolation are observable:
 *
 *   university
 *     └── college
 *           ├── branch "alpha" (authorized for the HOD)
 *           │     ├── subject a1 (assigned to the teacher)
 *           │     ├── subject a2 (same branch, not assigned)
 *           │     └── section x1 (the teacher teaches a1 in x1)
 *           └── branch "beta" (a different branch of the same college)
 *                 ├── subject b1
 *                 └── section x2
 *
 * Every code and e-mail carries a unique suffix, so several fixtures can
 * live in the same database without colliding.
 */
export interface TestFixture {
  readonly suffix: string;
  readonly adminId: string;
  readonly hodId: string;
  readonly teacherId: string;
  readonly otherTeacherId: string;
  readonly studentId: string;
  readonly otherStudentId: string;
  readonly branchAlphaId: string;
  readonly branchBetaId: string;
  readonly collegeId: string;
  readonly subjectAssignedId: string;
  readonly subjectSameBranchId: string;
  readonly subjectOtherBranchId: string;
  readonly sectionAlphaId: string;
  readonly sectionBetaId: string;
  readonly semesterAlphaId: string;
  readonly semesterBetaId: string;
  /** Note in the authorized branch, on the assigned subject and section. */
  readonly noteAssignedId: string;
  /** Note in the authorized branch, on a subject the teacher does not teach. */
  readonly noteSameBranchId: string;
  /** Branch-wide note in the authorized branch. */
  readonly noteBranchWideId: string;
  /** Note in another branch. */
  readonly noteOtherBranchId: string;
  /** Upcoming event on the assigned subject and section. */
  readonly eventUpcomingId: string;
  /** Expired event on the assigned subject and section. */
  readonly eventExpiredId: string;
  /** Branch-wide upcoming event in the authorized branch. */
  readonly eventBranchWideId: string;
  /** Upcoming event in another branch. */
  readonly eventOtherBranchId: string;
  /** Timetable cell of the assigned subject in the assigned section. */
  readonly cellAssignedId: string;
  /** Timetable cell of a subject the teacher does not teach. */
  readonly cellSameBranchId: string;
  /** Timetable cell in another branch. */
  readonly cellOtherBranchId: string;
}

/** Create the fixture. Every call uses fresh rows. */
export async function createTestFixture(prisma: PrismaClient): Promise<TestFixture> {
  await seedReferenceData(prisma);

  const suffix = randomUUID().slice(0, 8);
  const [adminRole, hodRole, teacherRole, studentRole] = await Promise.all([
    prisma.role.findUniqueOrThrow({ where: { name: "admin" } }),
    prisma.role.findUniqueOrThrow({ where: { name: "hod" } }),
    prisma.role.findUniqueOrThrow({ where: { name: "teacher" } }),
    prisma.role.findUniqueOrThrow({ where: { name: "student" } }),
  ]);

  const university = await prisma.university.create({
    data: { code: `UNI-${suffix}`, name: "Test University" },
  });
  const college = await prisma.college.create({
    data: {
      code: `COL-${suffix}`,
      name: "Test College",
      universityId: university.id,
    },
  });
  const branchAlpha = await prisma.branch.create({
    data: { code: `ALPHA-${suffix}`, name: "Alpha", collegeId: college.id },
  });
  const branchBeta = await prisma.branch.create({
    data: { code: `BETA-${suffix}`, name: "Beta", collegeId: college.id },
  });

  const admin = await prisma.user.create({
    data: {
      email: `admin-${suffix}@test.local`,
      name: "Test Admin",
      roleId: adminRole.id,
    },
  });
  const hod = await prisma.user.create({
    data: { email: `hod-${suffix}@test.local`, name: "Test HOD", roleId: hodRole.id },
  });
  const teacher = await prisma.user.create({
    data: {
      email: `teacher-${suffix}@test.local`,
      name: "Test Teacher",
      roleId: teacherRole.id,
    },
  });
  const otherTeacher = await prisma.user.create({
    data: {
      email: `teacher2-${suffix}@test.local`,
      name: "Other Teacher",
      roleId: teacherRole.id,
    },
  });
  const student = await prisma.user.create({
    data: {
      email: `student-${suffix}@test.local`,
      name: "Test Student",
      roleId: studentRole.id,
    },
  });
  const otherStudent = await prisma.user.create({
    data: {
      email: `student2-${suffix}@test.local`,
      name: "Other Student",
      roleId: studentRole.id,
    },
  });

  // The HOD is authorized for the alpha branch only.
  await prisma.hodBranch.create({
    data: { userId: hod.id, branchId: branchAlpha.id },
  });

  const semesterAlpha = await prisma.semester.create({
    data: {
      branchId: branchAlpha.id,
      code: `SEM-A-${suffix}`,
      name: "Semester A",
      academicYear: "2026",
      startsAt: new Date("2026-06-01T00:00:00.000Z"),
      endsAt: new Date("2026-11-30T00:00:00.000Z"),
    },
  });
  const semesterBeta = await prisma.semester.create({
    data: {
      branchId: branchBeta.id,
      code: `SEM-B-${suffix}`,
      name: "Semester B",
      academicYear: "2026",
      startsAt: new Date("2026-06-01T00:00:00.000Z"),
      endsAt: new Date("2026-11-30T00:00:00.000Z"),
    },
  });

  const slots = await prisma.subjectColorSlot.findMany({
    orderBy: { slot: "asc" },
    take: 3,
  });
  const [slot1, slot2, slot3] = slots;
  if (slot1 === undefined || slot2 === undefined || slot3 === undefined) {
    throw new Error("Subject colour slots are missing");
  }

  const subjectAssigned = await prisma.subject.create({
    data: {
      branchId: branchAlpha.id,
      semesterId: semesterAlpha.id,
      code: `A1-${suffix}`,
      name: "Assigned Subject",
      colorSlotId: slot1.id,
    },
  });
  const subjectSameBranch = await prisma.subject.create({
    data: {
      branchId: branchAlpha.id,
      semesterId: semesterAlpha.id,
      code: `A2-${suffix}`,
      name: "Same Branch Subject",
      colorSlotId: slot2.id,
    },
  });
  const subjectOtherBranch = await prisma.subject.create({
    data: {
      branchId: branchBeta.id,
      semesterId: semesterBeta.id,
      code: `B1-${suffix}`,
      name: "Other Branch Subject",
      colorSlotId: slot3.id,
    },
  });

  const sectionAlpha = await prisma.section.create({
    data: {
      branchId: branchAlpha.id,
      semesterId: semesterAlpha.id,
      name: `X1-${suffix}`,
      code: `X1-${suffix}`,
    },
  });
  const sectionBeta = await prisma.section.create({
    data: {
      branchId: branchBeta.id,
      semesterId: semesterBeta.id,
      name: `X2-${suffix}`,
      code: `X2-${suffix}`,
    },
  });

  await prisma.sectionSubject.createMany({
    data: [
      { sectionId: sectionAlpha.id, subjectId: subjectAssigned.id },
      { sectionId: sectionAlpha.id, subjectId: subjectSameBranch.id },
      { sectionId: sectionBeta.id, subjectId: subjectOtherBranch.id },
    ],
  });

  await prisma.teacherApproval.create({
    data: {
      teacherId: teacher.id,
      branchId: branchAlpha.id,
      status: "approved",
      decidedById: hod.id,
      decidedAt: new Date(),
    },
  });
  await prisma.teacherApproval.create({
    data: {
      teacherId: otherTeacher.id,
      branchId: branchBeta.id,
      status: "approved",
      decidedById: admin.id,
      decidedAt: new Date(),
    },
  });

  await prisma.teacherAssignment.create({
    data: {
      teacherId: teacher.id,
      subjectId: subjectAssigned.id,
      sectionId: sectionAlpha.id,
      semesterId: semesterAlpha.id,
    },
  });
  await prisma.teacherAssignment.create({
    data: {
      teacherId: otherTeacher.id,
      subjectId: subjectOtherBranch.id,
      sectionId: sectionBeta.id,
      semesterId: semesterBeta.id,
    },
  });

  await prisma.enrollment.create({
    data: {
      studentId: student.id,
      sectionId: sectionAlpha.id,
      verificationStatus: "verified",
      verifiedById: teacher.id,
      verifiedAt: new Date(),
    },
  });
  await prisma.enrollment.create({
    data: {
      studentId: otherStudent.id,
      sectionId: sectionBeta.id,
      verificationStatus: "verified",
      verifiedById: otherTeacher.id,
      verifiedAt: new Date(),
    },
  });

  const now = Date.now();
  const hour = 3_600_000;

  const noteAssigned = await prisma.note.create({
    data: {
      title: "Assigned note",
      branchId: branchAlpha.id,
      subjectId: subjectAssigned.id,
      sectionId: sectionAlpha.id,
      semesterId: semesterAlpha.id,
      authorId: teacher.id,
    },
  });
  const noteSameBranch = await prisma.note.create({
    data: {
      title: "Same branch note",
      branchId: branchAlpha.id,
      subjectId: subjectSameBranch.id,
      sectionId: sectionAlpha.id,
      semesterId: semesterAlpha.id,
      authorId: teacher.id,
    },
  });
  const noteBranchWide = await prisma.note.create({
    data: {
      title: "Branch wide note",
      branchId: branchAlpha.id,
      authorId: hod.id,
    },
  });
  const noteOtherBranch = await prisma.note.create({
    data: {
      title: "Other branch note",
      branchId: branchBeta.id,
      subjectId: subjectOtherBranch.id,
      sectionId: sectionBeta.id,
      semesterId: semesterBeta.id,
      authorId: otherTeacher.id,
    },
  });

  const eventUpcoming = await prisma.event.create({
    data: {
      title: "Upcoming event",
      branchId: branchAlpha.id,
      subjectId: subjectAssigned.id,
      sectionId: sectionAlpha.id,
      startsAt: new Date(now + 2 * hour),
      endsAt: new Date(now + 3 * hour),
      expiresAt: new Date(now + 4 * hour),
      createdById: hod.id,
    },
  });
  const eventExpired = await prisma.event.create({
    data: {
      title: "Expired event",
      branchId: branchAlpha.id,
      subjectId: subjectAssigned.id,
      sectionId: sectionAlpha.id,
      startsAt: new Date(now - 4 * hour),
      endsAt: new Date(now - 3 * hour),
      expiresAt: new Date(now - 2 * hour),
      createdById: hod.id,
    },
  });
  const eventBranchWide = await prisma.event.create({
    data: {
      title: "Branch wide event",
      branchId: branchAlpha.id,
      startsAt: new Date(now + 2 * hour),
      createdById: hod.id,
    },
  });
  const eventOtherBranch = await prisma.event.create({
    data: {
      title: "Other branch event",
      branchId: branchBeta.id,
      subjectId: subjectOtherBranch.id,
      sectionId: sectionBeta.id,
      startsAt: new Date(now + 2 * hour),
      createdById: otherTeacher.id,
    },
  });

  const cellAssigned = await prisma.timetableEntry.create({
    data: {
      branchId: branchAlpha.id,
      sectionId: sectionAlpha.id,
      subjectId: subjectAssigned.id,
      teacherId: teacher.id,
      semesterId: semesterAlpha.id,
      dayOfWeek: 1,
      startsAt: new Date("2026-06-01T09:00:00.000Z"),
      endsAt: new Date("2026-06-01T10:00:00.000Z"),
      room: "LT-1",
    },
  });
  const cellSameBranch = await prisma.timetableEntry.create({
    data: {
      branchId: branchAlpha.id,
      sectionId: sectionAlpha.id,
      subjectId: subjectSameBranch.id,
      semesterId: semesterAlpha.id,
      dayOfWeek: 2,
      startsAt: new Date("2026-06-01T09:00:00.000Z"),
      endsAt: new Date("2026-06-01T10:00:00.000Z"),
      room: "LT-2",
    },
  });
  const cellOtherBranch = await prisma.timetableEntry.create({
    data: {
      branchId: branchBeta.id,
      sectionId: sectionBeta.id,
      subjectId: subjectOtherBranch.id,
      teacherId: otherTeacher.id,
      semesterId: semesterBeta.id,
      dayOfWeek: 1,
      startsAt: new Date("2026-06-01T09:00:00.000Z"),
      endsAt: new Date("2026-06-01T10:00:00.000Z"),
      room: "LT-3",
    },
  });

  return {
    suffix,
    adminId: admin.id,
    hodId: hod.id,
    teacherId: teacher.id,
    otherTeacherId: otherTeacher.id,
    studentId: student.id,
    otherStudentId: otherStudent.id,
    branchAlphaId: branchAlpha.id,
    branchBetaId: branchBeta.id,
    collegeId: college.id,
    subjectAssignedId: subjectAssigned.id,
    subjectSameBranchId: subjectSameBranch.id,
    subjectOtherBranchId: subjectOtherBranch.id,
    sectionAlphaId: sectionAlpha.id,
    sectionBetaId: sectionBeta.id,
    semesterAlphaId: semesterAlpha.id,
    semesterBetaId: semesterBeta.id,
    noteAssignedId: noteAssigned.id,
    noteSameBranchId: noteSameBranch.id,
    noteBranchWideId: noteBranchWide.id,
    noteOtherBranchId: noteOtherBranch.id,
    eventUpcomingId: eventUpcoming.id,
    eventExpiredId: eventExpired.id,
    eventBranchWideId: eventBranchWide.id,
    eventOtherBranchId: eventOtherBranch.id,
    cellAssignedId: cellAssigned.id,
    cellSameBranchId: cellSameBranch.id,
    cellOtherBranchId: cellOtherBranch.id,
  };
}
