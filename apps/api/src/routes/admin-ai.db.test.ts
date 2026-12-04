import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  createDatabaseClient,
  createSessionRecord,
  type PrismaClient,
} from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import { createSessionMiddleware } from "../auth/session-middleware.js";
import { AiDriverError, AiDriverRegistry, type AiProviderDriver } from "../services/ai-drivers.js";
import { classifyProviderError } from "../services/ai-error-classifier.js";
import { AiRouterService } from "../services/ai-router.js";
import { createAdminAiRouter } from "./admin-ai.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describeWithDatabase("Multi-Provider AI Engine & Admin AI Configuration (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let routerService: AiRouterService;
  const masterKey = crypto.randomBytes(32);

  let groqMode: "ok" | "rate_limit" | "bad_request" = "ok";
  let groqCallCount = 0;
  let openRouterCallCount = 0;

  async function bearerFor(userId: string): Promise<string> {
    const { token } = await createSessionRecord(prisma, {
      userId,
      surface: "mobile",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return token;
  }

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl! });
    fixture = await createTestFixture(prisma);

    const registry = new AiDriverRegistry();
    const fakeGroq: AiProviderDriver = {
      providerType: "groq",
      async discoverModels() {
        return [
          {
            modelId: "llama-3.3-70b-versatile",
            displayName: "Llama 3.3 70B Versatile",
            capabilities: {
              jsonOutput: true,
              streaming: true,
              vision: false,
              toolCalling: true,
              embeddings: false,
            },
            contextWindow: 131072,
          },
        ];
      },
      async complete(_creds, req) {
        groqCallCount += 1;
        if (groqMode === "rate_limit") {
          throw new AiDriverError("Rate limit exceeded", { statusCode: 429 });
        }
        if (groqMode === "bad_request") {
          throw new AiDriverError("Invalid parameter", { statusCode: 400 });
        }
        return {
          text: '{"status":"ok","provider":"groq"}',
          modelId: req.modelId,
          inputTokens: 15,
          outputTokens: 7,
        };
      },
    };
    const fakeOpenRouter: AiProviderDriver = {
      providerType: "openrouter",
      async discoverModels() {
        return [
          {
            modelId: "openai/gpt-4o-mini",
            displayName: "GPT-4o Mini",
            capabilities: {
              jsonOutput: true,
              streaming: true,
              vision: true,
              toolCalling: true,
              embeddings: false,
            },
            contextWindow: 128000,
          },
        ];
      },
      async complete(_creds, req) {
        openRouterCallCount += 1;
        return {
          text: '{"status":"ok","provider":"openrouter"}',
          modelId: req.modelId,
          inputTokens: 20,
          outputTokens: 9,
        };
      },
    };
    registry.register(fakeGroq);
    registry.register(fakeOpenRouter);

    routerService = new AiRouterService({ prisma, registry, masterKey });

    const app = createApp({
      serviceName: "api-admin-ai-test",
      version: "0.0.0",
      webOrigin: "http://localhost:3000",
      logLevel: "error",
      requestIdHeader: "x-request-id",
      bodyLimitBytes: 1024 * 1024,
      sessionMiddleware: createSessionMiddleware({ prisma }),
      routers: [
        createAdminAiRouter({
          prisma,
          webOrigin: "http://localhost:3000",
          routerService,
          masterKey,
          allowLocalOllama: false,
        }),
      ],
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        assert(addr && typeof addr === "object");
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it("enforces Admin-only RBAC, SSRF guards, encryption at rest, key rotation, and fallback routing", async () => {
    const adminToken = await bearerFor(fixture.adminId);
    const hodToken = await bearerFor(fixture.hodId);
    const teacherToken = await bearerFor(fixture.teacherId);
    const studentToken = await bearerFor(fixture.studentId);

    // 1. Non-admin roles are rejected 403
    for (const token of [hodToken, teacherToken, studentToken]) {
      const res = await fetch(`${baseUrl}/admin/ai/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 403);
    }

    // 2. SSRF & insecure HTTP URLs rejected 400
    const ssrfRes = await fetch(`${baseUrl}/admin/ai/providers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        providerType: "custom_openai",
        displayName: "Bad SSRF",
        apiKey: "sk-custom-123456",
        baseUrl: "https://169.254.169.254/latest",
      }),
    });
    assert.equal(ssrfRes.status, 400);

    // 3. Create Groq provider with secret API key -> verify encrypted at rest and masked in overview
    const secretGroqKey = "gsk_super_secret_key_987654321";
    const createGroq = await fetch(`${baseUrl}/admin/ai/providers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        providerType: "groq",
        displayName: "Groq Primary",
        apiKey: secretGroqKey,
        keyLabel: "Key 1",
      }),
    });
    assert.equal(createGroq.status, 201);
    const groqId = ((await createGroq.json()) as { data: { providerId: string } }).data.providerId;

    const storedKey = await prisma.aiProviderKey.findFirstOrThrow({
      where: { providerId: groqId },
    });
    assert.equal(storedKey.encryptedSecret.startsWith("v1:"), true);
    assert.equal(storedKey.encryptedSecret.includes(secretGroqKey), false);
    assert.equal(storedKey.maskedKey, "gsk_••••4321");

    // Cannot activate before connection test passes
    const prematureActivate = await fetch(`${baseUrl}/admin/ai/providers/${groqId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: true }),
    });
    assert.equal(prematureActivate.status, 400);

    // 4. Test Connection & Fetch Models
    const testRes = await fetch(`${baseUrl}/admin/ai/providers/${groqId}/test`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ activateOnSuccess: true }),
    });
    assert.equal(testRes.status, 200);
    const testJson = (await testRes.json()) as { data: { result: { success: boolean } } };
    assert.equal(testJson.data.result.success, true);

    const discoverRes = await fetch(`${baseUrl}/admin/ai/providers/${groqId}/models/discover`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(discoverRes.status, 200);

    // Add second key for Groq (key rotation)
    const addKey2 = await fetch(`${baseUrl}/admin/ai/providers/${groqId}/keys`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Key 2", apiKey: "gsk_second_key_55556666" }),
    });
    assert.equal(addKey2.status, 201);

    // 5. Add OpenRouter fallback provider, test & discover models
    const createOr = await fetch(`${baseUrl}/admin/ai/providers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        providerType: "openrouter",
        displayName: "OpenRouter Backup",
        apiKey: "sk-or-secret-11112222",
      }),
    });
    const orId = ((await createOr.json()) as { data: { providerId: string } }).data.providerId;
    await fetch(`${baseUrl}/admin/ai/providers/${orId}/test`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ activateOnSuccess: true }),
    });
    await fetch(`${baseUrl}/admin/ai/providers/${orId}/models/discover`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    // 6. Configure Task Route: Primary = Groq, Fallback 1 = OpenRouter
    const routeRes = await fetch(`${baseUrl}/admin/ai/routing/whatsapp_nlu`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        isEnabled: true,
        primaryProviderId: groqId,
        primaryModelId: "llama-3.3-70b-versatile",
        fallbackOrder: [{ providerId: orId, modelId: "openai/gpt-4o-mini" }],
      }),
    });
    assert.equal(routeRes.status, 200);

    // Rate-limit Groq -> rotates keys and falls back to OpenRouter
    groqMode = "rate_limit";
    groqCallCount = 0;
    openRouterCallCount = 0;
    const fbOut = await routerService.executeTaskCompletion("whatsapp_nlu", {
      userPrompt: "test",
      jsonMode: true,
    });
    assert.equal(fbOut.providerType, "openrouter");
    assert.equal(groqCallCount, 2); // tried Key 1 and Key 2 before falling back
    assert.equal(openRouterCallCount, 1);

    // Permanent 400 error does NOT silently fall back to OpenRouter
    groqMode = "bad_request";
    openRouterCallCount = 0;
    await prisma.aiProviderKey.updateMany({
      where: { providerId: groqId },
      data: { rateLimitedUntil: null, healthStatus: "healthy" },
    });
    await assert.rejects(() =>
      routerService.executeTaskCompletion("whatsapp_nlu", {
        userPrompt: "test",
        jsonMode: true,
      }),
    );
    assert.equal(openRouterCallCount, 0);

    // 7. Overview masks secrets and exposes usage stats
    const overviewRes = await fetch(`${baseUrl}/admin/ai/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewText = await overviewRes.text();
    assert.equal(overviewText.includes(secretGroqKey), false);
    assert.equal(overviewText.includes("gsk_••••4321"), true);
  });

  it("handles 401/429/500/503/402/404, Retry-After, disabled keys, concurrency, and recovery", async () => {
    const adminToken = await bearerFor(fixture.adminId);
    const secretA = "gsk_alpha_key_1111";
    const secretB = "gsk_beta_key_2222";
    const secretDisabled = "gsk_disabled_key_3333";
    const secretFallback = "sk-or-fallback-4444";

    const keyBehavior = new Map<
      string,
      Array<{ ok: string } | { status: number; body: string; headers?: Record<string, string> }>
    >();
    const callsByKey: string[] = [];
    const logsCaptured: string[] = [];

    const customRegistry = new AiDriverRegistry();
    customRegistry.register({
      providerType: "groq",
      async discoverModels() {
        return [];
      },
      async complete(creds, req) {
        callsByKey.push(`${creds.apiKey}:${req.modelId}`);
        const queue =
          keyBehavior.get(`${creds.apiKey}:${req.modelId}`) ?? keyBehavior.get(creds.apiKey);
        const next = queue && queue.length > 0 ? queue.shift()! : { ok: "ok" };
        if ("ok" in next) {
          return { text: next.ok, modelId: req.modelId, inputTokens: 5, outputTokens: 2 };
        }
        const classified = classifyProviderError({
          providerType: "groq",
          statusCode: next.status,
          bodyText: next.body,
          headers: next.headers,
        });
        throw new AiDriverError(classified.safeMessage, { statusCode: next.status, classified });
      },
    });
    customRegistry.register({
      providerType: "openrouter",
      async discoverModels() {
        return [];
      },
      async complete(creds, req) {
        callsByKey.push(`${creds.apiKey}:${req.modelId}`);
        const queue = keyBehavior.get(creds.apiKey);
        const next = queue && queue.length > 0 ? queue.shift()! : { ok: "fallback-ok" };
        if ("ok" in next) {
          return { text: next.ok, modelId: req.modelId, inputTokens: 6, outputTokens: 3 };
        }
        const classified = classifyProviderError({
          providerType: "openrouter",
          statusCode: next.status,
          bodyText: next.body,
          headers: next.headers,
        });
        throw new AiDriverError(classified.safeMessage, { statusCode: next.status, classified });
      },
    });

    const testRouter = new AiRouterService({
      prisma,
      registry: customRegistry,
      masterKey,
      sleep: async () => undefined,
      logger: {
        debug: () => undefined,
        info: (msg, meta) => logsCaptured.push(JSON.stringify({ msg, meta })),
        warn: (msg, meta) => logsCaptured.push(JSON.stringify({ msg, meta })),
        error: (msg, meta) => logsCaptured.push(JSON.stringify({ msg, meta })),
      },
    });

    const p1 = await prisma.aiProviderConfig.create({
      data: {
        providerType: "groq",
        displayName: "Groq Matrix",
        defaultModelId: "llama-3.3-70b-versatile",
        isActive: true,
        isVerified: true,
        createdById: fixture.adminId,
      },
    });
    await prisma.aiModelConfig.createMany({
      data: [
        {
          providerId: p1.id,
          modelId: "llama-3.3-70b-versatile",
          displayName: "Llama 3.3 70B",
          capabilities: {
            jsonOutput: true,
            streaming: true,
            vision: false,
            toolCalling: true,
            embeddings: false,
          },
          isAvailable: true,
          isEnabled: true,
        },
        {
          providerId: p1.id,
          modelId: "llama-3.1-8b-instant",
          displayName: "Llama 3.1 8B",
          capabilities: {
            jsonOutput: true,
            streaming: true,
            vision: false,
            toolCalling: true,
            embeddings: false,
          },
          isAvailable: true,
          isEnabled: true,
        },
      ],
    });
    const p2 = await prisma.aiProviderConfig.create({
      data: {
        providerType: "openrouter",
        displayName: "OpenRouter Matrix",
        defaultModelId: "openai/gpt-4o-mini",
        isActive: true,
        isVerified: true,
        createdById: fixture.adminId,
      },
    });

    // Add 3 keys (2 active with priorities 10 & 20, 1 disabled with priority 1)
    const addA = await fetch(`${baseUrl}/admin/ai/providers/${p1.id}/keys`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Alpha", apiKey: secretA, priority: 10 }),
    });
    const keyAId = ((await addA.json()) as { data: { key: { id: string } } }).data.key.id;

    const addB = await fetch(`${baseUrl}/admin/ai/providers/${p1.id}/keys`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Beta", apiKey: secretB, priority: 20 }),
    });
    const keyBId = ((await addB.json()) as { data: { key: { id: string } } }).data.key.id;

    const addDis = await fetch(`${baseUrl}/admin/ai/providers/${p1.id}/keys`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Disabled", apiKey: secretDisabled, priority: 1 }),
    });
    const keyDisId = ((await addDis.json()) as { data: { key: { id: string } } }).data.key.id;
    await fetch(`${baseUrl}/admin/ai/providers/${p1.id}/keys/${keyDisId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    });

    await fetch(`${baseUrl}/admin/ai/providers/${p2.id}/keys`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Fallback", apiKey: secretFallback, priority: 10 }),
    });

    await prisma.aiTaskRoute.upsert({
      where: { taskType: "academic_summaries" },
      create: {
        taskType: "academic_summaries",
        isEnabled: true,
        primaryProviderId: p1.id,
        primaryModelId: "llama-3.3-70b-versatile",
        fallbackOrder: [{ providerId: p2.id, modelId: "openai/gpt-4o-mini" }],
      },
      update: {
        isEnabled: true,
        primaryProviderId: p1.id,
        primaryModelId: "llama-3.3-70b-versatile",
        fallbackOrder: [{ providerId: p2.id, modelId: "openai/gpt-4o-mini" }],
      },
    });

    // Case 1 & 15: First key succeeds, disabled key never selected
    callsByKey.length = 0;
    const r1 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r1.text, "ok");
    assert.deepEqual(callsByKey, [`${secretA}:llama-3.3-70b-versatile`]);

    // Case 2: First key returns 401 -> marked invalid, second key succeeds
    callsByKey.length = 0;
    keyBehavior.set(secretA, [
      {
        status: 401,
        body: JSON.stringify({ error: { code: "invalid_api_key", message: "Bad key" } }),
      },
    ]);
    const r2 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r2.text, "ok");
    assert.deepEqual(callsByKey, [
      `${secretA}:llama-3.3-70b-versatile`,
      `${secretB}:llama-3.3-70b-versatile`,
    ]);
    const keyADb = await prisma.aiProviderKey.findUniqueOrThrow({ where: { id: keyAId } });
    assert.equal(keyADb.healthStatus, "invalid");

    // Restore key A, test Case 3 & 14: 429 with Retry-After cools down A and rotates to B
    await prisma.aiProviderKey.update({
      where: { id: keyAId },
      data: { healthStatus: "healthy", failureCount: 0, rateLimitedUntil: null },
    });
    callsByKey.length = 0;
    keyBehavior.set(secretA, [
      {
        status: 429,
        body: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Slow down" } }),
        headers: { "retry-after": "30" },
      },
    ]);
    const r3 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r3.text, "ok");
    const keyAAfter429 = await prisma.aiProviderKey.findUniqueOrThrow({ where: { id: keyAId } });
    assert.equal(keyAAfter429.healthStatus, "rate_limited");
    assert.ok(
      keyAAfter429.rateLimitedUntil &&
        keyAAfter429.rateLimitedUntil.getTime() > Date.now() + 20_000,
    );

    // Case 6 & 13: 500 transient bounded retry succeeds on 2nd attempt & restores transiently unhealthy key
    await prisma.aiProviderKey.update({
      where: { id: keyBId },
      data: { healthStatus: "error", failureCount: 2 },
    });
    keyBehavior.set(secretB, [{ status: 500, body: "upstream glitch" }, { ok: "recovered" }]);
    const r500 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r500.text, "recovered");
    const keyBRecovered = await prisma.aiProviderKey.findUniqueOrThrow({ where: { id: keyBId } });
    assert.equal(keyBRecovered.healthStatus, "healthy");
    assert.equal(keyBRecovered.failureCount, 0);

    // Case 11: 404 model_not_found triggers compatible model fallback on same provider
    callsByKey.length = 0;
    keyBehavior.set(`${secretB}:llama-3.3-70b-versatile`, [
      {
        status: 404,
        body: JSON.stringify({ error: { code: "model_not_found", message: "Model not found" } }),
      },
    ]);
    keyBehavior.set(`${secretB}:llama-3.1-8b-instant`, [{ ok: "compat-model-ok" }]);
    const r404 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r404.text, "compat-model-ok");
    assert.equal(r404.modelId, "llama-3.1-8b-instant");

    // Case 7 (503) & 402 billing block: 402 blocks provider without testing remaining keys
    await prisma.aiProviderKey.updateMany({
      where: { providerId: p1.id, id: { not: keyDisId } },
      data: {
        healthStatus: "healthy",
        failureCount: 0,
        rateLimitedUntil: null,
        cooldownUntil: null,
      },
    });
    keyBehavior.clear();
    callsByKey.length = 0;
    keyBehavior.set(secretA, [
      { status: 402, body: JSON.stringify({ error: { message: "Payment required" } }) },
    ]);
    const r402 = await testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" });
    assert.equal(r402.providerType, "openrouter");
    // Only secretA was tried on p1 before billing-block aborted p1 and fell back to openrouter
    assert.deepEqual(callsByKey, [
      `${secretA}:llama-3.3-70b-versatile`,
      `${secretFallback}:openai/gpt-4o-mini`,
    ]);

    // Case 10: 400 / safety rejection does NOT rotate keys
    await prisma.aiProviderConfig.update({
      where: { id: p1.id },
      data: { billingBlockedUntil: null, providerCooldownUntil: null },
    });
    await prisma.aiProviderKey.updateMany({
      where: { providerId: p1.id, id: { not: keyDisId } },
      data: {
        healthStatus: "healthy",
        failureCount: 0,
        rateLimitedUntil: null,
        cooldownUntil: null,
      },
    });
    callsByKey.length = 0;
    keyBehavior.set(secretA, [
      {
        status: 400,
        body: JSON.stringify({ error: { code: "content_filter", message: "Safety blocked" } }),
      },
    ]);
    await assert.rejects(() =>
      testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "hi" }),
    );
    assert.equal(callsByKey.length, 1);

    // Case 12: Concurrent requests succeed without corrupting key state
    keyBehavior.clear();
    const concurrentResults = await Promise.all([
      testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "c1" }),
      testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "c2" }),
      testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "c3" }),
    ]);
    assert.equal(concurrentResults.length, 3);

    // Case 9: All providers fail -> throws
    keyBehavior.set(secretA, [{ status: 503, body: "outage" }]);
    keyBehavior.set(secretFallback, [{ status: 503, body: "outage" }]);
    await assert.rejects(() =>
      testRouter.executeTaskCompletion("academic_summaries", { userPrompt: "fail-all" }),
    );

    // Case 16: No API secret appears in logs, overview, or audit records
    const joinedLogs = logsCaptured.join("\n");
    const audits = await prisma.auditLog.findMany({ take: 100 });
    const joinedAudits = JSON.stringify(audits);
    for (const secret of [secretA, secretB, secretDisabled, secretFallback]) {
      assert.equal(joinedLogs.includes(secret), false);
      assert.equal(joinedAudits.includes(secret), false);
    }
  });
});
