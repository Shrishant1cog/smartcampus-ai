import type { ErrorCode } from "@smartcampus/contracts";

/**
 * The errors the API raises.
 *
 * Every error carries the HTTP status and the machine-readable code of the
 * shared failure envelope, so the error handler never has to guess, and a
 * client can react to the code instead of parsing a message (AGENTS.md §3,
 * rule 2).
 *
 * The message is written for the person who reads it; it never contains a
 * stack trace, a secret, or the content of a request.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

/** The request body, query, or path parameters did not pass validation. */
export class ValidationError extends ApiError {
  constructor(message: string, details?: unknown) {
    super(400, "VALIDATION_FAILED", message, details);
    this.name = "ValidationError";
  }
}

/** The request itself was malformed. */
export class BadRequestError extends ApiError {
  constructor(message: string, details?: unknown) {
    super(400, "BAD_REQUEST", message, details);
    this.name = "BadRequestError";
  }
}

/** The caller is not authenticated. */
export class UnauthenticatedRequestError extends ApiError {
  constructor(message = "Authentication is required") {
    super(401, "UNAUTHORIZED", message);
    this.name = "UnauthenticatedRequestError";
  }
}

/** The resource does not exist. */
export class NotFoundError extends ApiError {
  constructor(message = "The requested resource does not exist", details?: unknown) {
    super(404, "NOT_FOUND", message, details);
    this.name = "NotFoundError";
  }
}

/** The request conflicts with the current state of the resource. */
export class ConflictError extends ApiError {
  constructor(message: string, details?: unknown) {
    super(409, "CONFLICT", message, details);
    this.name = "ConflictError";
  }
}

/** The media type of the upload is not supported. */
export class UnsupportedMediaTypeError extends ApiError {
  constructor(message: string, details?: unknown) {
    super(415, "UNSUPPORTED_MEDIA_TYPE", message, details);
    this.name = "UnsupportedMediaTypeError";
  }
}

/** The caller sent too many requests. */
export class RateLimitedError extends ApiError {
  constructor(message = "Too many requests") {
    super(429, "RATE_LIMITED", message);
    this.name = "RateLimitedError";
  }
}
