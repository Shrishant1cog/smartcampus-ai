import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import type {
  AcceptedProcessingResult,
  RejectedProcessingResult,
  StorageAdapter,
} from "./adapter.js";
import { IntegrityCheckFailedError, PromotionRejectedError } from "./errors.js";
import { LocalFileSystemStorage } from "./local.js";
import { CHECKSUM_METADATA_KEY, S3CompatibleStorage, type S3ClientPort } from "./s3.js";
import { FileStorageService } from "./service.js";

/**
 * The contract every storage adapter must satisfy.
 *
 * The same suite runs against the local filesystem adapter and the
 * S3-compatible adapter, so a new backend cannot be weaker than the one
 * before it (AGENTS.md §5).
 */

const CONTENT = new TextEncoder().encode("a validated document");
const CHECKSUM = createHash("sha256").update(CONTENT).digest("hex");

function acceptedDecision(
  overrides: Partial<AcceptedProcessingResult> = {},
): AcceptedProcessingResult {
  return {
    outcome: "accepted",
    fileId: "file-1",
    decidedAt: new Date("2026-12-03T12:00:00.000Z"),
    checksumSha256: CHECKSUM,
    ...overrides,
  };
}

function rejectedDecision(): RejectedProcessingResult {
  return {
    outcome: "rejected",
    fileId: "file-1",
    decidedAt: new Date("2026-12-03T12:00:00.000Z"),
    reason: "unsupported_type",
    message: "The file type is not supported",
  };
}

interface AdapterCase {
  readonly name: string;
  readonly create: () => Promise<StorageAdapter>;
  readonly dispose: () => Promise<void>;
}

/** An in-memory S3-compatible client. */
class FakeS3Client implements S3ClientPort {
  readonly objects = new Map<
    string,
    {
      body: Buffer;
      contentType?: string;
      metadata?: Record<string, string | undefined>;
      lastModified: Date;
    }
  >();

  async putObject(input: {
    key: string;
    body: Uint8Array | Readable;
    contentType?: string;
    metadata?: Record<string, string | undefined>;
  }): Promise<void> {
    const chunks: Buffer[] = [];
    if (input.body instanceof Uint8Array) {
      chunks.push(Buffer.from(input.body));
    } else {
      for await (const chunk of input.body) {
        chunks.push(Buffer.from(chunk as Buffer));
      }
    }
    this.objects.set(input.key, {
      body: Buffer.concat(chunks),
      contentType: input.contentType,
      metadata: input.metadata,
      lastModified: new Date(),
    });
  }

  async getObject(input: { key: string }) {
    const object = this.objects.get(input.key);
    if (object === undefined) {
      throw new Error(`No object ${input.key}`);
    }
    return {
      body: Readable.from([object.body]),
      sizeBytes: object.body.byteLength,
      contentType: object.contentType,
      checksumSha256: object.metadata?.[CHECKSUM_METADATA_KEY],
    };
  }

  async headObject(input: { key: string }) {
    const object = this.objects.get(input.key);
    if (object === undefined) {
      return null;
    }
    return {
      key: input.key,
      sizeBytes: object.body.byteLength,
      contentType: object.contentType,
      checksumSha256: object.metadata?.[CHECKSUM_METADATA_KEY],
      lastModified: object.lastModified,
    };
  }

  async deleteObject(input: { key: string }): Promise<void> {
    this.objects.delete(input.key);
  }

  async copyObject(input: {
    sourceKey: string;
    destinationKey: string;
    contentType?: string;
    metadata?: Record<string, string | undefined>;
  }): Promise<void> {
    const source = this.objects.get(input.sourceKey);
    if (source === undefined) {
      throw new Error(`No object ${input.sourceKey}`);
    }
    this.objects.set(input.destinationKey, {
      body: source.body,
      contentType: input.contentType ?? source.contentType,
      metadata: input.metadata ?? source.metadata,
      lastModified: new Date(),
    });
  }

  async listObjects(input: { prefix: string }) {
    return [...this.objects.entries()]
      .filter(([key]) => key.startsWith(input.prefix))
      .map(([key, object]) => ({
        key,
        sizeBytes: object.body.byteLength,
        contentType: object.contentType,
        checksumSha256: object.metadata?.[CHECKSUM_METADATA_KEY],
        lastModified: object.lastModified,
      }));
  }
}

async function withTempDir<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "smartcampus-storage-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const cases: AdapterCase[] = [
  {
    name: "local filesystem",
    create: async () => {
      const directory = await mkdtemp(path.join(os.tmpdir(), "smartcampus-storage-"));
      return new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
      });
    },
    dispose: async () => undefined,
  },
  {
    name: "S3-compatible",
    create: async () => new S3CompatibleStorage({ client: new FakeS3Client() }),
    dispose: async () => undefined,
  },
];

for (const adapterCase of cases) {
  describe(`storage adapter contract — ${adapterCase.name}`, () => {
    it("has no operation that writes straight into the permanent zone", async () => {
      const adapter = await adapterCase.create();
      assert.equal("writePermanent" in adapter, false);
      assert.equal("writePermanent" in (adapter as unknown as object), false);
    });

    it("stores an upload in quarantine and nowhere else", async () => {
      const adapter = await adapterCase.create();
      const stored = await adapter.writeQuarantine("uploads/notes.pdf", CONTENT);

      assert.equal(stored.zone, "quarantine");
      assert.equal(stored.key, "uploads/notes.pdf");
      assert.equal(stored.sizeBytes, CONTENT.byteLength);
      assert.equal(await adapter.exists("quarantine", "uploads/notes.pdf"), true);
      assert.equal(await adapter.exists("permanent", "uploads/notes.pdf"), false);
    });

    it("refuses to promote a rejected file and deletes the quarantined copy", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/rejected.pdf", CONTENT);

      await assert.rejects(
        () =>
          adapter.promote({ quarantineKey: "uploads/rejected.pdf", decision: rejectedDecision() }),
        PromotionRejectedError,
      );

      assert.equal(await adapter.exists("permanent", "uploads/rejected.pdf"), false);
      assert.equal(await adapter.exists("quarantine", "uploads/rejected.pdf"), false);
    });

    it("refuses to promote without an explicit acceptance", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/undecided.pdf", CONTENT);

      await assert.rejects(
        () =>
          adapter.promote({
            quarantineKey: "uploads/undecided.pdf",
            decision: undefined as unknown as AcceptedProcessingResult,
          }),
        PromotionRejectedError,
      );
      await assert.rejects(
        () =>
          adapter.promote({
            quarantineKey: "uploads/undecided.pdf",
            decision: { outcome: "accepted" } as unknown as AcceptedProcessingResult,
          }),
        PromotionRejectedError,
      );

      assert.equal(await adapter.exists("permanent", "uploads/undecided.pdf"), false);
    });

    it("promotes an accepted file into the permanent zone", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/accepted.pdf", CONTENT);

      const outcome = await adapter.promote({
        quarantineKey: "uploads/accepted.pdf",
        decision: acceptedDecision(),
      });

      assert.equal(outcome.object.zone, "permanent");
      assert.equal(outcome.object.key, "uploads/accepted.pdf");
      assert.equal(outcome.object.sizeBytes, CONTENT.byteLength);
      assert.equal(await adapter.exists("permanent", "uploads/accepted.pdf"), true);
      assert.equal(await adapter.exists("quarantine", "uploads/accepted.pdf"), false);
    });

    it("refuses to promote a file whose content changed after validation", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/changed.pdf", CONTENT);

      await assert.rejects(
        () =>
          adapter.promote({
            quarantineKey: "uploads/changed.pdf",
            decision: acceptedDecision({ checksumSha256: "0".repeat(64) }),
          }),
        IntegrityCheckFailedError,
      );

      assert.equal(await adapter.exists("permanent", "uploads/changed.pdf"), false);
    });

    it("reads and deletes an object", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/readable.pdf", CONTENT);

      const chunks: Buffer[] = [];
      for await (const chunk of await adapter.read("quarantine", "uploads/readable.pdf")) {
        chunks.push(Buffer.from(chunk as Buffer));
      }
      assert.equal(Buffer.concat(chunks).toString("utf8"), "a validated document");

      await adapter.delete("quarantine", "uploads/readable.pdf");
      assert.equal(await adapter.exists("quarantine", "uploads/readable.pdf"), false);
    });

    it("deletes every quarantined file that is past the boundary", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/old.pdf", CONTENT);
      await adapter.writeQuarantine("uploads/new.pdf", CONTENT);

      const boundary = new Date(Date.now() + 1000);
      const result = await adapter.cleanupExpired(boundary);

      assert.equal(result.deleted, 2);
      assert.deepEqual([...result.keys].sort(), ["uploads/new.pdf", "uploads/old.pdf"]);
      assert.equal(await adapter.exists("quarantine", "uploads/old.pdf"), false);
    });

    it("never cleans up a permanent file", async () => {
      const adapter = await adapterCase.create();
      await adapter.writeQuarantine("uploads/kept.pdf", CONTENT);
      await adapter.promote({
        quarantineKey: "uploads/kept.pdf",
        decision: acceptedDecision(),
      });

      await adapter.cleanupExpired(new Date(Date.now() + 1000));

      assert.equal(await adapter.exists("permanent", "uploads/kept.pdf"), true);
    });

    it("rejects a key that escapes its zone", async () => {
      const adapter = await adapterCase.create();
      await assert.rejects(() => adapter.writeQuarantine("../escape.pdf", CONTENT));
    });
  });
}

describe("LocalFileSystemStorage", () => {
  it("refuses a configuration in which one root contains the other", async () => {
    await withTempDir(async (directory) => {
      assert.throws(
        () =>
          new LocalFileSystemStorage({
            quarantineRoot: directory,
            permanentRoot: path.join(directory, "permanent"),
          }),
        /must not be inside/i,
      );
      assert.throws(
        () =>
          new LocalFileSystemStorage({
            quarantineRoot: path.join(directory, "same"),
            permanentRoot: path.join(directory, "same"),
          }),
        /different directories/i,
      );
    });
  });

  it("keeps the two zones in separate directories", async () => {
    await withTempDir(async (directory) => {
      const adapter = new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
      });

      await adapter.writeQuarantine("notes/file.pdf", CONTENT);
      await adapter.promote({
        quarantineKey: "notes/file.pdf",
        decision: acceptedDecision(),
      });

      assert.equal(await adapter.exists("permanent", "notes/file.pdf"), true);
    });
  });

  it("rejects an upload whose checksum does not match", async () => {
    await withTempDir(async (directory) => {
      const adapter = new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
      });

      await assert.rejects(
        () =>
          adapter.writeQuarantine("notes/file.pdf", CONTENT, {
            checksumSha256: "0".repeat(64),
          }),
        IntegrityCheckFailedError,
      );
      assert.equal(await adapter.exists("quarantine", "notes/file.pdf"), false);
    });
  });
});

describe("FileStorageService", () => {
  it("promotes only an accepted result", async () => {
    await withTempDir(async (directory) => {
      const adapter = new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
      });
      const service = new FileStorageService({ adapter, temporaryTtlHours: 24 });

      await service.storeUpload("notes/file.pdf", CONTENT);

      await assert.rejects(
        () =>
          service.promoteAccepted(
            "notes/file.pdf",
            rejectedDecision() as unknown as AcceptedProcessingResult,
          ),
        PromotionRejectedError,
      );
      assert.equal(await adapter.exists("permanent", "notes/file.pdf"), false);

      const outcome = await service.promoteAccepted("notes/file.pdf", acceptedDecision());
      assert.equal(outcome.object.zone, "permanent");
    });
  });

  it("discards a rejected file without touching the permanent zone", async () => {
    await withTempDir(async (directory) => {
      const adapter = new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
      });
      const service = new FileStorageService({ adapter, temporaryTtlHours: 24 });

      await service.storeUpload("notes/file.pdf", CONTENT);
      await service.discardRejected("notes/file.pdf");

      assert.equal(await adapter.exists("quarantine", "notes/file.pdf"), false);
      assert.equal(await adapter.exists("permanent", "notes/file.pdf"), false);
    });
  });

  it("cleans up the quarantined files that outlived the TTL", async () => {
    await withTempDir(async (directory) => {
      let now = new Date("2026-12-03T12:00:00.000Z");
      // The adapter and the service share the clock: the file's age is what
      // the cleanup compares against.
      const adapter = new LocalFileSystemStorage({
        quarantineRoot: path.join(directory, "quarantine"),
        permanentRoot: path.join(directory, "permanent"),
        now: () => now,
      });
      const service = new FileStorageService({
        adapter,
        temporaryTtlHours: 1,
        now: () => now,
      });

      await service.storeUpload("notes/old.pdf", CONTENT);
      now = new Date("2026-12-03T14:00:00.000Z");
      await service.storeUpload("notes/new.pdf", CONTENT);

      const result = await service.cleanupExpired();

      assert.equal(result.deleted, 1);
      assert.deepEqual([...result.keys], ["notes/old.pdf"]);
      assert.equal(await adapter.exists("quarantine", "notes/new.pdf"), true);
    });
  });

  it("rejects a non-positive TTL", () => {
    assert.throws(
      () => new FileStorageService({ adapter: {} as StorageAdapter, temporaryTtlHours: 0 }),
      RangeError,
    );
  });
});
