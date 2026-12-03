import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import type { ApiFailure, HealthPayload } from "@smartcampus/contracts";
import { createApp } from "./app.js";

describe("api", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    server = createApp({
      serviceName: "api",
      version: "test",
      webOrigin: "http://localhost:3000",
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("reports health", async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);

    const payload = (await response.json()) as HealthPayload;
    assert.equal(payload.status, "ok");
    assert.equal(payload.service, "api");
    assert.equal(payload.version, "test");
    assert.equal(typeof payload.uptimeSeconds, "number");
  });

  it("returns the standard failure envelope for unknown routes", async () => {
    const response = await fetch(`${baseUrl}/does-not-exist`);
    assert.equal(response.status, 404);

    const body = (await response.json()) as ApiFailure;
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "NOT_FOUND");
  });

  it("assigns a request ID and returns it in the header", async () => {
    const response = await fetch(`${baseUrl}/health`);
    const requestId = response.headers.get("x-request-id");

    assert.ok(requestId !== null && requestId.length > 0);
  });

  it("keeps a sane request ID that the caller sent", async () => {
    const response = await fetch(`${baseUrl}/health`, {
      headers: { "x-request-id": "trace-123_ABC" },
    });

    assert.equal(response.headers.get("x-request-id"), "trace-123_ABC");
  });

  it("replaces a request ID that the caller forged", async () => {
    const response = await fetch(`${baseUrl}/health`, {
      headers: { "x-request-id": "not a valid id" },
    });

    const requestId = response.headers.get("x-request-id");
    assert.ok(requestId !== null);
    assert.notEqual(requestId, "not a valid id");
  });

  it("reports the request ID in the failure envelope", async () => {
    const response = await fetch(`${baseUrl}/does-not-exist`, {
      headers: { "x-request-id": "trace-404" },
    });

    const body = (await response.json()) as ApiFailure;
    assert.equal(body.requestId, "trace-404");
  });

  it("rejects a malformed JSON body with the failure envelope", async () => {
    const response = await fetch(`${baseUrl}/health`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    assert.equal(response.status, 400);
    const body = (await response.json()) as ApiFailure;
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "BAD_REQUEST");
  });
});
