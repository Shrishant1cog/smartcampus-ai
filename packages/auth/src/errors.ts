/**
 * Authorization failure.
 *
 * The API maps this to the shared failure envelope with code `FORBIDDEN`.
 * The message never contains resource contents — only the capability and the
 * scope that was missing.
 */
export class AuthorizationError extends Error {
  readonly capability: string;
  readonly reason: string;

  constructor(capability: string, reason: string) {
    super(`Not authorized for "${capability}": ${reason}`);
    this.name = "AuthorizationError";
    this.capability = capability;
    this.reason = reason;
  }
}

/** The caller is not authenticated at all (no resolved principal). */
export class UnauthenticatedError extends Error {
  constructor(message = "Authentication is required") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}
