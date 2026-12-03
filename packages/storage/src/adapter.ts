import type { Readable } from "node:stream";

/**
 * Storage adapter.
 *
 * The interface exists so that the central rule in AGENTS.md §5 is enforced
 * *structurally* rather than by convention:
 *
 *   "Uploaded files must never be permanently stored before technical
 *    validation and AI acceptance."
 *
 * Two decisions make that rule hard to break:
 *
 *   1. **There is no `writePermanent`.** The only way into the permanent zone
 *      is {@link StorageAdapter.promote}, and promotion requires an explicit
 *      accepted processing result. A caller cannot upload straight to
 *      permanent storage — there is no call that would do it.
 *   2. **The zones are separate.** The adapter holds one root for the
 *      quarantine zone and one for the permanent zone. A temporary path can
 *      never be a permanent path, so a bug cannot silently promote a file.
 *
 * The interface is the same for every backend: the local filesystem adapter
 * and the S3-compatible adapter are held to the same contract tests.
 */

/** The two storage zones. They never overlap. */
export const STORAGE_ZONES = ["quarantine", "permanent"] as const;

export type StorageZone = (typeof STORAGE_ZONES)[number];

export interface StoredObject {
  /** Storage-relative key, unique within its zone. */
  readonly key: string;
  /** The zone the object lives in. */
  readonly zone: StorageZone;
  readonly sizeBytes: number;
  readonly contentType: string;
  /** Hex-encoded SHA-256 of the content, when the adapter computes one. */
  readonly checksumSha256?: string;
  /** When the object was written. */
  readonly createdAt: Date;
}

export type StorageBody = Uint8Array | Readable;

export interface WriteOptions {
  /** MIME type of the object. Defaults to `application/octet-stream`. */
  readonly contentType?: string;
  /**
   * SHA-256 of the content, when the caller already knows it.
   *
   * The adapter verifies it against what it stores, so a corrupted upload is
   * caught before the processing pipeline sees it.
   */
  readonly checksumSha256?: string;
}

/**
 * The decision of the acceptance gate.
 *
 * The gate is the *only* thing that may allow a promotion. It combines the
 * technical validation and the AI analysis (AGENTS.md §5, step 5) and its
 * outcome is recorded with the upload for audit.
 */
export interface AcceptedProcessingResult {
  readonly outcome: "accepted";
  /** The file record this decision belongs to. */
  readonly fileId: string;
  /** When the gate decided. */
  readonly decidedAt: Date;
  /**
   * SHA-256 of the *validated* content.
   *
   * When present, the adapter verifies it before promoting: the file that was
   * checked must be the file that is stored.
   */
  readonly checksumSha256?: string;
  /** Optional note, e.g. "subject resolved". */
  readonly notes?: string;
}

export interface RejectedProcessingResult {
  readonly outcome: "rejected";
  readonly fileId: string;
  readonly decidedAt: Date;
  /** Machine-readable reason, e.g. "unsupported_type". */
  readonly reason: string;
  /** Human-readable, user-safe explanation. */
  readonly message: string;
}

export type ProcessingResult = AcceptedProcessingResult | RejectedProcessingResult;

export interface PromotionRequest {
  /** The object in the quarantine zone. */
  readonly quarantineKey: string;
  /** The key in the permanent zone. Defaults to the quarantine key. */
  readonly permanentKey?: string;
  /** The decision of the acceptance gate. */
  readonly decision: ProcessingResult;
}

export interface PromotionOutcome {
  /** The object in the permanent zone. */
  readonly object: StoredObject;
  /** The decision that allowed the promotion. */
  readonly decision: AcceptedProcessingResult;
}

export interface CleanupResult {
  /** Number of deleted objects. */
  readonly deleted: number;
  /** The keys that were deleted. */
  readonly keys: readonly string[];
}

export interface StorageAdapter {
  /**
   * Write into the quarantine zone.
   *
   * This is the only way into storage. An upload always starts here.
   */
  writeQuarantine(key: string, body: StorageBody, options?: WriteOptions): Promise<StoredObject>;

  /**
   * Move a quarantined object into the permanent zone.
   *
   * The promotion is refused unless {@link PromotionRequest.decision} is an
   * explicit **accepted** processing result. A rejected decision deletes the
   * quarantined copy and throws {@link PromotionRejectedError}; the object
   * never reaches the permanent zone.
   */
  promote(request: PromotionRequest): Promise<PromotionOutcome>;

  /** Read an object from a zone. */
  read(zone: StorageZone, key: string): Promise<Readable>;

  /** Delete an object from a zone. Deleting a missing object is not an error. */
  delete(zone: StorageZone, key: string): Promise<void>;

  /** Whether an object exists in a zone. */
  exists(zone: StorageZone, key: string): Promise<boolean>;

  /**
   * List the quarantined objects that are older than the given instant.
   *
   * Used by the cleanup job, so a stalled pipeline never leaves an orphan
   * behind (AGENTS.md §5, step 7).
   */
  listQuarantine(olderThan: Date): Promise<StoredObject[]>;

  /**
   * Delete the quarantined objects that are older than the given instant.
   *
   * @returns how many objects were deleted and which keys they had.
   */
  cleanupExpired(olderThan: Date): Promise<CleanupResult>;
}
