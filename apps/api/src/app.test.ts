import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import type { HealthPayload } from "@smartcampus/contracts";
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

    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "NOT_FOUND");
  });
});
