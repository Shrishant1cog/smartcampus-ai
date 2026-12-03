import type { Readable } from "node:stream";

/**
 * Storage adapter seam.
 *
 * SCOPE OF THIS PACKAGE (Phase 1B): interface definition only.
 *
 * The interface exists so that the central rule in AGENTS.md §5 is enforced
 * *structurally* rather than by convention:
 *
 *   "Uploaded files must never be permanently stored before technical
 *    validation and AI acceptance."
 *
 * `writeTemporary` and `writePermanent` are separate operations on purpose.
 * An implementation must map them to physically separate roots, so that
 * promoting a file is always an explicit, auditable act.
 *
 * Concrete adapters (local disk now, S3-compatible later) and the cleanup
 * job are a later task (BUILD_PLAN Phase 1, task 1.8).
 */

export interface StoredObject {
  /** Storage-relative key, unique within its zone. */
  readonly key: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  /** Hex-encoded SHA-256 of the content, when the adapter computes one. */
  readonly checksumSha256?: string;
}

export type StorageBody = Uint8Array | Readable;

export interface StorageAdapter {
  /** Write into the quarantine/temporary zone. Never the permanent zone. */
  writeTemporary(key: string, body: StorageBody): Promise<StoredObject>;

  /**
   * Write into the permanent zone.
   *
   * Callers must only reach this after technical validation **and** AI
   * acceptance have both passed.
   */
  writePermanent(key: string, body: StorageBody): Promise<StoredObject>;

  read(key: string): Promise<Readable>;

  delete(key: string): Promise<void>;

  exists(key: string): Promise<boolean>;

  /**
   * List temporary objects older than the given instant. Used by the cleanup
   * job so a stalled pipeline never leaves an orphan behind.
   */
  listTemporary(olderThan: Date): Promise<string[]>;
}
