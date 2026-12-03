import { parse as parseCookie, serialize as serializeCookie } from "cookie";
import { Router, type Request } from "express";
import { z } from "zod";
import {
  success,
  type AuthenticatedUser,
  type AuthMePayload,
  type LogoutPayload,
  type MobileAuthSessionPayload,
  type UserRole,
  type WhatsAppAccountSummary,
} from "@smartcampus/contracts";
import {
  consumeOAuthTransaction,
  createOAuthTransaction,
  createSessionRecord,
  generateOpaqueToken,
  resolvePrincipal,
  revokeAllUserSessions,
  revokeSessionById,
  type PrismaClient,
} from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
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

  router.get("/auth/google/start", validate({ query: startQuerySchema }), async (req, res) => {
    const { query } = validated<{ query: z.infer<typeof startQuerySchema> }>(req);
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
      res.append(
        "Set-Cookie",
        toCookieString(OAUTH_STATE_COOKIE_NAME, state, {
          maxAgeSeconds: options.oauthTransactionTtlMinutes * 60,
          isProduction: options.isProduction,
        }),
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
        res.append("Set-Cookie", clearCookieString(OAUTH_STATE_COOKIE_NAME, options.isProduction));
        if (cookies[OAUTH_STATE_COOKIE_NAME] !== query.state) {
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
        res.status(200).json(success<AuthMePayload>({ user: result.user }));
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

  return router;
}
