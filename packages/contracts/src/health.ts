/**
 * Health contract — used by the API, the AI service, and deployment probes.
 */

export const HEALTH_STATUS = ["ok", "degraded"] as const;

export type HealthStatus = (typeof HEALTH_STATUS)[number];

export interface HealthPayload {
  readonly status: HealthStatus;
  /** Logical service name, e.g. "api" or "ai-service". */
  readonly service: string;
  readonly version: string;
  readonly uptimeSeconds: number;
}
