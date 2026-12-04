import { z } from "zod";

/**
 * Schema-validated environment configuration.
 *
 * Rules enforced here (see AGENTS.md §9):
 *   - every value is validated at boot, never at first use;
 *   - secrets are never part of the parsed, loggable shape;
 *   - production boots fail fast when a required secret is missing.
 */

const nodeEnvSchema = z.enum(["development", "test", "production"]);
const logLevelSchema = z.enum(["debug", "info", "warn", "error"]);
const storageDriverSchema = z.enum(["local", "s3"]);

export const envSchema = z.object({
  NODE_ENV: nodeEnvSchema.default("development"),
  LOG_LEVEL: logLevelSchema.default("info"),

  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  /** Header that carries the request ID in and out. */
  API_REQUEST_ID_HEADER: z.string().min(1).default("x-request-id"),
  /** Largest accepted JSON body, in bytes. */
  API_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),

  STORAGE_ROOT: z.string().min(1).default("./var/storage"),
  STORAGE_QUARANTINE_DIR: z.string().min(1).default("./var/storage/quarantine"),
  STORAGE_PERMANENT_DIR: z.string().min(1).default("./var/storage/permanent"),
  STORAGE_TEMP_TTL_HOURS: z.coerce.number().int().positive().default(24),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(26_214_400),
  /** Which storage adapter is used. `local` is the development default. */
  STORAGE_DRIVER: storageDriverSchema.default("local"),
  /** Bucket (and optional prefix) of the S3-compatible store. */
  STORAGE_S3_BUCKET: z.string().min(1).default("smartcampus"),
  STORAGE_S3_REGION: z.string().min(1).default("us-east-1"),
  STORAGE_S3_ENDPOINT: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().min(1).optional(),
  ),
  STORAGE_S3_FORCE_PATH_STYLE: z.stringbool().default(true),

  /** Default number of items per page. */
  PAGINATION_DEFAULT_PAGE_SIZE: z.coerce.number().int().positive().max(200).default(20),
  /** Largest number of items a client may ask for. */
  PAGINATION_MAX_PAGE_SIZE: z.coerce.number().int().positive().max(500).default(100),

  AI_SERVICE_URL: z.url().default("http://127.0.0.1:8000"),
  AI_REQUEST_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(60),
  AI_ALLOW_LOCAL_OLLAMA: z.stringbool().default(false),

  GOOGLE_REDIRECT_URI: z.url().default("http://localhost:4000/auth/google/callback"),
  SESSION_COOKIE_NAME: z.string().min(1).default("smartcampus_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().max(720).default(168),
  OAUTH_TRANSACTION_TTL_MINUTES: z.coerce.number().int().positive().max(30).default(10),
  OTP_TTL_MINUTES: z.coerce.number().int().positive().max(30).default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
  OTP_MAX_RESENDS: z.coerce.number().int().min(1).max(10).default(3),
});

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Variables that must be present in production. They are intentionally *not*
 * part of {@link envSchema}: the parsed shape is safe to log, while these
 * values are secret and are only checked for presence.
 */
export const REQUIRED_IN_PRODUCTION = [
  "DATABASE_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
] as const;

export class ConfigError extends Error {
  readonly missing: readonly string[];

  constructor(message: string, missing: readonly string[] = []) {
    super(message);
    this.name = "ConfigError";
    this.missing = missing;
  }
}

/** Environment variable names whose values must never be printed or logged. */
const SECRET_NAME_PATTERN = /(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL)/i;

export function isSecretName(name: string): boolean {
  return SECRET_NAME_PATTERN.test(name);
}

/**
 * Parse and validate the environment.
 *
 * @throws {ConfigError} when a value is invalid, or when a required
 * production variable is missing.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid environment configuration — ${issues}`);
  }

  if (parsed.data.NODE_ENV === "production") {
    const missing = REQUIRED_IN_PRODUCTION.filter((name) => {
      const value = source[name];
      return value === undefined || value.trim() === "";
    });
    if (missing.length > 0) {
      throw new ConfigError(
        `Missing required production configuration: ${missing.join(", ")}`,
        missing,
      );
    }
  }

  return parsed.data;
}

/**
 * Produce a log-safe snapshot of the environment. Secret-looking values are
 * replaced with a fixed marker rather than being masked by length.
 */
export function redactEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    output[name] = isSecretName(name) ? "[redacted]" : (value ?? "");
  }
  return output;
}
