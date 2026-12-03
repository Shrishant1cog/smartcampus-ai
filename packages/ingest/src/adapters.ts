/**
 * Ingestion adapter seams.
 *
 * SCOPE OF THIS PACKAGE (Phase 1B): interface definitions only.
 *
 * The pipeline order below is fixed by AGENTS.md §5 and must not be reordered:
 *
 *   quarantine → technical validation → extraction/OCR → AI analysis
 *             → AI acceptance gate → promote (accept) | delete (reject)
 *
 * Each stage is an adapter so a new format, OCR engine, or AI provider is
 * added by implementing an interface — never by adding conditionals to the
 * core pipeline.
 *
 * Concrete adapters, the acceptance gate, and the rejection reasons are a
 * later task (BUILD_PLAN Phase 4).
 */

/** Upload categories the pipeline understands. */
export const UPLOAD_KINDS = [
  "pdf",
  "image",
  "word_document",
  "spreadsheet",
  "presentation",
  "text",
  "unknown",
] as const;

export type UploadKind = (typeof UPLOAD_KINDS)[number];

export interface UploadPayload {
  readonly filename: string;
  /** Client-declared MIME type. Untrusted — validation must not rely on it. */
  readonly declaredMimeType: string;
  readonly bytes: Uint8Array;
}

export interface ValidationOutcome {
  /** False when the file is unsupported, corrupt, or otherwise invalid. */
  readonly accepted: boolean;
  readonly kind: UploadKind;
  /** MIME type detected from the file's actual content. */
  readonly detectedMimeType?: string;
  /** Machine-readable rejection reason, e.g. "unsupported_type". */
  readonly reason?: string;
  /** Human-readable, user-safe explanation of the rejection. */
  readonly message?: string;
}

export interface ValidationAdapter {
  validate(payload: UploadPayload): Promise<ValidationOutcome>;
}

export interface ExtractionOutcome {
  readonly ok: boolean;
  readonly text: string;
  readonly reason?: string;
  readonly message?: string;
}

export interface ExtractionAdapter {
  supports(kind: UploadKind): boolean;
  /** Native text extraction is preferred; OCR is the fallback for scans. */
  extract(payload: UploadPayload): Promise<ExtractionOutcome>;
}

export interface AiAnalysisRequest {
  readonly text: string;
  readonly kind: UploadKind;
  readonly filename: string;
}

export interface AiDetectedEvent {
  readonly title: string;
  readonly startsAt?: string;
  readonly endsAt?: string;
}

/**
 * Result of AI understanding. Field names are provisional until the AI
 * service contract is finalized.
 */
export interface AiAnalysisResult {
  /** What kind of resource this is, e.g. "notes" | "notice" | "assignment". */
  readonly classification?: string;
  /** Matched subject, when the subject was resolved against the catalog. */
  readonly subjectId?: string;
  /** False when the subject could not be resolved. Never guess silently. */
  readonly subjectResolved: boolean;
  readonly events: readonly AiDetectedEvent[];
  readonly confidence?: number;
}

export interface AiAnalysisAdapter {
  analyze(request: AiAnalysisRequest): Promise<AiAnalysisResult>;
}
