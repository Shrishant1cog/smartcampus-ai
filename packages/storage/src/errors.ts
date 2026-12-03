/**
 * Storage errors.
 *
 * Every error carries a machine-readable `code` so the API can map it onto the
 * shared failure envelope without string matching on messages.
 */

/** Base class of every storage error. */
export class StorageError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "StorageError";
    this.code = code;
  }
}

/** The adapter was configured in a way that breaks the zone separation. */
export class StorageConfigurationError extends StorageError {
  constructor(message: string) {
    super("storage_configuration", message);
    this.name = "StorageConfigurationError";
  }
}

/** The key is unusable: empty, absolute, or escaping its zone. */
export class InvalidStorageKeyError extends StorageError {
  readonly key: string;

  constructor(key: string, message: string) {
    super("invalid_storage_key", message);
    this.name = "InvalidStorageKeyError";
    this.key = key;
  }
}

/** The object does not exist in the addressed zone. */
export class StorageObjectNotFoundError extends StorageError {
  readonly key: string;
  readonly zone: string;

  constructor(zone: string, key: string) {
    super("storage_object_not_found", `No object "${key}" in the ${zone} zone`);
    this.name = "StorageObjectNotFoundError";
    this.key = key;
    this.zone = zone;
  }
}

/**
 * The promotion was refused because the file was not accepted.
 *
 * A rejected file never reaches the permanent zone, and its quarantined copy
 * is deleted — a rejected upload leaves no orphan behind (AGENTS.md §5).
 */
export class PromotionRejectedError extends StorageError {
  readonly reason: string;
  override readonly message: string;

  constructor(reason: string, message: string) {
    super("promotion_rejected", message);
    this.name = "PromotionRejectedError";
    this.reason = reason;
    this.message = message;
  }
}

/**
 * The content changed between validation and promotion.
 *
 * The promotion is refused, because the file that was checked is not the file
 * that would be stored.
 */
export class IntegrityCheckFailedError extends StorageError {
  readonly expected: string;
  readonly actual: string;

  constructor(expected: string, actual: string) {
    super(
      "integrity_check_failed",
      "The stored content does not match the checksum of the accepted result",
    );
    this.name = "IntegrityCheckFailedError";
    this.expected = expected;
    this.actual = actual;
  }
}
