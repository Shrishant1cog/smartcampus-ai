/**
 * Pagination contract.
 *
 * Every list endpoint of the API returns the same shape, so the web client,
 * the mobile client, and the WhatsApp channel can render a list without
 * re-implementing the paging logic (AGENTS.md §3, rule 3).
 */

/** The metadata of a page of results. */
export interface PageMeta {
  /** 1-based page number. */
  readonly page: number;
  /** Number of items per page. */
  readonly pageSize: number;
  /** Total number of items, when the endpoint knows it. */
  readonly totalItems?: number;
  /** Total number of pages, when the endpoint knows it. */
  readonly totalPages?: number;
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
}

/** A page of results. */
export interface Paginated<TItem> {
  readonly items: readonly TItem[];
  readonly meta: PageMeta;
}

/**
 * Build a page of results.
 *
 * `totalItems` is optional: an endpoint that does not count its rows simply
 * omits it, and the client then relies on `hasNext` alone.
 */
export function paginated<TItem>(
  items: readonly TItem[],
  options: {
    readonly page: number;
    readonly pageSize: number;
    readonly totalItems?: number;
  },
): Paginated<TItem> {
  const totalItems = options.totalItems;
  const totalPages =
    totalItems === undefined ? undefined : Math.max(1, Math.ceil(totalItems / options.pageSize));

  return {
    items,
    meta: {
      page: options.page,
      pageSize: options.pageSize,
      ...(totalItems === undefined ? {} : { totalItems }),
      ...(totalPages === undefined ? {} : { totalPages }),
      hasNext: totalPages === undefined ? false : options.page < totalPages,
      hasPrevious: options.page > 1,
    },
  };
}
