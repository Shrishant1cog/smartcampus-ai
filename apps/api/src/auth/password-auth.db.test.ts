import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createDatabaseClient, type PrismaClient } from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import { createAuthRouter } from "../routes/auth.js";
import type { EmailDeliveryAdapter, SendPasswordResetEmailParams } from "./email-delivery.js";
import type { OAuthProviderAdapter } from "./google-oauth.js";
import { createSessionMiddleware } from "./session-middleware.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

class FakeEmailDeliveryAdapter implements EmailDeliveryAdapter {
  sent: SendPasswordResetEmailParams[] = [];

  async sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<void> {
    this.sent.push(params);
  }
}

const dummyOAuthAdapter: OAuthProviderAdapter = {
  buildAuthorizationUrl: () => "https://accounts.google.com/o/oauth2/v2/auth",
  exchangeAndVerifyCode: async () => {
    throw new Error("Unused in password auth test");
  },
  verifyNativeIdToken: async () => {
    throw new Error("Unused in password auth test");
  },
};

describeWithDatabase("password auth & reset flow (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let emailAdapter: FakeEmailDeliveryAdapter;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
    emailAdapter = new FakeEmailDeliveryAdapter();

    const app = createApp({
      serviceName: "api-password-auth-test",
      version: "0.1.0",
      nodeEnv: "test",
      logLevel: "error",
      webOrigin: "http://localhost:3000",
      requestIdHeader: "x-request-id",
      bodyLimitBytes: 1024 * 1024,
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
      }),
      routers: [
        createAuthRouter({
          prisma,
          oauthAdapter: dummyOAuthAdapter,
          emailDeliveryAdapter: emailAdapter,
          googleRedirectUri: "http://localhost:4000/auth/google/callback",
          webOrigin: "http://localhost:3000",
          sessionCookieName: "smartcampus_session",
          sessionTtlHours: 24,
          oauthTransactionTtlMinutes: 10,
          isProduction: false,
        }),
      ],
    });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        closeServer = () => new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  after(async () => {
    await closeServer?.();
    await prisma.$disconnect();
  });

  it("registers, logs in, rejects wrong password, and sets session cookie", async () => {
    const email = `pw-user-${Date.now()}@test.local`;
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Password Tester",
        email,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      ok: boolean;
      data: { user: { email: string }; needsOnboarding: boolean };
    };
    assert.equal(regBody.ok, true);
    assert.equal(regBody.data.user.email, email);
    assert.equal(regBody.data.needsOnboarding, true);
    assert.ok(regRes.headers.get("set-cookie")?.includes("smartcampus_session="));

    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "WrongPassword!" }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "StrongPassword123!" }),
    });
    assert.equal(goodLogin.status, 200);
  });

  it("prompts Google-only users to sign in with Google or reset password, and supports email reset", async () => {
    const googleUser = await prisma.user.update({
      where: { id: fixture.studentId },
      data: { googleId: `google-${fixture.studentId}`, passwordHash: null },
    });

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: googleUser.email, password: "AnyPassword123!" }),
    });
    assert.equal(loginRes.status, 409);
    const loginErr = (await loginRes.json()) as { ok: false; error: { message: string } };
    assert.equal(loginErr.error.message, "Please sign in with Google or reset password.");

    const forgotRes = await fetch(`${baseUrl}/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: googleUser.email }),
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(emailAdapter.sent.length, 1);

    const resetUrl = new URL(emailAdapter.sent[0]!.resetUrl);
    assert.equal(resetUrl.pathname, "/reset-password");
    const token = resetUrl.searchParams.get("token");
    assert.ok(token && token.length >= 16);

    const resetRes = await fetch(`${baseUrl}/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "NewResetPassword123!" }),
    });
    assert.equal(resetRes.status, 200);

    // Token must be single-use
    const replayRes = await fetch(`${baseUrl}/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword: "AnotherPassword123!" }),
    });
    assert.equal(replayRes.status, 400);

    // User can now sign in with the newly set password
    const postResetLogin = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: googleUser.email, password: "NewResetPassword123!" }),
    });
    assert.equal(postResetLogin.status, 200);
  });
});
