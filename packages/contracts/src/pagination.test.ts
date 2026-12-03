import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { paginated } from "./pagination.js";

describe("paginated", () => {
  it("reports the page metadata", () => {
    const page = paginated([1, 2, 3], { page: 1, pageSize: 3, totalItems: 9 });

    assert.deepEqual(page.items, [1, 2, 3]);
    assert.equal(page.meta.page, 1);
    assert.equal(page.meta.pageSize, 3);
    assert.equal(page.meta.totalItems, 9);
    assert.equal(page.meta.totalPages, 3);
    assert.equal(page.meta.hasNext, true);
    assert.equal(page.meta.hasPrevious, false);
  });

  it("marks the last page", () => {
    const page = paginated([7, 8, 9], { page: 3, pageSize: 3, totalItems: 9 });

    assert.equal(page.meta.hasNext, false);
    assert.equal(page.meta.hasPrevious, true);
  });

  it("works without a total", () => {
    const page = paginated([1], { page: 1, pageSize: 20 });

    assert.equal(page.meta.totalItems, undefined);
    assert.equal(page.meta.totalPages, undefined);
    assert.equal(page.meta.hasNext, false);
    assert.equal(page.meta.hasPrevious, false);
  });
});
