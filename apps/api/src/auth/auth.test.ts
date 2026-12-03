import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import express from "express";
import type { Request } from "express";
import { requireCsrfForCookieAuth } from "./csrf.js";
import {
  generatePkcePair,
  GoogleOAuthProviderAdapter,
  OAuthProviderError,
  UnconfiguredOAuthProviderAdapter,
} from "./google-oauth.js";
import { extractSessionToken } from "./session-middleware.js";

describe("PKCE and OAuthProviderAdapter", () => {
  it("generates an RFC 7636 S256 PKCE pair", () => {
    const pkce = generatePkcePair();
    const expectedChallenge = createHash("sha256")
      .update(pkce.codeVerifier, "ascii")
      .digest("base64url");
    assert.equal(pkce.codeChallenge, expectedChallenge);
    assert.ok(pkce.codeVerifier.length >= 43);
  });

  it("builds a Google authorization URL with PKCE, state, and nonce without exposing client_secret", () => {
    const adapter = new GoogleOAuthProviderAdapter({
      clientId: "test-client-id.apps.googleusercontent.com",
      clientSecret: "super-secret-must-never-appear",
    });

    const urlString = adapter.buildAuthorizationUrl({
      state: "state-123",
      nonce: "nonce-456",
      codeChallenge: "challenge-789",
      redirectUri: "http://localhost:4000/auth/google/callback",
    });

    const url = new URL(urlString);
    assert.equal(url.searchParams.get("state"), "state-123");
    assert.equal(url.searchParams.get("nonce"), "nonce-456");
    assert.equal(url.searchParams.get("code_challenge"), "challenge-789");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(urlString.includes("super-secret-must-never-appear"), false);
  });

  it("fails closed when Google OAuth is unconfigured", async () => {
    const adapter = new UnconfiguredOAuthProviderAdapter();
    assert.throws(() => adapter.buildAuthorizationUrl(), OAuthProviderError);
    await assert.rejects(() => adapter.exchangeAndVerifyCode(), OAuthProviderError);
    await assert.rejects(() => adapter.verifyNativeIdToken(), OAuthProviderError);
  });
});

describe("extractSessionToken", () => {
  it("extracts Bearer tokens and cookies cleanly", () => {
    const bearerReq = {
      headers: { authorization: "Bearer tok_123" },
    } as unknown as Request;
    assert.deepEqual(extractSessionToken(bearerReq, "smartcampus_session"), {
      token: "tok_123",
      authMethod: "bearer",
    });

    const cookieReq = {
      headers: { cookie: "other=1; smartcampus_session=cookie_456" },
    } as unknown as Request;
    assert.deepEqual(extractSessionToken(cookieReq, "smartcampus_session"), {
      token: "cookie_456",
      authMethod: "cookie",
    });

    const emptyReq = { headers: {} } as unknown as Request;
    assert.equal(extractSessionToken(emptyReq, "smartcampus_session"), undefined);
  });
});

describe("requireCsrfForCookieAuth", () => {
  function buildCsrfTestApp(authMethod: "cookie" | "bearer") {
    const app = express();
    app.use((req, _res, next) => {
      (req as { auth?: { userId: string; authMethod: "cookie" | "bearer" } }).auth = {
        userId: "u1",
        authMethod,
      };
      next();
    });
    app.use(requireCsrfForCookieAuth("http://localhost:3000"));
    app.post("/mutate", (_req, res) => {
      res.status(200).json({ ok: true });
    });
    return app;
  }

  it("blocks cookie-authenticated POST without matching Origin", async () => {
    const app = buildCsrfTestApp("cookie");
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    try {
      const missingOrigin = await fetch(`http://127.0.0.1:${port}/mutate`, { method: "POST" });
      assert.equal(missingOrigin.status, 403);

      const badOrigin = await fetch(`http://127.0.0.1:${port}/mutate`, {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      });
      assert.equal(badOrigin.status, 403);

      const goodOrigin = await fetch(`http://127.0.0.1:${port}/mutate`, {
        method: "POST",
        headers: { Origin: "http://localhost:3000" },
      });
      assert.equal(goodOrigin.status, 200);
    } finally {
      server.close();
    }
  });

  it("allows Bearer-authenticated POST without Origin header", async () => {
    const app = buildCsrfTestApp("bearer");
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/mutate`, { method: "POST" });
      assert.equal(res.status, 200);
    } finally {
      server.close();
    }
  });
});
