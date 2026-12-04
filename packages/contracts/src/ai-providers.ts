export const AI_PROVIDER_TYPES = [
  "groq",
  "gemini",
  "openai",
  "anthropic",
  "openrouter",
  "together",
  "mistral",
  "deepseek",
  "ollama",
  "custom_openai",
] as const;

export type AiProviderType = (typeof AI_PROVIDER_TYPES)[number];

export const AI_TASK_TYPES = [
  "document_classification",
  "pdf_understanding",
  "subject_module_extraction",
  "assignment_question_analysis",
  "whatsapp_nlu",
  "event_exam_extraction",
  "academic_summaries",
  "general_assistance",
] as const;

export type AiTaskType = (typeof AI_TASK_TYPES)[number];

export const AI_KEY_HEALTH_STATUSES = [
  "unknown",
  "healthy",
  "rate_limited",
  "cooldown",
  "billing_blocked",
  "invalid",
  "error",
] as const;

export type AiKeyHealthStatus = (typeof AI_KEY_HEALTH_STATUSES)[number];

export const AI_ERROR_CATEGORIES = [
  "INVALID_KEY",
  "KEY_PERMISSION_ERROR",
  "KEY_RATE_LIMITED",
  "KEY_QUOTA_EXCEEDED",
  "PROVIDER_BILLING_ERROR",
  "MODEL_UNAVAILABLE",
  "PROVIDER_OVERLOADED",
  "PROVIDER_UNAVAILABLE",
  "NETWORK_ERROR",
  "REQUEST_INVALID",
  "CONTEXT_LIMIT",
  "SAFETY_REJECTION",
  "UNKNOWN_ERROR",
] as const;

export type AiErrorCategory = (typeof AI_ERROR_CATEGORIES)[number];

export interface AiCapabilities {
  readonly jsonOutput: boolean;
  readonly streaming: boolean;
  readonly vision: boolean;
  readonly toolCalling: boolean;
  readonly embeddings: boolean;
}

export interface AiProviderKeyDto {
  readonly id: string;
  readonly label: string;
  readonly maskedKey: string;
  readonly isActive: boolean;
  readonly priority: number;
  readonly healthStatus: AiKeyHealthStatus;
  readonly failureCount: number;
  readonly lastUsedAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastFailureAt: string | null;
  readonly lastError: string | null;
  readonly lastErrorCategory: AiErrorCategory | null;
  readonly rateLimitedUntil: string | null;
  readonly cooldownUntil: string | null;
}

export interface AiModelDto {
  readonly id: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly displayName: string;
  readonly capabilities: AiCapabilities;
  readonly contextWindow: number | null;
  readonly isAvailable: boolean;
  readonly isEnabled: boolean;
  readonly isManual: boolean;
  readonly lastTestedAt: string | null;
}

export interface AiProviderSummaryDto {
  readonly id: string;
  readonly providerType: AiProviderType;
  readonly displayName: string;
  readonly baseUrl: string | null;
  readonly organizationId: string | null;
  readonly defaultModelId: string | null;
  readonly isActive: boolean;
  readonly isVerified: boolean;
  readonly lastTestedAt: string | null;
  readonly lastTestStatus: string | null;
  readonly lastTestError: string | null;
  readonly lastLatencyMs: number | null;
  readonly configuredKeyCount: number;
  readonly activeKeyCount: number;
  readonly billingBlockedUntil: string | null;
  readonly providerCooldownUntil: string | null;
  readonly keys: readonly AiProviderKeyDto[];
  readonly models: readonly AiModelDto[];
}

export interface AiFallbackTargetDto {
  readonly providerId: string;
  readonly modelId: string;
}

export interface AiTaskRouteDto {
  readonly taskType: AiTaskType;
  readonly isEnabled: boolean;
  readonly primaryProviderId: string | null;
  readonly primaryModelId: string | null;
  readonly fallbackOrder: readonly AiFallbackTargetDto[];
}

export interface AiProviderUsageDto {
  readonly providerType: AiProviderType;
  readonly totalRequests: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly rateLimitCount: number;
  readonly fallbackCount: number;
  readonly avgLatencyMs: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
}

export interface AiRecentEventDto {
  readonly id: string;
  readonly requestId: string | null;
  readonly providerType: AiProviderType;
  readonly modelId: string;
  readonly taskType: string;
  readonly keyId: string | null;
  readonly success: boolean;
  readonly isFallback: boolean;
  readonly isRateLimit: boolean;
  readonly errorCategory: AiErrorCategory | null;
  readonly errorCode: string | null;
  readonly latencyMs: number;
  readonly createdAt: string;
}

export interface AiOverviewPayload {
  readonly configured: boolean;
  readonly providers: readonly AiProviderSummaryDto[];
  readonly taskRoutes: readonly AiTaskRouteDto[];
  readonly usageByProvider: readonly AiProviderUsageDto[];
  readonly recentEvents?: readonly AiRecentEventDto[];
}

export interface AiConnectionTestResultDto {
  readonly success: boolean;
  readonly providerType: AiProviderType;
  readonly modelId: string;
  readonly latencyMs: number;
  readonly outputPreview?: string;
  readonly errorMessage?: string;
  readonly testedAt: string;
}
