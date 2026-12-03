import type {
  AcceptedProcessingResult,
  CleanupResult,
  PromotionOutcome,
  StorageAdapter,
  StorageBody,
  StoredObject,
  WriteOptions,
} from "./adapter.js";
import { PromotionRejectedError } from "./errors.js";
import { isAcceptedResult } from "./decision.js";

/**
 * The storage service.
 *
 * The adapter knows how to move bytes between two zones. This service knows
 * *when* that may happen, and it is the piece the API talks to. Its rules are
 * the ones of AGENTS.md §5:
 *
 *   1. An upload lands in quarantine — there is no other destination.
 *   2. Only an explicit **accepted** processing result promotes a file.
 *   3. A rejected file is deleted from quarantine and leaves no trace in the
 *      permanent zone.
 *   4. Temporary files are reaped after a TTL, so a stalled pipeline never
 *      leaves an orphan behind.
 */

export interface FileStorageServiceOptions {
  readonly adapter: StorageAdapter;
  /** How long a quarantined file may live, in hours. */
  readonly temporaryTtlHours: number;
  /** Clock, injectable for the tests. */
  readonly now?: () => Date;
}

export class FileStorageService {
  readonly adapter: StorageAdapter;
  readonly temporaryTtlHours: number;
  private readonly now: () => Date;

  constructor(options: FileStorageServiceOptions) {
    if (!Number.isFinite(options.temporaryTtlHours) || options.temporaryTtlHours <= 0) {
      throw new RangeError("temporaryTtlHours must be a positive number of hours");
    }
    this.adapter = options.adapter;
    this.temporaryTtlHours = options.temporaryTtlHours;
    this.now = options.now ?? ((): Date => new Date());
  }

  /**
   * Store an upload in quarantine.
   *
   * This is the only write path of the service. There is deliberately no
   * counterpart that writes into the permanent zone.
   */
  async storeUpload(key: string, body: StorageBody, options?: WriteOptions): Promise<StoredObject> {
    return this.adapter.writeQuarantine(key, body, options);
  }

  /**
   * Promote a file that the processing pipeline accepted.
   *
   * The parameter type makes a rejected result impossible to pass at compile
   * time; the runtime check makes it impossible to pass at all.
   *
   * @throws {PromotionRejectedError} when the decision is not an acceptance.
   */
  async promoteAccepted(
    quarantineKey: string,
    decision: AcceptedProcessingResult,
    permanentKey?: string,
  ): Promise<PromotionOutcome> {
    if (!isAcceptedResult(decision)) {
      throw new PromotionRejectedError(
        "not_accepted",
        "Only an accepted processing result may promote a file",
      );
    }
    return this.adapter.promote({
      quarantineKey,
      ...(permanentKey === undefined ? {} : { permanentKey }),
      decision,
    });
  }

  /**
   * Discard a file the processing pipeline rejected.
   *
   * The quarantined copy is deleted. The file never was in the permanent zone,
   * so there is nothing to remove there.
   */
  async discardRejected(quarantineKey: string): Promise<void> {
    await this.adapter.delete("quarantine", quarantineKey);
  }

  /**
   * Delete the quarantined files that outlived the TTL.
   *
   * @returns the number of deleted files and their keys.
   */
  async cleanupExpired(): Promise<CleanupResult> {
    const olderThan = new Date(this.now().getTime() - this.temporaryTtlHours * 3_600_000);
    return this.adapter.cleanupExpired(olderThan);
  }

  /** The instant before which a quarantined file is considered expired. */
  expiryBoundary(): Date {
    return new Date(this.now().getTime() - this.temporaryTtlHours * 3_600_000);
  }
}
