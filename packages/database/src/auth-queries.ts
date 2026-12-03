import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  AuthSurface,
  OtpChannel,
  PrismaClient,
  Session,
  WhatsAppAccount,
  WhatsAppVerification,
} from "../generated/prisma/client.js";

// -----------------------------------------------------------------------------
// Domain errors for database auth/OTP operations
// -----------------------------------------------------------------------------

export class InvalidPhoneNumberError extends Error {
  constructor(message = "Phone number must be a valid E.164 number") {
    super(message);
    this.name = "InvalidPhoneNumberError";
  }
}

export class OtpRateLimitedError extends Error {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = "OtpRateLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class OtpVerificationError extends Error {
  readonly reason: "not_found" | "expired" | "already_consumed" | "max_attempts" | "invalid_otp";

  constructor(
    reason: "not_found" | "expired" | "already_consumed" | "max_attempts" | "invalid_otp",
    message: string,
  ) {
    super(message);
    this.name = "OtpVerificationError";
    this.reason = reason;
  }
}

export class DuplicateWhatsAppAccountError extends Error {
  constructor(message = "Phone number is already linked to another active account") {
    super(message);
    this.name = "DuplicateWhatsAppAccountError";
  }
}

// -----------------------------------------------------------------------------
// Cryptographic & normalization helpers
// -----------------------------------------------------------------------------

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

/** Normalize a phone number to E.164 format (e.g. `+919876543210`). */
export function normalizePhoneE164(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, "");
  if (!E164_PATTERN.test(cleaned)) {
    throw new InvalidPhoneNumberError();
  }
  return cleaned;
}

/** Generate a 32-byte cryptographically random opaque token (base64url). */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Hash an opaque session token with SHA-256 before storing or querying. */
export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Hash an OTP using HMAC-SHA-256 with the server-side secret. */
export function hashOtp(otp: string, hmacSecret: string): string {
  return createHmac("sha256", hmacSecret).update(otp, "utf8").digest("hex");
}

/** Constant-time verification of an OTP against its stored HMAC-SHA-256 hash. */
export function verifyOtpHash(otp: string, expectedHexHash: string, hmacSecret: string): boolean {
  const candidate = Buffer.from(hashOtp(otp, hmacSecret), "hex");
  const expected = Buffer.from(expectedHexHash, "hex");
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

// -----------------------------------------------------------------------------
// Server-side sessions
// -----------------------------------------------------------------------------

export interface CreateSessionInput {
  readonly userId: string;
  readonly surface: AuthSurface;
  readonly expiresAt: Date;
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

export interface CreatedSession {
  readonly session: Session;
  /** Plaintext opaque token — returned once to the caller, never stored in DB. */
  readonly token: string;
}

export async function createSessionRecord(
  prisma: PrismaClient,
  input: CreateSessionInput,
): Promise<CreatedSession> {
  const token = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(token);
  const session = await prisma.session.create({
    data: {
      userId: input.userId,
      tokenHash,
      surface: input.surface,
      expiresAt: input.expiresAt,
      ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
      ...(input.ipAddress === undefined ? {} : { ipAddress: input.ipAddress }),
    },
  });
  return { session, token };
}

export async function findActiveSessionByToken(
  prisma: PrismaClient,
  token: string,
  now: Date = new Date(),
): Promise<Session | null> {
  const tokenHash = hashOpaqueToken(token);
  return prisma.session.findFirst({
    where: {
      tokenHash,
      revokedAt: null,
      expiresAt: { gt: now },
    },
  });
}

export async function revokeSessionById(
  prisma: PrismaClient,
  sessionId: string,
  reason = "logout",
  now: Date = new Date(),
): Promise<boolean> {
  const result = await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: now, revokedReason: reason },
  });
  return result.count > 0;
}

export async function revokeAllUserSessions(
  prisma: PrismaClient,
  userId: string,
  reason = "logout_all",
  now: Date = new Date(),
): Promise<number> {
  const result = await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now, revokedReason: reason },
  });
  return result.count;
}

// -----------------------------------------------------------------------------
// OAuth transactions (PKCE + state + nonce)
// -----------------------------------------------------------------------------

export interface CreateOAuthTransactionInput {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly surface: AuthSurface;
  readonly expiresAt: Date;
}

export async function createOAuthTransaction(
  prisma: PrismaClient,
  input: CreateOAuthTransactionInput,
) {
  return prisma.oAuthTransaction.create({
    data: {
      state: input.state,
      nonce: input.nonce,
      codeVerifier: input.codeVerifier,
      surface: input.surface,
      expiresAt: input.expiresAt,
    },
  });
}

export async function consumeOAuthTransaction(
  prisma: PrismaClient,
  state: string,
  now: Date = new Date(),
) {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.oAuthTransaction.updateMany({
      where: {
        state,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    if (updated.count !== 1) return null;
    return tx.oAuthTransaction.findUnique({ where: { state } });
  });
}

// -----------------------------------------------------------------------------
// WhatsApp verification & unique active account ownership
// -----------------------------------------------------------------------------

export interface CreateWhatsAppVerificationInput {
  readonly userId: string;
  readonly phoneNumber: string;
  readonly channel: OtpChannel;
  readonly otp: string;
  readonly hmacSecret: string;
  readonly expiresAt: Date;
  readonly maxAttempts: number;
  readonly resendCooldownSeconds: number;
  readonly maxResends: number;
  readonly now?: Date;
}

export async function createWhatsAppVerification(
  prisma: PrismaClient,
  input: CreateWhatsAppVerificationInput,
): Promise<WhatsAppVerification> {
  const now = input.now ?? new Date();
  const phoneE164 = normalizePhoneE164(input.phoneNumber);
  const otpHash = hashOtp(input.otp, input.hmacSecret);

  return prisma.$transaction(async (tx) => {
    const existingOwner = await tx.whatsAppAccount.findFirst({
      where: { phoneE164, isVerified: true, revokedAt: null },
      select: { userId: true },
    });
    if (existingOwner !== null && existingOwner.userId !== input.userId) {
      throw new DuplicateWhatsAppAccountError();
    }

    const latest = await tx.whatsAppVerification.findFirst({
      where: {
        userId: input.userId,
        phoneE164,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
    });

    if (latest !== null) {
      const elapsedSeconds = Math.floor((now.getTime() - latest.lastSentAt.getTime()) / 1000);
      if (elapsedSeconds < input.resendCooldownSeconds) {
        throw new OtpRateLimitedError(
          "Please wait before requesting another OTP",
          input.resendCooldownSeconds - elapsedSeconds,
        );
      }
      if (latest.resendCount >= input.maxResends) {
        throw new OtpRateLimitedError(
          "Maximum OTP resend limit reached",
          input.resendCooldownSeconds,
        );
      }

      return tx.whatsAppVerification.update({
        where: { id: latest.id },
        data: {
          otpHash,
          channel: input.channel,
          expiresAt: input.expiresAt,
          attemptCount: 0,
          resendCount: { increment: 1 },
          lastSentAt: now,
        },
      });
    }

    return tx.whatsAppVerification.create({
      data: {
        userId: input.userId,
        phoneE164,
        channel: input.channel,
        otpHash,
        expiresAt: input.expiresAt,
        maxAttempts: input.maxAttempts,
        lastSentAt: now,
      },
    });
  });
}

export interface VerifyWhatsAppOtpInput {
  readonly userId: string;
  readonly verificationId: string;
  readonly otp: string;
  readonly hmacSecret: string;
  readonly ipAddress?: string;
  readonly now?: Date;
}

/**
 * Atomically verify an OTP challenge and link the WhatsApp number.
 *
 * Guarantees single-use consumption even under concurrent requests, enforces
 * attempt limits and expiry, and preserves unique active phone ownership.
 */
export async function verifyAndLinkWhatsAppAccount(
  prisma: PrismaClient,
  input: VerifyWhatsAppOtpInput,
): Promise<WhatsAppAccount> {
  const now = input.now ?? new Date();

  const verification = await prisma.whatsAppVerification.findFirst({
    where: { id: input.verificationId, userId: input.userId },
  });

  if (verification === null) {
    throw new OtpVerificationError("not_found", "Verification challenge not found");
  }
  if (verification.consumedAt !== null) {
    throw new OtpVerificationError("already_consumed", "Verification challenge already used");
  }
  if (verification.expiresAt <= now) {
    throw new OtpVerificationError("expired", "Verification challenge has expired");
  }
  if (verification.attemptCount >= verification.maxAttempts) {
    throw new OtpVerificationError("max_attempts", "Maximum verification attempts exceeded");
  }

  const matches = verifyOtpHash(input.otp, verification.otpHash, input.hmacSecret);
  if (!matches) {
    await prisma.whatsAppVerification.updateMany({
      where: {
        id: verification.id,
        consumedAt: null,
        attemptCount: { lt: verification.maxAttempts },
      },
      data: { attemptCount: { increment: 1 } },
    });
    throw new OtpVerificationError("invalid_otp", "Invalid verification code");
  }

  return prisma.$transaction(async (tx) => {
    const consumed = await tx.whatsAppVerification.updateMany({
      where: {
        id: verification.id,
        userId: input.userId,
        consumedAt: null,
        expiresAt: { gt: now },
        attemptCount: { lt: verification.maxAttempts },
      },
      data: {
        consumedAt: now,
        verifiedAt: now,
      },
    });

    if (consumed.count !== 1) {
      throw new OtpVerificationError(
        "already_consumed",
        "Verification challenge is no longer valid",
      );
    }

    const activeByPhone = await tx.whatsAppAccount.findFirst({
      where: {
        phoneE164: verification.phoneE164,
        isVerified: true,
        revokedAt: null,
      },
    });
    if (activeByPhone !== null && activeByPhone.userId !== input.userId) {
      throw new DuplicateWhatsAppAccountError();
    }

    // Revoke any previous active WhatsApp account for this user before linking the new one.
    const previousForUser = await tx.whatsAppAccount.findMany({
      where: { userId: input.userId, isVerified: true, revokedAt: null },
      select: { id: true, phoneE164: true },
    });

    if (previousForUser.length > 0) {
      await tx.whatsAppAccount.updateMany({
        where: { userId: input.userId, isVerified: true, revokedAt: null },
        data: { revokedAt: now },
      });
    }

    const account = await tx.whatsAppAccount.create({
      data: {
        userId: input.userId,
        phoneE164: verification.phoneE164,
        isVerified: true,
        verifiedAt: now,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: input.userId,
        action: "authorize",
        entityType: "whatsapp_account",
        entityId: account.id,
        ipAddress: input.ipAddress ?? null,
        metadata: {
          phoneE164: account.phoneE164,
          relinkedFrom: previousForUser.map((p) => p.phoneE164),
        },
      },
    });

    return account;
  });
}

export async function unlinkWhatsAppAccount(
  prisma: PrismaClient,
  userId: string,
  actorId: string,
  ipAddress?: string,
  now: Date = new Date(),
): Promise<WhatsAppAccount | null> {
  return prisma.$transaction(async (tx) => {
    const active = await tx.whatsAppAccount.findFirst({
      where: { userId, isVerified: true, revokedAt: null },
    });
    if (active === null) return null;

    const updated = await tx.whatsAppAccount.update({
      where: { id: active.id },
      data: { revokedAt: now },
    });

    await tx.auditLog.create({
      data: {
        actorId,
        action: "update",
        entityType: "whatsapp_account",
        entityId: active.id,
        ipAddress: ipAddress ?? null,
        metadata: { action: "unlink", phoneE164: active.phoneE164 },
      },
    });

    return updated;
  });
}

export async function findVerifiedWhatsAppAccountByPhone(
  prisma: PrismaClient,
  rawPhone: string,
): Promise<WhatsAppAccount | null> {
  const phoneE164 = normalizePhoneE164(rawPhone);
  return prisma.whatsAppAccount.findFirst({
    where: {
      phoneE164,
      isVerified: true,
      revokedAt: null,
    },
  });
}
