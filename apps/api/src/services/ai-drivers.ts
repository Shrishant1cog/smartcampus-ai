import type { AiCapabilities, AiProviderType } from "@smartcampus/contracts";
import {
  classifyProviderError,
  redactAiSecrets,
  type ClassifiedAiError,
} from "./ai-error-classifier.js";

export interface ProviderCredentials {
  readonly providerType: AiProviderType;
  readonly apiKey: string;
  readonly baseUrl?: string | null;
  readonly organizationId?: string | null;
}

export interface DiscoveredAiModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly capabilities: AiCapabilities;
  readonly contextWindow: number | null;
}

export interface AiCompletionRequest {
  readonly modelId: string;
  readonly systemPrompt?: string;
  readonly userPrompt: string;
  readonly jsonMode?: boolean;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly imageBase64?: string;
  readonly imageMimeType?: string;
}

export interface AiCompletionResponse {
  readonly text: string;
  readonly modelId: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

export class AiDriverError extends Error {
  readonly statusCode: number;
  readonly isRateLimit: boolean;
  readonly isAuthError: boolean;
  readonly isTransient: boolean;
  readonly classified: ClassifiedAiError;

  constructor(
    message: string,
    options: {
      readonly statusCode: number;
      readonly isRateLimit?: boolean;
      readonly isAuthError?: boolean;
      readonly isTransient?: boolean;
      readonly classified?: ClassifiedAiError;
    },
  ) {
    super(redactAiSecrets(message));
    this.name = "AiDriverError";
    this.statusCode = options.statusCode;
    this.classified =
      options.classified ??
      classifyProviderError({
        providerType: "custom_openai",
        statusCode: options.statusCode,
        bodyText: message,
      });
    this.isRateLimit =
      options.isRateLimit ??
      (this.classified.category === "KEY_RATE_LIMITED" ||
        this.classified.category === "KEY_QUOTA_EXCEEDED" ||
        options.statusCode === 429);
    this.isAuthError =
      options.isAuthError ??
      (this.classified.category === "INVALID_KEY" ||
        this.classified.category === "KEY_PERMISSION_ERROR" ||
        options.statusCode === 401 ||
        options.statusCode === 403);
    this.isTransient =
      options.isTransient ??
      (this.classified.retrySameKey ||
        this.classified.rotateKey ||
        options.statusCode === 429 ||
        options.statusCode >= 500);
  }
}

export interface AiProviderMetadata {
  readonly providerType: AiProviderType;
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly requiresApiKey: boolean;
  readonly defaultCapabilities: AiCapabilities;
}

export const AI_PROVIDER_CATALOG: Record<AiProviderType, AiProviderMetadata> = {
  groq: {
    providerType: "groq",
    label: "Groq",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: false,
    },
  },
  gemini: {
    providerType: "gemini",
    label: "Google Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: true,
      toolCalling: true,
      embeddings: true,
    },
  },
  openai: {
    providerType: "openai",
    label: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: true,
      toolCalling: true,
      embeddings: true,
    },
  },
  anthropic: {
    providerType: "anthropic",
    label: "Anthropic Claude",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: true,
      toolCalling: true,
      embeddings: false,
    },
  },
  openrouter: {
    providerType: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: true,
      toolCalling: true,
      embeddings: false,
    },
  },
  together: {
    providerType: "together",
    label: "Together AI",
    defaultBaseUrl: "https://api.together.xyz/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: true,
    },
  },
  mistral: {
    providerType: "mistral",
    label: "Mistral",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: true,
    },
  },
  deepseek: {
    providerType: "deepseek",
    label: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: false,
    },
  },
  ollama: {
    providerType: "ollama",
    label: "Ollama (Local)",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    requiresApiKey: false,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: true,
    },
  },
  custom_openai: {
    providerType: "custom_openai",
    label: "Custom OpenAI-Compatible",
    defaultBaseUrl: "",
    requiresApiKey: true,
    defaultCapabilities: {
      jsonOutput: true,
      streaming: true,
      vision: false,
      toolCalling: true,
      embeddings: false,
    },
  },
};

export interface AiProviderDriver {
  readonly providerType: AiProviderType;
  discoverModels(creds: ProviderCredentials): Promise<DiscoveredAiModel[]>;
  complete(creds: ProviderCredentials, req: AiCompletionRequest): Promise<AiCompletionResponse>;
}

function inferCapabilities(providerType: AiProviderType, modelId: string): AiCapabilities {
  const base = AI_PROVIDER_CATALOG[providerType].defaultCapabilities;
  const lower = modelId.toLowerCase();
  const isVision =
    base.vision ||
    lower.includes("vision") ||
    lower.includes("llama-4") ||
    lower.includes("llava") ||
    lower.includes("pixtral") ||
    lower.includes("gpt-4o");
  const isEmbedding = lower.includes("embed");
  return {
    jsonOutput: isEmbedding ? false : base.jsonOutput,
    streaming: isEmbedding ? false : base.streaming,
    vision: isEmbedding ? false : isVision,
    toolCalling: isEmbedding ? false : base.toolCalling,
    embeddings: base.embeddings || isEmbedding,
  };
}

function classifyHttpError(
  providerType: AiProviderType,
  status: number,
  bodyText: string,
  headers?: Headers,
): AiDriverError {
  const classified = classifyProviderError({
    providerType,
    statusCode: status,
    bodyText,
    headers,
  });
  return new AiDriverError(`Provider returned HTTP ${status}: ${classified.safeMessage}`, {
    statusCode: status,
    classified,
  });
}

async function fetchWithClassification(
  providerType: AiProviderType,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    const classified = classifyProviderError({
      providerType,
      statusCode: isTimeout ? 504 : 0,
      bodyText: err instanceof Error ? err.message : "Network error",
      isNetworkError: !isTimeout,
      isTimeout,
    });
    throw new AiDriverError(classified.safeMessage, {
      statusCode: classified.statusCode,
      classified,
    });
  }
}

/**
 * Shared OpenAI-compatible driver used by Groq, OpenAI, OpenRouter, Together AI,
 * Mistral, DeepSeek, Ollama, and Custom OpenAI-compatible endpoints.
 */
export class OpenAiCompatibleDriver implements AiProviderDriver {
  readonly providerType: AiProviderType;

  constructor(providerType: AiProviderType) {
    this.providerType = providerType;
  }

  private resolveBaseUrl(creds: ProviderCredentials): string {
    const raw = creds.baseUrl?.trim() || AI_PROVIDER_CATALOG[this.providerType].defaultBaseUrl;
    if (!raw) {
      throw new AiDriverError("Base URL is required for custom provider", { statusCode: 400 });
    }
    return raw.replace(/\/+$/, "");
  }

  private buildHeaders(creds: ProviderCredentials): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (creds.apiKey.trim()) {
      headers["Authorization"] = `Bearer ${creds.apiKey.trim()}`;
    }
    if (creds.organizationId?.trim() && this.providerType === "openai") {
      headers["OpenAI-Organization"] = creds.organizationId.trim();
    }
    if (this.providerType === "openrouter") {
      headers["HTTP-Referer"] = "https://smartcampus.edu";
      headers["X-Title"] = "SmartCampus AI";
    }
    return headers;
  }

  async discoverModels(creds: ProviderCredentials): Promise<DiscoveredAiModel[]> {
    const baseUrl = this.resolveBaseUrl(creds);
    const res = await fetchWithClassification(this.providerType, `${baseUrl}/models`, {
      method: "GET",
      headers: this.buildHeaders(creds),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw classifyHttpError(
        this.providerType,
        res.status,
        await res.text().catch(() => ""),
        res.headers,
      );
    }
    const payload = (await res.json()) as {
      data?: Array<{ id: string; context_window?: number; context_length?: number }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const rawList: Array<{ id: string; context_window?: number; context_length?: number }> =
      Array.isArray(payload.data)
        ? payload.data
        : (payload.models ?? []).map((m) => ({ id: m.id ?? m.name ?? "" }));

    return rawList
      .filter((m) => typeof m.id === "string" && m.id.trim().length > 0)
      .map((m) => ({
        modelId: m.id,
        displayName: m.id,
        capabilities: inferCapabilities(this.providerType, m.id),
        contextWindow: m.context_window ?? m.context_length ?? null,
      }));
  }

  async complete(
    creds: ProviderCredentials,
    req: AiCompletionRequest,
  ): Promise<AiCompletionResponse> {
    const baseUrl = this.resolveBaseUrl(creds);
    const messages: Array<Record<string, unknown>> = [];
    if (req.systemPrompt) {
      messages.push({ role: "system", content: req.systemPrompt });
    }
    if (req.imageBase64 && req.imageMimeType) {
      messages.push({
        role: "user",
        content: [
          { type: "text", text: req.userPrompt },
          {
            type: "image_url",
            image_url: { url: `data:${req.imageMimeType};base64,${req.imageBase64}` },
          },
        ],
      });
    } else {
      messages.push({ role: "user", content: req.userPrompt });
    }

    const body: Record<string, unknown> = {
      model: req.modelId,
      messages,
      temperature: req.temperature ?? 0.2,
      ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
      ...(req.jsonMode ? { response_format: { type: "json_object" } } : {}),
    };

    const res = await fetchWithClassification(this.providerType, `${baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.buildHeaders(creds),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      throw classifyHttpError(
        this.providerType,
        res.status,
        await res.text().catch(() => ""),
        res.headers,
      );
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: json.choices?.[0]?.message?.content ?? "",
      modelId: req.modelId,
      inputTokens: json.usage?.prompt_tokens ?? null,
      outputTokens: json.usage?.completion_tokens ?? null,
    };
  }
}

/** Google Gemini REST driver (v1beta). */
export class GeminiProviderDriver implements AiProviderDriver {
  readonly providerType = "gemini" as const;

  private resolveBaseUrl(creds: ProviderCredentials): string {
    return (creds.baseUrl?.trim() || AI_PROVIDER_CATALOG.gemini.defaultBaseUrl).replace(/\/+$/, "");
  }

  async discoverModels(creds: ProviderCredentials): Promise<DiscoveredAiModel[]> {
    const baseUrl = this.resolveBaseUrl(creds);
    const res = await fetchWithClassification(
      "gemini",
      `${baseUrl}/models?key=${encodeURIComponent(creds.apiKey.trim())}`,
      {
        method: "GET",
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!res.ok) {
      throw classifyHttpError("gemini", res.status, await res.text().catch(() => ""), res.headers);
    }
    const json = (await res.json()) as {
      models?: Array<{
        name: string;
        displayName?: string;
        inputTokenLimit?: number;
        supportedGenerationMethods?: string[];
      }>;
    };
    return (json.models ?? [])
      .filter(
        (m) =>
          !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"),
      )
      .map((m) => {
        const modelId = m.name.replace(/^models\//, "");
        return {
          modelId,
          displayName: m.displayName ?? modelId,
          capabilities: inferCapabilities("gemini", modelId),
          contextWindow: m.inputTokenLimit ?? null,
        };
      });
  }

  async complete(
    creds: ProviderCredentials,
    req: AiCompletionRequest,
  ): Promise<AiCompletionResponse> {
    const baseUrl = this.resolveBaseUrl(creds);
    const parts: Array<Record<string, unknown>> = [
      { text: req.systemPrompt ? `${req.systemPrompt}\n\n${req.userPrompt}` : req.userPrompt },
    ];
    if (req.imageBase64 && req.imageMimeType) {
      parts.push({
        inline_data: { mime_type: req.imageMimeType, data: req.imageBase64 },
      });
    }

    const res = await fetchWithClassification(
      "gemini",
      `${baseUrl}/models/${encodeURIComponent(req.modelId)}:generateContent?key=${encodeURIComponent(creds.apiKey.trim())}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            ...(req.jsonMode ? { responseMimeType: "application/json" } : {}),
            ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
            temperature: req.temperature ?? 0.2,
          },
        }),
        signal: AbortSignal.timeout(45_000),
      },
    );
    if (!res.ok) {
      throw classifyHttpError("gemini", res.status, await res.text().catch(() => ""), res.headers);
    }
    const json = (await res.json()) as {
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string }> };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    if (
      json.promptFeedback?.blockReason === "SAFETY" ||
      json.candidates?.[0]?.finishReason === "SAFETY"
    ) {
      const classified = classifyProviderError({
        providerType: "gemini",
        statusCode: 422,
        bodyText: "Request blocked by Gemini safety filter",
      });
      throw new AiDriverError(classified.safeMessage, { statusCode: 422, classified });
    }
    return {
      text: json.candidates?.[0]?.content?.parts?.[0]?.text ?? "",
      modelId: req.modelId,
      inputTokens: json.usageMetadata?.promptTokenCount ?? null,
      outputTokens: json.usageMetadata?.candidatesTokenCount ?? null,
    };
  }
}

/** Anthropic Claude Messages API driver. */
export class AnthropicProviderDriver implements AiProviderDriver {
  readonly providerType = "anthropic" as const;

  private resolveBaseUrl(creds: ProviderCredentials): string {
    return (creds.baseUrl?.trim() || AI_PROVIDER_CATALOG.anthropic.defaultBaseUrl).replace(
      /\/+$/,
      "",
    );
  }

  async discoverModels(creds: ProviderCredentials): Promise<DiscoveredAiModel[]> {
    const baseUrl = this.resolveBaseUrl(creds);
    const res = await fetchWithClassification("anthropic", `${baseUrl}/models`, {
      method: "GET",
      headers: {
        "x-api-key": creds.apiKey.trim(),
        "anthropic-version": "2023-06-01",
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw classifyHttpError(
        "anthropic",
        res.status,
        await res.text().catch(() => ""),
        res.headers,
      );
    }
    const json = (await res.json()) as {
      data?: Array<{ id: string; display_name?: string }>;
    };
    return (json.data ?? []).map((m) => ({
      modelId: m.id,
      displayName: m.display_name ?? m.id,
      capabilities: inferCapabilities("anthropic", m.id),
      contextWindow: 200_000,
    }));
  }

  async complete(
    creds: ProviderCredentials,
    req: AiCompletionRequest,
  ): Promise<AiCompletionResponse> {
    const baseUrl = this.resolveBaseUrl(creds);
    const content: Array<Record<string, unknown>> = [{ type: "text", text: req.userPrompt }];
    if (req.imageBase64 && req.imageMimeType) {
      content.push({
        type: "image",
        source: {
          type: "base64",
          media_type: req.imageMimeType,
          data: req.imageBase64,
        },
      });
    }

    const res = await fetchWithClassification("anthropic", `${baseUrl}/messages`, {
      method: "POST",
      headers: {
        "x-api-key": creds.apiKey.trim(),
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: req.modelId,
        max_tokens: req.maxTokens ?? 1024,
        ...(req.systemPrompt ? { system: req.systemPrompt } : {}),
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      throw classifyHttpError(
        "anthropic",
        res.status,
        await res.text().catch(() => ""),
        res.headers,
      );
    }
    const json = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    return {
      text: json.content?.find((c) => c.type === "text")?.text ?? "",
      modelId: req.modelId,
      inputTokens: json.usage?.input_tokens ?? null,
      outputTokens: json.usage?.output_tokens ?? null,
    };
  }
}

export class AiDriverRegistry {
  private readonly drivers = new Map<AiProviderType, AiProviderDriver>();

  constructor() {
    this.register(new OpenAiCompatibleDriver("groq"));
    this.register(new GeminiProviderDriver());
    this.register(new OpenAiCompatibleDriver("openai"));
    this.register(new AnthropicProviderDriver());
    this.register(new OpenAiCompatibleDriver("openrouter"));
    this.register(new OpenAiCompatibleDriver("together"));
    this.register(new OpenAiCompatibleDriver("mistral"));
    this.register(new OpenAiCompatibleDriver("deepseek"));
    this.register(new OpenAiCompatibleDriver("ollama"));
    this.register(new OpenAiCompatibleDriver("custom_openai"));
  }

  register(driver: AiProviderDriver): void {
    this.drivers.set(driver.providerType, driver);
  }

  get(providerType: AiProviderType): AiProviderDriver {
    const driver = this.drivers.get(providerType);
    if (!driver) {
      throw new Error(`No driver registered for provider "${providerType}"`);
    }
    return driver;
  }
}
