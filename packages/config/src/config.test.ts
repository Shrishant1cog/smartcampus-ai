import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildConfig, loadConfig } from "./config.js";
import { ConfigError, loadEnv } from "./env.js";

describe("buildConfig", () => {
  it("groups the settings by concern", () => {
    const config = buildConfig(loadEnv({}));

    assert.equal(config.api.port, 4000);
    assert.equal(config.api.requestIdHeader, "x-request-id");
    assert.equal(config.storage.driver, "local");
    assert.equal(config.storage.temporaryTtlHours, 24);
    assert.equal(config.pagination.defaultPageSize, 20);
    assert.equal(config.pagination.maxPageSize, 100);
    assert.equal(config.ai.baseUrl, "http://127.0.0.1:8000");
  });

  it("keeps the S3 settings out of the secret shape", () => {
    const config = buildConfig(
      loadEnv({
        STORAGE_DRIVER: "s3",
        STORAGE_S3_BUCKET: "smartcampus-files",
        STORAGE_S3_ENDPOINT: "http://localhost:9000",
      }),
    );

    assert.equal(config.storage.driver, "s3");
    assert.equal(config.storage.s3.bucket, "smartcampus-files");
    assert.equal(config.storage.s3.endpoint, "http://localhost:9000");
    assert.equal(JSON.stringify(config).includes("SECRET"), false);
  });

  it("contains no secret", () => {
    const config = buildConfig(
      loadEnv({
        GOOGLE_CLIENT_SECRET: "super-secret-value",
        AI_API_KEY: "another-secret",
        OTP_HMAC_SECRET: "otp-secret-value-at-least-32-chars",
      }),
    );

    const serialised = JSON.stringify(config);
    assert.equal(serialised.includes("super-secret-value"), false);
    assert.equal(serialised.includes("another-secret"), false);
    assert.equal(serialised.includes("otp-secret-value"), false);
    assert.equal(config.auth.sessionCookieName, "smartcampus_session");
    assert.equal(config.auth.otpMaxAttempts, 5);
  });
});

describe("loadConfig", () => {
  it("fails fast when the environment is invalid", () => {
    assert.throws(() => loadConfig({ API_PORT: "not-a-port" }), ConfigError);
  });

  it("fails fast when a production secret is missing", () => {
    assert.throws(
      () => loadConfig({ NODE_ENV: "production" }),
      (error: unknown) => error instanceof ConfigError && error.missing.includes("DATABASE_URL"),
    );
  });

  it("reads the pagination limits from the environment", () => {
    const config = loadConfig({
      PAGINATION_DEFAULT_PAGE_SIZE: "10",
      PAGINATION_MAX_PAGE_SIZE: "50",
    });

    assert.equal(config.pagination.defaultPageSize, 10);
    assert.equal(config.pagination.maxPageSize, 50);
  });

  it("reads the storage driver from the environment", () => {
    assert.equal(loadConfig({ STORAGE_DRIVER: "s3" }).storage.driver, "s3");
    assert.throws(() => loadConfig({ STORAGE_DRIVER: "ftp" }), ConfigError);
  });
});
