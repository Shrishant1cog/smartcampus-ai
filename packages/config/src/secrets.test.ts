import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError } from "./env.js";
import { loadAuthSecrets } from "./secrets.js";

describe("loadAuthSecrets", () => {
  it("provides a development fallback OTP_HMAC_SECRET outside production", () => {
    const secrets = loadAuthSecrets({ NODE_ENV: "development" });
    assert.ok(secrets.otpHmacSecret.length >= 32);
  });

  it("rejects missing or short OTP_HMAC_SECRET in production", () => {
    assert.throws(
      () => loadAuthSecrets({ NODE_ENV: "production" }),
      (error: unknown) => error instanceof ConfigError && error.missing.includes("OTP_HMAC_SECRET"),
    );

    assert.throws(
      () => loadAuthSecrets({ NODE_ENV: "production", OTP_HMAC_SECRET: "too-short" }),
      (error: unknown) => error instanceof ConfigError && error.missing.includes("OTP_HMAC_SECRET"),
    );
  });

  it("accepts a strong OTP_HMAC_SECRET in production", () => {
    const secret = "a".repeat(32);
    const secrets = loadAuthSecrets({
      NODE_ENV: "production",
      OTP_HMAC_SECRET: secret,
      GOOGLE_CLIENT_ID: "cid",
      GOOGLE_CLIENT_SECRET: "csec",
    });

    assert.equal(secrets.otpHmacSecret, secret);
    assert.equal(secrets.googleClientId, "cid");
    assert.equal(secrets.googleClientSecret, "csec");
  });
});
