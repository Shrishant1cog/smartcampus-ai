import { loadEnv } from "@smartcampus/config";
import { createApp } from "./app.js";
import { createLogger } from "./lib/logger.js";

const SERVICE_NAME = "api";
const VERSION = "0.1.0";

function main(): void {
  const env = loadEnv();
  const logger = createLogger(SERVICE_NAME, env.LOG_LEVEL);

  const app = createApp({
    serviceName: SERVICE_NAME,
    version: VERSION,
    webOrigin: env.WEB_ORIGIN,
    logLevel: env.LOG_LEVEL,
  });

  const server = app.listen(env.API_PORT, env.API_HOST, () => {
    logger.info("api listening", {
      host: env.API_HOST,
      port: env.API_PORT,
      nodeEnv: env.NODE_ENV,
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
