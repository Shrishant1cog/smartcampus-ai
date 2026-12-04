import { pathToFileURL } from "node:url";
import type { PrismaClient } from "../generated/prisma/client.js";
import { seedReferenceData } from "./seed.js";

/**
 * Demo data for local development.
 *
 * It creates a small institution with two branches (so branch isolation is
 * observable), one HOD, one teacher, one student, and one user per role.
 * Nothing here is a credential: sign-in is Google OAuth (Phase 2).
 *
 * The seed is idempotent — running it twice does not duplicate anything.
 */
export async function seedDemoData(prisma: PrismaClient): Promise<void> {
  await seedReferenceData(prisma);

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "admin" } });
  const hodRole = await prisma.role.findUniqueOrThrow({ where: { name: "hod" } });
  const teacherRole = await prisma.role.findUniqueOrThrow({ where: { name: "teacher" } });
  const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "student" } });

  const university = await prisma.university.upsert({
    where: { code: "SCU" },
    update: { name: "SmartCampus Demo University" },
    create: { code: "SCU", name: "SmartCampus Demo University" },
  });

  const college = await prisma.college.upsert({
    where: { code: "SOC" },
    update: { name: "School of Computing", universityId: university.id },
    create: { code: "SOC", name: "School of Computing", universityId: university.id },
  });

  const cse = await prisma.branch.upsert({
    where: { code: "CSE" },
    update: { name: "Computer Science", collegeId: college.id },
    create: { code: "CSE", name: "Computer Science", collegeId: college.id },
  });

  const ece = await prisma.branch.upsert({
    where: { code: "ECE" },
    update: { name: "Electronics", collegeId: college.id },
    create: { code: "ECE", name: "Electronics", collegeId: college.id },
  });

  const admin = await prisma.user.upsert({
    where: { email: "admin@smartcampus.local" },
    update: { name: "Platform Admin", roleId: adminRole.id },
    create: {
      email: "admin@smartcampus.local",
      name: "Platform Admin",
      roleId: adminRole.id,
    },
  });

  const hod = await prisma.user.upsert({
    where: { email: "hod@smartcampus.local" },
    update: { name: "CSE Head of Department", roleId: hodRole.id },
    create: {
      email: "hod@smartcampus.local",
      name: "CSE Head of Department",
      roleId: hodRole.id,
    },
  });

  const teacher = await prisma.user.upsert({
    where: { email: "teacher@smartcampus.local" },
    update: { name: "Demo Teacher", roleId: teacherRole.id },
    create: {
      email: "teacher@smartcampus.local",
      name: "Demo Teacher",
      roleId: teacherRole.id,
    },
  });

  const student = await prisma.user.upsert({
    where: { email: "student@smartcampus.local" },
    update: { name: "Demo Student", roleId: studentRole.id },
    create: {
      email: "student@smartcampus.local",
      name: "Demo Student",
      roleId: studentRole.id,
    },
  });

  // The HOD is authorized for the CSE branch only — never for ECE.
  await prisma.hodBranch.upsert({
    where: { userId_branchId: { userId: hod.id, branchId: cse.id } },
    update: {},
    create: { userId: hod.id, branchId: cse.id },
  });

  const semester = await prisma.semester.upsert({
    where: { branchId_code: { branchId: cse.id, code: "2026-S1" } },
    update: { name: "Semester 1", academicYear: "2026", isActive: true },
    create: {
      branchId: cse.id,
      code: "2026-S1",
      name: "Semester 1",
      academicYear: "2026",
      startsAt: new Date("2026-06-01T00:00:00.000Z"),
      endsAt: new Date("2026-11-30T00:00:00.000Z"),
      isActive: true,
    },
  });

  const colorSlots = await prisma.subjectColorSlot.findMany({
    orderBy: { slot: "asc" },
    take: 2,
  });
  const [firstSlot, secondSlot] = colorSlots;
  if (firstSlot === undefined || secondSlot === undefined) {
    throw new Error("Subject colour slots are missing — run the reference seed first");
  }

  const programming = await prisma.subject.upsert({
    where: { branchId_code: { branchId: cse.id, code: "CS101" } },
    update: { name: "Programming Fundamentals", colorSlotId: firstSlot.id },
    create: {
      branchId: cse.id,
      semesterId: semester.id,
      code: "CS101",
      name: "Programming Fundamentals",
      colorSlotId: firstSlot.id,
    },
  });

  const dataStructures = await prisma.subject.upsert({
    where: { branchId_code: { branchId: cse.id, code: "CS102" } },
    update: { name: "Data Structures", colorSlotId: secondSlot.id },
    create: {
      branchId: cse.id,
      semesterId: semester.id,
      code: "CS102",
      name: "Data Structures",
      colorSlotId: secondSlot.id,
    },
  });

  const section = await prisma.section.upsert({
    where: { semesterId_name: { semesterId: semester.id, name: "A" } },
    update: { code: "CSE-1A", capacity: 60 },
    create: {
      branchId: cse.id,
      semesterId: semester.id,
      name: "A",
      code: "CSE-1A",
      capacity: 60,
    },
  });

  for (const subject of [programming, dataStructures]) {
    await prisma.sectionSubject.upsert({
      where: { sectionId_subjectId: { sectionId: section.id, subjectId: subject.id } },
      update: {},
      create: { sectionId: section.id, subjectId: subject.id },
    });
  }

  await prisma.teacherApproval.upsert({
    where: { teacherId_branchId: { teacherId: teacher.id, branchId: cse.id } },
    update: { status: "approved", decidedById: hod.id },
    create: {
      teacherId: teacher.id,
      branchId: cse.id,
      status: "approved",
      decidedById: hod.id,
      decidedAt: new Date(),
    },
  });

  await prisma.teacherAssignment.upsert({
    where: {
      teacherId_subjectId_sectionId: {
        teacherId: teacher.id,
        subjectId: programming.id,
        sectionId: section.id,
      },
    },
    update: { semesterId: semester.id },
    create: {
      teacherId: teacher.id,
      subjectId: programming.id,
      sectionId: section.id,
      semesterId: semester.id,
    },
  });

  await prisma.enrollment.upsert({
    where: { studentId_sectionId: { studentId: student.id, sectionId: section.id } },
    update: { status: "active", verificationStatus: "verified", verifiedById: teacher.id },
    create: {
      studentId: student.id,
      sectionId: section.id,
      status: "active",
      verificationStatus: "verified",
      verifiedById: teacher.id,
      verifiedAt: new Date(),
    },
  });

  const timetableExists = await prisma.timetableEntry.count({
    where: { sectionId: section.id, subjectId: programming.id },
  });
  if (timetableExists === 0) {
    await prisma.timetableEntry.create({
      data: {
        branchId: cse.id,
        sectionId: section.id,
        subjectId: programming.id,
        teacherId: teacher.id,
        semesterId: semester.id,
        dayOfWeek: 1,
        startsAt: new Date("2026-06-01T09:00:00.000Z"),
        endsAt: new Date("2026-06-01T10:00:00.000Z"),
        room: "LT-3",
      },
    });
  }

  const noteExists = await prisma.note.count({
    where: { branchId: cse.id, title: "Week 1 — Introduction to Programming" },
  });
  if (noteExists === 0) {
    await prisma.note.create({
      data: {
        title: "Week 1 — Introduction to Programming",
        description: "Slides and the first exercise set.",
        branchId: cse.id,
        subjectId: programming.id,
        sectionId: section.id,
        semesterId: semester.id,
        authorId: teacher.id,
      },
    });
  }

  const otherBranchNoteExists = await prisma.note.count({
    where: { branchId: ece.id, title: "ECE branch note" },
  });
  if (otherBranchNoteExists === 0) {
    await prisma.note.create({
      data: {
        title: "ECE branch note",
        description: "Visible only to the ECE branch.",
        branchId: ece.id,
        authorId: admin.id,
      },
    });
  }

  const eventExists = await prisma.event.count({
    where: { branchId: cse.id, title: "Mid-semester examination" },
  });
  if (eventExists === 0) {
    await prisma.event.create({
      data: {
        title: "Mid-semester examination",
        type: "exam",
        branchId: cse.id,
        subjectId: programming.id,
        sectionId: section.id,
        startsAt: new Date("2026-10-01T09:00:00.000Z"),
        endsAt: new Date("2026-10-01T12:00:00.000Z"),
        expiresAt: new Date("2026-10-02T00:00:00.000Z"),
        createdById: hod.id,
      },
    });
  }
}

async function main(): Promise<void> {
  const { loadDatabaseEnv } = await import("./env.js");
  loadDatabaseEnv();
  const { createDatabaseClientFromEnv } = await import("./client.js");
  const prisma = createDatabaseClientFromEnv();
  try {
    await seedDemoData(prisma);
    process.stdout.write("Seeded demo institution and users.\n");
  } finally {
    await prisma.$disconnect();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  await main();
}
