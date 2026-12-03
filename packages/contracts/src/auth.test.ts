import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACCOUNT_STATUSES,
  AUTH_SURFACES,
  OTP_CHANNELS,
  USER_ROLES,
  VERIFICATION_STATUSES,
} from "./auth.js";

describe("auth contracts", () => {
  it("defines the expected account statuses and verification statuses", () => {
    assert.deepEqual(ACCOUNT_STATUSES, ["active", "suspended", "deactivated"]);
    assert.deepEqual(VERIFICATION_STATUSES, ["pending", "verified", "rejected"]);
  });

  it("defines supported OTP channels, auth surfaces, and roles", () => {
    assert.deepEqual(OTP_CHANNELS, ["whatsapp", "sms"]);
    assert.deepEqual(AUTH_SURFACES, ["web", "mobile"]);
    assert.deepEqual(USER_ROLES, ["admin", "hod", "teacher", "student"]);
  });
});
