import { randomUUID } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Request IDs.
 *
 * Every request gets an identifier that is returned in a response header and
 * written into every log line of that request. A user can quote the
 * identifier in a bug report, and the backend can find the exact log lines
 * without guessing from timestamps.
 *
 * The identifier is taken from the `x-request-id` header when the caller
 * sends a sane one, so a trace can span several services. A caller-supplied
 * value is never trusted blindly: it is validated first, because the value
 * ends up in a log file.
 */

/** The default header that carries the request ID. */
export const DEFAULT_REQUEST_ID_HEADER = "x-request-id";

/** Longest accepted request ID. */
export const MAX_REQUEST_ID_LENGTH = 128;

/** A request ID may only contain letters, digits, dash, and underscore. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/** A request that carries an identifier. */
export interface RequestWithId extends Request {
  requestId?: string;
}

/** Whether a caller-supplied request ID is acceptable. */
export function isAcceptableRequestId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_REQUEST_ID_LENGTH &&
    REQUEST_ID_PATTERN.test(value)
  );
}

/** Create a request ID. */
export function createRequestId(): string {
  return randomUUID();
}

export interface RequestIdOptions {
  /** The header to read and write. Defaults to `x-request-id`. */
  readonly header?: string;
}

/**
 * Assign a request ID to every request.
 *
 * The ID is written to the response header as well, so the client always
 * learns it — even when the request fails.
 */
export function requestIdMiddleware(options: RequestIdOptions = {}): RequestHandler {
  const header = (options.header ?? DEFAULT_REQUEST_ID_HEADER).toLowerCase();

  return (req: RequestWithId, res: Response, next: NextFunction): void => {
    const supplied = req.headers[header];
    const candidate = Array.isArray(supplied) ? supplied[0] : supplied;
    const requestId = isAcceptableRequestId(candidate) ? candidate : createRequestId();

    req.requestId = requestId;
    res.setHeader(header, requestId);
    next();
  };
}

/** The request ID of a request, or a placeholder when it has none. */
export function requestIdOf(req: Request): string {
  const value = (req as RequestWithId).requestId;
  return value ?? "unknown";
}
