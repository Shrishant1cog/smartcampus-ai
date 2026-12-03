import { randomInt } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  OTP_CHANNELS,
  success,
  type WhatsAppAccountSummary,
  type WhatsAppLinkRequestResponse,
  type WhatsAppLinkVerifyResponse,
  type WhatsAppUnlinkResponse,
} from "@smartcampus/contracts";
import {
  createWhatsAppVerification,
  DuplicateWhatsAppAccountError,
  InvalidPhoneNumberError,
  OtpRateLimitedError,
  OtpVerificationError,
  unlinkWhatsAppAccount,
  verifyAndLinkWhatsAppAccount,
  type PrismaClient,
} from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { OtpDeliveryError, type OtpDeliveryAdapter } from "../auth/otp-delivery.js";
import { requireAuth } from "../auth/session-middleware.js";
import type { AuthenticatedRequest } from "../authz/authorize.js";
import { ApiError, BadRequestError, ConflictError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";

export interface WhatsAppLinkRouterOptions {
  readonly prisma: PrismaClient;
  readonly otpDeliveryAdapter: OtpDeliveryAdapter;
  readonly otpHmacSecret: string;
  readonly otpTtlMinutes: number;
  readonly otpMaxAttempts: number;
  readonly otpResendCooldownSeconds: number;
  readonly otpMaxResends: number;
  readonly webOrigin: string;
  readonly now?: () => Date;
  readonly generateOtp?: () => string;
}

const linkRequestSchema = z.object({
  phoneNumber: z.string().trim().min(7).max(24),
  channel: z.enum(OTP_CHANNELS),
});

const linkVerifySchema = z.object({
  verificationId: z.string().uuid(),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "OTP must be a 6-digit code"),
});

function defaultGenerateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function mapOtpError(err: unknown): never {
  if (err instanceof InvalidPhoneNumberError) {
    throw new BadRequestError(err.message);
  }
  if (err instanceof DuplicateWhatsAppAccountError) {
    throw new ConflictError(err.message);
  }
  if (err instanceof OtpRateLimitedError) {
    throw new ApiError(429, "RATE_LIMITED", err.message, {
      retryAfterSeconds: err.retryAfterSeconds,
    });
  }
  if (err instanceof OtpVerificationError) {
    if (err.reason === "not_found") {
      throw new NotFoundError(err.message);
    }
    if (err.reason === "max_attempts") {
      throw new ApiError(429, "RATE_LIMITED", err.message);
    }
    throw new BadRequestError(err.message, { reason: err.reason });
  }
  if (err instanceof OtpDeliveryError) {
    throw new ApiError(502, "INTERNAL_ERROR", err.message);
  }
  throw err;
}

export function createWhatsAppLinkRouter(options: WhatsAppLinkRouterOptions): Router {
  const router = Router();
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const nowFn = options.now ?? (() => new Date());
  const generateOtp = options.generateOtp ?? defaultGenerateOtp;

  router.post(
    "/auth/whatsapp/link/request",
    requireAuth(),
    csrf,
    validate({ body: linkRequestSchema }),
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).auth!.userId;
      const { body } = validated<{ body: z.infer<typeof linkRequestSchema> }>(req);
      const now = nowFn();
      const otp = generateOtp();
      const expiresAt = new Date(now.getTime() + options.otpTtlMinutes * 60_000);

      try {
        const verification = await createWhatsAppVerification(options.prisma, {
          userId,
          phoneNumber: body.phoneNumber,
          channel: body.channel,
          otp,
          hmacSecret: options.otpHmacSecret,
          expiresAt,
          maxAttempts: options.otpMaxAttempts,
          resendCooldownSeconds: options.otpResendCooldownSeconds,
          maxResends: options.otpMaxResends,
          now,
        });

        await options.otpDeliveryAdapter.sendOtp({
          phoneE164: verification.phoneE164,
          channel: body.channel,
          otp,
          expiresInMinutes: options.otpTtlMinutes,
        });

        const resendAvailableAt = new Date(
          verification.lastSentAt.getTime() + options.otpResendCooldownSeconds * 1000,
        );

        const payload: WhatsAppLinkRequestResponse = {
          verificationId: verification.id,
          phoneE164: verification.phoneE164,
          channel: body.channel,
          expiresAt: verification.expiresAt.toISOString(),
          resendAvailableAt: resendAvailableAt.toISOString(),
        };
        res.status(201).json(success(payload));
      } catch (err) {
        mapOtpError(err);
      }
    },
  );

  router.post(
    "/auth/whatsapp/link/verify",
    requireAuth(),
    csrf,
    validate({ body: linkVerifySchema }),
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).auth!.userId;
      const { body } = validated<{ body: z.infer<typeof linkVerifySchema> }>(req);

      try {
        const account = await verifyAndLinkWhatsAppAccount(options.prisma, {
          userId,
          verificationId: body.verificationId,
          otp: body.otp,
          hmacSecret: options.otpHmacSecret,
          ...(req.ip === undefined ? {} : { ipAddress: req.ip }),
          now: nowFn(),
        });

        const summary: WhatsAppAccountSummary = {
          id: account.id,
          phoneE164: account.phoneE164,
          isVerified: account.isVerified,
          verifiedAt: account.verifiedAt?.toISOString() ?? null,
        };
        const payload: WhatsAppLinkVerifyResponse = { account: summary };
        res.status(200).json(success(payload));
      } catch (err) {
        mapOtpError(err);
      }
    },
  );

  router.post("/auth/whatsapp/unlink", requireAuth(), csrf, async (req, res) => {
    const userId = (req as AuthenticatedRequest).auth!.userId;
    const unlinked = await unlinkWhatsAppAccount(
      options.prisma,
      userId,
      userId,
      req.ip ?? undefined,
      nowFn(),
    );

    if (unlinked === null) {
      throw new NotFoundError("No active WhatsApp account is linked");
    }

    const payload: WhatsAppUnlinkResponse = {
      unlinked: true,
      phoneE164: unlinked.phoneE164,
    };
    res.status(200).json(success(payload));
  });

  return router;
}
