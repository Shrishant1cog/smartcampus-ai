import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  copyFile as copyFileImpl,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type CleanupResult,
  type PromotionOutcome,
  type PromotionRequest,
  type StorageAdapter,
  type StorageBody,
  type StorageZone,
  type StoredObject,
  type WriteOptions,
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
 * Local filesystem storage.
 *
 * The quarantine zone and the permanent zone are two different directories.
 * The constructor refuses a configuration in which one root contains the
 * other, so "temporary" and "permanent" can never be the same path
 * (AGENTS.md §5).
 *
 * The adapter stores **bytes**. The metadata of a file — its name, its MIME
 * type, its owner — belongs to the database (`files.original_name`,
 * `files.mime_type`), which is the authority for it. A promoted object
 * therefore reports the default content type; the backend answers with the
 * MIME type it stored.
 */

export interface LocalStorageOptions {
  /** Root of the quarantine (temporary) zone. */
  readonly quarantineRoot: string;
  /** Root of the permanent zone. */
  readonly permanentRoot: string;
  /** Clock, injectable for the tests. */
  readonly now?: () => Date;
}

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

export class LocalFileSystemStorage implements StorageAdapter {
  readonly quarantineRoot: string;
  readonly permanentRoot: string;
  private readonly now: () => Date;

  constructor(options: LocalStorageOptions) {
    this.quarantineRoot = path.resolve(options.quarantineRoot);
    this.permanentRoot = path.resolve(options.permanentRoot);
    this.now = options.now ?? ((): Date => new Date());

    assertSeparateRoots(this.quarantineRoot, this.permanentRoot);
  }

  async writeQuarantine(
    key: string,
    body: StorageBody,
    options?: WriteOptions,
  ): Promise<StoredObject> {
    assertSafeKey(key);
    const target = this.resolve(this.quarantineRoot, key);
    const bytes = await writeBody(target, body);
    const createdAt = this.now();
    await utimes(target, createdAt, createdAt).catch(() => undefined);

    const checksum = await checksumOf(target);
    if (options?.checksumSha256 !== undefined && options.checksumSha256 !== checksum) {
      await rm(target, { force: true });
      throw new IntegrityCheckFailedError(options.checksumSha256, checksum);
    }

    return {
      key,
      zone: "quarantine",
      sizeBytes: bytes,
      contentType: options?.contentType ?? DEFAULT_CONTENT_TYPE,
      checksumSha256: checksum,
      createdAt,
    };
  }

  async promote(request: PromotionRequest): Promise<PromotionOutcome> {
    const decision = request.decision;

    // The acceptance gate is the only way into the permanent zone. Anything
    // that is not an explicit acceptance is refused — a missing, malformed,
    // or rejected decision all end here.
    if (!isAcceptedResult(decision)) {
      await this.discard(request.quarantineKey);
      throw new PromotionRejectedError(rejectionReason(decision), rejectionMessage(decision));
    }

    const quarantineKey = assertSafeKey(request.quarantineKey);
    const permanentKey = assertSafeKey(request.permanentKey ?? request.quarantineKey);

    const source = this.resolve(this.quarantineRoot, quarantineKey);
    const target = this.resolve(this.permanentRoot, permanentKey);

    let sourceStat;
    try {
      sourceStat = await stat(source);
    } catch {
      throw new StorageObjectNotFoundError("quarantine", quarantineKey);
    }
    if (!sourceStat.isFile()) {
      throw new StorageObjectNotFoundError("quarantine", quarantineKey);
    }

    // The file that was validated must be the file that is stored.
    if (decision.checksumSha256 !== undefined) {
      const actual = await checksumOf(source);
      if (actual !== decision.checksumSha256) {
        throw new IntegrityCheckFailedError(decision.checksumSha256, actual);
      }
    }

    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(source, target);
    await rm(source, { force: true });

    return {
      object: {
        key: permanentKey,
        zone: "permanent",
        sizeBytes: sourceStat.size,
        contentType: DEFAULT_CONTENT_TYPE,
        checksumSha256: await checksumOf(target),
        createdAt: this.now(),
      },
      decision,
    };
  }

  async read(zone: StorageZone, key: string): Promise<Readable> {
    const target = this.resolve(this.rootOf(zone), assertSafeKey(key));
    try {
      await stat(target);
    } catch {
      throw new StorageObjectNotFoundError(zone, key);
    }
    return createReadStream(target);
  }

  async delete(zone: StorageZone, key: string): Promise<void> {
    const target = this.resolve(this.rootOf(zone), assertSafeKey(key));
    await rm(target, { force: true });
  }

  async exists(zone: StorageZone, key: string): Promise<boolean> {
    const target = this.resolve(this.rootOf(zone), assertSafeKey(key));
    try {
      const info = await stat(target);
      return info.isFile();
    } catch {
      return false;
    }
  }

  async listQuarantine(olderThan: Date): Promise<StoredObject[]> {
    const objects: StoredObject[] = [];
    for (const relativePath of await walk(this.quarantineRoot)) {
      const fullPath = path.join(this.quarantineRoot, relativePath);
      const info = await stat(fullPath).catch(() => undefined);
      if (info === undefined || !info.isFile()) continue;
      if (info.mtime >= olderThan) continue;
      objects.push({
        key: relativePath.split(path.sep).join("/"),
        zone: "quarantine",
        sizeBytes: info.size,
        contentType: DEFAULT_CONTENT_TYPE,
        createdAt: info.mtime,
      });
    }
    return objects;
  }

  async cleanupExpired(olderThan: Date): Promise<CleanupResult> {
    const expired = await this.listQuarantine(olderThan);
    const keys: string[] = [];
    for (const object of expired) {
      await this.delete("quarantine", object.key);
      keys.push(object.key);
    }
    return { deleted: keys.length, keys };
  }

  /** Delete a quarantined object without promoting it. */
  private async discard(key: string): Promise<void> {
    try {
      await this.delete("quarantine", key);
    } catch {
      // The object may not exist (or the key may be invalid). Either way it
      // is not in the permanent zone, which is what matters here.
    }
  }

  private rootOf(zone: StorageZone): string {
    return zone === "quarantine" ? this.quarantineRoot : this.permanentRoot;
  }

  /** Resolve a key inside a root. The key was validated already. */
  private resolve(root: string, key: string): string {
    const target = path.resolve(root, ...key.split("/"));
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    if (!target.startsWith(prefix)) {
      throw new StorageConfigurationError("The resolved storage path escapes its zone");
    }
    return target;
  }
}

/**
 * Whether the two roots are separate.
 *
 * Equal roots, or one root inside the other, would break the guarantee that a
 * temporary file can never be a permanent file.
 */
export function assertSeparateRoots(quarantineRoot: string, permanentRoot: string): void {
  const quarantine = path.resolve(quarantineRoot);
  const permanent = path.resolve(permanentRoot);

  if (normalizeForComparison(quarantine) === normalizeForComparison(permanent)) {
    throw new StorageConfigurationError(
      "The quarantine and permanent roots must be different directories",
    );
  }
  if (isInside(permanent, quarantine)) {
    throw new StorageConfigurationError(
      "The permanent root must not be inside the quarantine root",
    );
  }
  if (isInside(quarantine, permanent)) {
    throw new StorageConfigurationError(
      "The quarantine root must not be inside the permanent root",
    );
  }
}

function isInside(candidate: string, parent: string): boolean {
  const normalizedCandidate = normalizeForComparison(candidate);
  const normalizedParent = normalizeForComparison(parent);
  const prefix = normalizedParent.endsWith(path.sep)
    ? normalizedParent
    : normalizedParent + path.sep;
  return normalizedCandidate.startsWith(prefix);
}

/** Windows paths are case-insensitive; POSIX paths are not. */
function normalizeForComparison(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function writeBody(target: string, body: StorageBody): Promise<number> {
  await mkdir(path.dirname(target), { recursive: true });

  if (body instanceof Uint8Array) {
    await writeFile(target, body);
    return body.byteLength;
  }

  await pipeline(body, createWriteStream(target));
  const info = await stat(target);
  return info.size;
}

/** Copy a file into the permanent zone. */
async function copyFile(source: string, target: string): Promise<void> {
  await copyFileImpl(source, target);
}

async function checksumOf(target: string): Promise<string> {
  const content = await readFile(target);
  return createHash("sha256").update(content).digest("hex");
}

/** List every file below a root, relative to it, using forward slashes. */
async function walk(root: string, prefix = ""): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await walk(root, relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files;
}
