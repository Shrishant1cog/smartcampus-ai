import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { AuthorizationError, UnauthenticatedError } from "@smartcampus/auth";
import { failure, type ApiFailure } from "@smartcampus/contracts";
import {
  InvalidStorageKeyError,
  IntegrityCheckFailedError,
  PromotionRejectedError,
  StorageObjectNotFoundError,
} from "@smartcampus/storage";
import { ApiError } from "./lib/errors.js";
import { createLogger, type LogLevel } from "./lib/logger.js";
import {
  DEFAULT_REQUEST_ID_HEADER,
  requestIdMiddleware,
  requestIdOf,
} from "./lib/request-context.js";
import { requestLogger } from "./lib/request-logger.js";
import { createHealthRouter, type HealthRouterOptions } from "./routes/health.js";
import { AiDriverError } from "./services/ai-drivers.js";

export interface AppOptions extends HealthRouterOptions {
  /** Allowed browser origin for the web client. */
  readonly webOrigin: string;
  readonly logLevel?: LogLevel;
  /** Header that carries the request ID in and out. */
  readonly requestIdHeader?: string;
  /** Largest accepted JSON body, in bytes. */
  readonly bodyLimitBytes?: number;
  /**
   * Optional session authentication middleware, mounted before routes so every
   * protected route receives `req.auth` and `req.principal`.
   */
  readonly sessionMiddleware?: RequestHandler;
  /**
   * Additional routers, mounted after the built-in ones.
   *
   * The product routes of the later phases are mounted here, so that they
   * inherit the request ID, the request log, and the error envelope.
   */
  readonly routers?: readonly RequestHandler[];
}

const DEFAULT_BODY_LIMIT_BYTES = 1_048_576;

/**
 * Build the Express application.
 *
 * Every surface (web, mobile, WhatsApp) talks to this one app. Business
 * routes are added in later phases; the error envelope, the request ID, the
 * request log, and the CORS policy are established here so that those routes
 * inherit them.
 *
 * The order of the middleware matters:
 *
 *   1. the request ID — so that *every* later step can be traced;
 *   2. the request log — it reports the final status;
 *   3. CORS and the body parsers;
 *   4. the routes;
 *   5. the not-found handler;
 *   6. the error handler.
 */
export function createApp(options: AppOptions): Express {
  const app = express();
  const logger = createLogger(options.serviceName, options.logLevel ?? "info");
  const requestIdHeader = options.requestIdHeader ?? DEFAULT_REQUEST_ID_HEADER;

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use(requestIdMiddleware({ header: requestIdHeader }));
  app.use(requestLogger({ logger }));

  app.use(
    cors({
      origin: options.webOrigin,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", requestIdHeader],
      exposedHeaders: [requestIdHeader],
      maxAge: 600,
    }),
  );

  app.use(
    express.json({
      limit: options.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES,
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false }));

  if (options.sessionMiddleware !== undefined) {
    app.use(options.sessionMiddleware);
  }

  app.use(createHealthRouter(options));

  for (const router of options.routers ?? []) {
    app.use(router);
  }

  app.use((req: Request, res: Response) => {
    const body: ApiFailure = failure(
      "NOT_FOUND",
      `No route for ${req.method} ${req.path}`,
      undefined,
      requestIdOf(req),
    );
    res.status(404).json(body);
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = requestIdOf(req);

    // An authorization failure is an expected outcome, not a crash: the
    // backend refuses the action instead of the UI hiding it (AGENTS.md §4).
    if (err instanceof AuthorizationError) {
      const body: ApiFailure = failure(
        "FORBIDDEN",
        "You are not allowed to perform this action",
        { capability: err.capability },
        requestId,
      );
      res.status(403).json(body);
      return;
    }

    if (err instanceof UnauthenticatedError) {
      const body: ApiFailure = failure("UNAUTHORIZED", err.message, undefined, requestId);
      res.status(401).json(body);
      return;
    }

    if (err instanceof ApiError) {
      const body: ApiFailure = failure(err.code, err.message, err.details, requestId);
      res.status(err.status).json(body);
      return;
    }

    if (err instanceof AiDriverError) {
      const cat = err.classified.category;
      const status =
        cat === "REQUEST_INVALID"
          ? 400
          : cat === "CONTEXT_LIMIT"
            ? 413
            : cat === "SAFETY_REJECTION"
              ? 422
              : cat === "KEY_RATE_LIMITED" || cat === "KEY_QUOTA_EXCEEDED"
                ? 429
                : err.statusCode >= 500 || err.statusCode === 0
                  ? 503
                  : 502;
      const code =
        status === 400
          ? "BAD_REQUEST"
          : status === 422
            ? "UNPROCESSABLE_ENTITY"
            : status === 429
              ? "RATE_LIMITED"
              : "INTERNAL_ERROR";
      const body: ApiFailure = failure(
        code,
        err.classified.safeMessage,
        { category: cat },
        requestId,
      );
      res.status(status).json(body);
      return;
    }

    // The storage errors are outcomes, not crashes: a rejected file and a
    // missing object are answers the client can act on.
    const storageError = asStorageError(err);
    if (storageError !== undefined) {
      const body: ApiFailure = failure(
        storageError.code,
        storageError.message,
        storageError.details,
        requestId,
      );
      res.status(storageError.status).json(body);
      return;
    }

    // A malformed or oversized body is the caller's mistake, not a crash.
    const bodyParserError = asBodyParserError(err);
    if (bodyParserError !== undefined) {
      const body: ApiFailure = failure(
        bodyParserError.code,
        bodyParserError.message,
        undefined,
        requestId,
      );
      res.status(bodyParserError.status).json(body);
      return;
    }

    // Only the error *type* is logged. The message can echo request content
    // (for example a malformed body), so it is deliberately not recorded.
    logger.error("unhandled request error", {
      requestId,
      errorType: err instanceof Error ? err.name : typeof err,
    });

    const body: ApiFailure = failure(
      "INTERNAL_ERROR",
      "Unexpected server error",
      undefined,
      requestId,
    );
    res.status(500).json(body);
  });

  return app;
}

/**
 * Recognise the storage errors and map them onto the failure envelope.
 *
 * A rejected file is an answer, not a crash: the client gets a distinct,
 * machine-readable outcome and the permanent zone stays untouched
 * (AGENTS.md §5).
 */
function asStorageError(err: unknown):
  | {
      readonly status: number;
      readonly code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "UNPROCESSABLE_ENTITY";
      readonly message: string;
      readonly details?: unknown;
    }
  | undefined {
  if (err instanceof PromotionRejectedError) {
    return {
      status: 422,
      code: "UNPROCESSABLE_ENTITY",
      message: err.message,
      details: { reason: err.reason },
    };
  }
  if (err instanceof IntegrityCheckFailedError) {
    return {
      status: 409,
      code: "CONFLICT",
      message: "The stored file does not match the accepted result",
    };
  }
  if (err instanceof StorageObjectNotFoundError) {
    return {
      status: 404,
      code: "NOT_FOUND",
      message: "The requested file does not exist",
    };
  }
  if (err instanceof InvalidStorageKeyError) {
    return {
      status: 400,
      code: "BAD_REQUEST",
      message: "The file key is not valid",
    };
  }
  return undefined;
}

/**
 * Recognise the errors the body parser raises.
 *
 * They arrive as plain objects with a `type` property, so they are matched
 * by type rather than by `instanceof`.
 */
function asBodyParserError(err: unknown):
  | {
      readonly status: number;
      readonly code: "BAD_REQUEST" | "UNSUPPORTED_MEDIA_TYPE";
      readonly message: string;
    }
  | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }

  const candidate = err as { readonly type?: unknown; readonly status?: unknown };
  if (candidate.type === "entity.too.large") {
    return {
      status: 413,
      code: "BAD_REQUEST",
      message: "The request body is too large",
    };
  }
  if (candidate.type === "entity.parse.failed") {
    return {
      status: 400,
      code: "BAD_REQUEST",
      message: "The request body is not valid JSON",
    };
  }
  if (candidate.type === "encoding.unsupported" || candidate.type === "charset.unsupported") {
    return {
      status: 415,
      code: "UNSUPPORTED_MEDIA_TYPE",
      message: "The request encoding is not supported",
    };
  }
  return undefined;
}
