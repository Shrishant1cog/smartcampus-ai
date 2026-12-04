import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Logger } from "./logger.js";
import { requestIdOf } from "./request-context.js";
import { runtimeMetrics } from "./runtime-metrics.js";

/**
 * Structured request logging.
 *
 * One JSON line per finished request. The line contains the request ID, the
 * method, the path, the status, and the duration — and nothing else. In
 * particular it contains no request body, no query values, and no headers:
 * those may carry personal data or credentials (AGENTS.md §9).
 */

export interface RequestLoggerOptions {
  readonly logger: Logger;
  /** Paths that are not logged (health probes, for example). */
  readonly skipPaths?: readonly string[];
}

const DEFAULT_SKIP_PATHS = ["/health"] as const;

export function requestLogger(options: RequestLoggerOptions): RequestHandler {
  const skipPaths = new Set(options.skipPaths ?? DEFAULT_SKIP_PATHS);

  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();

    res.on("finish", () => {
      const path = req.path;
      if (skipPaths.has(path)) {
        return;
      }

      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      runtimeMetrics.recordRequest(res.statusCode, durationMs);
      const level = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";

      options.logger[level]("request", {
        requestId: requestIdOf(req),
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      });
    });

    next();
  };
}
