import type { AppEnv } from "./env.js";
import { loadEnv } from "./env.js";

/**
 * The centralized configuration.
 *
 * Every service reads its settings from this one object instead of reaching
 * into `process.env` on its own. Three properties follow from that:
 *
 *   - the shape is validated once, at boot (see `env.ts`);
 *   - the shape contains no secret, so it can be logged as it is;
 *   - a value that is needed in two places has exactly one definition.
 *
 * The secrets (OAuth client secret, AI API key, S3 credentials) are *not*
 * part of this shape. They are read where they are used, and never logged.
 */

export type NodeEnv = "development" | "test" | "production";
export type LogLevel = "debug" | "info" | "warn" | "error";
export type StorageDriver = "local" | "s3";

export interface ApiConfig {
  readonly host: string;
  readonly port: number;
  /** Allowed browser origin of the web client. */
  readonly webOrigin: string;
  /** Header that carries the request ID in and out. */
  readonly requestIdHeader: string;
  /** Largest accepted JSON body, in bytes. */
  readonly bodyLimitBytes: number;
}

export interface LocalStorageConfig {
  /** Root of the quarantine (temporary) zone. */
  readonly quarantineRoot: string;
  /** Root of the permanent zone. */
  readonly permanentRoot: string;
}

export interface S3StorageConfig {
  readonly bucket: string;
  readonly region: string;
  /** Custom endpoint, e.g. `http://localhost:9000` for MinIO. */
  readonly endpoint?: string;
  /** Path-style addressing — required by most self-hosted S3 services. */
  readonly forcePathStyle: boolean;
}

export interface StorageConfig {
  readonly driver: StorageDriver;
  readonly local: LocalStorageConfig;
  readonly s3: S3StorageConfig;
  /** How long a quarantined file may live, in hours. */
  readonly temporaryTtlHours: number;
  /** Largest accepted upload, in bytes. */
  readonly maxUploadBytes: number;
}

export interface PaginationConfig {
  readonly defaultPageSize: number;
  readonly maxPageSize: number;
}

export interface AiConfig {
  readonly baseUrl: string;
  readonly timeoutSeconds: number;
}

export interface AuthConfig {
  readonly googleRedirectUri: string;
  readonly sessionCookieName: string;
  readonly sessionTtlHours: number;
  readonly oauthTransactionTtlMinutes: number;
  readonly otpTtlMinutes: number;
  readonly otpMaxAttempts: number;
  readonly otpResendCooldownSeconds: number;
  readonly otpMaxResends: number;
}

export interface AppConfig {
  readonly nodeEnv: NodeEnv;
  readonly logLevel: LogLevel;
  readonly api: ApiConfig;
  readonly storage: StorageConfig;
  readonly pagination: PaginationConfig;
  readonly ai: AiConfig;
  readonly auth: AuthConfig;
}

/**
 * Build the configuration from a validated environment.
 *
 * Exported separately from {@link loadConfig} so that a test can build a
 * configuration without touching `process.env`.
 */
export function buildConfig(env: AppEnv): AppConfig {
  return {
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    api: {
      host: env.API_HOST,
      port: env.API_PORT,
      webOrigin: env.WEB_ORIGIN,
      requestIdHeader: env.API_REQUEST_ID_HEADER.toLowerCase(),
      bodyLimitBytes: env.API_BODY_LIMIT_BYTES,
    },
    storage: {
      driver: env.STORAGE_DRIVER,
      local: {
        quarantineRoot: env.STORAGE_QUARANTINE_DIR,
        permanentRoot: env.STORAGE_PERMANENT_DIR,
      },
      s3: {
        bucket: env.STORAGE_S3_BUCKET,
        region: env.STORAGE_S3_REGION,
        ...(env.STORAGE_S3_ENDPOINT === undefined ? {} : { endpoint: env.STORAGE_S3_ENDPOINT }),
        forcePathStyle: env.STORAGE_S3_FORCE_PATH_STYLE,
      },
      temporaryTtlHours: env.STORAGE_TEMP_TTL_HOURS,
      maxUploadBytes: env.MAX_UPLOAD_BYTES,
    },
    pagination: {
      defaultPageSize: env.PAGINATION_DEFAULT_PAGE_SIZE,
      maxPageSize: env.PAGINATION_MAX_PAGE_SIZE,
    },
    ai: {
      baseUrl: env.AI_SERVICE_URL,
      timeoutSeconds: env.AI_REQUEST_TIMEOUT_SECONDS,
    },
    auth: {
      googleRedirectUri: env.GOOGLE_REDIRECT_URI,
      sessionCookieName: env.SESSION_COOKIE_NAME,
      sessionTtlHours: env.SESSION_TTL_HOURS,
      oauthTransactionTtlMinutes: env.OAUTH_TRANSACTION_TTL_MINUTES,
      otpTtlMinutes: env.OTP_TTL_MINUTES,
      otpMaxAttempts: env.OTP_MAX_ATTEMPTS,
      otpResendCooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
      otpMaxResends: env.OTP_MAX_RESENDS,
    },
  };
}

/**
 * Read and validate the environment, then build the configuration.
 *
 * @throws {ConfigError} when the environment is invalid — the process fails
 * at boot instead of misbehaving later.
 */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  return buildConfig(loadEnv(source));
}
