import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { AuthenticatedUser, UserRole } from "@smartcampus/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  createSessionRecord,
  generateOpaqueToken,
  hashOpaqueToken,
  revokeAllUserSessions,
} from "./auth-queries.js";

export type PasswordAuthErrorReason =
  | "google_account_exists"
  | "email_exists"
  | "invalid_credentials"
  | "account_disabled"
  | "invalid_reset_token";

export class PasswordAuthError extends Error {
  readonly reason: PasswordAuthErrorReason;

  constructor(reason: PasswordAuthErrorReason, message: string) {
    super(message);
    this.name = "PasswordAuthError";
    this.reason = reason;
  }
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const candidate = scryptSync(password, salt, expected.length);
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface PasswordAuthResult {
  readonly token: string;
  readonly expiresAt: Date;
  readonly user: AuthenticatedUser;
  readonly needsOnboarding: boolean;
}

export async function registerWithPassword(
  prisma: PrismaClient,
  input: {
    readonly name: string;
    readonly email: string;
    readonly password: string;
    readonly sessionTtlHours: number;
    readonly ipAddress?: string;
    readonly userAgent?: string;
    readonly now?: Date;
  },
): Promise<PasswordAuthResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, googleId: true, passwordHash: true },
  });

  if (existing !== null) {
    if (existing.googleId !== null && existing.passwordHash === null) {
      throw new PasswordAuthError(
        "google_account_exists",
        "Please sign in with Google or reset password.",
      );
    }
    throw new PasswordAuthError(
      "email_exists",
      "An account with this email already exists. Please sign in.",
    );
  }

  const studentRole = await prisma.role.findUniqueOrThrow({
    where: { name: "student" },
    select: { id: true },
  });

  const passwordHash = hashPassword(input.password);
  const created = await prisma.user.create({
    data: {
      email,
      name: input.name.trim(),
      passwordHash,
      emailVerified: false,
      roleId: studentRole.id,
      isActive: true,
      accountStatus: "active",
    },
    include: {
      role: true,
    },
  });

  const expiresAt = new Date(now.getTime() + input.sessionTtlHours * 3_600_000);
  const { token } = await createSessionRecord(prisma, {
    userId: created.id,
    surface: "web",
    expiresAt,
    ...(input.ipAddress === undefined ? {} : { ipAddress: input.ipAddress }),
    ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
  });

  const user: AuthenticatedUser = {
    id: created.id,
    email: created.email,
    name: created.name,
    photoUrl: created.photoUrl,
    role: created.role.name as UserRole,
    accountStatus: created.accountStatus,
    emailVerified: created.emailVerified,
    branchIds: [],
    whatsappAccount: null,
  };

  return { token, expiresAt, user, needsOnboarding: true };
}

export async function loginWithPassword(
  prisma: PrismaClient,
  input: {
    readonly email: string;
    readonly password: string;
    readonly sessionTtlHours: number;
    readonly ipAddress?: string;
    readonly userAgent?: string;
    readonly now?: Date;
  },
): Promise<PasswordAuthResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);

  const userRow = await prisma.user.findUnique({
    where: { email },
    include: {
      role: true,
      hodBranches: { select: { branchId: true } },
      studentProfile: { select: { id: true, branchId: true } },
      enrollments: {
        where: { status: "active" },
        select: { id: true, section: { select: { branchId: true } } },
      },
      teacherApprovals: {
        select: { id: true, branchId: true, status: true },
      },
      teaching: {
        select: { id: true, subject: { select: { branchId: true } } },
      },
      whatsappAccounts: {
        where: { isVerified: true, revokedAt: null },
        take: 1,
      },
    },
  });

  if (userRow === null) {
    throw new PasswordAuthError("invalid_credentials", "Invalid email or password.");
  }

  if (userRow.googleId !== null && userRow.passwordHash === null) {
    throw new PasswordAuthError(
      "google_account_exists",
      "Please sign in with Google or reset password.",
    );
  }

  if (userRow.passwordHash === null || !verifyPassword(input.password, userRow.passwordHash)) {
    throw new PasswordAuthError("invalid_credentials", "Invalid email or password.");
  }

  if (!userRow.isActive || userRow.accountStatus !== "active") {
    throw new PasswordAuthError("account_disabled", "Account is disabled or suspended.");
  }

  const expiresAt = new Date(now.getTime() + input.sessionTtlHours * 3_600_000);
  const { token } = await createSessionRecord(prisma, {
    userId: userRow.id,
    surface: "web",
    expiresAt,
    ...(input.ipAddress === undefined ? {} : { ipAddress: input.ipAddress }),
    ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
  });

  const roleName = userRow.role.name as UserRole;
  const branchSet = new Set<string>();
  for (const hb of userRow.hodBranches) branchSet.add(hb.branchId);
  if (userRow.studentProfile) branchSet.add(userRow.studentProfile.branchId);
  for (const e of userRow.enrollments) branchSet.add(e.section.branchId);
  for (const ta of userRow.teacherApprovals) {
    if (ta.status === "approved") branchSet.add(ta.branchId);
  }
  for (const t of userRow.teaching) branchSet.add(t.subject.branchId);

  const wa = userRow.whatsappAccounts[0];
  const needsOnboarding =
    (roleName === "student" && userRow.studentProfile === null) ||
    (roleName === "teacher" &&
      userRow.teacherApprovals.length === 0 &&
      userRow.teaching.length === 0);

  const user: AuthenticatedUser = {
    id: userRow.id,
    email: userRow.email,
    name: userRow.name,
    photoUrl: userRow.photoUrl,
    role: roleName,
    accountStatus: userRow.accountStatus,
    emailVerified: userRow.emailVerified,
    branchIds: [...branchSet],
    whatsappAccount: wa
      ? {
          id: wa.id,
          phoneE164: wa.phoneE164,
          isVerified: wa.isVerified,
          verifiedAt: wa.verifiedAt ? wa.verifiedAt.toISOString() : null,
        }
      : null,
  };

  return { token, expiresAt, user, needsOnboarding };
}

export async function createPasswordResetToken(
  prisma: PrismaClient,
  input: {
    readonly email: string;
    readonly ttlMinutes?: number;
    readonly now?: Date;
  },
): Promise<{
  readonly rawToken: string;
  readonly user: { readonly id: string; readonly email: string; readonly name: string };
} | null> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, isActive: true, accountStatus: true },
  });

  if (user === null || !user.isActive || user.accountStatus !== "active") {
    return null;
  }

  const rawToken = generateOpaqueToken();
  const tokenHash = hashOpaqueToken(rawToken);
  const ttlMinutes = input.ttlMinutes ?? 15;
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);

  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });
    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  return {
    rawToken,
    user: { id: user.id, email: user.email, name: user.name },
  };
}

export async function consumePasswordResetTokenAndSetPassword(
  prisma: PrismaClient,
  input: {
    readonly token: string;
    readonly newPassword: string;
    readonly now?: Date;
  },
): Promise<{ readonly userId: string; readonly email: string }> {
  const now = input.now ?? new Date();
  const tokenHash = hashOpaqueToken(input.token);
  const newPasswordHash = hashPassword(input.newPassword);

  return prisma.$transaction(async (tx) => {
    const consumed = await tx.passwordResetToken.updateMany({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    });

    if (consumed.count !== 1) {
      throw new PasswordAuthError(
        "invalid_reset_token",
        "Reset link is invalid or has expired. Please request a new one.",
      );
    }

    const row = await tx.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true } } },
    });

    await tx.user.update({
      where: { id: row.userId },
      data: { passwordHash: newPasswordHash },
    });

    await revokeAllUserSessions(tx as unknown as PrismaClient, row.userId, "password_reset", now);

    return { userId: row.user.id, email: row.user.email };
  });
}
