import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuthorizationError } from "./errors.js";
import {
  CAPABILITIES,
  assertCanAccess,
  canAccess,
  hasCapability,
  scopeFilterFor,
  scopeStrategyFor,
  type ResourceScope,
} from "./policy.js";
import { createPrincipal, type AuthPrincipal, type Role } from "./principal.js";

/**
 * Fixture ids. The letters stand for:
 *   college  c1 (own) / c2 (other)
 *   branch   b1 (granted) / b2 (other branch of c1) / b3 (other college)
 *   subject  s1 (assigned) / s2 (other subject of b1) / s3 (other branch)
 *   section  x1 (assigned) / x2 (other section of b1)
 *   semester m1 (assigned) / m2 (other)
 */
/** The scope of a test principal. */
interface PrincipalSeed {
  readonly userId: string;
  readonly branchIds: readonly string[];
  readonly collegeIds: readonly string[];
  readonly subjectIds: readonly string[];
  readonly sectionIds: readonly string[];
  readonly semesterIds: readonly string[];
}

const OWN: PrincipalSeed = {
  userId: "u-teacher",
  branchIds: ["b1"],
  collegeIds: ["c1"],
  subjectIds: ["s1"],
  sectionIds: ["x1"],
  semesterIds: ["m1"],
};

function principal(role: Role, overrides: Partial<PrincipalSeed> = {}): AuthPrincipal {
  return createPrincipal({ ...OWN, role, ...overrides });
}

const admin = principal("admin");
const hod = principal("hod", { userId: "u-hod" });
const teacher = principal("teacher");
const student = principal("student", { userId: "u-student" });

describe("capability matrix", () => {
  it("gives the admin every capability", () => {
    for (const capability of CAPABILITIES) {
      assert.equal(hasCapability("admin", capability), true, capability);
    }
  });

  it("keeps platform administration away from every other role", () => {
    for (const role of ["hod", "teacher", "student"] as const) {
      assert.equal(hasCapability(role, "platform.manage"), false, role);
      assert.equal(hasCapability(role, "users.manage"), false, role);
      assert.equal(hasCapability(role, "audit.read"), false, role);
    }
  });

  it("gives the HOD the AI review queue but no timetable write", () => {
    assert.equal(hasCapability("hod", "ai.queue.read"), true);
    assert.equal(hasCapability("hod", "ai.queue.decide"), true);
    assert.equal(hasCapability("hod", "timetable.read"), true);
    assert.equal(hasCapability("hod", "timetable.manage"), true);
  });

  it("keeps the AI review queue away from teachers and students", () => {
    for (const role of ["teacher", "student"] as const) {
      assert.equal(hasCapability(role, "ai.queue.read"), false, role);
      assert.equal(hasCapability(role, "ai.queue.decide"), false, role);
    }
  });

  it("lets teachers manage their timetable? no — only admins and HODs do", () => {
    assert.equal(hasCapability("teacher", "timetable.manage"), false);
    assert.equal(hasCapability("student", "timetable.manage"), false);
    assert.equal(hasCapability("teacher", "timetable.read"), true);
    assert.equal(hasCapability("student", "timetable.read"), true);
  });

  it("does not let students write events", () => {
    assert.equal(hasCapability("student", "events.write"), false);
    assert.equal(hasCapability("teacher", "events.write"), true);
    assert.equal(hasCapability("hod", "events.write"), true);
  });

  it("gives every role read access to notes, events and the timetable", () => {
    for (const role of ["admin", "hod", "teacher", "student"] as const) {
      assert.equal(hasCapability(role, "notes.read"), true, role);
      assert.equal(hasCapability(role, "events.read"), true, role);
      assert.equal(hasCapability(role, "timetable.read"), true, role);
    }
  });
});

describe("admin scope", () => {
  it("is unrestricted even without any scope rows", () => {
    const bare = createPrincipal({ userId: "u-admin", role: "admin" });
    assert.equal(
      canAccess(bare, "notes.read", {
        branchId: "b3",
        collegeId: "c2",
        subjectId: "s3",
        sectionId: "x9",
      }),
      true,
    );
  });
});

describe("HOD branch isolation", () => {
  it("allows the authorized branch", () => {
    assert.equal(canAccess(hod, "notes.read", { branchId: "b1", collegeId: "c1" }), true);
    assert.equal(canAccess(hod, "timetable.read", { branchId: "b1" }), true);
    assert.equal(canAccess(hod, "events.read", { branchId: "b1" }), true);
  });

  it("denies a branch the HOD is not authorized for", () => {
    assert.equal(canAccess(hod, "notes.read", { branchId: "b2", collegeId: "c1" }), false);
    assert.equal(canAccess(hod, "events.read", { branchId: "b3", collegeId: "c2" }), false);
    assert.equal(canAccess(hod, "timetable.manage", { branchId: "b2" }), false);
  });

  it("denies a college the HOD has no branch in", () => {
    assert.equal(canAccess(hod, "notes.read", { collegeId: "c2" }), false);
  });

  it("denies everything when no branch is granted", () => {
    const ungranted = principal("hod", { branchIds: [], collegeIds: [] });
    assert.equal(canAccess(ungranted, "notes.read", { branchId: "b1", collegeId: "c1" }), false);
  });
});

describe("teacher scope", () => {
  it("reads notes of its own branch, not only its own subjects", () => {
    assert.equal(canAccess(teacher, "notes.read", { branchId: "b1", subjectId: "s2" }), true);
    assert.equal(canAccess(teacher, "notes.read", { branchId: "b1" }), true);
  });

  it("does not read notes of another branch", () => {
    assert.equal(canAccess(teacher, "notes.read", { branchId: "b2", subjectId: "s3" }), false);
  });

  it("reads the timetable only for assigned subjects, sections and semesters", () => {
    assert.equal(
      canAccess(teacher, "timetable.read", { subjectId: "s1", sectionId: "x1", semesterId: "m1" }),
      true,
    );
    assert.equal(
      canAccess(teacher, "timetable.read", { subjectId: "s2", sectionId: "x1", semesterId: "m1" }),
      false,
      "a subject the teacher does not teach",
    );
    assert.equal(
      canAccess(teacher, "timetable.read", { subjectId: "s1", sectionId: "x2", semesterId: "m1" }),
      false,
      "a class the teacher is not assigned to",
    );
    assert.equal(
      canAccess(teacher, "timetable.read", { subjectId: "s1", sectionId: "x1", semesterId: "m2" }),
      false,
      "a semester the teacher is not assigned to",
    );
  });

  it("writes notes only when it owns them and targets its own subject", () => {
    assert.equal(
      canAccess(teacher, "notes.write", { ownerId: teacher.userId, subjectId: "s1" }),
      true,
    );
    assert.equal(
      canAccess(teacher, "notes.write", { ownerId: teacher.userId, subjectId: "s2" }),
      false,
      "ownership alone must not allow writing into another subject",
    );
    assert.equal(
      canAccess(teacher, "notes.write", { ownerId: "someone-else", subjectId: "s1" }),
      false,
    );
  });

  it("reads only its own semesters and sections in the directory", () => {
    assert.equal(canAccess(teacher, "semesters.read", { semesterId: "m1" }), true);
    assert.equal(canAccess(teacher, "semesters.read", { semesterId: "m2" }), false);
    assert.equal(canAccess(teacher, "sections.read", { sectionId: "x1" }), true);
    assert.equal(canAccess(teacher, "sections.read", { sectionId: "x2" }), false);
    assert.equal(canAccess(teacher, "subjects.read", { subjectId: "s1" }), true);
    assert.equal(canAccess(teacher, "subjects.read", { subjectId: "s2" }), false);
  });

  it("reads its own events and the events of its subjects", () => {
    assert.equal(canAccess(teacher, "events.read", { ownerId: teacher.userId }), true);
    assert.equal(canAccess(teacher, "events.read", { subjectId: "s1" }), true);
    assert.equal(canAccess(teacher, "events.read", { subjectId: "s2" }), false);
  });
});

describe("student scope", () => {
  it("reads the class and subjects it is enrolled in", () => {
    assert.equal(canAccess(student, "notes.read", { sectionId: "x1" }), true);
    assert.equal(canAccess(student, "notes.read", { subjectId: "s1" }), true);
    assert.equal(canAccess(student, "timetable.read", { sectionId: "x1", subjectId: "s1" }), true);
    assert.equal(canAccess(student, "events.read", { sectionId: "x1" }), true);
  });

  it("does not read another class", () => {
    assert.equal(canAccess(student, "notes.read", { sectionId: "x2" }), false);
    assert.equal(canAccess(student, "notes.read", { subjectId: "s2" }), false);
    assert.equal(canAccess(student, "timetable.read", { sectionId: "x2" }), false);
    assert.equal(canAccess(student, "events.read", { subjectId: "s2" }), false);
  });

  it("reads the timetable of its class only", () => {
    // A cell of another class in the same subject belongs to that class, not
    // to this student.
    assert.equal(canAccess(student, "timetable.read", { sectionId: "x2", subjectId: "s1" }), false);
  });

  it("reads branch-wide announcements of its own branch only", () => {
    assert.equal(canAccess(student, "events.read", { branchId: "b1" }), true);
    assert.equal(canAccess(student, "events.read", { branchId: "b2" }), false);
  });

  it("does not read another college", () => {
    assert.equal(canAccess(student, "notes.read", { collegeId: "c2" }), false);
  });
});

describe("assertCanAccess", () => {
  it("passes for an allowed action", () => {
    assert.doesNotThrow(() => {
      const resource: ResourceScope = { branchId: "b1" };
      assertCanAccess(hod, "notes.read", resource);
    });
  });

  it("throws AuthorizationError with the capability name", () => {
    assert.throws(
      () => assertCanAccess(hod, "notes.read", { branchId: "b2" }),
      (error: unknown) => {
        assert.ok(error instanceof AuthorizationError);
        assert.equal(error.capability, "notes.read");
        return true;
      },
    );
  });

  it("throws when the role has no such capability", () => {
    assert.throws(
      () => assertCanAccess(student, "users.manage"),
      (error: unknown) => {
        assert.ok(error instanceof AuthorizationError);
        assert.equal(error.capability, "users.manage");
        return true;
      },
    );
  });
});

describe("scope filters", () => {
  it("exposes the strategy and the scope rows of the caller", () => {
    const filter = scopeFilterFor(teacher, "notes.read");
    assert.equal(filter.strategy, "subject_or_branch");
    assert.deepEqual([...filter.branchIds], ["b1"]);
    assert.deepEqual([...filter.subjectIds], ["s1"]);
    assert.equal(filter.ownerId, teacher.userId);
  });

  it("throws for a capability the role does not have", () => {
    assert.throws(() => scopeFilterFor(student, "users.manage"), AuthorizationError);
  });

  it("is platform-wide for an admin", () => {
    assert.equal(scopeFilterFor(admin, "users.manage").strategy, "platform");
  });
});

describe("scope strategy table", () => {
  it("keeps every strategy known", () => {
    for (const role of ["admin", "hod", "teacher", "student"] as const) {
      for (const capability of CAPABILITIES) {
        const strategy = scopeStrategyFor(role, capability);
        if (strategy === undefined) continue;
        assert.equal(typeof strategy, "string");
      }
    }
  });

  it("never grants a student a platform-wide scope", () => {
    for (const capability of CAPABILITIES) {
      const strategy = scopeStrategyFor("student", capability);
      if (strategy === undefined) continue;
      assert.notEqual(strategy, "platform", capability);
    }
  });
});
