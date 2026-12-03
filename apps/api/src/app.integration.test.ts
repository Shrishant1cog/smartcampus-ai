import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Router } from "express";
import { z } from "zod";
import type { ApiFailure, Paginated } from "@smartcampus/contracts";
import { paginated } from "@smartcampus/contracts";
import {
  FileStorageService,
  LocalFileSystemStorage,
  PromotionRejectedError,
} from "@smartcampus/storage";
import { createApp } from "./app.js";
import { ApiError } from "./lib/errors.js";
import { paginationQuerySchema, toPageRequest } from "./lib/pagination.js";
import { validate, validated } from "./lib/validation.js";

/**
 * Integration tests of the API foundation.
 *
 * The routes below are test fixtures: they exercise the middleware stack
 * (validation, pagination, the error envelope, the request ID) the way the
 * product routes of the later phases will use it.
 */

const LIMITS = { defaultPageSize: 20, maxPageSize: 100 };

describe("api foundation (integration)", () => {
  let server: Server;
  let baseUrl: string;
  let directory: string;
  let storage: FileStorageService;
  let adapter: LocalFileSystemStorage;

  before(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "smartcampus-api-"));
    adapter = new LocalFileSystemStorage({
      quarantineRoot: path.join(directory, "quarantine"),
      permanentRoot: path.join(directory, "permanent"),
    });
    storage = new FileStorageService({ adapter, temporaryTtlHours: 24 });

    const router = Router();

    router.get("/items", validate({ query: paginationQuerySchema(LIMITS) }), (req, res) => {
      const { query } = validated<{ query: { page: number; pageSize: number } }>(req);
      const request = toPageRequest(query, LIMITS);
      const all = Array.from({ length: 25 }, (_value, index) => index + 1);
      const items = all.slice(request.offset, request.offset + request.limit);
      res.json(
        paginated(items, {
          page: request.page,
          pageSize: request.pageSize,
          totalItems: all.length,
        }),
      );
    });

    router.post(
      "/items",
      validate({
        body: z.object({ title: z.string().min(1), count: z.coerce.number().int().positive() }),
      }),
      (req, res) => {
        const { body } = validated<{ body: { title: string; count: number } }>(req);
        res.status(201).json({ ok: true, data: body });
      },
    );

    router.get("/boom", (_req, _res, next) => {
      next(new ApiError(409, "CONFLICT", "The resource is in use", { resource: "item" }));
    });

    router.get("/crash", () => {
      throw new Error("a secret must not reach the client");
    });

    // The upload fixture: the only write path is the quarantine zone.
    router.post("/uploads", async (req, res, next) => {
      try {
        const key = String(req.query.key ?? "upload.bin");
        const body = Buffer.from(String(req.body?.content ?? ""));
        const stored = await storage.storeUpload(key, body);
        res.status(201).json({ ok: true, data: stored });
      } catch (error) {
        next(error);
      }
    });

    router.post("/uploads/promote", async (req, res, next) => {
      try {
        const key = String(req.query.key ?? "");
        const decision = req.body?.decision;
        const outcome = await storage.promoteAccepted(
          key,
          decision as Parameters<FileStorageService["promoteAccepted"]>[1],
        );
        res.json({ ok: true, data: outcome.object });
      } catch (error) {
        next(error);
      }
    });

    server = createApp({
      serviceName: "api-test",
      version: "test",
      webOrigin: "http://localhost:3000",
      routers: [router],
    }).listen(0, "127.0.0.1");

    await once(server, "listening");
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });

  it("validates the request body and reports where the input was wrong", async () => {
    const response = await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "", count: -1 }),
    });

    assert.equal(response.status, 400);
    const body = (await response.json()) as ApiFailure;
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "VALIDATION_FAILED");

    const details = body.error.details as { issues: { path: string }[] };
    assert.ok(details.issues.some((issue) => issue.path === "body.title"));
    assert.ok(details.issues.some((issue) => issue.path === "body.count"));
  });

  it("never echoes the rejected input back to the caller", async () => {
    const response = await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "", count: -1, secret: "do-not-echo" }),
    });

    const raw = await response.text();
    assert.equal(raw.includes("do-not-echo"), false);
  });

  it("accepts a valid body", async () => {
    const response = await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Lecture notes", count: 3 }),
    });

    assert.equal(response.status, 201);
  });

  it("paginates a list with the configured limits", async () => {
    const response = await fetch(`${baseUrl}/items?page=2&pageSize=10`);
    assert.equal(response.status, 200);

    const body = (await response.json()) as Paginated<number>;
    assert.equal(body.items.length, 10);
    assert.equal(body.items[0], 11);
    assert.equal(body.meta.page, 2);
    assert.equal(body.meta.pageSize, 10);
    assert.equal(body.meta.totalItems, 25);
  });

  it("rejects a page size above the limit", async () => {
    const response = await fetch(`${baseUrl}/items?pageSize=1000`);
    assert.equal(response.status, 400);

    const body = (await response.json()) as ApiFailure;
    assert.equal(body.error.code, "VALIDATION_FAILED");
  });

  it("maps a domain error onto the shared failure envelope", async () => {
    const response = await fetch(`${baseUrl}/boom`);
    assert.equal(response.status, 409);

    const body = (await response.json()) as ApiFailure;
    assert.equal(body.error.code, "CONFLICT");
    assert.equal(body.error.message, "The resource is in use");
    assert.deepEqual(body.error.details, { resource: "item" });
  });

  it("hides an unexpected error behind a generic message", async () => {
    const response = await fetch(`${baseUrl}/crash`);
    assert.equal(response.status, 500);

    const body = (await response.json()) as ApiFailure;
    assert.equal(body.error.code, "INTERNAL_ERROR");
    assert.equal(body.error.message, "Unexpected server error");
    assert.equal(JSON.stringify(body).includes("secret must not reach"), false);
  });

  it("stores an upload in quarantine and nowhere else", async () => {
    const response = await fetch(`${baseUrl}/uploads?key=notes/file.pdf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "a validated document" }),
    });

    assert.equal(response.status, 201);
    assert.equal(await adapter.exists("quarantine", "notes/file.pdf"), true);
    assert.equal(await adapter.exists("permanent", "notes/file.pdf"), false);
  });

  it("refuses to promote a file without an explicit acceptance", async () => {
    const response = await fetch(`${baseUrl}/uploads/promote?key=notes/file.pdf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: { outcome: "rejected", reason: "unsupported_type" } }),
    });

    assert.equal(response.status, 422);
    const body = (await response.json()) as ApiFailure;
    assert.equal(body.error.code, "UNPROCESSABLE_ENTITY");
    assert.equal(await adapter.exists("permanent", "notes/file.pdf"), false);
  });

  it("promotes a file that was accepted", async () => {
    const response = await fetch(`${baseUrl}/uploads/promote?key=notes/file.pdf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        decision: {
          outcome: "accepted",
          fileId: "file-1",
          decidedAt: new Date().toISOString(),
        },
      }),
    });

    assert.equal(response.status, 200);
    assert.equal(await adapter.exists("permanent", "notes/file.pdf"), true);
    assert.equal(await adapter.exists("quarantine", "notes/file.pdf"), false);
  });

  it("rejects a promotion that carries no acceptance at all", async () => {
    const response = await fetch(`${baseUrl}/uploads/promote?key=missing/file.pdf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 422);
    assert.equal(await adapter.exists("permanent", "missing/file.pdf"), false);
  });
});

describe("PromotionRejectedError", () => {
  it("is a storage error with a machine-readable code", () => {
    const error = new PromotionRejectedError("unsupported_type", "The file type is not supported");
    assert.equal(error.code, "promotion_rejected");
    assert.equal(error.reason, "unsupported_type");
  });
});
