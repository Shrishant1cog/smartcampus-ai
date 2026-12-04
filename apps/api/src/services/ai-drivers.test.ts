import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AI_PROVIDER_TYPES } from "@smartcampus/contracts";
import { AiDriverError, AiDriverRegistry } from "./ai-drivers.js";
import { classifyProviderError, parseRetryAfterMs } from "./ai-error-classifier.js";

const originalFetch = globalThis.fetch;

describe("AiDriverRegistry (all 10 providers)", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("registers drivers for all 10 supported providers", () => {
    const registry = new AiDriverRegistry();
    for (const pt of AI_PROVIDER_TYPES) {
      const driver = registry.get(pt);
      assert.equal(driver.providerType, pt);
    }
  });

  it("discovers models and completes JSON requests for Groq and OpenAI-compatible providers", async () => {
    const registry = new AiDriverRegistry();
    const seenUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "llama-3.3-70b-versatile", context_window: 131072 }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"status":"ok"}' } }],
          usage: { prompt_tokens: 12, completion_tokens: 5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const groq = registry.get("groq");
    const models = await groq.discoverModels({
      providerType: "groq",
      apiKey: "dummy-groq-key",
    });
    assert.equal(models[0]?.modelId, "llama-3.3-70b-versatile");
    assert.equal(models[0]?.capabilities.jsonOutput, true);
    assert.equal(models[0]?.capabilities.embeddings, false);
    assert.equal(seenUrls[0], "https://api.groq.com/openai/v1/models");

    const completion = await groq.complete(
      { providerType: "groq", apiKey: "dummy-groq-key" },
      { modelId: "llama-3.3-70b-versatile", userPrompt: "ping", jsonMode: true },
    );
    assert.equal(completion.text, '{"status":"ok"}');
    assert.equal(completion.inputTokens, 12);
    assert.equal(completion.outputTokens, 5);
  });

  it("supports Gemini and Anthropic Claude API formats and classifies 429 rate limits", async () => {
    const registry = new AiDriverRegistry();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("api.anthropic.com")) {
        return new Response(
          JSON.stringify({
            content: [{ type: "text", text: "Hello from Claude" }],
            usage: { input_tokens: 8, output_tokens: 3 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;

    const geminiOut = await registry
      .get("gemini")
      .complete(
        { providerType: "gemini", apiKey: "gem_test_123456" },
        { modelId: "gemini-2.5-flash", userPrompt: "hi", jsonMode: true },
      );
    assert.equal(geminiOut.text, '{"ok":true}');

    const claudeOut = await registry
      .get("anthropic")
      .complete(
        { providerType: "anthropic", apiKey: "sk-ant-test" },
        { modelId: "claude-3-5-sonnet-latest", userPrompt: "hi" },
      );
    assert.equal(claudeOut.text, "Hello from Claude");

    await assert.rejects(
      () =>
        registry
          .get("openrouter")
          .complete(
            { providerType: "openrouter", apiKey: "sk-or-test" },
            { modelId: "meta-llama/llama-3.3-70b-instruct", userPrompt: "hi" },
          ),
      (err: unknown) => err instanceof AiDriverError && err.isRateLimit && err.isTransient,
    );
  });

  it("classifies provider-specific JSON errors, headers, and Retry-After accurately", () => {
    // 1. Groq / OpenAI 401 invalid_api_key
    const c401 = classifyProviderError({
      providerType: "groq",
      statusCode: 401,
      bodyText: JSON.stringify({
        error: {
          message: "Invalid API Key",
          type: "invalid_request_error",
          code: "invalid_api_key",
        },
      }),
    });
    assert.equal(c401.category, "INVALID_KEY");
    assert.equal(c401.markKeyInvalid, true);
    assert.equal(c401.notifyAdmin, true);
    assert.equal(c401.rotateKey, true);

    // 2. OpenAI 429 insufficient_quota vs rate_limit_exceeded
    const cQuota = classifyProviderError({
      providerType: "openai",
      statusCode: 429,
      bodyText: JSON.stringify({
        error: {
          message: "You exceeded your current quota, please check your plan and billing details.",
          type: "insufficient_quota",
          code: "insufficient_quota",
        },
      }),
    });
    assert.equal(cQuota.category, "KEY_QUOTA_EXCEEDED");

    const cRate = classifyProviderError({
      providerType: "groq",
      statusCode: 429,
      bodyText: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Too fast" } }),
      headers: { "retry-after": "12" },
    });
    assert.equal(cRate.category, "KEY_RATE_LIMITED");
    assert.equal(cRate.retryAfterMs, 12_000);

    // 3. Anthropic billing & overloaded_error
    const cBilling = classifyProviderError({
      providerType: "anthropic",
      statusCode: 400,
      bodyText: JSON.stringify({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "Your credit balance is too low to access the Anthropic API.",
        },
      }),
    });
    assert.equal(cBilling.category, "PROVIDER_BILLING_ERROR");
    assert.equal(cBilling.providerBillingBlock, true);

    const cOverload = classifyProviderError({
      providerType: "anthropic",
      statusCode: 529,
      bodyText: JSON.stringify({
        type: "error",
        error: { type: "overloaded_error", message: "Overloaded" },
      }),
    });
    assert.equal(cOverload.category, "PROVIDER_OVERLOADED");
    assert.equal(cOverload.providerCooldown, true);

    // 4. Gemini API_KEY_INVALID
    const cGemini = classifyProviderError({
      providerType: "gemini",
      statusCode: 400,
      bodyText: JSON.stringify({
        error: {
          code: 400,
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
          details: [{ reason: "API_KEY_INVALID" }],
        },
      }),
    });
    assert.equal(cGemini.category, "INVALID_KEY");

    // 5. 403 key vs model vs org
    assert.equal(
      classifyProviderError({
        providerType: "openai",
        statusCode: 403,
        bodyText: JSON.stringify({ error: { message: "You do not have access to model gpt-5" } }),
      }).category,
      "MODEL_UNAVAILABLE",
    );
    assert.equal(
      classifyProviderError({
        providerType: "openai",
        statusCode: 403,
        bodyText: JSON.stringify({ error: { message: "Organization disabled" } }),
      }).category,
      "PROVIDER_UNAVAILABLE",
    );
    assert.equal(
      classifyProviderError({
        providerType: "openai",
        statusCode: 403,
        bodyText: JSON.stringify({ error: { message: "Key lacks write permission" } }),
      }).category,
      "KEY_PERMISSION_ERROR",
    );

    // 6. 404, 413, 422, 408 timeout, safety
    assert.equal(
      classifyProviderError({
        providerType: "groq",
        statusCode: 404,
        bodyText: JSON.stringify({
          error: { code: "model_not_found", message: "Model not found" },
        }),
      }).category,
      "MODEL_UNAVAILABLE",
    );
    assert.equal(
      classifyProviderError({
        providerType: "openai",
        statusCode: 400,
        bodyText: JSON.stringify({
          error: { code: "context_length_exceeded", message: "Too long" },
        }),
      }).category,
      "CONTEXT_LIMIT",
    );
    assert.equal(
      classifyProviderError({
        providerType: "openai",
        statusCode: 400,
        bodyText: JSON.stringify({ error: { code: "content_filter", message: "Safety block" } }),
      }).category,
      "SAFETY_REJECTION",
    );
    assert.equal(
      classifyProviderError({
        providerType: "groq",
        statusCode: 408,
        bodyText: "timeout",
        isTimeout: true,
      }).isTimeoutAmbiguous,
      true,
    );
    assert.equal(parseRetryAfterMs({ "x-ratelimit-reset-requests": "2m30s" }), 150_000);
  });
});
