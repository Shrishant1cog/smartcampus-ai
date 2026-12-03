import type { AiAnalysisResult } from "./adapters.js";

export interface ExtendedAiAnalysisResult extends AiAnalysisResult {
  readonly isAcademicRelevant: boolean;
  readonly moduleName: string | null;
  readonly generatedFilename: string;
  readonly summary: string;
  readonly pagesAnalyzed: number;
  readonly totalPages: number | null;
  readonly model: string;
  readonly promptVersion: string;
  readonly rawOutput: Record<string, unknown>;
}

export type AcceptanceGateDecision =
  | {
      readonly status: "accepted";
      readonly subjectId: string;
      readonly generatedFilename: string;
    }
  | {
      readonly status: "needs_review";
      readonly reason: string;
      readonly message: string;
    }
  | {
      readonly status: "rejected";
      readonly reason: string;
      readonly message: string;
    };

export interface AcceptanceGateInput {
  readonly analysis: ExtendedAiAnalysisResult;
  readonly catalogSubjectIds: ReadonlySet<string>;
  readonly confidenceThreshold?: number;
}

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.7;

/**
 * Backend AI Acceptance Gate (AGENTS.md §5, §6, ADR-0015).
 *
 * AI output is strictly input to this gate, never the final authority.
 */
export function evaluateAcceptanceGate(input: AcceptanceGateInput): AcceptanceGateDecision {
  const threshold = input.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  const { analysis, catalogSubjectIds } = input;

  if (!analysis.isAcademicRelevant) {
    return {
      status: "rejected",
      reason: "irrelevant_content",
      message: "The uploaded file is not academically relevant and was rejected.",
    };
  }

  const confidence = analysis.confidence ?? 0;
  const subjectValid =
    analysis.subjectResolved &&
    analysis.subjectId !== undefined &&
    catalogSubjectIds.has(analysis.subjectId);

  if (!subjectValid || confidence < threshold || analysis.generatedFilename.trim() === "") {
    return {
      status: "needs_review",
      reason: "insufficient_confidence_or_unresolved_subject",
      message:
        "The document looks academic, but subject or classification confidence is too low; queued for review.",
    };
  }

  return {
    status: "accepted",
    subjectId: analysis.subjectId!,
    generatedFilename: analysis.generatedFilename,
  };
}
