import { ConfigError } from "./env.js";

/**
 * Runtime secrets used by authentication and OTP hashing.
 *
 * Kept separate from {@link AppConfig} (ADR-0008) so secrets are never part
 * of any serializable or loggable configuration object.
 */
export interface AuthSecrets {
  readonly otpHmacSecret: string;
  readonly googleClientId?: string;
  readonly googleClientSecret?: string;
}

const DEV_FALLBACK_OTP_HMAC_SECRET = "smartcampus-dev-otp-hmac-secret-do-not-use-in-prod";

function readNonEmpty(source: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Load authentication secrets from the environment.
 *
 * In production, `OTP_HMAC_SECRET` is mandatory and must be at least 32
 * characters long. In development/test, a deterministic fallback is used if
 * unset so local test suites do not require a `.env` file.
 */
export function loadAuthSecrets(source: NodeJS.ProcessEnv = process.env): AuthSecrets {
  const nodeEnv = source.NODE_ENV ?? "development";
  const otpHmacSecret = readNonEmpty(source, "OTP_HMAC_SECRET");

  if (nodeEnv === "production") {
    if (otpHmacSecret === undefined || otpHmacSecret.length < 32) {
      throw new ConfigError(
        "Missing or weak OTP_HMAC_SECRET in production (must be at least 32 characters)",
        ["OTP_HMAC_SECRET"],
      );
    }
  }

  const googleClientId = readNonEmpty(source, "GOOGLE_CLIENT_ID");
  const googleClientSecret = readNonEmpty(source, "GOOGLE_CLIENT_SECRET");

  return {
    otpHmacSecret: otpHmacSecret ?? DEV_FALLBACK_OTP_HMAC_SECRET,
    ...(googleClientId === undefined ? {} : { googleClientId }),
    ...(googleClientSecret === undefined ? {} : { googleClientSecret }),
  };
}
