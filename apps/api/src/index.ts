import { loadConfig } from "@smartcampus/config";
import { createApp } from "./app.js";
import { createLogger } from "./lib/logger.js";

const SERVICE_NAME = "api";
const VERSION = "0.1.0";

function main(): void {
  // The whole configuration is read and validated once, here. Nothing else
  // in the process touches `process.env` (AGENTS.md §9).
  const config = loadConfig();
  const logger = createLogger(SERVICE_NAME, config.logLevel);

  const app = createApp({
    serviceName: SERVICE_NAME,
    version: VERSION,
    webOrigin: config.api.webOrigin,
    logLevel: config.logLevel,
    requestIdHeader: config.api.requestIdHeader,
    bodyLimitBytes: config.api.bodyLimitBytes,
  });

  const server = app.listen(config.api.port, config.api.host, () => {
    logger.info("api listening", {
      host: config.api.host,
      port: config.api.port,
      nodeEnv: config.nodeEnv,
    });
  });

  const shutdown = (signal: string): void => {
    logger.info("shutting down", { signal });
    server.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

try {
  main();
} catch (error) {
  // Never echo configuration values — only the failure itself.
  console.error(
    JSON.stringify({
      level: "error",
      service: SERVICE_NAME,
      message: "failed to start api",
      reason: error instanceof Error ? error.message : "unknown error",
    }),
  );
  process.exit(1);
}
