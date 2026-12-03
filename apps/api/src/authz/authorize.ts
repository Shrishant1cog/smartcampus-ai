import type { NextFunction, Request, RequestHandler, Response } from "express";
import { canAccess, type AuthPrincipal, type Capability } from "@smartcampus/auth";
import { failure } from "@smartcampus/contracts";

/**
 * Server-side authorization.
 *
 * The middleware is the *only* place where a request becomes an authorized
 * action. Hiding a button in the UI is never a substitute for this check
 * (AGENTS.md §4).
 *
 * The principal is resolved from the database on every request — the client
 * never states who it is. Until the session middleware of Phase 2 exists,
 * `request.auth` stays empty and every protected route answers 401, i.e. the
 * API fails closed.
 */

/** The identity of the caller, set by the Phase 2 session middleware. */
export interface AuthContext {
  readonly userId: string;
  readonly sessionId?: string;
  readonly authMethod?: "cookie" | "bearer";
}

/** A request that may carry an identity and a resolved principal. */
export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
  principal?: AuthPrincipal;
}

/** Resolves the server-side scope of a user. */
export type PrincipalResolver = (userId: string) => Promise<AuthPrincipal>;

export interface RequireCapabilityOptions {
  /** The capability the route requires. */
  readonly capability: Capability;
  /** Resolves the caller's scope from the database. */
  readonly resolvePrincipal: PrincipalResolver;
}

/**
 * Require a capability for the route.
 *
 * Responds with `401 UNAUTHORIZED` when the caller is not authenticated and
 * with `403 FORBIDDEN` when the caller's role has no such capability.
 */
export function requireCapability(options: RequireCapabilityOptions): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const request = req as AuthenticatedRequest;
    const userId = request.auth?.userId;

    if (userId === undefined) {
      res.status(401).json(failure("UNAUTHORIZED", "Authentication is required"));
      return;
    }

    let principal: AuthPrincipal;
    if (request.principal !== undefined && request.principal.userId === userId) {
      principal = request.principal;
    } else {
      try {
        principal = await options.resolvePrincipal(userId);
      } catch {
        // An unknown or deactivated/suspended user is not authenticated.
        res.status(401).json(failure("UNAUTHORIZED", "Authentication is required"));
        return;
      }
    }

    if (!canAccess(principal, options.capability)) {
      res.status(403).json(
        failure("FORBIDDEN", "You are not allowed to perform this action", {
          capability: options.capability,
        }),
      );
      return;
    }

    request.principal = principal;
    next();
  };
}

/**
 * Attach the caller's identity to the request.
 *
 * The Phase 2 session middleware calls this once the Google OAuth session
 * has been verified. Until then no route is authenticated, so protected
 * routes answer 401.
 */
export function setAuthContext(userId: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    (req as AuthenticatedRequest).auth = { userId };
    next();
  };
}
