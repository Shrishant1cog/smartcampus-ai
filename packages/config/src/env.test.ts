import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError, isSecretName, loadEnv, redactEnv } from "./env.js";

describe("loadEnv", () => {
  it("applies defaults when nothing is set", () => {
    const env = loadEnv({});
    assert.equal(env.NODE_ENV, "development");
    assert.equal(env.API_PORT, 4000);
    assert.equal(env.LOG_LEVEL, "info");
  });

  it("coerces numeric values from strings", () => {
    const env = loadEnv({ API_PORT: "8080", MAX_UPLOAD_BYTES: "1024" });
    assert.equal(env.API_PORT, 8080);
    assert.equal(env.MAX_UPLOAD_BYTES, 1024);
  });

  it("rejects invalid values", () => {
    assert.throws(() => loadEnv({ API_PORT: "not-a-port" }), ConfigError);
    assert.throws(() => loadEnv({ NODE_ENV: "staging" }), ConfigError);
  });

  it("fails fast when a required production secret is missing", () => {
    assert.throws(
      () => loadEnv({ NODE_ENV: "production" }),
      (error: unknown) => error instanceof ConfigError && error.missing.includes("DATABASE_URL"),
    );
  });

  it("accepts a complete production environment", () => {
    const env = loadEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgres://user:pass@localhost:5432/smartcampus",
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
      AI_API_KEY: "api-key",
    });
    assert.equal(env.NODE_ENV, "production");
  });
});

describe("redactEnv", () => {
  it("masks secret-looking values", () => {
    const redacted = redactEnv({
      GOOGLE_CLIENT_SECRET: "super-secret-value",
      AI_API_KEY: "another-secret",
      WHATSAPP_TOKEN: "token-value",
      API_PORT: "4000",
    });

    assert.equal(redacted.GOOGLE_CLIENT_SECRET, "[redacted]");
    assert.equal(redacted.AI_API_KEY, "[redacted]");
    assert.equal(redacted.WHATSAPP_TOKEN, "[redacted]");
    assert.equal(redacted.API_PORT, "4000");
  });

  it("recognises secret-like names", () => {
    assert.equal(isSecretName("DATABASE_URL"), false);
    assert.equal(isSecretName("GOOGLE_CLIENT_SECRET"), true);
    assert.equal(isSecretName("AI_API_KEY"), true);
  });
});
