import type { AiErrorCategory, AiProviderType } from "@smartcampus/contracts";

export interface ClassifiedAiError {
  readonly category: AiErrorCategory;
  readonly statusCode: number;
  readonly providerErrorCode: string | null;
  readonly retryAfterMs: number | null;
  readonly safeMessage: string;
  readonly retrySameKey: boolean;
  readonly rotateKey: boolean;
  readonly fallbackModel: boolean;
  readonly fallbackProvider: boolean;
  readonly providerBillingBlock: boolean;
  readonly providerCooldown: boolean;
  readonly markKeyInvalid: boolean;
  readonly notifyAdmin: boolean;
  readonly isTimeoutAmbiguous: boolean;
}

export interface ClassifyProviderErrorInput {
  readonly providerType: AiProviderType;
  readonly statusCode: number;
  readonly bodyText: string;
  readonly headers?: Headers | Record<string, string | undefined>;
  readonly isNetworkError?: boolean;
  readonly isTimeout?: boolean;
}

const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const DEFAULT_PROVIDER_COOLDOWN_MS = 30_000;
const DEFAULT_BILLING_BLOCK_MS = 15 * 60_000;
const MAX_RETRY_AFTER_MS = 3_600_000;

export function redactAiSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(
      /\b(sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,})\b/g,
      "[redacted-key]",
    )
    .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]");
}

function getHeader(
  headers: Headers | Record<string, string | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? undefined;
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string | undefined>)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function parseDurationTokenMs(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  const msMatch = /^(\d+(?:\.\d+)?)ms$/.exec(trimmed);
  if (msMatch) return Math.ceil(Number(msMatch[1]));
  const secMatch = /^(\d+(?:\.\d+)?)s?$/.exec(trimmed);
  if (secMatch) return Math.ceil(Number(secMatch[1]) * 1000);
  const minSecMatch = /^(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(trimmed);
  if (minSecMatch && (minSecMatch[1] || minSecMatch[2])) {
    const mins = Number(minSecMatch[1] ?? 0);
    const secs = Number(minSecMatch[2] ?? 0);
    return Math.ceil((mins * 60 + secs) * 1000);
  }
  return null;
}

export function parseRetryAfterMs(
  headers: Headers | Record<string, string | undefined> | undefined,
  nowMs = Date.now(),
): number | null {
  const retryAfterMsHeader = getHeader(headers, "retry-after-ms");
  if (retryAfterMsHeader) {
    const parsed = Number(retryAfterMsHeader);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(Math.ceil(parsed), MAX_RETRY_AFTER_MS);
    }
  }

  const retryAfter = getHeader(headers, "retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.ceil(seconds * 1000), MAX_RETRY_AFTER_MS);
    }
    const dateMs = Date.parse(retryAfter);
    if (Number.isFinite(dateMs) && dateMs > nowMs) {
      return Math.min(dateMs - nowMs, MAX_RETRY_AFTER_MS);
    }
  }

  const resetHeaders = [
    "x-ratelimit-reset-requests",
    "x-ratelimit-reset-tokens",
    "anthropic-ratelimit-requests-reset",
  ];
  for (const name of resetHeaders) {
    const val = getHeader(headers, name);
    if (!val) continue;
    const dur = parseDurationTokenMs(val);
    if (dur !== null && dur > 0) {
      return Math.min(dur, MAX_RETRY_AFTER_MS);
    }
    const isoMs = Date.parse(val);
    if (Number.isFinite(isoMs) && isoMs > nowMs) {
      return Math.min(isoMs - nowMs, MAX_RETRY_AFTER_MS);
    }
  }

  return null;
}

interface ParsedProviderBody {
  readonly code: string | null;
  readonly type: string | null;
  readonly message: string;
}

function parseProviderBody(bodyText: string): ParsedProviderBody {
  const trimmed = bodyText.trim();
  if (!trimmed) return { code: null, type: null, message: "" };
  try {
    const json = JSON.parse(trimmed) as {
      error?: {
        code?: string | number;
        type?: string;
        status?: string;
        message?: string;
        details?: Array<{ reason?: string }>;
      };
      message?: string;
      type?: string;
    };
    const err = json.error;
    const detailReason = err?.details?.find((d) => typeof d.reason === "string")?.reason;
    return {
      code: err?.code !== undefined ? String(err.code) : (detailReason ?? err?.status ?? null),
      type: err?.type ?? json.type ?? null,
      message: err?.message ?? json.message ?? trimmed,
    };
  } catch {
    return { code: null, type: null, message: trimmed };
  }
}

/**
 * Centralized, provider-aware AI error classifier.
 * Inspects HTTP status, headers (`Retry-After`, rate-limit resets), and provider JSON error shapes.
 */
export function classifyProviderError(input: ClassifyProviderErrorInput): ClassifiedAiError {
  const { statusCode, headers, isNetworkError, isTimeout } = input;
  const parsed = parseProviderBody(input.bodyText);
  const codeLower = (parsed.code ?? "").toLowerCase();
  const typeLower = (parsed.type ?? "").toLowerCase();
  const msgLower = parsed.message.toLowerCase();
  const retryAfterMs = parseRetryAfterMs(headers);
  const safeSnippet = redactAiSecrets(parsed.message || input.bodyText).slice(0, 240);

  const make = (
    category: AiErrorCategory,
    overrides: Partial<
      Omit<ClassifiedAiError, "category" | "statusCode" | "providerErrorCode">
    > = {},
  ): ClassifiedAiError => ({
    category,
    statusCode,
    providerErrorCode:
      parsed.code ?? parsed.type ?? (statusCode > 0 ? `HTTP_${statusCode}` : "NETWORK"),
    retryAfterMs,
    safeMessage: safeSnippet || `Provider error (${category})`,
    retrySameKey: false,
    rotateKey: false,
    fallbackModel: false,
    fallbackProvider: false,
    providerBillingBlock: false,
    providerCooldown: false,
    markKeyInvalid: false,
    notifyAdmin: false,
    isTimeoutAmbiguous: false,
    ...overrides,
  });

  if (isTimeout || statusCode === 408 || statusCode === 504) {
    return make("NETWORK_ERROR", {
      retrySameKey: true,
      rotateKey: true,
      fallbackProvider: true,
      isTimeoutAmbiguous: true,
      safeMessage: safeSnippet || "AI provider request timed out",
    });
  }

  if (isNetworkError || statusCode === 0) {
    return make("NETWORK_ERROR", {
      retrySameKey: true,
      rotateKey: true,
      fallbackProvider: true,
      safeMessage: safeSnippet || "Network error communicating with AI provider",
    });
  }

  // Safety / content policy rejections must never rotate keys to bypass restrictions
  if (
    codeLower.includes("content_filter") ||
    codeLower.includes("safety") ||
    typeLower.includes("safety") ||
    msgLower.includes("safety") ||
    msgLower.includes("content policy") ||
    msgLower.includes("blocked by")
  ) {
    return make("SAFETY_REJECTION");
  }

  // Context length / payload too large
  if (
    statusCode === 413 ||
    codeLower === "context_length_exceeded" ||
    msgLower.includes("context length") ||
    msgLower.includes("maximum context") ||
    msgLower.includes("too many tokens") ||
    msgLower.includes("payload too large")
  ) {
    return make("CONTEXT_LIMIT");
  }

  // 429 quota exhaustion (check before generic billing keyword match on OpenAI messages)
  if (
    statusCode === 429 &&
    (codeLower === "insufficient_quota" ||
      msgLower.includes("exceeded your current quota") ||
      msgLower.includes("account quota"))
  ) {
    return make("KEY_QUOTA_EXCEEDED", {
      rotateKey: true,
      fallbackProvider: true,
      retryAfterMs: retryAfterMs ?? DEFAULT_BILLING_BLOCK_MS,
    });
  }

  // Billing / account payment failures (402 or explicit billing/credit messages)
  if (
    statusCode === 402 ||
    codeLower === "billing_not_active" ||
    codeLower === "insufficient_credits" ||
    msgLower.includes("credit balance is too low") ||
    msgLower.includes("billing") ||
    msgLower.includes("payment required")
  ) {
    return make("PROVIDER_BILLING_ERROR", {
      fallbackProvider: true,
      providerBillingBlock: true,
      retryAfterMs: retryAfterMs ?? DEFAULT_BILLING_BLOCK_MS,
      notifyAdmin: true,
    });
  }

  // 401 Unauthorized / invalid API key
  if (
    statusCode === 401 ||
    codeLower === "invalid_api_key" ||
    codeLower === "api_key_invalid" ||
    typeLower === "authentication_error" ||
    msgLower.includes("invalid api key") ||
    msgLower.includes("api key not valid")
  ) {
    return make("INVALID_KEY", {
      rotateKey: true,
      fallbackProvider: true,
      markKeyInvalid: true,
      notifyAdmin: true,
    });
  }

  // 403 Forbidden: distinguish key-specific, model-specific, vs account-wide permission errors
  if (statusCode === 403) {
    if (
      msgLower.includes("model") &&
      (msgLower.includes("access") || msgLower.includes("permission"))
    ) {
      return make("MODEL_UNAVAILABLE", {
        fallbackModel: true,
        fallbackProvider: true,
      });
    }
    if (
      msgLower.includes("organization") ||
      msgLower.includes("account") ||
      msgLower.includes("region")
    ) {
      return make("PROVIDER_UNAVAILABLE", {
        fallbackProvider: true,
        providerCooldown: true,
        retryAfterMs: retryAfterMs ?? DEFAULT_PROVIDER_COOLDOWN_MS,
      });
    }
    return make("KEY_PERMISSION_ERROR", {
      rotateKey: true,
      fallbackProvider: true,
    });
  }

  // 404 Model Not Found
  if (
    statusCode === 404 ||
    codeLower === "model_not_found" ||
    typeLower === "not_found_error" ||
    (msgLower.includes("model") && msgLower.includes("not found"))
  ) {
    return make("MODEL_UNAVAILABLE", {
      fallbackModel: true,
      fallbackProvider: true,
    });
  }

  // 429 Rate limit / quota exhaustion
  if (
    statusCode === 429 ||
    typeLower === "rate_limit_error" ||
    codeLower === "rate_limit_exceeded"
  ) {
    const isQuota =
      codeLower === "insufficient_quota" ||
      msgLower.includes("exceeded your current quota") ||
      msgLower.includes("account quota");
    if (isQuota) {
      return make("KEY_QUOTA_EXCEEDED", {
        rotateKey: true,
        fallbackProvider: true,
        retryAfterMs: retryAfterMs ?? DEFAULT_BILLING_BLOCK_MS,
      });
    }
    return make("KEY_RATE_LIMITED", {
      rotateKey: true,
      fallbackProvider: true,
      retryAfterMs: retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS,
    });
  }

  // 400 / 422 Request or capability problem (never rotate keys)
  if (statusCode === 400 || statusCode === 422 || typeLower === "invalid_request_error") {
    return make("REQUEST_INVALID");
  }

  // 503 Service Unavailable / Anthropic 529 Overloaded
  if (statusCode === 503 || statusCode === 529 || typeLower === "overloaded_error") {
    return make(
      statusCode === 529 || typeLower === "overloaded_error"
        ? "PROVIDER_OVERLOADED"
        : "PROVIDER_UNAVAILABLE",
      {
        retrySameKey: true,
        rotateKey: true,
        fallbackProvider: true,
        providerCooldown: true,
        retryAfterMs: retryAfterMs ?? DEFAULT_PROVIDER_COOLDOWN_MS,
      },
    );
  }

  // 500 / 502 Transient server errors
  if (statusCode >= 500) {
    return make("PROVIDER_OVERLOADED", {
      retrySameKey: true,
      rotateKey: true,
      fallbackProvider: true,
    });
  }

  return make("UNKNOWN_ERROR", {
    fallbackProvider: true,
  });
}
