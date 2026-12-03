/**
 * Shared file ingestion, AI classification, and review queue contracts (Phase 4).
 */

export const FILE_STATUSES = [
  "quarantined",
  "processing",
  "needs_review",
  "accepted",
  "rejected",
] as const;
export type FileStatusDto = (typeof FILE_STATUSES)[number];

export const DOCUMENT_CATEGORIES = [
  "notes",
  "module",
  "assignment",
  "question_paper",
  "lab_manual",
  "reference",
  "syllabus",
  "announcement",
  "other",
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export interface FileRecordDto {
  readonly id: string;
  readonly originalName: string;
  readonly generatedName: string | null;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string | null;
  readonly status: FileStatusDto;
  readonly rejectionReason: string | null;
  readonly branchId: string | null;
  readonly semesterId: string | null;
  readonly subjectId: string | null;
  readonly moduleName: string | null;
  readonly category: string | null;
  readonly version: number;
  readonly parentFileId: string | null;
  readonly createdAt: string;
}

export interface FileIngestionOutcomePayload {
  readonly file: FileRecordDto;
  readonly outcome: "accepted" | "needs_review" | "rejected";
  readonly duplicateOfFileId?: string;
  readonly message: string;
}

export interface FileReviewDecisionRequest {
  readonly decision: "accept" | "reject";
  readonly subjectId?: string;
  readonly semesterId?: string;
  readonly moduleName?: string;
  readonly category?: DocumentCategory;
  readonly generatedName?: string;
  readonly reason?: string;
}

export interface LibraryResourceDto extends FileRecordDto {
  readonly uploadedByName: string;
  readonly summary: string | null;
  readonly isBookmarked: boolean;
  readonly subjectName: string | null;
  readonly subjectCode: string | null;
  readonly colorHex: string | null;
}

export interface RelevantResourcesPayload {
  readonly relevant: readonly LibraryResourceDto[];
  readonly recent: readonly LibraryResourceDto[];
  readonly bookmarked: readonly LibraryResourceDto[];
}

export interface UpdateResourceMetadataRequest {
  readonly subjectId?: string;
  readonly semesterId?: string | null;
  readonly moduleName?: string | null;
  readonly category?: DocumentCategory;
  readonly generatedName?: string;
}
