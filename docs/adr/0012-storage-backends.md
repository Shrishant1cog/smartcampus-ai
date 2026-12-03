# ADR-0012 — Storage backend: local filesystem and S3-compatible adapters

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision ID:** D8
- **Relates to:** [ADR-0006](0006-typescript-shared-configuration.md), [ADR-0009](0009-service-contracts.md), AGENTS.md §5

## Context

The ingestion pipeline uploads a file, validates it, has the AI service
analyse it, and only then decides whether the file may be kept
(AGENTS.md §5). Two properties of that pipeline are not negotiable:

1. **An uploaded file is never permanently stored before it is accepted.**
2. **The temporary path and the permanent path are different places** — a
   bug in the pipeline must not be able to promote a file silently.

The pipeline must also run in three places: a laptop (development), a CI
runner, and a production deployment that may run more than one instance of
the API. Those three places do not have the same storage available: a
laptop has a disk, production needs an object store that is durable and
reachable from every instance.

Choosing one backend would force one of the two properties to become a
convention rather than a guarantee. Choosing per-deployment behaviour inside
the pipeline would scatter `if (isProduction)` through the core logic, which
AGENTS.md §3 (rule 4) forbids: _"Extend via adapters, not conditionals
sprinkled through core logic."_

## Decision

**One storage port, two adapters, and no way to write into the permanent zone
directly.**

### 1. The port

`packages/storage` defines `StorageAdapter` with exactly these operations:

| Operation         | Purpose                                                    |
| ----------------- | ---------------------------------------------------------- |
| `writeQuarantine` | The only write path. An upload always starts here.         |
| `promote`         | Move a quarantined object into the permanent zone.         |
| `read`            | Read an object from a zone.                                |
| `delete`          | Delete an object from a zone.                              |
| `exists`          | Whether an object exists in a zone.                        |
| `listQuarantine`  | The quarantined objects older than a given instant.        |
| `cleanupExpired`  | Delete the quarantined objects older than a given instant. |

**There is no `writePermanent`.** The only way into the permanent zone is
`promote`, and `promote` refuses to do anything unless it is given an
explicit **accepted** processing result. A caller cannot upload straight to
permanent storage, because no call exists that would do it.

### 2. The two adapters

- **`LocalFileSystemStorage`** — two directories. The constructor refuses a
  configuration in which one root contains the other, so the quarantine
  directory can never be the permanent directory.
- **`S3CompatibleStorage`** — one bucket, two key prefixes (`quarantine/`
  and `permanent/`). The prefixes never overlap.

Both adapters are held to the **same contract test suite**
(`packages/storage/src/storage.test.ts`): a new backend cannot be weaker
than the one before it.

### 3. The S3 client is a port too

The S3 adapter talks to `S3ClientPort` — a small interface with the
semantics of PutObject, GetObject, HeadObject, DeleteObject, CopyObject, and
ListObjectsV2. `createAwsSdkS3ClientPort` maps an AWS SDK v3 client onto it,
and the command classes are passed in rather than imported, so the package
has **no hard dependency on the AWS SDK**. Any S3-compatible service (AWS,
MinIO, Ceph, R2, Backblaze) can be used, and the adapter can be tested
without a network.

### 4. Promotion verifies the content

When the accepted result carries a checksum, the adapter verifies it before
the file is moved: _the file that was validated must be the file that is
stored_. A mismatch aborts the promotion and the file stays in quarantine.

### 5. A rejected file leaves nothing behind

A rejected decision deletes the quarantined copy and throws
`PromotionRejectedError`. The permanent zone is never touched — there was
nothing to touch.

### 6. Cleanup only sweeps the quarantine

`cleanupExpired(olderThan)` deletes the quarantined objects that are older
than the boundary. It never deletes anything from the permanent zone: a
stored file is not garbage, and the expiry of an _event_ is a different
decision (AGENTS.md §7).

### 7. The adapter stores bytes; the database stores metadata

The name, the MIME type, the owner, and the acceptance decision of a file
live in the database (`files.original_name`, `files.mime_type`,
`file_ai_results`). The adapter holds the bytes. A local-filesystem object
therefore reports the default content type — the backend answers with the
MIME type it stored, not with the one the adapter guesses.

## Consequences

- The rule "never store permanently before acceptance" is enforced by the
  _type system and the call graph_, not by a review comment.
- The ingestion pipeline is written once, against the port. Switching the
  deployment from local disk to an object store is a configuration change.
- The local adapter is the default in development (`STORAGE_DRIVER=local`);
  production uses the S3-compatible adapter (`STORAGE_DRIVER=s3`).
- The S3 credentials are **not** part of the parsed configuration
  (ADR-0008). They are read where the client is built, and never logged.
- The `S3ClientPort` is deliberately small. A backend that needs an
  operation the port does not offer (server-side encryption, lifecycle
  policies, object tagging) must extend the port — and then every adapter
  must answer for it.

## Alternatives rejected

| Alternative                                                  | Why not                                                                                                                                 |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| One root directory, with a `temporary` flag in the file name | The permanent path and the temporary path would be the same path. A bug in the promotion step would be a silent data leak.              |
| A separate "upload service" that owns the storage            | A second backend. AGENTS.md §3 (rule 1) allows exactly one backend, and the storage decision belongs to the API.                        |
| MinIO as the only backend                                    | A dependency that must run in every development environment, and an extra service to operate, for a pipeline that a directory can hold. |
| An interface coupled to the AWS SDK                          | Every other backend would need a fake of the whole SDK. The port stays small enough to implement in an afternoon.                       |
| Writing into the permanent zone from the request handler     | It would reintroduce exactly the bypass the port removes.                                                                               |
