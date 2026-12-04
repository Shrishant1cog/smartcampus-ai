import { Router } from "express";
import { z } from "zod";
import {
  encryptAiSecret,
  loadAiCredentialsMasterKey,
  maskAiSecret,
  validateProviderBaseUrl,
} from "@smartcampus/config";
import {
  AI_PROVIDER_TYPES,
  AI_TASK_TYPES,
  success,
  type AiCapabilities,
  type AiFallbackTargetDto,
  type AiProviderType,
} from "@smartcampus/contracts";
import { resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { requireCsrfForCookieAuth } from "../auth/csrf.js";
import { requireCapability, type AuthenticatedRequest } from "../authz/authorize.js";
import { BadRequestError, ConflictError, NotFoundError } from "../lib/errors.js";
import { validate, validated } from "../lib/validation.js";
import { AI_PROVIDER_CATALOG } from "../services/ai-drivers.js";
import { AiRouterService, validateCapabilitiesForTask } from "../services/ai-router.js";

export interface AdminAiRouterOptions {
  readonly prisma: PrismaClient;
  readonly webOrigin: string;
  readonly routerService?: AiRouterService;
  readonly masterKey?: Buffer;
  readonly allowLocalOllama?: boolean;
}

const idParamSchema = z.object({ id: z.string().uuid() });
const keyParamSchema = z.object({ id: z.string().uuid(), keyId: z.string().uuid() });
const modelParamSchema = z.object({ id: z.string().uuid(), modelDbId: z.string().uuid() });
const taskParamSchema = z.object({ taskType: z.enum(AI_TASK_TYPES) });

const createProviderSchema = z.object({
  providerType: z.enum(AI_PROVIDER_TYPES),
  displayName: z.string().trim().min(2).max(80),
  apiKey: z.string().trim().max(500).optional(),
  keyLabel: z.string().trim().min(1).max(60).default("Primary Key"),
  baseUrl: z.string().trim().max(300).optional(),
  organizationId: z.string().trim().max(120).optional(),
  defaultModelId: z.string().trim().max(160).optional(),
});

const updateProviderSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  baseUrl: z.string().trim().max(300).nullable().optional(),
  organizationId: z.string().trim().max(120).nullable().optional(),
  defaultModelId: z.string().trim().max(160).nullable().optional(),
  isActive: z.boolean().optional(),
});

const addKeySchema = z.object({
  label: z.string().trim().min(1).max(60),
  apiKey: z.string().trim().min(4).max(500),
  priority: z.number().int().min(1).max(1000).default(100),
});

const updateKeySchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  apiKey: z.string().trim().min(4).max(500).optional(),
  isActive: z.boolean().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
});

const testProviderSchema = z.object({
  keyId: z.string().uuid().optional(),
  modelId: z.string().trim().max(160).optional(),
  prompt: z.string().trim().max(500).optional(),
  activateOnSuccess: z.boolean().optional(),
});

const manualModelSchema = z.object({
  modelId: z.string().trim().min(1).max(160),
  displayName: z.string().trim().min(1).max(160).optional(),
  contextWindow: z.number().int().positive().max(10_000_000).optional(),
  capabilities: z
    .object({
      jsonOutput: z.boolean().default(true),
      streaming: z.boolean().default(true),
      vision: z.boolean().default(false),
      toolCalling: z.boolean().default(true),
      embeddings: z.boolean().default(false),
    })
    .optional(),
});

const updateModelSchema = z.object({
  isEnabled: z.boolean(),
});

const updateTaskRouteSchema = z.object({
  isEnabled: z.boolean().default(true),
  primaryProviderId: z.string().uuid().nullable(),
  primaryModelId: z.string().trim().min(1).max(160).nullable(),
  fallbackOrder: z
    .array(
      z.object({
        providerId: z.string().uuid(),
        modelId: z.string().trim().min(1).max(160),
      }),
    )
    .max(5)
    .default([]),
});

export function createAdminAiRouter(options: AdminAiRouterOptions): Router {
  const router = Router();
  const resolve = (userId: string) => resolvePrincipal(options.prisma, userId);
  const adminOnly = requireCapability({ capability: "platform.manage", resolvePrincipal: resolve });
  const csrf = requireCsrfForCookieAuth(options.webOrigin);
  const masterKey = options.masterKey ?? loadAiCredentialsMasterKey();
  const aiRouter =
    options.routerService ?? new AiRouterService({ prisma: options.prisma, masterKey });
  const allowLocalOllama =
    options.allowLocalOllama ?? process.env["AI_ALLOW_LOCAL_OLLAMA"] === "true";

  function sanitizeBaseUrl(
    raw: string | null | undefined,
    providerType: AiProviderType,
  ): string | null {
    if (!raw || !raw.trim()) return null;
    try {
      return validateProviderBaseUrl(raw, { providerType, allowLocalOllama });
    } catch (err) {
      throw new BadRequestError(err instanceof Error ? err.message : "Invalid provider base URL");
    }
  }

  router.get("/admin/ai/overview", adminOnly, async (_req, res, next) => {
    try {
      const overview = await aiRouter.getOverview();
      res.status(200).json(success(overview));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/admin/ai/providers",
    adminOnly,
    csrf,
    validate({ body: createProviderSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { body } = validated<{ body: z.infer<typeof createProviderSchema> }>(req);
        const meta = AI_PROVIDER_CATALOG[body.providerType];
        const safeBaseUrl = sanitizeBaseUrl(
          body.baseUrl ?? (body.providerType === "custom_openai" ? "" : undefined),
          body.providerType,
        );
        if (body.providerType === "custom_openai" && !safeBaseUrl) {
          throw new BadRequestError("Base URL is required for custom OpenAI-compatible providers");
        }
        if (meta.requiresApiKey && (!body.apiKey || body.apiKey.trim().length < 4)) {
          throw new BadRequestError(`API key is required for ${meta.label}`);
        }

        const provider = await options.prisma.$transaction(async (tx) => {
          const created = await tx.aiProviderConfig.create({
            data: {
              providerType: body.providerType,
              displayName: body.displayName,
              baseUrl: safeBaseUrl,
              organizationId: body.organizationId ?? null,
              defaultModelId: body.defaultModelId ?? null,
              isActive: false,
              isVerified: false,
              createdById: principal.userId,
            },
          });

          if (body.apiKey && body.apiKey.trim().length > 0) {
            const secret = body.apiKey.trim();
            await tx.aiProviderKey.create({
              data: {
                providerId: created.id,
                label: body.keyLabel,
                encryptedSecret: encryptAiSecret(secret, masterKey),
                maskedKey: maskAiSecret(secret),
                isActive: true,
                healthStatus: "unknown",
              },
            });
          }

          await tx.auditLog.create({
            data: {
              actorId: principal.userId,
              action: "create",
              entityType: "ai_provider",
              entityId: created.id,
              metadata: { providerType: body.providerType, displayName: body.displayName },
              ipAddress: req.ip ?? null,
            },
          });

          return created;
        });

        res.status(201).json(success({ providerId: provider.id }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/admin/ai/providers/:id",
    adminOnly,
    csrf,
    validate({ params: idParamSchema, body: updateProviderSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params, body } = validated<{
          params: z.infer<typeof idParamSchema>;
          body: z.infer<typeof updateProviderSchema>;
        }>(req);

        const existing = await options.prisma.aiProviderConfig.findUnique({
          where: { id: params.id },
        });
        if (!existing) throw new NotFoundError("AI provider not found");

        if (body.isActive === true && !existing.isVerified) {
          throw new BadRequestError(
            "Provider must pass a live connection test before it can be activated",
          );
        }

        const safeBaseUrl =
          body.baseUrl === undefined
            ? undefined
            : body.baseUrl === null
              ? null
              : sanitizeBaseUrl(body.baseUrl, existing.providerType as AiProviderType);

        await options.prisma.aiProviderConfig.update({
          where: { id: params.id },
          data: {
            ...(body.displayName === undefined ? {} : { displayName: body.displayName }),
            ...(safeBaseUrl === undefined ? {} : { baseUrl: safeBaseUrl }),
            ...(body.organizationId === undefined ? {} : { organizationId: body.organizationId }),
            ...(body.defaultModelId === undefined ? {} : { defaultModelId: body.defaultModelId }),
            ...(body.isActive === undefined ? {} : { isActive: body.isActive }),
          },
        });

        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "update",
            entityType: "ai_provider",
            entityId: params.id,
            metadata: { isActive: body.isActive, defaultModelId: body.defaultModelId },
            ipAddress: req.ip ?? null,
          },
        });

        res.status(200).json(success({ updated: true }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/admin/ai/providers/:id",
    adminOnly,
    csrf,
    validate({ params: idParamSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);
        const existing = await options.prisma.aiProviderConfig.findUnique({
          where: { id: params.id },
        });
        if (!existing) throw new NotFoundError("AI provider not found");

        const force = req.query["force"] === "true";
        if (!force) {
          const inUse = await options.prisma.aiTaskRoute.findFirst({
            where: { primaryProviderId: params.id, isEnabled: true },
          });
          if (inUse) {
            throw new ConflictError(
              `Provider is assigned to active task "${inUse.taskType}". Reassign or pass force=true.`,
            );
          }
        }

        await options.prisma.aiProviderConfig.delete({ where: { id: params.id } });
        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "delete",
            entityType: "ai_provider",
            entityId: params.id,
            metadata: { providerType: existing.providerType },
            ipAddress: req.ip ?? null,
          },
        });
        res.status(200).json(success({ deleted: true }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/admin/ai/providers/:id/keys",
    adminOnly,
    csrf,
    validate({ params: idParamSchema, body: addKeySchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params, body } = validated<{
          params: z.infer<typeof idParamSchema>;
          body: z.infer<typeof addKeySchema>;
        }>(req);

        const existing = await options.prisma.aiProviderConfig.findUnique({
          where: { id: params.id },
        });
        if (!existing) throw new NotFoundError("AI provider not found");

        const key = await options.prisma.aiProviderKey.create({
          data: {
            providerId: params.id,
            label: body.label,
            encryptedSecret: encryptAiSecret(body.apiKey.trim(), masterKey),
            maskedKey: maskAiSecret(body.apiKey),
            isActive: true,
            priority: body.priority,
            healthStatus: "unknown",
          },
          select: {
            id: true,
            label: true,
            maskedKey: true,
            isActive: true,
            priority: true,
            healthStatus: true,
          },
        });

        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "create",
            entityType: "ai_provider_key",
            entityId: key.id,
            metadata: { providerId: params.id, label: key.label, maskedKey: key.maskedKey },
            ipAddress: req.ip ?? null,
          },
        });

        res.status(201).json(success({ key }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/admin/ai/providers/:id/keys/:keyId",
    adminOnly,
    csrf,
    validate({ params: keyParamSchema, body: updateKeySchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params, body } = validated<{
          params: z.infer<typeof keyParamSchema>;
          body: z.infer<typeof updateKeySchema>;
        }>(req);

        const existing = await options.prisma.aiProviderKey.findUnique({
          where: { id: params.keyId },
        });
        if (!existing || existing.providerId !== params.id) {
          throw new NotFoundError("API key not found");
        }

        const updated = await options.prisma.aiProviderKey.update({
          where: { id: params.keyId },
          data: {
            ...(body.label === undefined ? {} : { label: body.label }),
            ...(body.isActive === undefined ? {} : { isActive: body.isActive }),
            ...(body.priority === undefined ? {} : { priority: body.priority }),
            ...(body.apiKey === undefined
              ? {}
              : {
                  encryptedSecret: encryptAiSecret(body.apiKey.trim(), masterKey),
                  maskedKey: maskAiSecret(body.apiKey),
                  healthStatus: "unknown",
                  failureCount: 0,
                  rateLimitedUntil: null,
                  cooldownUntil: null,
                  lastError: null,
                  lastErrorCategory: null,
                }),
          },
          select: {
            id: true,
            label: true,
            maskedKey: true,
            isActive: true,
            priority: true,
            healthStatus: true,
          },
        });

        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "update",
            entityType: "ai_provider_key",
            entityId: params.keyId,
            metadata: {
              replacedSecret: body.apiKey !== undefined,
              isActive: body.isActive,
              priority: body.priority,
            },
            ipAddress: req.ip ?? null,
          },
        });

        res.status(200).json(success({ key: updated }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/admin/ai/providers/:id/keys/:keyId",
    adminOnly,
    csrf,
    validate({ params: keyParamSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params } = validated<{ params: z.infer<typeof keyParamSchema> }>(req);
        const existing = await options.prisma.aiProviderKey.findUnique({
          where: { id: params.keyId },
        });
        if (!existing || existing.providerId !== params.id) {
          throw new NotFoundError("API key not found");
        }
        await options.prisma.aiProviderKey.delete({ where: { id: params.keyId } });
        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "delete",
            entityType: "ai_provider_key",
            entityId: params.keyId,
            metadata: { providerId: params.id, maskedKey: existing.maskedKey },
            ipAddress: req.ip ?? null,
          },
        });
        res.status(200).json(success({ deleted: true }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/admin/ai/providers/:id/test",
    adminOnly,
    csrf,
    validate({ params: idParamSchema, body: testProviderSchema }),
    async (req, res, next) => {
      try {
        const { params, body } = validated<{
          params: z.infer<typeof idParamSchema>;
          body: z.infer<typeof testProviderSchema>;
        }>(req);
        const result = await aiRouter.testProviderConnection(params.id, {
          keyId: body.keyId,
          modelId: body.modelId,
          prompt: body.prompt,
          activateOnSuccess: body.activateOnSuccess ?? true,
        });
        res.status(200).json(success({ result }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/admin/ai/providers/:id/models/discover",
    adminOnly,
    csrf,
    validate({ params: idParamSchema }),
    async (req, res, next) => {
      try {
        const { params } = validated<{ params: z.infer<typeof idParamSchema> }>(req);
        const models = await aiRouter.discoverAndSyncModels(params.id);
        res.status(200).json(success({ discoveredCount: models.length, models }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/admin/ai/providers/:id/models",
    adminOnly,
    csrf,
    validate({ params: idParamSchema, body: manualModelSchema }),
    async (req, res, next) => {
      try {
        const { params, body } = validated<{
          params: z.infer<typeof idParamSchema>;
          body: z.infer<typeof manualModelSchema>;
        }>(req);
        const provider = await options.prisma.aiProviderConfig.findUnique({
          where: { id: params.id },
        });
        if (!provider) throw new NotFoundError("AI provider not found");

        const capabilities =
          body.capabilities ??
          AI_PROVIDER_CATALOG[provider.providerType as AiProviderType].defaultCapabilities;

        const model = await options.prisma.aiModelConfig.upsert({
          where: { providerId_modelId: { providerId: params.id, modelId: body.modelId } },
          create: {
            providerId: params.id,
            modelId: body.modelId,
            displayName: body.displayName ?? body.modelId,
            capabilities: capabilities as unknown as object,
            contextWindow: body.contextWindow ?? null,
            isAvailable: true,
            isEnabled: true,
            isManual: true,
          },
          update: {
            displayName: body.displayName ?? body.modelId,
            capabilities: capabilities as unknown as object,
            contextWindow: body.contextWindow ?? null,
            isAvailable: true,
            isEnabled: true,
          },
        });
        res.status(201).json(success({ model }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    "/admin/ai/providers/:id/models/:modelDbId",
    adminOnly,
    csrf,
    validate({ params: modelParamSchema, body: updateModelSchema }),
    async (req, res, next) => {
      try {
        const { params, body } = validated<{
          params: z.infer<typeof modelParamSchema>;
          body: z.infer<typeof updateModelSchema>;
        }>(req);
        const existing = await options.prisma.aiModelConfig.findUnique({
          where: { id: params.modelDbId },
        });
        if (!existing || existing.providerId !== params.id) {
          throw new NotFoundError("Model not found");
        }
        await options.prisma.aiModelConfig.update({
          where: { id: params.modelDbId },
          data: { isEnabled: body.isEnabled },
        });
        res.status(200).json(success({ updated: true }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/admin/ai/providers/:id/models/:modelDbId",
    adminOnly,
    csrf,
    validate({ params: modelParamSchema }),
    async (req, res, next) => {
      try {
        const { params } = validated<{ params: z.infer<typeof modelParamSchema> }>(req);
        const existing = await options.prisma.aiModelConfig.findUnique({
          where: { id: params.modelDbId },
        });
        if (!existing || existing.providerId !== params.id) {
          throw new NotFoundError("Model not found");
        }
        // Soft-disable so historical AiUsageLog entries remain intact
        await options.prisma.aiModelConfig.update({
          where: { id: params.modelDbId },
          data: { isAvailable: false, isEnabled: false },
        });
        res.status(200).json(success({ removed: true }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    "/admin/ai/routing/:taskType",
    adminOnly,
    csrf,
    validate({ params: taskParamSchema, body: updateTaskRouteSchema }),
    async (req, res, next) => {
      try {
        const principal = (req as AuthenticatedRequest).principal!;
        const { params, body } = validated<{
          params: z.infer<typeof taskParamSchema>;
          body: z.infer<typeof updateTaskRouteSchema>;
        }>(req);

        if (body.primaryProviderId && body.primaryModelId) {
          const model = await options.prisma.aiModelConfig.findUnique({
            where: {
              providerId_modelId: {
                providerId: body.primaryProviderId,
                modelId: body.primaryModelId,
              },
            },
          });
          if (model) {
            const capErr = validateCapabilitiesForTask(
              params.taskType,
              model.capabilities as unknown as AiCapabilities,
            );
            if (capErr) throw new BadRequestError(capErr);
          }
        }

        const route = await options.prisma.aiTaskRoute.upsert({
          where: { taskType: params.taskType },
          create: {
            taskType: params.taskType,
            isEnabled: body.isEnabled,
            primaryProviderId: body.primaryProviderId,
            primaryModelId: body.primaryModelId,
            fallbackOrder:
              body.fallbackOrder as unknown as AiFallbackTargetDto[] as unknown as object,
          },
          update: {
            isEnabled: body.isEnabled,
            primaryProviderId: body.primaryProviderId,
            primaryModelId: body.primaryModelId,
            fallbackOrder:
              body.fallbackOrder as unknown as AiFallbackTargetDto[] as unknown as object,
          },
        });

        await options.prisma.auditLog.create({
          data: {
            actorId: principal.userId,
            action: "update",
            entityType: "ai_task_route",
            entityId: route.id,
            metadata: { taskType: params.taskType, primaryModelId: body.primaryModelId },
            ipAddress: req.ip ?? null,
          },
        });

        res.status(200).json(success({ route }));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/admin/ai/routing/:taskType/test",
    adminOnly,
    csrf,
    validate({ params: taskParamSchema }),
    async (req, res, next) => {
      try {
        const { params } = validated<{ params: z.infer<typeof taskParamSchema> }>(req);
        const started = Date.now();
        const result = await aiRouter.executeTaskCompletion(params.taskType, {
          userPrompt:
            'Synthetic health check (no student data). Reply with valid JSON: {"ok":true,"task":"' +
            params.taskType +
            '"}',
          jsonMode: true,
          maxTokens: 256,
        });
        res.status(200).json(
          success({
            result: {
              success: true,
              providerType: result.providerType,
              modelId: result.modelId,
              latencyMs: Date.now() - started,
              outputPreview: result.text.slice(0, 200),
              testedAt: new Date().toISOString(),
            },
          }),
        );
      } catch (err) {
        if (err instanceof Error && err.name === "AiDriverError") {
          const driverErr = err as {
            classified?: { category?: string; safeMessage?: string };
          };
          res.status(200).json(
            success({
              result: {
                success: false,
                providerType: "groq",
                modelId: "unknown",
                latencyMs: 0,
                errorMessage: driverErr.classified?.safeMessage ?? err.message,
                testedAt: new Date().toISOString(),
              },
            }),
          );
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
