import type { HealthPayload } from "@smartcampus/contracts";
import { Router } from "express";

export interface HealthRouterOptions {
  readonly serviceName: string;
  readonly version: string;
}

/**
 * Liveness/readiness probe. Kept dependency-free so it stays available even
 * when a downstream service is degraded.
 */
export function createHealthRouter(options: HealthRouterOptions): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get("/health", (_req, res) => {
    const payload: HealthPayload = {
      status: "ok",
      service: options.serviceName,
      version: options.version,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    };
    res.status(200).json(payload);
  });

  return router;
}
