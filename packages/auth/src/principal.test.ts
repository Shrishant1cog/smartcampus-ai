import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isRole, ROLES } from "./principal.js";

describe("roles", () => {
  it("matches the roles defined in AGENTS.md", () => {
    assert.deepEqual([...ROLES], ["admin", "hod", "teacher", "student"]);
  });

  it("narrows known role values", () => {
    assert.equal(isRole("admin"), true);
    assert.equal(isRole("hod"), true);
    assert.equal(isRole("teacher"), true);
    assert.equal(isRole("student"), true);
  });

  it("rejects unknown values", () => {
    assert.equal(isRole("principal"), false);
    assert.equal(isRole(""), false);
    assert.equal(isRole(undefined), false);
  });
});
