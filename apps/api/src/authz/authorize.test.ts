import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { createPrincipal, type AuthPrincipal } from "@smartcampus/auth";
import { requireCapability, setAuthContext } from "./authorize.js";

/**
 * The authorization middleware is the server-side enforcement point. It must
 * fail closed: no identity means 401, an insufficient role means 403.
 */
describe("requireCapability", () => {
  let server: Server;
  let baseUrl: string;

  const teacher: AuthPrincipal = createPrincipal({
    userId: "teacher-1",
    role: "teacher",
    branchIds: ["b1"],
    subjectIds: ["s1"],
    sectionIds: ["x1"],
    semesterIds: ["m1"],
  });

  const student: AuthPrincipal = createPrincipal({
    userId: "student-1",
    role: "student",
    branchIds: ["b1"],
    subjectIds: ["s1"],
    sectionIds: ["x1"],
    semesterIds: ["m1"],
  });

  before(async () => {
    const app = express();
    app.use(express.json());

    app.get("/open", (_req, res) => {
      res.json({ ok: true, data: "open" });
    });

    app.get(
      "/notes",
      setAuthContext("teacher-1"),
      requireCapability({
        capability: "notes.read",
        resolvePrincipal: async () => teacher,
      }),
      (_req, res) => {
        res.json({ ok: true, data: "notes" });
      },
    );

    app.get(
      "/admin",
      setAuthContext("student-1"),
      requireCapability({
        capability: "users.manage",
        resolvePrincipal: async () => student,
      }),
      (_req, res) => {
        res.json({ ok: true, data: "admin" });
      },
    );

    app.get(
      "/anonymous",
      requireCapability({
        capability: "notes.read",
        resolvePrincipal: async () => teacher,
      }),
      (_req, res) => {
        res.json({ ok: true, data: "notes" });
      },
    );

    app.get(
      "/unknown-user",
      setAuthContext("does-not-exist"),
      requireCapability({
        capability: "notes.read",
        resolvePrincipal: async () => {
          throw new Error("unknown user");
        },
      }),
      (_req, res) => {
        res.json({ ok: true, data: "notes" });
      },
    );

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("lets an authorized caller through", async () => {
    const response = await fetch(`${baseUrl}/notes`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ok: boolean; data: string };
    assert.equal(body.ok, true);
    assert.equal(body.data, "notes");
  });

  it("answers 401 when the caller is not authenticated", async () => {
    const response = await fetch(`${baseUrl}/anonymous`);
    assert.equal(response.status, 401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("answers 401 when the principal cannot be resolved", async () => {
    const response = await fetch(`${baseUrl}/unknown-user`);
    assert.equal(response.status, 401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("answers 403 when the role has no such capability", async () => {
    const response = await fetch(`${baseUrl}/admin`);
    assert.equal(response.status, 403);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "FORBIDDEN");
  });

  it("does not leak the resolved scope into the response", async () => {
    const response = await fetch(`${baseUrl}/notes`);
    const text = await response.text();
    assert.equal(text.includes("b1"), false);
    assert.equal(text.includes("s1"), false);
  });
});
