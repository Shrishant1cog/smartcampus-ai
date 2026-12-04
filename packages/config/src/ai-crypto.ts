import crypto from "node:crypto";
import { ConfigError } from "./env.js";

const DEV_FALLBACK_AI_KEY = "smartcampus-dev-ai-credentials-key-do-not-use-in-prod-32b";
const DEV_FALLBACK_WA_SESSION_KEY = "smartcampus-dev-whatsapp-session-key-do-not-use-in-prod-32b";

function deriveAes256Key(masterSecret: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(masterSecret)) {
    return Buffer.from(masterSecret, "hex");
  }
  return crypto.createHash("sha256").update(masterSecret, "utf8").digest();
}

/**
 * Load the AES-256-GCM master key for encrypting AI provider API keys at rest.
 * In production, `AI_CREDENTIALS_ENCRYPTION_KEY` must be at least 32 chars.
 */
export function loadAiCredentialsMasterKey(source: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = source["AI_CREDENTIALS_ENCRYPTION_KEY"]?.trim();
  const nodeEnv = source["NODE_ENV"] ?? "development";

  if (nodeEnv === "production") {
    if (!raw || raw.length < 32) {
      throw new ConfigError(
        "Missing or weak AI_CREDENTIALS_ENCRYPTION_KEY in production (must be at least 32 characters)",
        ["AI_CREDENTIALS_ENCRYPTION_KEY"],
      );
    }
  }

  return deriveAes256Key(raw && raw.length > 0 ? raw : DEV_FALLBACK_AI_KEY);
}

/**
 * Load the dedicated AES-256-GCM master key for encrypting WhatsApp Baileys
 * session credentials and Signal keys at rest. Never reuses AI_CREDENTIALS_ENCRYPTION_KEY.
 */
export function loadWhatsAppSessionMasterKey(source: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = source["WHATSAPP_SESSION_ENCRYPTION_KEY"]?.trim();
  const nodeEnv = source["NODE_ENV"] ?? "development";

  if (nodeEnv === "production") {
    if (!raw || raw.length < 32) {
      throw new ConfigError(
        "Missing or weak WHATSAPP_SESSION_ENCRYPTION_KEY in production (must be at least 32 characters)",
        ["WHATSAPP_SESSION_ENCRYPTION_KEY"],
      );
    }
  }

  return deriveAes256Key(raw && raw.length > 0 ? raw : DEV_FALLBACK_WA_SESSION_KEY);
}

/**
 * Encrypt an API key using AES-256-GCM authenticated encryption.
 * Output format: `v1:<ivHex>:<authTagHex>:<ciphertextHex>`.
 */
export function encryptAiSecret(plaintext: string, masterKey: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypt an AES-256-GCM encrypted API key.
 */
export function decryptAiSecret(encoded: string, masterKey: Buffer): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unsupported encrypted secret format");
  }
  const iv = Buffer.from(parts[1]!, "hex");
  const tag = Buffer.from(parts[2]!, "hex");
  const ciphertext = Buffer.from(parts[3]!, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/** Mask an API key for display (e.g., `gsk_••••a1b2`). Never returns full key. */
export function maskAiSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length <= 8) {
    return "••••";
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  // Cloud metadata & link-local (169.254.0.0/16) and RFC1918 private IPv4 ranges
  if (/^169\.254\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(host)) {
    return true;
  }
  return false;
}

/**
 * Validate a custom AI provider base URL against SSRF and insecure transport rules.
 * Local Ollama endpoints are permitted ONLY when `providerType === "ollama"` AND
 * `allowLocalOllama === true`.
 */
export function validateProviderBaseUrl(
  rawUrl: string,
  options: { readonly providerType: string; readonly allowLocalOllama?: boolean },
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid provider base URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Provider base URL must not embed credentials");
  }

  const isLocal = isPrivateOrMetadataHost(parsed.hostname);
  if (options.providerType === "ollama" && isLocal) {
    if (!options.allowLocalOllama) {
      throw new Error("Local Ollama endpoints require AI_ALLOW_LOCAL_OLLAMA=true on the server");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Ollama URL must use http or https");
    }
    return parsed.toString().replace(/\/+$/, "");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Custom provider base URL must use HTTPS");
  }
  if (isLocal) {
    throw new Error("Custom provider base URL cannot target private or metadata addresses");
  }
  return parsed.toString().replace(/\/+$/, "");
}
