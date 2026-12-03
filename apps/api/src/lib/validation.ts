import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodType } from "zod";
import { ValidationError } from "./errors.js";

/**
 * Input validation.
 *
 * Every route that takes input validates it *before* the handler runs, so a
 * handler never has to defend itself against a malformed body, query, or
 * path parameter. The validated values are what the handler reads.
 *
 * A validation failure reports *where* the input was wrong, never *what* the
 * caller sent: the offending value may be personal data or a credential.
 */

export interface ValidationSchemas {
  readonly body?: ZodType;
  readonly query?: ZodType;
  readonly params?: ZodType;
}

/** The validated values of a request. */
export interface ValidatedValues {
  readonly body?: unknown;
  readonly query?: unknown;
  readonly params?: unknown;
}

/** A request that carries validated values. */
export interface ValidatedRequest extends Request {
  validated?: ValidatedValues;
}

/** One problem of a failed validation. */
export interface ValidationIssue {
  /** Where the problem is, e.g. `body.email`. */
  readonly path: string;
  readonly message: string;
}

/**
 * Build the list of problems of a failed validation.
 *
 * The offending values are intentionally left out.
 */
export function toValidationIssues(error: {
  readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[];
}): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.length === 0 ? "(root)" : issue.path.map(String).join("."),
    message: issue.message,
  }));
}

/**
 * Validate the input of a request.
 *
 * On success the parsed values are attached to the request. On failure the
 * request is rejected with a `ValidationError`, which the error handler
 * turns into the shared failure envelope.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const request = req as ValidatedRequest;
    const issues: ValidationIssue[] = [];
    const values: { body?: unknown; query?: unknown; params?: unknown } = {};

    if (schemas.body !== undefined) {
      const result = schemas.body.safeParse(request.body);
      if (result.success) {
        // The parsed body replaces the raw one, so a handler cannot read an
        // unvalidated value by accident.
        Object.defineProperty(request, "body", {
          value: result.data,
          writable: true,
          enumerable: true,
          configurable: true,
        });
        values.body = result.data;
      } else {
        issues.push(
          ...toValidationIssues(result.error).map((issue) => ({
            ...issue,
            path: `body.${issue.path}`,
          })),
        );
      }
    }

    if (schemas.query !== undefined) {
      const result = schemas.query.safeParse(request.query);
      if (result.success) {
        values.query = result.data;
      } else {
        issues.push(
          ...toValidationIssues(result.error).map((issue) => ({
            ...issue,
            path: `query.${issue.path}`,
          })),
        );
      }
    }

    if (schemas.params !== undefined) {
      const result = schemas.params.safeParse(request.params);
      if (result.success) {
        values.params = result.data;
      } else {
        issues.push(
          ...toValidationIssues(result.error).map((issue) => ({
            ...issue,
            path: `params.${issue.path}`,
          })),
        );
      }
    }

    if (issues.length > 0) {
      next(new ValidationError("The request input is not valid", { issues }));
      return;
    }

    request.validated = values;
    next();
  };
}

/**
 * The validated values of a request.
 *
 * @throws {Error} when the route was mounted without a validation step.
 */
export function validated<TValues extends ValidatedValues>(req: Request): TValues {
  const values = (req as ValidatedRequest).validated;
  if (values === undefined) {
    throw new Error("The request was not validated");
  }
  return values as TValues;
}
