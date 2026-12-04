import { parse as parseCookie, serialize as serializeCookie } from "cookie";
import { Router, type Request } from "express";
import { z } from "zod";
import {
  success,
  type AuthenticatedUser,
  type AuthMePayload,
  type ForgotPasswordPayload,
  type LogoutPayload,
  type MobileAuthSessionPayload,
  type PasswordAuthPayload,
  type ResetPasswordPayload,
  type UserRole,
  type WhatsAppAccountSummary,
} from "@smartcampus/contracts";
import {
  consumeOAuthTransaction,
  consumePasswordResetTokenAndSetPassword,
  createOAuthTransaction,
  createPasswordResetToken,
  createSessionRecord,
  generateOpaqueToken,
  loginWithPassword,
  PasswordAuthError,
  registerWithPassword,
  resolvePrincipal,
  revokeAllUserSessions,
  revokeSessionById,
  type PrismaClient,
} from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import {
  ConsoleFallbackEmailDeliveryAdapter,
  type EmailDeliveryAdapter,
} from "../auth/email-delivery.js";
import {
  generatePkcePair,
  OAuthProviderError,
  type OAuthProviderAdapter,
  type VerifiedGoogleIdentity,
} from "../auth/google-oauth.js";
import { requireAuth } from "../auth/session-middleware.js";
import type { AuthenticatedRequest } from "../authz/authorize.js";
import { ApiError, UnauthenticatedRequestError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";

const OAUTH_STATE_COOKIE_NAME = "smartcampus_oauth_state";

export interface AuthRouterOptions {
  readonly prisma: PrismaClient;
  readonly oauthAdapter: OAuthProviderAdapter;
  readonly emailDeliveryAdapter?: EmailDeliveryAdapter;
  readonly googleRedirectUri: string;
  readonly webOrigin: string;
  readonly sessionCookieName: string;
  readonly sessionTtlHours: number;
  readonly oauthTransactionTtlMinutes: number;
  readonly isProduction: boolean;
  readonly now?: () => Date;
}

const startQuerySchema = z.object({
  surface: z.enum(["web", "mobile"]).default("web"),
  format: z.enum(["redirect", "json"]).optional(),
});

const callbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
  format: z.enum(["redirect", "json"]).optional(),
});

const mobileAuthBodySchema = z.union([
  z.object({
    idToken: z.string().min(1),
    nonce: z.string().min(1).optional(),
  }),
  z.object({
    code: z.string().min(1),
    state: z.string().min(1),
  }),
]);

const logoutBodySchema = z
  .object({
    all: z.boolean().optional(),
  })
  .optional();

const passwordRegisterBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
});

const passwordLoginBodySchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

const forgotPasswordBodySchema = z.object({
  email: z.string().trim().email().max(255),
});

const resetPasswordBodySchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(8).max(128),
});

function toCookieString(
  name: string,
  value: string,
  options: {
    readonly maxAgeSeconds: number;
    readonly isProduction: boolean;
  },
): string {
  return serializeCookie(name, value, {
    httpOnly: true,
    secure: options.isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: options.maxAgeSeconds,
  });
}

function clearCookieString(name: string, isProduction: boolean): string {
  return serializeCookie(name, "", {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

function clientIp(req: Request): string | null {
  return req.ip ?? null;
}

function clientUserAgent(req: Request): string | undefined {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" && ua.length > 0 ? ua.slice(0, 512) : undefined;
}

async function signInWithVerifiedGoogleIdentity(
  prisma: PrismaClient,
  identity: VerifiedGoogleIdentity,
  context: {
    readonly surface: "web" | "mobile";
    readonly sessionTtlHours: number;
    readonly ipAddress: string | null;
    readonly userAgent?: string;
    readonly now: Date;
  },
): Promise<{
  readonly user: AuthenticatedUser;
  readonly token: string;
  readonly expiresAt: Date;
}> {
  if (!identity.emailVerified) {
    await prisma.auditLog.create({
      data: {
        action: "reject",
        entityType: "oauth_login",
        ipAddress: context.ipAddress,
        metadata: { reason: "unverified_email" },
      },
    });
    throw new ApiError(403, "FORBIDDEN", "Google email address must be verified");
  }

  let existing = await prisma.user.findFirst({
    where: {
      OR: [{ googleId: identity.googleId }, { email: identity.email }],
    },
    include: {
      role: true,
      whatsappAccounts: {
        where: { isVerified: true, revokedAt: null },
        take: 1,
      },
    },
  });

  if (existing === null) {
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "student" } });
    existing = await prisma.user.create({
      data: {
        email: identity.email,
        name: identity.name,
        photoUrl: identity.photoUrl,
        googleId: identity.googleId,
        emailVerified: true,
        emailVerifiedAt: context.now,
        roleId: studentRole.id,
        accountStatus: "active",
        isActive: true,
      },
      include: {
        role: true,
        whatsappAccounts: {
          where: { isVerified: true, revokedAt: null },
          take: 1,
        },
      },
    });
  } else {
    existing = await prisma.user.update({
      where: { id: existing.id },
      data: {
        googleId: existing.googleId ?? identity.googleId,
        name: identity.name,
        photoUrl: identity.photoUrl,
        emailVerified: true,
        emailVerifiedAt: existing.emailVerifiedAt ?? context.now,
      },
      include: {
        role: true,
        whatsappAccounts: {
          where: { isVerified: true, revokedAt: null },
          take: 1,
        },
      },
    });
  }

  if (!existing.isActive || existing.accountStatus !== "active") {
    await prisma.auditLog.create({
      data: {
        actorId: existing.id,
        action: "reject",
        entityType: "user",
        entityId: existing.id,
        ipAddress: context.ipAddress,
        metadata: { reason: "account_not_active", accountStatus: existing.accountStatus },
      },
    });
    throw new ApiError(403, "FORBIDDEN", "This account is suspended or deactivated");
  }

  const expiresAt = new Date(context.now.getTime() + context.sessionTtlHours * 3_600_000);
  const createdSession = await createSessionRecord(prisma, {
    userId: existing.id,
    surface: context.surface,
    expiresAt,
    ...(context.userAgent === undefined ? {} : { userAgent: context.userAgent }),
    ...(context.ipAddress === null ? {} : { ipAddress: context.ipAddress }),
  });

  await prisma.auditLog.create({
    data: {
      actorId: existing.id,
      action: "login",
      entityType: "session",
      entityId: createdSession.session.id,
      ipAddress: context.ipAddress,
      metadata: { surface: context.surface },
    },
  });

  const principal = await resolvePrincipal(prisma, existing.id);
  const wa = existing.whatsappAccounts[0];
  const whatsappAccount: WhatsAppAccountSummary | null =
    wa === undefined
      ? null
      : {
          id: wa.id,
          phoneE164: wa.phoneE164,
          isVerified: wa.isVerified,
          verifiedAt: wa.verifiedAt?.toISOString() ?? null,
        };

  return {
    token: createdSession.token,
    expiresAt,
    user: {
      id: existing.id,
      email: existing.email,
      name: existing.name,
      photoUrl: existing.photoUrl,
      role: existing.role.name as UserRole,
      accountStatus: existing.accountStatus,
      emailVerified: existing.emailVerified,
      branchIds: [...principal.branchIds],
      whatsappAccount,
    },
  };
}

function mapOAuthError(err: unknown): never {
  if (err instanceof OAuthProviderError) {
    if (err.reason === "unverified_email") {
      throw new ApiError(403, "FORBIDDEN", err.message);
    }
    if (err.reason === "not_configured") {
      throw new ApiError(500, "INTERNAL_ERROR", "Google OAuth is not configured");
    }
    throw new UnauthenticatedRequestError(err.message);
  }
  throw err;
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const router = Router();
  const nowFn = options.now ?? (() => new Date());

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  router.get("/auth/google/start", validate({ query: startQuerySchema }), async (req, res) => {
    const { query } = validated<{ query: z.infer<typeof startQuerySchema> }>(req);
    if (query.surface === "web" && query.format !== "json") {
      const redirectUrl = new URL(options.googleRedirectUri);
      if (req.hostname && req.hostname.toLowerCase() !== redirectUrl.hostname.toLowerCase()) {
        res.redirect(302, `${redirectUrl.origin}/auth/google/start?surface=web`);
        return;
      }
    }
    const now = nowFn();
    const state = generateOpaqueToken();
    const nonce = generateOpaqueToken();
    const pkce = generatePkcePair();
    const expiresAt = new Date(now.getTime() + options.oauthTransactionTtlMinutes * 60_000);

    await createOAuthTransaction(options.prisma, {
      state,
      nonce,
      codeVerifier: pkce.codeVerifier,
      surface: query.surface,
      expiresAt,
    });

    const authorizationUrl = options.oauthAdapter.buildAuthorizationUrl({
      state,
      nonce,
      codeChallenge: pkce.codeChallenge,
      redirectUri: options.googleRedirectUri,
    });

    if (query.surface === "web") {
      const cookieOpts = {
        maxAgeSeconds: options.oauthTransactionTtlMinutes * 60,
        isProduction: options.isProduction,
      };
      res.append("Set-Cookie", toCookieString(OAUTH_STATE_COOKIE_NAME, state, cookieOpts));
      res.append(
        "Set-Cookie",
        toCookieString(`${OAUTH_STATE_COOKIE_NAME}_${state.slice(0, 12)}`, state, cookieOpts),
      );
    }

    if (query.surface === "mobile" || query.format === "json") {
      res.status(200).json(success({ authorizationUrl, state }));
      return;
    }

    res.redirect(302, authorizationUrl);
  });

  router.get(
    "/auth/google/callback",
    validate({ query: callbackQuerySchema }),
    async (req, res) => {
      const { query } = validated<{ query: z.infer<typeof callbackQuerySchema> }>(req);
      const now = nowFn();

      const tx = await consumeOAuthTransaction(options.prisma, query.state, now);
      if (tx === null) {
        throw new UnauthenticatedRequestError("Invalid or expired OAuth transaction");
      }

      if (tx.surface === "web") {
        const cookieHeader = req.headers.cookie;
        const cookies = typeof cookieHeader === "string" ? parseCookie(cookieHeader) : {};
        const perTxCookieName = `${OAUTH_STATE_COOKIE_NAME}_${query.state.slice(0, 12)}`;
        res.append("Set-Cookie", clearCookieString(OAUTH_STATE_COOKIE_NAME, options.isProduction));
        res.append("Set-Cookie", clearCookieString(perTxCookieName, options.isProduction));
        if (
          cookies[perTxCookieName] !== query.state &&
          cookies[OAUTH_STATE_COOKIE_NAME] !== query.state
        ) {
          console.warn(
            JSON.stringify({
              level: "warn",
              message: "oauth_state_mismatch_diag",
              host: req.hostname,
              hasCookieHeader: typeof cookieHeader === "string" && cookieHeader.length > 0,
              cookieNames: Object.keys(cookies),
              hasPerTxCookie: Object.prototype.hasOwnProperty.call(cookies, perTxCookieName),
              hasLegacyCookie: Object.prototype.hasOwnProperty.call(
                cookies,
                OAUTH_STATE_COOKIE_NAME,
              ),
            }),
          );
          throw new UnauthenticatedRequestError("OAuth state mismatch");
        }
      }

      let identity: VerifiedGoogleIdentity;
      try {
        identity = await options.oauthAdapter.exchangeAndVerifyCode({
          code: query.code,
          codeVerifier: tx.codeVerifier,
          expectedNonce: tx.nonce,
          redirectUri: options.googleRedirectUri,
        });
      } catch (err) {
        if (err instanceof OAuthProviderError && err.reason === "unverified_email") {
          await options.prisma.auditLog.create({
            data: {
              action: "reject",
              entityType: "oauth_login",
              ipAddress: clientIp(req),
              metadata: { reason: "unverified_email" },
            },
          });
        }
        mapOAuthError(err);
      }

      const ua = clientUserAgent(req);
      const result = await signInWithVerifiedGoogleIdentity(options.prisma, identity, {
        surface: tx.surface,
        sessionTtlHours: options.sessionTtlHours,
        ipAddress: clientIp(req),
        ...(ua === undefined ? {} : { userAgent: ua }),
        now,
      });

      if (tx.surface === "web") {
        res.append(
          "Set-Cookie",
          toCookieString(options.sessionCookieName, result.token, {
            maxAgeSeconds: options.sessionTtlHours * 3600,
            isProduction: options.isProduction,
          }),
        );
        if (query.format === "json") {
          res.status(200).json(success<AuthMePayload>({ user: result.user }));
          return;
        }
        const needsOnboarding =
          result.user.role === "student" && result.user.branchIds.length === 0;
        const targetUrl = needsOnboarding
          ? `${options.webOrigin.replace(/\/$/, "")}/onboarding`
          : options.webOrigin;
        res.redirect(302, targetUrl);
        return;
      }

      const payload: MobileAuthSessionPayload = {
        token: result.token,
        expiresAt: result.expiresAt.toISOString(),
        user: result.user,
      };
      res.status(200).json(success(payload));
    },
  );

  router.post("/auth/google/mobile", validate({ body: mobileAuthBodySchema }), async (req, res) => {
    const { body } = validated<{ body: z.infer<typeof mobileAuthBodySchema> }>(req);
    const now = nowFn();

    let identity: VerifiedGoogleIdentity;
    if ("idToken" in body) {
      try {
        identity = await options.oauthAdapter.verifyNativeIdToken({
          idToken: body.idToken,
          ...(body.nonce === undefined ? {} : { expectedNonce: body.nonce }),
        });
      } catch (err) {
        mapOAuthError(err);
      }
    } else {
      const tx = await consumeOAuthTransaction(options.prisma, body.state, now);
      if (tx === null || tx.surface !== "mobile") {
        throw new UnauthenticatedRequestError("Invalid or expired mobile OAuth transaction");
      }
      try {
        identity = await options.oauthAdapter.exchangeAndVerifyCode({
          code: body.code,
          codeVerifier: tx.codeVerifier,
          expectedNonce: tx.nonce,
          redirectUri: options.googleRedirectUri,
        });
      } catch (err) {
        mapOAuthError(err);
      }
    }

    const ua = clientUserAgent(req);
    const result = await signInWithVerifiedGoogleIdentity(options.prisma, identity, {
      surface: "mobile",
      sessionTtlHours: options.sessionTtlHours,
      ipAddress: clientIp(req),
      ...(ua === undefined ? {} : { userAgent: ua }),
      now,
    });

    const payload: MobileAuthSessionPayload = {
      token: result.token,
      expiresAt: result.expiresAt.toISOString(),
      user: result.user,
    };
    res.status(200).json(success(payload));
  });

  router.post(
    "/auth/logout",
    requireAuth(),
    requireCsrfForCookieAuth(options.webOrigin),
    validate({ body: logoutBodySchema }),
    async (req, res) => {
      const authReq = req as AuthenticatedRequest;
      const auth = authReq.auth!;
      const { body } = validated<{ body: z.infer<typeof logoutBodySchema> }>(req);
      const now = nowFn();

      let revokedCount = 0;
      if (body?.all === true) {
        revokedCount = await revokeAllUserSessions(options.prisma, auth.userId, "logout_all", now);
      } else if (auth.sessionId !== undefined) {
        const revoked = await revokeSessionById(options.prisma, auth.sessionId, "logout", now);
        revokedCount = revoked ? 1 : 0;
      }

      if (auth.authMethod === "cookie") {
        res.append(
          "Set-Cookie",
          clearCookieString(options.sessionCookieName, options.isProduction),
        );
      }

      await options.prisma.auditLog.create({
        data: {
          actorId: auth.userId,
          action: "logout",
          entityType: "session",
          ...(auth.sessionId === undefined ? {} : { entityId: auth.sessionId }),
          ipAddress: clientIp(req),
          metadata: { all: body?.all === true, revokedCount },
        },
      });

      const payload: LogoutPayload = { revokedCount };
      res.status(200).json(success(payload));
    },
  );

  router.get("/auth/me", requireAuth(), async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const auth = authReq.auth!;
    const principal = authReq.principal!;

    const user = await options.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: {
        role: true,
        whatsappAccounts: {
          where: { isVerified: true, revokedAt: null },
          take: 1,
        },
      },
    });

    const wa = user.whatsappAccounts[0];
    const whatsappAccount: WhatsAppAccountSummary | null =
      wa === undefined
        ? null
        : {
            id: wa.id,
            phoneE164: wa.phoneE164,
            isVerified: wa.isVerified,
            verifiedAt: wa.verifiedAt?.toISOString() ?? null,
          };

    const payload: AuthMePayload = {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        photoUrl: user.photoUrl,
        role: user.role.name as UserRole,
        accountStatus: user.accountStatus,
        emailVerified: user.emailVerified,
        branchIds: [...principal.branchIds],
        whatsappAccount,
      },
    };
    res.status(200).json(success(payload));
  });

  const emailDelivery = options.emailDeliveryAdapter ?? new ConsoleFallbackEmailDeliveryAdapter();

  function mapPasswordAuthError(err: unknown): never {
    if (err instanceof PasswordAuthError) {
      if (err.reason === "google_account_exists" || err.reason === "email_exists") {
        throw new ApiError(409, "CONFLICT", err.message);
      }
      if (err.reason === "invalid_credentials") {
        throw new UnauthenticatedRequestError(err.message);
      }
      if (err.reason === "account_disabled") {
        throw new ApiError(403, "FORBIDDEN", err.message);
      }
      if (err.reason === "invalid_reset_token") {
        throw new ApiError(400, "BAD_REQUEST", err.message);
      }
    }
    throw err;
  }

  router.post(
    "/auth/register",
    validate({ body: passwordRegisterBodySchema }),
    async (req, res) => {
      const { body } = validated<{ body: z.infer<typeof passwordRegisterBodySchema> }>(req);
      const now = nowFn();
      const ua = clientUserAgent(req);
      const ip = clientIp(req);

      let result;
      try {
        result = await registerWithPassword(options.prisma, {
          name: body.name,
          email: body.email,
          password: body.password,
          sessionTtlHours: options.sessionTtlHours,
          ...(ip === null ? {} : { ipAddress: ip }),
          ...(ua === undefined ? {} : { userAgent: ua }),
          now,
        });
      } catch (err) {
        mapPasswordAuthError(err);
      }

      res.append(
        "Set-Cookie",
        toCookieString(options.sessionCookieName, result.token, {
          maxAgeSeconds: options.sessionTtlHours * 3600,
          isProduction: options.isProduction,
        }),
      );

      const payload: PasswordAuthPayload = {
        user: result.user,
        needsOnboarding: result.needsOnboarding,
      };
      res.status(201).json(success(payload));
    },
  );

  router.post("/auth/login", validate({ body: passwordLoginBodySchema }), async (req, res) => {
    const { body } = validated<{ body: z.infer<typeof passwordLoginBodySchema> }>(req);
    const now = nowFn();
    const ua = clientUserAgent(req);
    const ip = clientIp(req);

    let result;
    try {
      result = await loginWithPassword(options.prisma, {
        email: body.email,
        password: body.password,
        sessionTtlHours: options.sessionTtlHours,
        ...(ip === null ? {} : { ipAddress: ip }),
        ...(ua === undefined ? {} : { userAgent: ua }),
        now,
      });
    } catch (err) {
      mapPasswordAuthError(err);
    }

    res.append(
      "Set-Cookie",
      toCookieString(options.sessionCookieName, result.token, {
        maxAgeSeconds: options.sessionTtlHours * 3600,
        isProduction: options.isProduction,
      }),
    );

    const payload: PasswordAuthPayload = {
      user: result.user,
      needsOnboarding: result.needsOnboarding,
    };
    res.status(200).json(success(payload));
  });

  router.post(
    "/auth/forgot-password",
    validate({ body: forgotPasswordBodySchema }),
    async (req, res) => {
      const { body } = validated<{ body: z.infer<typeof forgotPasswordBodySchema> }>(req);
      const now = nowFn();
      const ttlMinutes = 15;
      const issued = await createPasswordResetToken(options.prisma, {
        email: body.email,
        ttlMinutes,
        now,
      });

      if (issued !== null) {
        const resetUrl = `${options.webOrigin.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(issued.rawToken)}`;
        await emailDelivery.sendPasswordResetEmail({
          to: issued.user.email,
          name: issued.user.name,
          resetUrl,
          expiresInMinutes: ttlMinutes,
        });
        await options.prisma.auditLog.create({
          data: {
            actorId: issued.user.id,
            action: "create",
            entityType: "password_reset_token",
            ipAddress: clientIp(req),
            metadata: { ttlMinutes },
          },
        });
      }

      const payload: ForgotPasswordPayload = {
        sent: true,
        message:
          "If an account exists for that email, a verification link to reset your password has been sent.",
      };
      res.status(200).json(success(payload));
    },
  );

  router.post(
    "/auth/reset-password",
    validate({ body: resetPasswordBodySchema }),
    async (req, res) => {
      const { body } = validated<{ body: z.infer<typeof resetPasswordBodySchema> }>(req);
      const now = nowFn();

      let updated;
      try {
        updated = await consumePasswordResetTokenAndSetPassword(options.prisma, {
          token: body.token,
          newPassword: body.newPassword,
          now,
        });
      } catch (err) {
        mapPasswordAuthError(err);
      }

      await options.prisma.auditLog.create({
        data: {
          actorId: updated.userId,
          action: "update",
          entityType: "user_password",
          entityId: updated.userId,
          ipAddress: clientIp(req),
          metadata: { method: "email_reset_token" },
        },
      });

      const payload: ResetPasswordPayload = {
        reset: true,
        message: "Password updated successfully. You can now sign in with your new password.",
      };
      res.status(200).json(success(payload));
    },
  );

  return router;
}
