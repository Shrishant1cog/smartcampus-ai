import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { ValidationError } from "./errors.js";
import { paginationQuerySchema, toPageRequest } from "./pagination.js";
import { toValidationIssues } from "./validation.js";

const LIMITS = { defaultPageSize: 20, maxPageSize: 100 };

describe("pagination", () => {
  it("applies the configured defaults", () => {
    const parsed = paginationQuerySchema(LIMITS).parse({});
    assert.deepEqual(parsed, { page: 1, pageSize: 20 });
  });

  it("coerces the query strings", () => {
    const parsed = paginationQuerySchema(LIMITS).parse({ page: "3", pageSize: "25" });
    assert.deepEqual(parsed, { page: 3, pageSize: 25 });
  });

  it("rejects a page number below one", () => {
    const result = paginationQuerySchema(LIMITS).safeParse({ page: "0" });
    assert.equal(result.success, false);
  });

  it("rejects a page size above the maximum", () => {
    const result = paginationQuerySchema(LIMITS).safeParse({ pageSize: "101" });
    assert.equal(result.success, false);
  });

  it("turns the values into a page request", () => {
    const request = toPageRequest({ page: 3, pageSize: 25 }, LIMITS);
    assert.deepEqual(request, { page: 3, pageSize: 25, offset: 50, limit: 25 });
  });

  it("falls back to the defaults", () => {
    const request = toPageRequest({}, LIMITS);
    assert.deepEqual(request, { page: 1, pageSize: 20, offset: 0, limit: 20 });
  });

  it("rejects an out-of-range page request", () => {
    assert.throws(() => toPageRequest({ page: 0 }, LIMITS), ValidationError);
    assert.throws(() => toPageRequest({ pageSize: 500 }, LIMITS), ValidationError);
  });
});

describe("validation issues", () => {
  it("reports the path of every problem", () => {
    const result = z.object({ email: z.string().email(), age: z.number().min(0) }).safeParse({
      email: "not-an-email",
      age: -1,
    });

    assert.equal(result.success, false);
    if (result.success) {
      return;
    }

    const issues = toValidationIssues(result.error);
    assert.equal(issues.length, 2);
    assert.deepEqual(issues.map((issue) => issue.path).sort(), ["age", "email"]);
  });

  it("does not repeat the offending value", () => {
    const result = z
      .object({ code: z.string().regex(/^[A-Z]{3}$/) })
      .safeParse({ code: "secret-value" });
    assert.equal(result.success, false);
    if (result.success) {
      return;
    }

    const serialised = JSON.stringify(toValidationIssues(result.error));
    assert.equal(serialised.includes("secret-value"), false);
  });
});
