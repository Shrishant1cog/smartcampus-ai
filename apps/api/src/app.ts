import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { AuthorizationError } from "@smartcampus/auth";
import { failure, type ApiFailure } from "@smartcampus/contracts";
import { createLogger, type LogLevel } from "./lib/logger.js";
import { createHealthRouter, type HealthRouterOptions } from "./routes/health.js";

export interface AppOptions extends HealthRouterOptions {
  /** Allowed browser origin for the web client. */
  readonly webOrigin: string;
  readonly logLevel?: LogLevel;
}

/**
 * Build the Express application.
 *
 * Every surface (web, mobile, WhatsApp) talks to this one app. Business
 * routes are added in later phases; the error envelope and CORS policy are
 * established here so those routes inherit them.
 */
export function createApp(options: AppOptions): Express {
  const app = express();
  const logger = createLogger(options.serviceName, options.logLevel ?? "info");

  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use(
    cors({
      origin: options.webOrigin,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  app.use(createHealthRouter(options));

  app.use((req: Request, res: Response) => {
    const body: ApiFailure = {
      ok: false,
      error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.path}` },
    };
    res.status(404).json(body);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // An authorization failure is an expected outcome, not a crash: the
    // backend refuses the action instead of the UI hiding it (AGENTS.md §4).
    if (err instanceof AuthorizationError) {
      const body: ApiFailure = failure("FORBIDDEN", "You are not allowed to perform this action", {
        capability: err.capability,
      });
      res.status(403).json(body);
      return;
    }

    // Only the error *type* is logged. The message can echo request content
    // (for example a malformed body), so it is deliberately not recorded.
    logger.error("unhandled request error", {
      errorType: err instanceof Error ? err.name : typeof err,
    });

    const body: ApiFailure = {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Unexpected server error" },
    };
    res.status(500).json(body);
  });

  return app;
}
