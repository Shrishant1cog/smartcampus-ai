import { z } from "zod";
import { ValidationError } from "./errors.js";

/**
 * Pagination.
 *
 * One helper for every list endpoint of the API, so that every client sees
 * the same page size, the same limits, and the same error for a bad page
 * number (AGENTS.md §3, rule 3).
 */

/** The limits of the pagination. */
export interface PaginationLimits {
  /** Number of items per page when the caller does not ask for one. */
  readonly defaultPageSize: number;
  /** Largest page size a caller may ask for. */
  readonly maxPageSize: number;
}

/** A resolved page request. */
export interface PageRequest {
  /** 1-based page number. */
  readonly page: number;
  readonly pageSize: number;
  /** Number of rows to skip. */
  readonly offset: number;
  /** Number of rows to read. */
  readonly limit: number;
}

/**
 * The query schema of a list endpoint.
 *
 * `page` is 1-based, `pageSize` is capped by the configured maximum.
 */
export function paginationQuerySchema(limits: PaginationLimits): z.ZodType<{
  page: number;
  pageSize: number;
}> {
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(limits.maxPageSize)
      .default(limits.defaultPageSize),
  });
}

/**
 * Turn validated query values into a page request.
 *
 * @throws {ValidationError} when the values are outside the allowed range.
 */
export function toPageRequest(
  input: { readonly page?: number; readonly pageSize?: number },
  limits: PaginationLimits,
): PageRequest {
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? limits.defaultPageSize;

  if (!Number.isInteger(page) || page < 1) {
    throw new ValidationError("The page number must be a positive integer", {
      issues: [{ path: "query.page", message: "must be a positive integer" }],
    });
  }
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > limits.maxPageSize) {
    throw new ValidationError(`The page size must be between 1 and ${limits.maxPageSize}`, {
      issues: [{ path: "query.pageSize", message: `must be between 1 and ${limits.maxPageSize}` }],
    });
  }

  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}
