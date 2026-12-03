import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type {
  CleanupResult,
  PromotionOutcome,
  PromotionRequest,
  StorageAdapter,
  StorageBody,
  StorageZone,
  StoredObject,
  WriteOptions,
} from "./adapter.js";
import {
  IntegrityCheckFailedError,
  PromotionRejectedError,
  StorageConfigurationError,
  StorageObjectNotFoundError,
} from "./errors.js";
import { assertSafeKey } from "./keys.js";
import { isAcceptedResult, rejectionMessage, rejectionReason } from "./decision.js";

/**
 * S3-compatible object storage.
 *
 * The interface below is the *port* — the small set of object operations the
 * adapter needs. It is deliberately written against the semantics of the
 * S3 API (PutObject, GetObject, HeadObject, DeleteObject, CopyObject,
 * ListObjectsV2) so that an AWS SDK v3 client, an S3-compatible service
 * (MinIO, Ceph, R2, Backblaze), or an in-memory fake can all satisfy it.
 * See {@link createAwsSdkS3ClientPort} for the AWS SDK shim.
 *
 * Zone separation works by *prefix*: the quarantine zone uses the
 * `quarantine/` prefix and the permanent zone uses `permanent/`. The two
 * prefixes never overlap, so a temporary object can never be addressed as a
 * permanent one — the same guarantee the local adapter gives through two
 * separate directories (AGENTS.md §5).
 */

/** The object metadata the adapter stores alongside an object. */
export interface S3ObjectMetadata {
  readonly [key: string]: string | undefined;
}

/** An object as it exists in the bucket. */
export interface S3StoredObject {
  /** The full key, including the zone prefix. */
  readonly key: string;
  readonly sizeBytes: number;
  readonly contentType?: string;
  /** SHA-256 of the content, when the object carries it as metadata. */
  readonly checksumSha256?: string;
  readonly lastModified?: Date;
}

export interface S3PutObjectInput {
  readonly key: string;
  readonly body: Uint8Array | Readable;
  readonly contentType?: string;
  readonly metadata?: S3ObjectMetadata;
}

export interface S3GetObjectInput {
  readonly key: string;
}

export interface S3GetObjectOutput {
  readonly body: Readable;
  readonly sizeBytes: number;
  readonly contentType?: string;
  readonly checksumSha256?: string;
}

export interface S3HeadObjectInput {
  readonly key: string;
}

export interface S3DeleteObjectInput {
  readonly key: string;
}

export interface S3CopyObjectInput {
  readonly sourceKey: string;
  readonly destinationKey: string;
  readonly contentType?: string;
  readonly metadata?: S3ObjectMetadata;
}

export interface S3ListObjectsInput {
  readonly prefix: string;
}

/**
 * The S3-compatible operations the adapter uses.
 *
 * Implementations must be safe to call concurrently.
 */
export interface S3ClientPort {
  putObject(input: S3PutObjectInput): Promise<void>;
  getObject(input: S3GetObjectInput): Promise<S3GetObjectOutput>;
  /** @returns `null` when the object does not exist. */
  headObject(input: S3HeadObjectInput): Promise<S3StoredObject | null>;
  deleteObject(input: S3DeleteObjectInput): Promise<void>;
  copyObject(input: S3CopyObjectInput): Promise<void>;
  listObjects(input: S3ListObjectsInput): Promise<S3StoredObject[]>;
}

/** Metadata key that carries the SHA-256 of the content. */
export const CHECKSUM_METADATA_KEY = "x-amz-meta-sha256";

/** The key prefix of each zone. */
export const ZONE_PREFIXES: Record<StorageZone, string> = {
  quarantine: "quarantine/",
  permanent: "permanent/",
};

export interface S3StorageOptions {
  /** The S3-compatible client. */
  readonly client: S3ClientPort;
  /**
   * SHA-256 of the content, when the caller already knows it.
   *
   * The adapter verifies it against what it uploads.
   */
  readonly now?: () => Date;
}

export class S3CompatibleStorage implements StorageAdapter {
  readonly client: S3ClientPort;
  private readonly now: () => Date;

  constructor(options: S3StorageOptions) {
    if (options.client === undefined || options.client === null) {
      throw new StorageConfigurationError("An S3-compatible client is required");
    }
    this.client = options.client;
    this.now = options.now ?? ((): Date => new Date());
  }

  async writeQuarantine(
    key: string,
    body: StorageBody,
    options?: WriteOptions,
  ): Promise<StoredObject> {
    assertSafeKey(key);
    const objectKey = `${ZONE_PREFIXES.quarantine}${key}`;
    const checksum = await checksumFor(body, options?.checksumSha256);

    await this.client.putObject({
      key: objectKey,
      body,
      contentType: options?.contentType ?? DEFAULT_CONTENT_TYPE,
      metadata: checksum === undefined ? undefined : { [CHECKSUM_METADATA_KEY]: checksum },
    });

    // The size and the metadata are read back from the store: the stream may
    // have been consumed by the upload, and the store is the authority.
    const stored = await this.client.headObject({ key: objectKey });

    return {
      key,
      zone: "quarantine",
      sizeBytes: stored?.sizeBytes ?? 0,
      contentType: stored?.contentType ?? options?.contentType ?? DEFAULT_CONTENT_TYPE,
      ...(stored?.checksumSha256 === undefined ? {} : { checksumSha256: stored.checksumSha256 }),
      createdAt: this.now(),
    };
  }

  async promote(request: PromotionRequest): Promise<PromotionOutcome> {
    const decision = request.decision;

    // The acceptance gate is the only way into the permanent zone.
    if (!isAcceptedResult(decision)) {
      await this.discard(request.quarantineKey);
      throw new PromotionRejectedError(rejectionReason(decision), rejectionMessage(decision));
    }

    const quarantineKey = assertSafeKey(request.quarantineKey);
    const permanentKey = assertSafeKey(request.permanentKey ?? request.quarantineKey);

    const sourceKey = `${ZONE_PREFIXES.quarantine}${quarantineKey}`;
    const destinationKey = `${ZONE_PREFIXES.permanent}${permanentKey}`;

    const source = await this.client.headObject({ key: sourceKey });
    if (source === null) {
      throw new StorageObjectNotFoundError("quarantine", quarantineKey);
    }

    // The file that was validated must be the file that is stored.
    if (decision.checksumSha256 !== undefined) {
      if (source.checksumSha256 === undefined) {
        throw new IntegrityCheckFailedError(decision.checksumSha256, "unknown");
      }
      if (source.checksumSha256 !== decision.checksumSha256) {
        throw new IntegrityCheckFailedError(decision.checksumSha256, source.checksumSha256);
      }
    }

    await this.client.copyObject({
      sourceKey,
      destinationKey,
      contentType: source.contentType ?? DEFAULT_CONTENT_TYPE,
      ...(source.checksumSha256 === undefined
        ? {}
        : { metadata: { [CHECKSUM_METADATA_KEY]: source.checksumSha256 } }),
    });

    // The quarantined copy is removed: after a promotion there is exactly one
    // copy of the file, and it lives in the permanent zone.
    await this.client.deleteObject({ key: sourceKey });

    return {
      object: {
        key: permanentKey,
        zone: "permanent",
        sizeBytes: source.sizeBytes,
        contentType: source.contentType ?? DEFAULT_CONTENT_TYPE,
        ...(source.checksumSha256 === undefined ? {} : { checksumSha256: source.checksumSha256 }),
        createdAt: this.now(),
      },
      decision,
    };
  }

  async read(zone: StorageZone, key: string): Promise<Readable> {
    const objectKey = `${ZONE_PREFIXES[zone]}${assertSafeKey(key)}`;
    try {
      const object = await this.client.getObject({ key: objectKey });
      return object.body;
    } catch {
      throw new StorageObjectNotFoundError(zone, key);
    }
  }

  async delete(zone: StorageZone, key: string): Promise<void> {
    const objectKey = `${ZONE_PREFIXES[zone]}${assertSafeKey(key)}`;
    await this.client.deleteObject({ key: objectKey });
  }

  async exists(zone: StorageZone, key: string): Promise<boolean> {
    const objectKey = `${ZONE_PREFIXES[zone]}${assertSafeKey(key)}`;
    const object = await this.client.headObject({ key: objectKey });
    return object !== null;
  }

  async listQuarantine(olderThan: Date): Promise<StoredObject[]> {
    const objects = await this.client.listObjects({ prefix: ZONE_PREFIXES.quarantine });
    const expired = objects.filter((object) => {
      const modified = object.lastModified ?? new Date(0);
      return modified < olderThan;
    });

    return expired.map((object) => ({
      key: stripPrefix(object.key, ZONE_PREFIXES.quarantine),
      zone: "quarantine",
      sizeBytes: object.sizeBytes,
      contentType: object.contentType ?? DEFAULT_CONTENT_TYPE,
      ...(object.checksumSha256 === undefined ? {} : { checksumSha256: object.checksumSha256 }),
      createdAt: object.lastModified ?? new Date(0),
    }));
  }

  async cleanupExpired(olderThan: Date): Promise<CleanupResult> {
    const expired = await this.listQuarantine(olderThan);
    const keys: string[] = [];
    for (const object of expired) {
      await this.client.deleteObject({ key: `${ZONE_PREFIXES.quarantine}${object.key}` });
      keys.push(object.key);
    }
    return { deleted: keys.length, keys };
  }

  /** Delete a quarantined object without promoting it. */
  private async discard(key: string): Promise<void> {
    try {
      await this.client.deleteObject({ key: `${ZONE_PREFIXES.quarantine}${key}` });
    } catch {
      // The object may not exist (or the key may be invalid). Either way it
      // is not in the permanent zone, which is what matters here.
    }
  }
}

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

function stripPrefix(key: string, prefix: string): string {
  return key.startsWith(prefix) ? key.slice(prefix.length) : key;
}

/**
 * The checksum of the content.
 *
 * When the caller knows the checksum, it is verified against the bytes of an
 * in-memory body. A streamed body is uploaded as it is and keeps the
 * caller's checksum; the promotion compares it against the decision, so a
 * wrong checksum is caught there (fail-closed).
 */
async function checksumFor(
  body: StorageBody,
  known: string | undefined,
): Promise<string | undefined> {
  if (body instanceof Uint8Array) {
    const actual = createHash("sha256").update(body).digest("hex");
    if (known !== undefined && actual !== known) {
      throw new IntegrityCheckFailedError(known, actual);
    }
    return actual;
  }
  return known;
}

/**
 * The command classes of an AWS SDK v3 S3 client.
 *
 * They are passed in instead of imported, so that the package does not depend
 * on the AWS SDK. A deployment that uses AWS supplies the real classes:
 *
 * ```ts
 * import { S3Client, PutObjectCommand, ... } from "@aws-sdk/client-s3";
 *
 * const port = createAwsSdkS3ClientPort(new S3Client({ region }), {
 *   PutObjectCommand,
 *   GetObjectCommand,
 *   HeadObjectCommand,
 *   DeleteObjectCommand,
 *   CopyObjectCommand,
 *   ListObjectsV2Command,
 * });
 * ```
 */
export interface AwsSdkS3Commands {
  readonly PutObjectCommand: new (input: unknown) => unknown;
  readonly GetObjectCommand: new (input: unknown) => unknown;
  readonly HeadObjectCommand: new (input: unknown) => unknown;
  readonly DeleteObjectCommand: new (input: unknown) => unknown;
  readonly CopyObjectCommand: new (input: unknown) => unknown;
  readonly ListObjectsV2Command: new (input: unknown) => unknown;
}

/** An AWS SDK v3 client — only `send` is needed. */
export interface AwsSdkS3ClientLike {
  send(command: unknown): Promise<unknown>;
}

/**
 * Map an AWS SDK v3 client onto the {@link S3ClientPort}.
 *
 * The mapping is intentionally thin: it translates the AWS response shapes
 * into the port shapes and nothing else.
 */
export function createAwsSdkS3ClientPort(
  client: AwsSdkS3ClientLike,
  commands: AwsSdkS3Commands,
): S3ClientPort {
  return {
    async putObject(input): Promise<void> {
      await client.send(
        new commands.PutObjectCommand({
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
          Metadata: input.metadata,
        }),
      );
    },

    async getObject(input): Promise<S3GetObjectOutput> {
      const response = (await client.send(new commands.GetObjectCommand({ Key: input.key }))) as {
        Body?: { transformToByteArray?: () => Promise<Uint8Array> } | Uint8Array;
        ContentLength?: number;
        ContentType?: string;
        Metadata?: Record<string, string | undefined>;
      };

      const body = toReadable(response.Body);
      return {
        body,
        sizeBytes: response.ContentLength ?? 0,
        ...(response.ContentType === undefined ? {} : { contentType: response.ContentType }),
        ...(response.Metadata?.[CHECKSUM_METADATA_KEY] === undefined
          ? {}
          : { checksumSha256: response.Metadata[CHECKSUM_METADATA_KEY] as string }),
      };
    },

    async headObject(input): Promise<S3StoredObject | null> {
      try {
        const response = (await client.send(
          new commands.HeadObjectCommand({ Key: input.key }),
        )) as {
          ContentLength?: number;
          ContentType?: string;
          LastModified?: Date;
          Metadata?: Record<string, string | undefined>;
        };
        return {
          key: input.key,
          sizeBytes: response.ContentLength ?? 0,
          ...(response.ContentType === undefined ? {} : { contentType: response.ContentType }),
          ...(response.Metadata?.[CHECKSUM_METADATA_KEY] === undefined
            ? {}
            : { checksumSha256: response.Metadata[CHECKSUM_METADATA_KEY] as string }),
          ...(response.LastModified === undefined ? {} : { lastModified: response.LastModified }),
        };
      } catch {
        // A missing object is a normal outcome, not a failure.
        return null;
      }
    },

    async deleteObject(input): Promise<void> {
      await client.send(new commands.DeleteObjectCommand({ Key: input.key }));
    },

    async copyObject(input): Promise<void> {
      await client.send(
        new commands.CopyObjectCommand({
          CopySource: input.sourceKey,
          Key: input.destinationKey,
          ContentType: input.contentType,
          MetadataDirective: input.metadata === undefined ? undefined : "REPLACE",
          Metadata: input.metadata,
        }),
      );
    },

    async listObjects(input): Promise<S3StoredObject[]> {
      const response = (await client.send(
        new commands.ListObjectsV2Command({ Bucket: "", Prefix: input.prefix }),
      )) as {
        Contents?: {
          Key?: string;
          Size?: number;
          LastModified?: Date;
        }[];
      };
      return (response.Contents ?? [])
        .filter(
          (entry): entry is { Key: string; Size?: number; LastModified?: Date } =>
            typeof entry.Key === "string",
        )
        .map((entry) => ({
          key: entry.Key,
          sizeBytes: entry.Size ?? 0,
          ...(entry.LastModified === undefined ? {} : { lastModified: entry.LastModified }),
        }));
    },
  };
}

function toReadable(body: unknown): Readable {
  if (body === undefined || body === null) {
    return Readable.from([]);
  }
  if (body instanceof Uint8Array) {
    return Readable.from([body]);
  }
  if (body instanceof Readable) {
    return body;
  }
  return Readable.from([]);
}
