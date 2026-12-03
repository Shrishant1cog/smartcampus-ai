import type { AcceptedProcessingResult, ProcessingResult } from "./adapter.js";

/**
 * The decision of the acceptance gate.
 *
 * The helpers below answer two questions about a decision that arrives from
 * outside the type system — from a request body, from a queue message, or
 * from a test:
 *
 *   - is it an explicit acceptance? (only then may a file be promoted)
 *   - what was the rejection about? (the reason is surfaced to the caller)
 */

/** The default reason of a decision that is not an acceptance. */
export const DEFAULT_REJECTION_REASON = "not_accepted";

/** The default message of a decision that is not an acceptance. */
export const DEFAULT_REJECTION_MESSAGE = "The file was not accepted by the processing gate";

/** Whether the decision is an explicit acceptance. */
export function isAcceptedResult(decision: unknown): decision is AcceptedProcessingResult {
  if (typeof decision !== "object" || decision === null) {
    return false;
  }
  const candidate = decision as { outcome?: unknown; fileId?: unknown };
  return candidate.outcome === "accepted" && typeof candidate.fileId === "string";
}

/**
 * The reason of a rejected decision.
 *
 * A decision that is not an acceptance at all gets the default reason, so
 * the caller always has something to report.
 */
export function rejectionReason(decision: ProcessingResult | undefined): string {
  if (typeof decision !== "object" || decision === null) {
    return DEFAULT_REJECTION_REASON;
  }
  const candidate = decision as { outcome?: unknown; reason?: unknown };
  if (candidate.outcome !== "rejected" || typeof candidate.reason !== "string") {
    return DEFAULT_REJECTION_REASON;
  }
  return candidate.reason;
}

/** The human-readable message of a rejected decision. */
export function rejectionMessage(decision: ProcessingResult | undefined): string {
  if (typeof decision !== "object" || decision === null) {
    return DEFAULT_REJECTION_MESSAGE;
  }
  const candidate = decision as { outcome?: unknown; message?: unknown };
  if (candidate.outcome !== "rejected" || typeof candidate.message !== "string") {
    return DEFAULT_REJECTION_MESSAGE;
  }
  return candidate.message;
}
