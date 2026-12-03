import { parse as parseCookie } from "cookie";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { failure } from "@smartcampus/contracts";
import {
  findActiveSessionByToken,
  resolvePrincipal,
  type PrismaClient,
} from "@smartcampus/database";
import type { AuthenticatedRequest } from "../authz/authorize.js";
import { requestIdOf } from "../lib/request-context.js";

export interface ExtractedToken {
  readonly token: string;
  readonly authMethod: "bearer" | "cookie";
}

/**
 * Extract an opaque session token from either `Authorization: Bearer <token>`
 * (mobile/API) or the configured `HttpOnly` session cookie (web).
 */
export function extractSessionToken(
  req: Request,
  sessionCookieName: string,
): ExtractedToken | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
    if (match?.[1] !== undefined && match[1].length > 0) {
      return { token: match[1], authMethod: "bearer" };
    }
  }

  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === "string" && cookieHeader.length > 0) {
    const cookies = parseCookie(cookieHeader);
    const cookieToken = cookies[sessionCookieName];
    if (typeof cookieToken === "string" && cookieToken.length > 0) {
      return { token: cookieToken, authMethod: "cookie" };
    }
  }

  return undefined;
}

export interface SessionMiddlewareOptions {
  readonly prisma: PrismaClient;
  readonly sessionCookieName: string;
  readonly now?: () => Date;
}

/**
 * Resolve the active server-side session and scoped principal on each request.
 *
 * Invalid, expired, revoked, or suspended/deactivated sessions leave `req.auth`
 * unset so protected routes fail closed with `401 UNAUTHORIZED`.
 */
export function createSessionMiddleware(options: SessionMiddlewareOptions): RequestHandler {
  const nowFn = options.now ?? (() => new Date());

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const extracted = extractSessionToken(req, options.sessionCookieName);
    if (extracted === undefined) {
      next();
      return;
    }

    try {
      const session = await findActiveSessionByToken(options.prisma, extracted.token, nowFn());
      if (session === null) {
        next();
        return;
      }

      const principal = await resolvePrincipal(options.prisma, session.userId);
      const authReq = req as AuthenticatedRequest;
      authReq.auth = {
        userId: session.userId,
        sessionId: session.id,
        authMethod: extracted.authMethod,
      };
      authReq.principal = principal;
      next();
    } catch {
      // Unknown, deactivated, or suspended user — fail closed.
      next();
    }
  };
}

/** Require an authenticated session (regardless of role capability). */
export function requireAuth(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.auth === undefined || authReq.principal === undefined) {
      res
        .status(401)
        .json(failure("UNAUTHORIZED", "Authentication is required", undefined, requestIdOf(req)));
      return;
    }
    next();
  };
}
