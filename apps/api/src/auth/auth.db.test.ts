import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Router } from "express";
import { success } from "@smartcampus/contracts";
import { createDatabaseClient, resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { createAuthRouter } from "../routes/auth.js";
import { listVisibleNotes } from "../services/notes.js";
import {
  OAuthProviderError,
  type BuildAuthUrlParams,
  type ExchangeCodeParams,
  type OAuthProviderAdapter,
  type VerifiedGoogleIdentity,
  type VerifyNativeIdTokenParams,
} from "./google-oauth.js";
import { createSessionMiddleware } from "./session-middleware.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

class FakeOAuthProviderAdapter implements OAuthProviderAdapter {
  nextIdentity: VerifiedGoogleIdentity | Error = {
    googleId: "google-sub-default",
    email: "default@test.local",
    emailVerified: true,
    name: "Default User",
    photoUrl: "https://lh3.googleusercontent.com/photo-1",
  };
  lastExchangeParams?: ExchangeCodeParams;

  buildAuthorizationUrl(params: BuildAuthUrlParams): string {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("state", params.state);
    url.searchParams.set("nonce", params.nonce);
    url.searchParams.set("code_challenge", params.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("redirect_uri", params.redirectUri);
    return url.toString();
  }

  async exchangeAndVerifyCode(params: ExchangeCodeParams): Promise<VerifiedGoogleIdentity> {
    this.lastExchangeParams = params;
    if (this.nextIdentity instanceof Error) throw this.nextIdentity;
    return this.nextIdentity;
  }

  async verifyNativeIdToken(params: VerifyNativeIdTokenParams): Promise<VerifiedGoogleIdentity> {
    if (params.idToken === "bad-token") {
      throw new OAuthProviderError("invalid_token", "Invalid ID token");
    }
    if (this.nextIdentity instanceof Error) throw this.nextIdentity;
    return this.nextIdentity;
  }
}

function extractCookieValue(setCookieHeaders: string[], name: string): string | undefined {
  for (const header of setCookieHeaders) {
    const prefix = `${name}=`;
    if (header.startsWith(prefix)) {
      const end = header.indexOf(";");
      return end === -1 ? header.slice(prefix.length) : header.slice(prefix.length, end);
    }
  }
  return undefined;
}

describeWithDatabase("Phase 2.3 auth & RBAC integration (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let oauthAdapter: FakeOAuthProviderAdapter;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let currentNow = new Date();

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
    oauthAdapter = new FakeOAuthProviderAdapter();

    const scopedTestRouter = Router();
    scopedTestRouter.get(
      "/test/notes",
      requireCapability({
        capability: "notes.read",
        resolvePrincipal: (userId) => resolvePrincipal(prisma, userId),
      }),
      async (req, res) => {
        const principal = (req as AuthenticatedRequest).principal!;
        const notes = await listVisibleNotes(prisma, principal);
        res.status(200).json(success({ noteIds: notes.map((n) => n.id) }));
      },
    );
    scopedTestRouter.get(
      "/test/ai-queue",
      requireCapability({
        capability: "ai.queue.read",
        resolvePrincipal: (userId) => resolvePrincipal(prisma, userId),
      }),
      (_req, res) => {
        res.status(200).json(success({ ok: true }));
      },
    );

    const app = createApp({
      serviceName: "api-auth-test",
      version: "0.1.0",
      webOrigin: "http://localhost:3000",
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
        now: () => currentNow,
      }),
      routers: [
        createAuthRouter({
          prisma,
          oauthAdapter,
          googleRedirectUri: "http://127.0.0.1/auth/google/callback",
          webOrigin: "http://localhost:3000",
          sessionCookieName: "smartcampus_session",
          sessionTtlHours: 24,
          oauthTransactionTtlMinutes: 10,
          isProduction: true,
          now: () => currentNow,
        }),
        scopedTestRouter,
      ],
    });

    server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    server?.close();
    await prisma?.$disconnect();
  });

  it("completes web Google OAuth with PKCE, state, nonce, Secure HttpOnly cookie, photo sync, and rejects replay", async () => {
    const teacher = await prisma.user.findUniqueOrThrow({ where: { id: fixture.teacherId } });
    oauthAdapter.nextIdentity = {
      googleId: `g-${fixture.suffix}-teacher`,
      email: teacher.email,
      emailVerified: true,
      name: "Test Teacher",
      photoUrl: "https://lh3.googleusercontent.com/teacher-v1",
    };

    const startRes = await fetch(`${baseUrl}/auth/google/start?surface=web`, {
      redirect: "manual",
    });
    assert.equal(startRes.status, 302);
    const location = startRes.headers.get("location");
    assert.ok(location !== null);
    const authUrl = new URL(location);
    const state = authUrl.searchParams.get("state");
    const nonce = authUrl.searchParams.get("nonce");
    assert.ok(state && nonce);
    assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");

    const startCookies = startRes.headers.getSetCookie();
    const stateCookie = extractCookieValue(startCookies, "smartcampus_oauth_state");
    assert.equal(stateCookie, state);

    // Callback without matching state cookie must fail
    const csrfFail = await fetch(`${baseUrl}/auth/google/callback?code=c1&state=${state}`);
    assert.equal(csrfFail.status, 401);

    // Start a fresh transaction for valid callback
    const start2 = await fetch(`${baseUrl}/auth/google/start?surface=web`, { redirect: "manual" });
    const state2 = new URL(start2.headers.get("location")!).searchParams.get("state")!;
    const nonce2 = new URL(start2.headers.get("location")!).searchParams.get("nonce")!;

    const cbRes = await fetch(`${baseUrl}/auth/google/callback?code=auth-code-1&state=${state2}`, {
      redirect: "manual",
      headers: { cookie: `smartcampus_oauth_state=${state2}` },
    });
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get("location"), "http://localhost:3000");
    assert.equal(oauthAdapter.lastExchangeParams?.expectedNonce, nonce2);

    const setCookies = cbRes.headers.getSetCookie();
    const sessionCookieHeader = setCookies.find((c) => c.startsWith("smartcampus_session="));
    assert.ok(sessionCookieHeader !== undefined);
    assert.ok(sessionCookieHeader.includes("HttpOnly"));

    // Concurrent second OAuth start must not clobber the first tab's state cookie
    const tab1Start = await fetch(`${baseUrl}/auth/google/start?surface=web`, {
      redirect: "manual",
    });
    const tab1State = new URL(tab1Start.headers.get("location")!).searchParams.get("state")!;
    const tab1PerTxCookie = extractCookieValue(
      tab1Start.headers.getSetCookie(),
      `smartcampus_oauth_state_${tab1State.slice(0, 12)}`,
    );
    assert.equal(tab1PerTxCookie, tab1State);

    const tab2Start = await fetch(`${baseUrl}/auth/google/start?surface=web`, {
      redirect: "manual",
    });
    const tab2State = new URL(tab2Start.headers.get("location")!).searchParams.get("state")!;
    assert.notEqual(tab2State, tab1State);

    const tab1Cb = await fetch(
      `${baseUrl}/auth/google/callback?code=auth-code-1&state=${tab1State}`,
      {
        redirect: "manual",
        headers: {
          cookie: `smartcampus_oauth_state=${tab2State}; smartcampus_oauth_state_${tab1State.slice(0, 12)}=${tab1PerTxCookie}`,
        },
      },
    );
    assert.equal(tab1Cb.status, 302);
    assert.ok(sessionCookieHeader.includes("Secure"));
    assert.ok(sessionCookieHeader.includes("SameSite=Lax"));

    const sessionToken = extractCookieValue(setCookies, "smartcampus_session")!;
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { cookie: `smartcampus_session=${sessionToken}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { ok: true; data: { user: { photoUrl: string } } };
    assert.equal(meBody.data.user.photoUrl, "https://lh3.googleusercontent.com/teacher-v1");

    // Replay of the same state must fail
    const replayRes = await fetch(
      `${baseUrl}/auth/google/callback?code=auth-code-1&state=${state2}`,
      {
        headers: { cookie: `smartcampus_oauth_state=${state2}` },
      },
    );
    assert.equal(replayRes.status, 401);

    // Profile photo synchronization on subsequent login
    oauthAdapter.nextIdentity = {
      ...oauthAdapter.nextIdentity,
      photoUrl: "https://lh3.googleusercontent.com/teacher-v2",
    };
    const start3 = await fetch(`${baseUrl}/auth/google/start?surface=web`, { redirect: "manual" });
    const state3 = new URL(start3.headers.get("location")!).searchParams.get("state")!;
    const cb3 = await fetch(
      `${baseUrl}/auth/google/callback?code=auth-code-2&state=${state3}&format=json`,
      {
        headers: { cookie: `smartcampus_oauth_state=${state3}` },
      },
    );
    assert.equal(cb3.status, 200);
    const cb3Body = (await cb3.json()) as { ok: true; data: { user: { photoUrl: string } } };
    assert.equal(cb3Body.data.user.photoUrl, "https://lh3.googleusercontent.com/teacher-v2");
  });

  it("rejects unverified Google email", async () => {
    oauthAdapter.nextIdentity = new OAuthProviderError(
      "unverified_email",
      "Google email address is not verified",
    );

    const start = await fetch(`${baseUrl}/auth/google/start?surface=web`, { redirect: "manual" });
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const res = await fetch(`${baseUrl}/auth/google/callback?code=c&state=${state}`, {
      headers: { cookie: `smartcampus_oauth_state=${state}` },
    });
    assert.equal(res.status, 403);
  });

  it("supports mobile PKCE + Bearer authentication, session expiry, and revocation", async () => {
    const hod = await prisma.user.findUniqueOrThrow({ where: { id: fixture.hodId } });
    oauthAdapter.nextIdentity = {
      googleId: `g-${fixture.suffix}-hod`,
      email: hod.email,
      emailVerified: true,
      name: hod.name,
      photoUrl: "https://lh3.googleusercontent.com/hod",
    };

    const startRes = await fetch(`${baseUrl}/auth/google/start?surface=mobile`);
    assert.equal(startRes.status, 200);
    const startBody = (await startRes.json()) as {
      ok: true;
      data: { authorizationUrl: string; state: string };
    };
    assert.equal(startBody.data.authorizationUrl.includes("client_secret"), false);

    const mobileRes = await fetch(`${baseUrl}/auth/google/mobile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "mobile-code", state: startBody.data.state }),
    });
    assert.equal(mobileRes.status, 200);
    const mobileBody = (await mobileRes.json()) as {
      ok: true;
      data: { token: string; user: { id: string } };
    };
    const bearer = mobileBody.data.token;

    // Cross-branch RBAC check via authenticated Bearer token
    const notesRes = await fetch(`${baseUrl}/test/notes`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(notesRes.status, 200);
    const notesBody = (await notesRes.json()) as { ok: true; data: { noteIds: string[] } };
    assert.ok(notesBody.data.noteIds.includes(fixture.noteAssignedId));
    assert.ok(!notesBody.data.noteIds.includes(fixture.noteOtherBranchId));

    // Logout revokes Bearer session immediately
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(afterLogout.status, 401);

    // Session expiry check
    const login2 = await fetch(`${baseUrl}/auth/google/mobile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "valid-native-id-token" }),
    });
    assert.equal(login2.status, 200);
    const token2 = ((await login2.json()) as { data: { token: string } }).data.token;

    const savedNow = currentNow;
    try {
      currentNow = new Date(savedNow.getTime() + 25 * 3_600_000);
      const expiredRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      assert.equal(expiredRes.status, 401);
    } finally {
      currentNow = savedNow;
    }
  });

  it("rejects suspended accounts and enforces capability denials", async () => {
    const student = await prisma.user.findUniqueOrThrow({ where: { id: fixture.studentId } });
    oauthAdapter.nextIdentity = {
      googleId: `g-${fixture.suffix}-student`,
      email: student.email,
      emailVerified: true,
      name: student.name,
      photoUrl: null,
    };

    const loginRes = await fetch(`${baseUrl}/auth/google/mobile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "valid-student-token" }),
    });
    assert.equal(loginRes.status, 200);
    const bearer = ((await loginRes.json()) as { data: { token: string } }).data.token;

    // Student cannot access AI queue (403)
    const aiQueueRes = await fetch(`${baseUrl}/test/ai-queue`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(aiQueueRes.status, 403);

    // Unauthenticated caller fails closed (401)
    const unauthRes = await fetch(`${baseUrl}/test/notes`);
    assert.equal(unauthRes.status, 401);

    // Suspend user: existing session fails closed (401) and new login is rejected (403)
    await prisma.user.update({
      where: { id: student.id },
      data: { accountStatus: "suspended" },
    });

    const suspendedMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(suspendedMe.status, 401);

    const suspendedLogin = await fetch(`${baseUrl}/auth/google/mobile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "valid-student-token" }),
    });
    assert.equal(suspendedLogin.status, 403);
  });
});
