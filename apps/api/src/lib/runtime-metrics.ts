export interface AppTrafficSnapshot {
  readonly requests: number;
  readonly errors: number;
  readonly avgLatencyMs: number;
  readonly guestVisits: number;
}

class RuntimeMetricsStore {
  private totalRequests = 0;
  private totalErrors = 0;
  private totalLatencyMs = 0;
  private guestVisits = 0;

  recordRequest(statusCode: number, durationMs: number): void {
    this.totalRequests += 1;
    if (statusCode >= 500 || statusCode === 401 || statusCode === 403) {
      if (statusCode >= 500) {
        this.totalErrors += 1;
      }
    }
    this.totalLatencyMs += Math.max(0, durationMs);
  }

  recordGuestVisit(): void {
    this.guestVisits += 1;
  }

  snapshot(): AppTrafficSnapshot {
    return {
      requests: this.totalRequests,
      errors: this.totalErrors,
      avgLatencyMs:
        this.totalRequests > 0 ? Math.round(this.totalLatencyMs / this.totalRequests) : 0,
      guestVisits: this.guestVisits,
    };
  }
}

export const runtimeMetrics = new RuntimeMetricsStore();
