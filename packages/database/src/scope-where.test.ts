import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ScopeFilter } from "@smartcampus/auth";
import { scopeWhere } from "./scope-where.js";

/**
 * The scope filter is the translation from "what the caller may reach" into
 * a database query. These tests pin the shape of that translation.
 */
const teacherFilter: ScopeFilter = {
  strategy: "assigned",
  branchIds: ["b1"],
  collegeIds: ["c1"],
  subjectIds: ["s1"],
  sectionIds: ["x1"],
  semesterIds: ["m1"],
  ownerId: "u1",
};

const studentFilter: ScopeFilter = {
  strategy: "enrolled",
  branchIds: ["b1"],
  collegeIds: ["c1"],
  subjectIds: ["s1", "s2"],
  sectionIds: ["x1"],
  semesterIds: ["m1"],
  ownerId: "u2",
};

describe("scopeWhere", () => {
  it("produces no restriction for a platform-wide scope", () => {
    const where = scopeWhere({ ...teacherFilter, strategy: "platform" }, {});
    assert.deepEqual(where, {});
  });

  it("filters by branch", () => {
    const where = scopeWhere({ ...teacherFilter, strategy: "branch" }, { branch: "branchId" });
    assert.deepEqual(where, { branchId: { in: ["b1"] } });
  });

  it("filters by the assigned subject, section and semester", () => {
    const where = scopeWhere(teacherFilter, {
      subject: "subjectId",
      section: "sectionId",
      semester: "semesterId",
    });
    assert.deepEqual(where, {
      AND: [
        { subjectId: { in: ["s1"] } },
        { sectionId: { in: ["x1"] } },
        { semesterId: { in: ["m1"] } },
      ],
    });
  });

  it("lets an enrolled caller match a section, a subject, or a branch-wide row", () => {
    const where = scopeWhere(studentFilter, {
      branch: "branchId",
      subject: "subjectId",
      section: "sectionId",
      nullable: ["subject", "section"],
    });
    assert.deepEqual(where, {
      OR: [
        { sectionId: { in: ["x1"] } },
        { subjectId: { in: ["s1", "s2"] } },
        {
          AND: [{ subjectId: null }, { sectionId: null }, { branchId: { in: ["b1"] } }],
        },
      ],
    });
  });

  it("drops the branch-wide row when the table cannot hold one", () => {
    // A timetable cell always has a subject and a class, so there is no
    // branch-wide cell — and the branch must not widen the result.
    const where = scopeWhere(studentFilter, {
      branch: "branchId",
      subject: "subjectId",
      section: "sectionId",
    });
    assert.deepEqual(where, {
      OR: [{ sectionId: { in: ["x1"] } }, { subjectId: { in: ["s1", "s2"] } }],
    });
  });

  it("requires the owner and the target for an owner-scoped write", () => {
    const where = scopeWhere(
      { ...teacherFilter, strategy: "owner_and_subject" },
      { owner: "authorId", subject: "subjectId", section: "sectionId" },
    );
    assert.deepEqual(where, {
      AND: [
        { authorId: "u1" },
        { OR: [{ subjectId: { in: ["s1"] } }, { sectionId: { in: ["x1"] } }] },
      ],
    });
  });

  it("matches nothing when the table has no column for the scope", () => {
    const where = scopeWhere({ ...teacherFilter, strategy: "branch" }, {});
    assert.deepEqual(where, { id: { in: [] } });
  });

  it("adds the college isolation when the table has a college column", () => {
    const where = scopeWhere(
      { ...teacherFilter, strategy: "branch" },
      {
        branch: "branchId",
        college: "collegeId",
      },
    );
    assert.deepEqual(where, {
      AND: [{ collegeId: { in: ["c1"] } }, { branchId: { in: ["b1"] } }],
    });
  });

  it("fails closed when a non-admin caller has no collegeIds", () => {
    const where = scopeWhere(
      { ...teacherFilter, collegeIds: [], strategy: "branch" },
      {
        branch: "branchId",
        college: "collegeId",
      },
    );
    assert.deepEqual(where, {
      AND: [{ collegeId: { in: [] } }, { branchId: { in: ["b1"] } }],
    });
  });
});
