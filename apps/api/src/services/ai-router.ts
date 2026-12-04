import { randomUUID } from "node:crypto";
import { decryptAiSecret, loadAiCredentialsMasterKey } from "@smartcampus/config";
import type {
  AiCapabilities,
  AiConnectionTestResultDto,
  AiErrorCategory,
  AiFallbackTargetDto,
  AiKeyHealthStatus,
  AiOverviewPayload,
  AiProviderSummaryDto,
  AiProviderType,
  AiProviderUsageDto,
  AiRecentEventDto,
  AiTaskRouteDto,
  AiTaskType,
} from "@smartcampus/contracts";
import { AI_TASK_TYPES } from "@smartcampus/contracts";
import type { PrismaClient } from "@smartcampus/database";
import { createLogger, type Logger } from "../lib/logger.js";
import {
  AI_PROVIDER_CATALOG,
  AiDriverError,
  AiDriverRegistry,
  type AiCompletionRequest,
  type AiCompletionResponse,
  type DiscoveredAiModel,
} from "./ai-drivers.js";
import { redactAiSecrets } from "./ai-error-classifier.js";

export interface ResolvedRuntimeTarget {
  readonly providerId: string;
  readonly providerType: AiProviderType;
  readonly keyId: string;
  readonly apiKey: string;
  readonly baseUrl: string | null;
  readonly organizationId: string | null;
  readonly modelId: string;
}

const TASK_REQUIRED_CAPABILITIES: Record<AiTaskType, Array<keyof AiCapabilities>> = {
  document_classification: ["jsonOutput"],
  pdf_understanding: ["jsonOutput"],
  subject_module_extraction: ["jsonOutput"],
  assignment_question_analysis: ["jsonOutput"],
  whatsapp_nlu: ["jsonOutput"],
  event_exam_extraction: ["jsonOutput"],
  academic_summaries: [],
  general_assistance: [],
};

export function validateCapabilitiesForTask(
  taskType: AiTaskType,
  capabilities: AiCapabilities,
): string | null {
  const required = TASK_REQUIRED_CAPABILITIES[taskType] ?? [];
  for (const cap of required) {
    if (!capabilities[cap]) {
      return `Selected model does not declare required capability "${cap}" for ${taskType}`;
    }
  }
  return null;
}

export interface ExecuteTaskOptions {
  readonly requestId?: string;
  readonly maxAttempts?: number;
  readonly allowTimeoutRetry?: boolean;
  readonly baseBackoffMs?: number;
}

const DEFAULT_MAX_ATTEMPTS = 8;
const DEFAULT_BASE_BACKOFF_MS = 150;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_COOLDOWN_MS = 120_000;

export class AiRouterService {
  private readonly prisma: PrismaClient;
  private readonly registry: AiDriverRegistry;
  private readonly masterKey: Buffer;
  private readonly now: () => Date;
  private readonly logger: Logger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly inFlightByKey = new Map<string, number>();

  constructor(options: {
    readonly prisma: PrismaClient;
    readonly registry?: AiDriverRegistry;
    readonly masterKey?: Buffer;
    readonly now?: () => Date;
    readonly logger?: Logger;
    readonly sleep?: (ms: number) => Promise<void>;
  }) {
    this.prisma = options.prisma;
    this.registry = options.registry ?? new AiDriverRegistry();
    this.masterKey = options.masterKey ?? loadAiCredentialsMasterKey();
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? createLogger("ai-router");
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getOverview(): Promise<AiOverviewPayload> {
    const [providers, routes, logs] = await Promise.all([
      this.prisma.aiProviderConfig.findMany({
        orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
        include: {
          keys: { orderBy: [{ priority: "asc" }, { createdAt: "asc" }] },
          models: { orderBy: [{ isEnabled: "desc" }, { modelId: "asc" }] },
        },
      }),
      this.prisma.aiTaskRoute.findMany(),
      this.prisma.aiUsageLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 1000,
      }),
    ]);

    const providerDtos: AiProviderSummaryDto[] = providers.map((p) => ({
      id: p.id,
      providerType: p.providerType as AiProviderType,
      displayName: p.displayName,
      baseUrl: p.baseUrl,
      organizationId: p.organizationId,
      defaultModelId: p.defaultModelId,
      isActive: p.isActive,
      isVerified: p.isVerified,
      lastTestedAt: p.lastTestedAt?.toISOString() ?? null,
      lastTestStatus: p.lastTestStatus,
      lastTestError: p.lastTestError,
      lastLatencyMs: p.lastLatencyMs,
      configuredKeyCount: p.keys.length,
      activeKeyCount: p.keys.filter((k) => k.isActive && k.healthStatus !== "invalid").length,
      billingBlockedUntil: p.billingBlockedUntil?.toISOString() ?? null,
      providerCooldownUntil: p.providerCooldownUntil?.toISOString() ?? null,
      keys: p.keys.map((k) => ({
        id: k.id,
        label: k.label,
        maskedKey: k.maskedKey,
        isActive: k.isActive,
        priority: k.priority,
        healthStatus: k.healthStatus as AiKeyHealthStatus,
        failureCount: k.failureCount,
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        lastSuccessAt: k.lastSuccessAt?.toISOString() ?? null,
        lastFailureAt: k.lastFailureAt?.toISOString() ?? null,
        lastError: k.lastError,
        lastErrorCategory: (k.lastErrorCategory as AiErrorCategory | null) ?? null,
        rateLimitedUntil: k.rateLimitedUntil?.toISOString() ?? null,
        cooldownUntil: k.cooldownUntil?.toISOString() ?? null,
      })),
      models: p.models.map((m) => ({
        id: m.id,
        providerId: m.providerId,
        modelId: m.modelId,
        displayName: m.displayName,
        capabilities: m.capabilities as unknown as AiCapabilities,
        contextWindow: m.contextWindow,
        isAvailable: m.isAvailable,
        isEnabled: m.isEnabled,
        isManual: m.isManual,
        lastTestedAt: m.lastTestedAt?.toISOString() ?? null,
      })),
    }));

    const routeMap = new Map(routes.map((r) => [r.taskType, r]));
    const taskRoutes: AiTaskRouteDto[] = AI_TASK_TYPES.map((taskType) => {
      const existing = routeMap.get(taskType);
      return {
        taskType,
        isEnabled: existing?.isEnabled ?? true,
        primaryProviderId: existing?.primaryProviderId ?? null,
        primaryModelId: existing?.primaryModelId ?? null,
        fallbackOrder: (existing?.fallbackOrder as unknown as AiFallbackTargetDto[]) ?? [],
      };
    });

    const usageMap = new Map<
      AiProviderType,
      {
        total: number;
        success: number;
        fail: number;
        rateLimit: number;
        fallback: number;
        latencySum: number;
        inputTokens: number;
        outputTokens: number;
      }
    >();
    for (const log of logs) {
      const pt = log.providerType as AiProviderType;
      const bucket = usageMap.get(pt) ?? {
        total: 0,
        success: 0,
        fail: 0,
        rateLimit: 0,
        fallback: 0,
        latencySum: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      bucket.total += 1;
      if (log.success) bucket.success += 1;
      else bucket.fail += 1;
      if (log.isRateLimit) bucket.rateLimit += 1;
      if (log.isFallback) bucket.fallback += 1;
      bucket.latencySum += log.latencyMs;
      bucket.inputTokens += log.inputTokens ?? 0;
      bucket.outputTokens += log.outputTokens ?? 0;
      usageMap.set(pt, bucket);
    }

    const usageByProvider: AiProviderUsageDto[] = [...usageMap.entries()].map(([pt, b]) => ({
      providerType: pt,
      totalRequests: b.total,
      successCount: b.success,
      failureCount: b.fail,
      rateLimitCount: b.rateLimit,
      fallbackCount: b.fallback,
      avgLatencyMs: b.total > 0 ? Math.round(b.latencySum / b.total) : 0,
      totalInputTokens: b.inputTokens,
      totalOutputTokens: b.outputTokens,
    }));

    const configured = providers.some(
      (p) => p.isActive && p.isVerified && p.keys.some((k) => k.isActive),
    );

    const recentEvents: AiRecentEventDto[] = logs.slice(0, 30).map((log) => ({
      id: log.id,
      requestId: log.requestId ?? null,
      providerType: log.providerType as AiProviderType,
      modelId: log.modelId,
      taskType: log.taskType,
      keyId: log.keyId,
      success: log.success,
      isFallback: log.isFallback,
      isRateLimit: log.isRateLimit,
      errorCategory: (log.errorCategory as AiErrorCategory | null) ?? null,
      errorCode: log.errorCode,
      latencyMs: log.latencyMs,
      createdAt: log.createdAt.toISOString(),
    }));

    return {
      configured,
      providers: providerDtos,
      taskRoutes,
      usageByProvider,
      recentEvents,
    };
  }

  private async pickEligibleKeys(providerId: string) {
    const now = this.now();
    const keys = await this.prisma.aiProviderKey.findMany({
      where: {
        providerId,
        isActive: true,
        healthStatus: { notIn: ["invalid", "billing_blocked"] },
      },
      orderBy: [
        { priority: "asc" },
        { failureCount: "asc" },
        { lastUsedAt: "asc" },
        { createdAt: "asc" },
      ],
    });
    const eligible = keys.filter(
      (k) =>
        (!k.rateLimitedUntil || k.rateLimitedUntil <= now) &&
        (!k.cooldownUntil || k.cooldownUntil <= now),
    );
    return eligible.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const inFlightA = this.inFlightByKey.get(a.id) ?? 0;
      const inFlightB = this.inFlightByKey.get(b.id) ?? 0;
      if (inFlightA !== inFlightB) return inFlightA - inFlightB;
      if (a.failureCount !== b.failureCount) return a.failureCount - b.failureCount;
      return (a.lastUsedAt?.getTime() ?? 0) - (b.lastUsedAt?.getTime() ?? 0);
    });
  }

  private async notifyAdminsOfAiAlert(title: string, body: string): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { isActive: true, accountStatus: "active", role: { name: "admin" } },
        select: { id: true },
        take: 20,
      });
      if (admins.length === 0) return;
      await this.prisma.notification.createMany({
        data: admins.map((a) => ({
          userId: a.id,
          type: "system",
          title,
          body: redactAiSecrets(body).slice(0, 400),
        })),
      });
    } catch {
      // Never fail an AI request because admin notification persistence errored
    }
  }

  async discoverAndSyncModels(providerId: string): Promise<DiscoveredAiModel[]> {
    const provider = await this.prisma.aiProviderConfig.findUniqueOrThrow({
      where: { id: providerId },
    });
    const keys = await this.pickEligibleKeys(providerId);
    const pt = provider.providerType as AiProviderType;
    const requiresKey = AI_PROVIDER_CATALOG[pt].requiresApiKey;
    if (requiresKey && keys.length === 0) {
      throw new AiDriverError("No active API key configured for this provider", {
        statusCode: 400,
      });
    }

    const apiKey = keys[0] ? decryptAiSecret(keys[0].encryptedSecret, this.masterKey) : "";
    const driver = this.registry.get(pt);
    const discovered = await driver.discoverModels({
      providerType: pt,
      apiKey,
      baseUrl: provider.baseUrl,
      organizationId: provider.organizationId,
    });

    const discoveredIds = new Set(discovered.map((m) => m.modelId));
    for (const model of discovered) {
      await this.prisma.aiModelConfig.upsert({
        where: { providerId_modelId: { providerId, modelId: model.modelId } },
        create: {
          providerId,
          modelId: model.modelId,
          displayName: model.displayName,
          capabilities: model.capabilities as unknown as object,
          contextWindow: model.contextWindow,
          isAvailable: true,
          isEnabled: true,
          isManual: false,
        },
        update: {
          displayName: model.displayName,
          capabilities: model.capabilities as unknown as object,
          contextWindow: model.contextWindow,
          isAvailable: true,
        },
      });
    }

    // Mark previously discovered (non-manual) models absent from API as unavailable
    if (discovered.length > 0) {
      await this.prisma.aiModelConfig.updateMany({
        where: {
          providerId,
          isManual: false,
          modelId: { notIn: [...discoveredIds] },
        },
        data: { isAvailable: false },
      });
    }

    return discovered;
  }

  async testProviderConnection(
    providerId: string,
    options?: {
      readonly keyId?: string;
      readonly modelId?: string;
      readonly prompt?: string;
      readonly activateOnSuccess?: boolean;
    },
  ): Promise<AiConnectionTestResultDto> {
    const provider = await this.prisma.aiProviderConfig.findUniqueOrThrow({
      where: { id: providerId },
      include: { keys: true, models: true },
    });
    const pt = provider.providerType as AiProviderType;
    const driver = this.registry.get(pt);
    const targetKey = options?.keyId
      ? provider.keys.find((k) => k.id === options.keyId)
      : provider.keys.find((k) => k.isActive);

    if (AI_PROVIDER_CATALOG[pt].requiresApiKey && !targetKey) {
      throw new AiDriverError("No active API key found to test", { statusCode: 400 });
    }

    const apiKey = targetKey ? decryptAiSecret(targetKey.encryptedSecret, this.masterKey) : "";
    let modelId = options?.modelId?.trim() || provider.defaultModelId?.trim() || "";

    const started = Date.now();
    try {
      if (!modelId) {
        const models = await driver.discoverModels({
          providerType: pt,
          apiKey,
          baseUrl: provider.baseUrl,
          organizationId: provider.organizationId,
        });
        modelId = models[0]?.modelId ?? "";
      }
      if (!modelId) {
        throw new AiDriverError("No model selected or discovered for connection test", {
          statusCode: 400,
        });
      }

      const completion = await driver.complete(
        {
          providerType: pt,
          apiKey,
          baseUrl: provider.baseUrl,
          organizationId: provider.organizationId,
        },
        {
          modelId,
          userPrompt: options?.prompt?.trim() || 'Reply with valid JSON: {"status":"ok"}',
          jsonMode: !options?.prompt,
          maxTokens: 256,
        },
      );

      const latencyMs = Date.now() - started;
      const testedAt = this.now();

      await this.prisma.aiProviderConfig.update({
        where: { id: providerId },
        data: {
          isVerified: true,
          isActive: options?.activateOnSuccess ?? provider.isActive,
          defaultModelId: provider.defaultModelId ?? modelId,
          lastTestedAt: testedAt,
          lastTestStatus: "success",
          lastTestError: null,
          lastLatencyMs: latencyMs,
        },
      });
      if (targetKey) {
        await this.prisma.aiProviderKey.update({
          where: { id: targetKey.id },
          data: {
            healthStatus: "healthy",
            failureCount: 0,
            lastUsedAt: testedAt,
            lastSuccessAt: testedAt,
            lastError: null,
            lastErrorCategory: null,
            rateLimitedUntil: null,
            cooldownUntil: null,
          },
        });
      }
      await this.prisma.aiUsageLog.create({
        data: {
          providerId,
          providerType: pt,
          modelId,
          taskType: "connection_test",
          keyId: targetKey?.id ?? null,
          success: true,
          latencyMs,
          inputTokens: completion.inputTokens,
          outputTokens: completion.outputTokens,
        },
      });

      return {
        success: true,
        providerType: pt,
        modelId,
        latencyMs,
        outputPreview: completion.text.slice(0, 200),
        testedAt: testedAt.toISOString(),
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const testedAt = this.now();
      const message = err instanceof Error ? err.message : "Connection test failed";
      const isAuth = err instanceof AiDriverError && err.isAuthError;
      const isRate = err instanceof AiDriverError && err.isRateLimit;

      await this.prisma.aiProviderConfig.update({
        where: { id: providerId },
        data: {
          lastTestedAt: testedAt,
          lastTestStatus: "failed",
          lastTestError: message.slice(0, 250),
          lastLatencyMs: latencyMs,
        },
      });
      if (targetKey) {
        await this.prisma.aiProviderKey.update({
          where: { id: targetKey.id },
          data: {
            healthStatus: isAuth ? "invalid" : isRate ? "rate_limited" : "error",
            lastError: message.slice(0, 250),
          },
        });
      }
      await this.prisma.aiUsageLog.create({
        data: {
          providerId,
          providerType: pt,
          modelId: modelId || "unknown",
          taskType: "connection_test",
          keyId: targetKey?.id ?? null,
          success: false,
          isRateLimit: isRate,
          latencyMs,
          errorCode: err instanceof AiDriverError ? `HTTP_${err.statusCode}` : "ERROR",
        },
      });

      return {
        success: false,
        providerType: pt,
        modelId: modelId || "unknown",
        latencyMs,
        errorMessage: message,
        testedAt: testedAt.toISOString(),
      };
    }
  }

  private async resolveCandidateTargets(
    taskType: AiTaskType,
  ): Promise<Array<{ providerId: string; modelId: string }>> {
    const route = await this.prisma.aiTaskRoute.findUnique({ where: { taskType } });
    if (route && !route.isEnabled) {
      return [];
    }

    const targets: Array<{ providerId: string; modelId: string }> = [];
    if (route?.primaryProviderId && route.primaryModelId) {
      targets.push({ providerId: route.primaryProviderId, modelId: route.primaryModelId });
    }
    const fallbacks = (route?.fallbackOrder as unknown as AiFallbackTargetDto[] | undefined) ?? [];
    for (const fb of fallbacks) {
      targets.push({ providerId: fb.providerId, modelId: fb.modelId });
    }

    if (targets.length === 0) {
      const activeProviders = await this.prisma.aiProviderConfig.findMany({
        where: { isActive: true, isVerified: true },
        orderBy: { createdAt: "asc" },
      });
      for (const p of activeProviders) {
        if (p.defaultModelId) {
          targets.push({ providerId: p.id, modelId: p.defaultModelId });
        }
      }
    }
    return targets;
  }

  /** Resolve a single active provider + decrypted key for Python `services/ai` runtime calls. */
  async resolveRuntimeTargetForTask(taskType: AiTaskType): Promise<ResolvedRuntimeTarget | null> {
    const targets = await this.resolveCandidateTargets(taskType);
    for (const t of targets) {
      const provider = await this.prisma.aiProviderConfig.findUnique({
        where: { id: t.providerId },
      });
      if (!provider || !provider.isActive || !provider.isVerified) continue;
      const now = this.now();
      if (provider.billingBlockedUntil && provider.billingBlockedUntil > now) continue;
      if (provider.providerCooldownUntil && provider.providerCooldownUntil > now) continue;
      const pt = provider.providerType as AiProviderType;
      const keys = await this.pickEligibleKeys(provider.id);
      if (AI_PROVIDER_CATALOG[pt].requiresApiKey && keys.length === 0) continue;

      const key = keys[0];
      const apiKey = key ? decryptAiSecret(key.encryptedSecret, this.masterKey) : "";
      if (key) {
        await this.prisma.aiProviderKey.update({
          where: { id: key.id },
          data: { lastUsedAt: this.now() },
        });
      }
      return {
        providerId: provider.id,
        providerType: pt,
        keyId: key?.id ?? "local",
        apiKey,
        baseUrl: provider.baseUrl,
        organizationId: provider.organizationId,
        modelId: t.modelId,
      };
    }
    return null;
  }

  /** Execute a task completion with key rotation, rate-limit backoff, and provider fallback. */
  async executeTaskCompletion(
    taskType: AiTaskType,
    req: Omit<AiCompletionRequest, "modelId">,
    execOptions?: ExecuteTaskOptions,
  ): Promise<AiCompletionResponse & { readonly providerType: AiProviderType }> {
    const requestId = execOptions?.requestId ?? randomUUID();
    const maxAttempts = Math.max(1, execOptions?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    const baseBackoffMs = Math.max(0, execOptions?.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);
    const allowTimeoutRetry = execOptions?.allowTimeoutRetry ?? false;

    this.logger.info("ai.request.started", {
      requestId,
      taskType,
      requiredCapabilities: TASK_REQUIRED_CAPABILITIES[taskType],
    });

    const targets = await this.resolveCandidateTargets(taskType);
    if (targets.length === 0) {
      throw new AiDriverError(
        "No verified AI provider is configured for this task. Configure one in Admin Settings.",
        { statusCode: 503, isTransient: true },
      );
    }

    let lastError: unknown;
    let attempts = 0;

    for (let idx = 0; idx < targets.length; idx += 1) {
      if (attempts >= maxAttempts) break;
      const target = targets[idx]!;
      const isFallback = idx > 0;
      const provider = await this.prisma.aiProviderConfig.findUnique({
        where: { id: target.providerId },
        include: { models: { where: { isEnabled: true, isAvailable: true } } },
      });
      if (!provider || !provider.isActive || !provider.isVerified) continue;

      const now = this.now();
      if (provider.billingBlockedUntil && provider.billingBlockedUntil > now) {
        this.logger.warn("ai.provider.skipped_billing_blocked", {
          requestId,
          providerId: provider.id,
          providerType: provider.providerType,
        });
        continue;
      }
      if (provider.providerCooldownUntil && provider.providerCooldownUntil > now) {
        this.logger.warn("ai.provider.skipped_cooldown", {
          requestId,
          providerId: provider.id,
          providerType: provider.providerType,
        });
        continue;
      }

      const pt = provider.providerType as AiProviderType;
      const driver = this.registry.get(pt);
      const keys = await this.pickEligibleKeys(provider.id);
      if (AI_PROVIDER_CATALOG[pt].requiresApiKey && keys.length === 0) {
        continue;
      }

      this.logger.info("ai.provider.selected", {
        requestId,
        providerId: provider.id,
        providerType: pt,
        modelId: target.modelId,
        isFallback,
        eligibleKeyCount: keys.length,
      });

      const candidateModels = [target.modelId];
      for (const m of provider.models) {
        if (m.modelId === target.modelId) continue;
        const capErr = validateCapabilitiesForTask(
          taskType,
          m.capabilities as unknown as AiCapabilities,
        );
        if (capErr === null) candidateModels.push(m.modelId);
      }

      let modelIndex = 0;
      let providerAborted = false;
      const keyLoop = keys.length > 0 ? keys : [null];

      for (let keyIdx = 0; keyIdx < keyLoop.length && !providerAborted; keyIdx += 1) {
        if (attempts >= maxAttempts) break;
        const key = keyLoop[keyIdx]!;
        const currentModelId = candidateModels[modelIndex] ?? target.modelId;
        const apiKey = key ? decryptAiSecret(key.encryptedSecret, this.masterKey) : "";

        if (key) {
          this.inFlightByKey.set(key.id, (this.inFlightByKey.get(key.id) ?? 0) + 1);
          await this.prisma.aiProviderKey.update({
            where: { id: key.id },
            data: { lastUsedAt: this.now() },
          });
        }

        this.logger.info("ai.key.selected", {
          requestId,
          providerId: provider.id,
          providerType: pt,
          keyId: key?.id ?? "local",
          modelId: currentModelId,
        });

        let sameKeyRetriesRemaining = 1;
        while (attempts < maxAttempts) {
          attempts += 1;
          const started = Date.now();
          try {
            const result = await driver.complete(
              {
                providerType: pt,
                apiKey,
                baseUrl: provider.baseUrl,
                organizationId: provider.organizationId,
              },
              { ...req, modelId: currentModelId },
            );
            const latencyMs = Date.now() - started;
            const successAt = this.now();
            if (key) {
              await this.prisma.aiProviderKey.update({
                where: { id: key.id },
                data: {
                  healthStatus: "healthy",
                  failureCount: 0,
                  lastUsedAt: successAt,
                  lastSuccessAt: successAt,
                  lastError: null,
                  lastErrorCategory: null,
                  rateLimitedUntil: null,
                  cooldownUntil: null,
                },
              });
            }
            await this.prisma.aiUsageLog.create({
              data: {
                providerId: provider.id,
                providerType: pt,
                modelId: currentModelId,
                taskType,
                keyId: key?.id ?? null,
                success: true,
                isFallback: isFallback || modelIndex > 0,
                latencyMs,
                inputTokens: result.inputTokens,
                outputTokens: result.outputTokens,
                requestId,
              },
            });
            this.logger.info("ai.request.success", {
              requestId,
              providerId: provider.id,
              providerType: pt,
              keyId: key?.id ?? "local",
              modelId: currentModelId,
              latencyMs,
            });
            if (key) {
              this.inFlightByKey.set(
                key.id,
                Math.max(0, (this.inFlightByKey.get(key.id) ?? 1) - 1),
              );
            }
            return { ...result, providerType: pt };
          } catch (err) {
            lastError = err;
            const latencyMs = Date.now() - started;
            const failAt = this.now();
            const driverErr =
              err instanceof AiDriverError
                ? err
                : new AiDriverError(err instanceof Error ? err.message : "AI call failed", {
                    statusCode: 500,
                  });
            const classified = driverErr.classified;

            this.logger.warn("ai.key.failure_classified", {
              requestId,
              providerId: provider.id,
              providerType: pt,
              keyId: key?.id ?? "local",
              modelId: currentModelId,
              category: classified.category,
              statusCode: driverErr.statusCode,
            });

            await this.prisma.aiUsageLog.create({
              data: {
                providerId: provider.id,
                providerType: pt,
                modelId: currentModelId,
                taskType,
                keyId: key?.id ?? null,
                success: false,
                isFallback: isFallback || modelIndex > 0,
                isRateLimit:
                  classified.category === "KEY_RATE_LIMITED" ||
                  classified.category === "KEY_QUOTA_EXCEEDED",
                latencyMs,
                errorCode: classified.providerErrorCode,
                errorCategory: classified.category,
                requestId,
              },
            });

            // Non-rotatable client/request/safety errors fail immediately
            if (
              classified.category === "REQUEST_INVALID" ||
              classified.category === "CONTEXT_LIMIT" ||
              classified.category === "SAFETY_REJECTION"
            ) {
              if (key) {
                this.inFlightByKey.set(
                  key.id,
                  Math.max(0, (this.inFlightByKey.get(key.id) ?? 1) - 1),
                );
              }
              throw driverErr;
            }

            // Provider-level billing block (402): do not test remaining keys on same billing account
            if (classified.providerBillingBlock) {
              const until = new Date(failAt.getTime() + (classified.retryAfterMs ?? 900_000));
              await this.prisma.aiProviderConfig.update({
                where: { id: provider.id },
                data: {
                  billingBlockedUntil: until,
                  lastTestError: classified.safeMessage.slice(0, 250),
                },
              });
              if (key) {
                await this.prisma.aiProviderKey.update({
                  where: { id: key.id },
                  data: {
                    healthStatus: "billing_blocked",
                    lastFailureAt: failAt,
                    lastError: classified.safeMessage.slice(0, 250),
                    lastErrorCategory: classified.category,
                  },
                });
              }
              await this.notifyAdminsOfAiAlert(
                `AI Provider Billing Blocked (${provider.displayName})`,
                classified.safeMessage,
              );
              providerAborted = true;
              break;
            }

            // Provider-wide outage (503): set provider-level cooldown and fall back to next provider
            if (classified.providerCooldown) {
              const until = new Date(failAt.getTime() + (classified.retryAfterMs ?? 30_000));
              await this.prisma.aiProviderConfig.update({
                where: { id: provider.id },
                data: {
                  providerCooldownUntil: until,
                  lastTestError: classified.safeMessage.slice(0, 250),
                },
              });
              this.logger.warn("ai.cooldown.started", {
                requestId,
                scope: "provider",
                providerId: provider.id,
                until: until.toISOString(),
              });
              providerAborted = true;
              break;
            }

            // Model not found (404 / permission): try next compatible model on same provider before rotating providers
            if (classified.fallbackModel) {
              if (modelIndex + 1 < candidateModels.length) {
                modelIndex += 1;
                this.logger.info("ai.model.fallback", {
                  requestId,
                  providerId: provider.id,
                  nextModelId: candidateModels[modelIndex],
                });
                keyIdx -= 1; // re-evaluate with same key on compatible fallback model
              } else {
                providerAborted = true;
              }
              break;
            }

            // Update key health/cooldown state
            if (key) {
              const nextFailures = key.failureCount + 1;
              const isRateLimit =
                classified.category === "KEY_RATE_LIMITED" ||
                classified.category === "KEY_QUOTA_EXCEEDED";
              const rateLimitUntil = isRateLimit
                ? new Date(failAt.getTime() + (classified.retryAfterMs ?? 60_000))
                : null;
              const circuitBreakUntil =
                !classified.markKeyInvalid &&
                !isRateLimit &&
                nextFailures >= CIRCUIT_BREAKER_THRESHOLD
                  ? new Date(failAt.getTime() + CIRCUIT_BREAKER_COOLDOWN_MS)
                  : null;
              const nextStatus: AiKeyHealthStatus = classified.markKeyInvalid
                ? "invalid"
                : isRateLimit
                  ? "rate_limited"
                  : circuitBreakUntil
                    ? "cooldown"
                    : "error";

              await this.prisma.aiProviderKey.update({
                where: { id: key.id },
                data: {
                  healthStatus: nextStatus,
                  failureCount: nextFailures,
                  lastFailureAt: failAt,
                  lastError: classified.safeMessage.slice(0, 250),
                  lastErrorCategory: classified.category,
                  ...(rateLimitUntil ? { rateLimitedUntil: rateLimitUntil } : {}),
                  ...(circuitBreakUntil ? { cooldownUntil: circuitBreakUntil } : {}),
                },
              });

              if (classified.notifyAdmin) {
                await this.notifyAdminsOfAiAlert(
                  `Invalid AI API Key (${provider.displayName} — ${key.label})`,
                  `Key ${key.maskedKey} failed with ${classified.category}: ${classified.safeMessage}`,
                );
              }
              if (rateLimitUntil || circuitBreakUntil) {
                this.logger.warn("ai.cooldown.started", {
                  requestId,
                  scope: "key",
                  providerId: provider.id,
                  keyId: key.id,
                  category: classified.category,
                });
              }
            }

            // Bounded transient retry on same key (respecting timeout ambiguity policy)
            const canRetrySameKey =
              classified.retrySameKey &&
              sameKeyRetriesRemaining > 0 &&
              (!classified.isTimeoutAmbiguous || allowTimeoutRetry) &&
              attempts < maxAttempts;

            if (canRetrySameKey) {
              sameKeyRetriesRemaining -= 1;
              const jitter = Math.floor(Math.random() * Math.max(1, baseBackoffMs / 2));
              const delayMs = baseBackoffMs + jitter;
              if (delayMs > 0) await this.sleep(delayMs);
              continue;
            }

            if (classified.rotateKey && keyIdx + 1 < keyLoop.length) {
              this.logger.info("ai.key.rotation", {
                requestId,
                providerId: provider.id,
                failedKeyId: key?.id ?? "local",
                category: classified.category,
              });
            }
            break;
          }
        }

        if (key) {
          this.inFlightByKey.set(key.id, Math.max(0, (this.inFlightByKey.get(key.id) ?? 1) - 1));
        }
      }

      if (idx + 1 < targets.length) {
        this.logger.info("ai.provider.fallback", {
          requestId,
          failedProviderId: provider.id,
          nextTargetProviderId: targets[idx + 1]!.providerId,
        });
      }
    }

    this.logger.error("ai.providers.exhausted", {
      requestId,
      taskType,
      attempts,
    });

    throw lastError instanceof Error
      ? lastError
      : new AiDriverError("All configured AI providers failed", { statusCode: 503 });
  }
}
