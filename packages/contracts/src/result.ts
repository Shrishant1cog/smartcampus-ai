/**
 * Generic API envelope shared by every SmartCampus AI surface.
 *
 * The web client, the mobile client, and the WhatsApp channel all consume the
 * same envelope, so a response shape never has to be re-invented per client.
 */

/** Stable, machine-readable error codes. */
export const ERROR_CODES = [
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "UNPROCESSABLE_ENTITY",
  "UNSUPPORTED_MEDIA_TYPE",
  "VALIDATION_FAILED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiError {
  readonly code: ErrorCode;
  /** Human-readable message. Never include a secret or stack trace. */
  readonly message: string;
  readonly details?: unknown;
}

export interface ApiSuccess<TData> {
  readonly ok: true;
  readonly data: TData;
}

export interface ApiFailure {
  readonly ok: false;
  readonly error: ApiError;
  /**
   * The identifier of the request that failed.
   *
   * It is echoed in the `x-request-id` header as well, so a user can quote
   * it in a bug report and the backend can find the matching log line.
   */
  readonly requestId?: string;
}

export type ApiResult<TData> = ApiSuccess<TData> | ApiFailure;

export function success<TData>(data: TData): ApiSuccess<TData> {
  return { ok: true, data };
}

export function failure(
  code: ErrorCode,
  message: string,
  details?: unknown,
  requestId?: string,
): ApiFailure {
  const error: ApiError = details === undefined ? { code, message } : { code, message, details };
  return requestId === undefined ? { ok: false, error } : { ok: false, error, requestId };
}
