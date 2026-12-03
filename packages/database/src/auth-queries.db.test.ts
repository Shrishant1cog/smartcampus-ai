import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  consumeOAuthTransaction,
  createOAuthTransaction,
  createSessionRecord,
  createWhatsAppVerification,
  DuplicateWhatsAppAccountError,
  findActiveSessionByToken,
  findVerifiedWhatsAppAccountByPhone,
  hashOtp,
  normalizePhoneE164,
  OtpRateLimitedError,
  OtpVerificationError,
  revokeAllUserSessions,
  revokeSessionById,
  unlinkWhatsAppAccount,
  verifyAndLinkWhatsAppAccount,
} from "./auth-queries.js";
import { createDatabaseClient } from "./client.js";
import { createTestFixture, type TestFixture } from "./testing/fixtures.js";
import type { PrismaClient } from "../generated/prisma/client.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

const TEST_HMAC_SECRET = "test-otp-hmac-secret-at-least-32-characters";

describeWithDatabase("auth-queries (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  it("creates hashed sessions, rejects plaintext storage, and revokes immediately", async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const created = await createSessionRecord(prisma, {
      userId: fixture.studentId,
      surface: "web",
      expiresAt,
      ipAddress: "127.0.0.1",
    });

    assert.notEqual(created.session.tokenHash, created.token);
    const active = await findActiveSessionByToken(prisma, created.token);
    assert.equal(active?.id, created.session.id);

    const revoked = await revokeSessionById(prisma, created.session.id, "logout");
    assert.equal(revoked, true);
    assert.equal(await findActiveSessionByToken(prisma, created.token), null);

    const second = await createSessionRecord(prisma, {
      userId: fixture.studentId,
      surface: "mobile",
      expiresAt,
    });
    const count = await revokeAllUserSessions(prisma, fixture.studentId);
    assert.ok(count >= 1);
    assert.equal(await findActiveSessionByToken(prisma, second.token), null);
  });

  it("consumes OAuth transactions atomically and rejects replays", async () => {
    const state = `state-${fixture.suffix}`;
    await createOAuthTransaction(prisma, {
      state,
      nonce: "nonce-123",
      codeVerifier: "verifier-123",
      surface: "web",
      expiresAt: new Date(Date.now() + 60_000),
    });

    const first = await consumeOAuthTransaction(prisma, state);
    assert.equal(first?.state, state);

    const replay = await consumeOAuthTransaction(prisma, state);
    assert.equal(replay, null);
  });

  it("hashes OTP with HMAC-SHA-256, enforces single-use atomic consumption, duplicate protection, and audited relinking", async () => {
    const rawPhone = `+91 98765-${fixture.suffix
      .slice(0, 5)
      .replace(/[^0-9]/g, "1")
      .padEnd(5, "2")}`;
    const phoneE164 = normalizePhoneE164(rawPhone);
    const now = new Date();
    const otp = "482910";

    const verification = await createWhatsAppVerification(prisma, {
      userId: fixture.studentId,
      phoneNumber: rawPhone,
      channel: "whatsapp",
      otp,
      hmacSecret: TEST_HMAC_SECRET,
      expiresAt: new Date(now.getTime() + 600_000),
      maxAttempts: 3,
      resendCooldownSeconds: 60,
      maxResends: 2,
      now,
    });

    assert.equal(verification.otpHash, hashOtp(otp, TEST_HMAC_SECRET));
    assert.notEqual(verification.otpHash, otp);

    // Cooldown enforced on immediate resend
    await assert.rejects(
      () =>
        createWhatsAppVerification(prisma, {
          userId: fixture.studentId,
          phoneNumber: rawPhone,
          channel: "whatsapp",
          otp: "111111",
          hmacSecret: TEST_HMAC_SECRET,
          expiresAt: new Date(now.getTime() + 600_000),
          maxAttempts: 3,
          resendCooldownSeconds: 60,
          maxResends: 2,
          now: new Date(now.getTime() + 5_000),
        }),
      OtpRateLimitedError,
    );

    // Wrong OTP increments attempt count
    await assert.rejects(
      () =>
        verifyAndLinkWhatsAppAccount(prisma, {
          userId: fixture.studentId,
          verificationId: verification.id,
          otp: "000000",
          hmacSecret: TEST_HMAC_SECRET,
          now: new Date(now.getTime() + 1_000),
        }),
      (err: unknown) => err instanceof OtpVerificationError && err.reason === "invalid_otp",
    );

    // Correct OTP links atomically; concurrent second attempt fails
    const [r1, r2] = await Promise.allSettled([
      verifyAndLinkWhatsAppAccount(prisma, {
        userId: fixture.studentId,
        verificationId: verification.id,
        otp,
        hmacSecret: TEST_HMAC_SECRET,
        now: new Date(now.getTime() + 2_000),
      }),
      verifyAndLinkWhatsAppAccount(prisma, {
        userId: fixture.studentId,
        verificationId: verification.id,
        otp,
        hmacSecret: TEST_HMAC_SECRET,
        now: new Date(now.getTime() + 2_000),
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const linked = await findVerifiedWhatsAppAccountByPhone(prisma, phoneE164);
    assert.equal(linked?.userId, fixture.studentId);

    // Duplicate phone linking to another user is rejected
    await assert.rejects(
      () =>
        createWhatsAppVerification(prisma, {
          userId: fixture.otherStudentId,
          phoneNumber: phoneE164,
          channel: "sms",
          otp: "999999",
          hmacSecret: TEST_HMAC_SECRET,
          expiresAt: new Date(now.getTime() + 600_000),
          maxAttempts: 3,
          resendCooldownSeconds: 60,
          maxResends: 2,
          now: new Date(now.getTime() + 3_000),
        }),
      DuplicateWhatsAppAccountError,
    );

    // Unlink revokes active ownership and writes audit log
    const unlinked = await unlinkWhatsAppAccount(prisma, fixture.studentId, fixture.studentId);
    assert.ok(unlinked?.revokedAt !== null);
    assert.equal(await findVerifiedWhatsAppAccountByPhone(prisma, phoneE164), null);

    // After unlinking, another user can link the number with a fresh OTP
    const relinkChallenge = await createWhatsAppVerification(prisma, {
      userId: fixture.otherStudentId,
      phoneNumber: phoneE164,
      channel: "whatsapp",
      otp: "654321",
      hmacSecret: TEST_HMAC_SECRET,
      expiresAt: new Date(now.getTime() + 600_000),
      maxAttempts: 3,
      resendCooldownSeconds: 60,
      maxResends: 2,
      now: new Date(now.getTime() + 4_000),
    });

    const relinked = await verifyAndLinkWhatsAppAccount(prisma, {
      userId: fixture.otherStudentId,
      verificationId: relinkChallenge.id,
      otp: "654321",
      hmacSecret: TEST_HMAC_SECRET,
      now: new Date(now.getTime() + 5_000),
    });
    assert.equal(relinked.userId, fixture.otherStudentId);

    const audits = await prisma.auditLog.findMany({
      where: { entityType: "whatsapp_account", entityId: { in: [unlinked!.id, relinked.id] } },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(audits.length, 3);
    assert.deepEqual(
      audits.map((a) => a.action),
      ["authorize", "update", "authorize"],
    );
  });
});
