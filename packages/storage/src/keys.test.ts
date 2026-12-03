import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStorageKeyError } from "./errors.js";
import { assertSafeKey, isSafeKey } from "./keys.js";

describe("storage keys", () => {
  it("accepts a normal key", () => {
    assert.equal(assertSafeKey("uploads/2026/12/notes.pdf"), "uploads/2026/12/notes.pdf");
  });

  it("rejects an empty key", () => {
    assert.throws(() => assertSafeKey(""), InvalidStorageKeyError);
    assert.throws(() => assertSafeKey("   "), InvalidStorageKeyError);
  });

  it("rejects a path that escapes its zone", () => {
    for (const key of ["../secret", "a/../../secret", "..", "a/.."]) {
      assert.throws(
        () => assertSafeKey(key),
        InvalidStorageKeyError,
        `expected "${key}" to be rejected`,
      );
      assert.equal(isSafeKey(key), false);
    }
  });

  it("rejects an absolute path", () => {
    assert.throws(() => assertSafeKey("/etc/passwd"), InvalidStorageKeyError);
    assert.throws(() => assertSafeKey("C:\\Windows\\system32"), InvalidStorageKeyError);
  });

  it("rejects a backslash separator", () => {
    assert.throws(() => assertSafeKey("a\\b"), InvalidStorageKeyError);
  });

  it("rejects control characters", () => {
    assert.throws(() => assertSafeKey("a\u0000b"), InvalidStorageKeyError);
    assert.throws(() => assertSafeKey("a\nb"), InvalidStorageKeyError);
  });

  it("rejects a reserved device name", () => {
    assert.throws(() => assertSafeKey("CON"), InvalidStorageKeyError);
    assert.throws(() => assertSafeKey("folder/nul"), InvalidStorageKeyError);
  });

  it("rejects an over-long key", () => {
    assert.throws(() => assertSafeKey("a".repeat(513)), InvalidStorageKeyError);
  });

  it("rejects an empty segment", () => {
    assert.throws(() => assertSafeKey("a//b"), InvalidStorageKeyError);
    assert.throws(() => assertSafeKey("a/"), InvalidStorageKeyError);
  });

  it("reports safe keys", () => {
    assert.equal(isSafeKey("notes/file.pdf"), true);
    assert.equal(isSafeKey("../escape"), false);
  });
});
