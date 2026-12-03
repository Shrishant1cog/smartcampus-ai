export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Minimal structured logger (one JSON object per line).
 *
 * Callers must never pass a secret in `meta`. Use `redactEnv` from
 * `@smartcampus/config` when logging environment snapshots.
 */
export function createLogger(service: string, level: LogLevel = "info"): Logger {
  const threshold = LEVEL_ORDER[level];

  const emit = (entryLevel: LogLevel, message: string, meta?: Record<string, unknown>): void => {
    if (LEVEL_ORDER[entryLevel] < threshold) {
      return;
    }
    const payload = {
      level: entryLevel,
      service,
      message,
      time: new Date().toISOString(),
      ...(meta ? { meta } : {}),
    };
    const line = JSON.stringify(payload);
    if (entryLevel === "error") {
      console.error(line);
    } else if (entryLevel === "warn") {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (message, meta) => emit("debug", message, meta),
    info: (message, meta) => emit("info", message, meta),
    warn: (message, meta) => emit("warn", message, meta),
    error: (message, meta) => emit("error", message, meta),
  };
}
