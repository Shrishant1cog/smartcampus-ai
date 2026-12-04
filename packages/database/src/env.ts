import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

/**
 * Walk upward from `fromDir` to find the monorepo root `.env` file.
 * Works regardless of the caller's working directory or whether executed from
 * `src/` or compiled `dist/src/`.
 */
export function resolveRootEnvPath(
  fromDir: string = path.dirname(fileURLToPath(import.meta.url)),
): string | undefined {
  let current = path.resolve(fromDir);
  while (true) {
    const candidate = path.join(current, ".env");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export interface LoadDatabaseEnvOptions {
  readonly envPath?: string;
  readonly startDir?: string;
  readonly targetEnv?: NodeJS.ProcessEnv;
}

/**
 * Load missing environment variables from the monorepo root `.env` file without
 * overwriting variables already supplied by the caller's shell.
 */
export function loadDatabaseEnv(options: LoadDatabaseEnvOptions = {}): string | undefined {
  const envPath = options.envPath ?? resolveRootEnvPath(options.startDir);
  if (envPath === undefined || !existsSync(envPath)) {
    return undefined;
  }

  loadDotenv({
    path: envPath,
    override: false,
    ...(options.targetEnv !== undefined ? { processEnv: options.targetEnv } : {}),
    quiet: true,
  });

  return envPath;
}
