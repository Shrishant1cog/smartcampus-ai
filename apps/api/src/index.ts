import { loadAuthSecrets, loadConfig } from "@smartcampus/config";
import { createDatabaseClientFromEnv } from "@smartcampus/database";
import { HttpAiServiceAdapter, MagicByteValidationAdapter } from "@smartcampus/ingest";
import { FileStorageService, LocalFileSystemStorage } from "@smartcampus/storage";
import { createApp } from "./app.js";
import {
  GoogleOAuthProviderAdapter,
  UnconfiguredOAuthProviderAdapter,
} from "./auth/google-oauth.js";
import {
  UnconfiguredOtpDeliveryAdapter,
  WhatsAppCloudOtpDeliveryAdapter,
} from "./auth/otp-delivery.js";
import { createSessionMiddleware } from "./auth/session-middleware.js";
import { createLogger } from "./lib/logger.js";
import { createAcademicRouter } from "./routes/academic.js";
import { createAdminRouter } from "./routes/admin.js";
import { createApprovalsRouter } from "./routes/approvals.js";
import { createAuthRouter } from "./routes/auth.js";
import { createEventsRouter } from "./routes/events.js";
import { createFilesRouter } from "./routes/files.js";
import { createLibraryRouter } from "./routes/library.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createOnboardingRouter } from "./routes/onboarding.js";
import { createTimetableRouter } from "./routes/timetable.js";
import { createWhatsAppLinkRouter } from "./routes/whatsapp-link.js";
import { createWhatsAppWebhookRouter } from "./routes/whatsapp-webhook.js";
import { IngestionPipelineService } from "./services/ingestion.js";
import {
  FcmPushNotificationAdapter,
  NoopPushNotificationAdapter,
  startReminderScheduler,
} from "./services/notifications.js";
import {
  MetaWhatsAppOutboundAdapter,
  NoopWhatsAppOutboundAdapter,
} from "./services/whatsapp-bot.js";

const SERVICE_NAME = "api";
const VERSION = "0.1.0";

function main(): void {
  // The whole configuration is read and validated once, here. Nothing else
  // in the process touches `process.env` (AGENTS.md §9).
  const config = loadConfig();
  const authSecrets = loadAuthSecrets();
  const logger = createLogger(SERVICE_NAME, config.logLevel);
  const prisma = createDatabaseClientFromEnv();

  const oauthAdapter =
    authSecrets.googleClientId !== undefined && authSecrets.googleClientSecret !== undefined
      ? new GoogleOAuthProviderAdapter({
          clientId: authSecrets.googleClientId,
          clientSecret: authSecrets.googleClientSecret,
        })
      : new UnconfiguredOAuthProviderAdapter();

  const sessionMiddleware = createSessionMiddleware({
    prisma,
    sessionCookieName: config.auth.sessionCookieName,
  });

  const whatsappToken = process.env["WHATSAPP_TOKEN"]?.trim();
  const whatsappPhoneId = process.env["WHATSAPP_PHONE_NUMBER_ID"]?.trim();
  const otpDeliveryAdapter =
    whatsappToken !== undefined &&
    whatsappToken !== "" &&
    whatsappPhoneId !== undefined &&
    whatsappPhoneId !== ""
      ? new WhatsAppCloudOtpDeliveryAdapter({
          accessToken: whatsappToken,
          phoneNumberId: whatsappPhoneId,
        })
      : new UnconfiguredOtpDeliveryAdapter();

  const authRouter = createAuthRouter({
    prisma,
    oauthAdapter,
    googleRedirectUri: config.auth.googleRedirectUri,
    webOrigin: config.api.webOrigin,
    sessionCookieName: config.auth.sessionCookieName,
    sessionTtlHours: config.auth.sessionTtlHours,
    oauthTransactionTtlMinutes: config.auth.oauthTransactionTtlMinutes,
    isProduction: config.nodeEnv === "production",
  });

  const onboardingRouter = createOnboardingRouter({ prisma, webOrigin: config.api.webOrigin });
  const approvalsRouter = createApprovalsRouter({ prisma, webOrigin: config.api.webOrigin });
  const adminRouter = createAdminRouter({ prisma, webOrigin: config.api.webOrigin });
  const academicRouter = createAcademicRouter({ prisma, webOrigin: config.api.webOrigin });
  const timetableRouter = createTimetableRouter({ prisma, webOrigin: config.api.webOrigin });

  const storageAdapter = new LocalFileSystemStorage({
    quarantineRoot: config.storage.local.quarantineRoot,
    permanentRoot: config.storage.local.permanentRoot,
  });
  const storageService = new FileStorageService({
    adapter: storageAdapter,
    temporaryTtlHours: config.storage.temporaryTtlHours,
  });
  const ingestionService = new IngestionPipelineService({
    prisma,
    storage: storageService,
    validator: new MagicByteValidationAdapter({ maxUploadBytes: config.storage.maxUploadBytes }),
    analyzer: new HttpAiServiceAdapter({
      baseUrl: config.ai.baseUrl,
      timeoutSeconds: config.ai.timeoutSeconds,
    }),
  });
  const filesRouter = createFilesRouter({
    prisma,
    storage: storageService,
    ingestion: ingestionService,
    maxUploadBytes: config.storage.maxUploadBytes,
    webOrigin: config.api.webOrigin,
  });
  const pushAdapter = FcmPushNotificationAdapter.fromEnv() ?? new NoopPushNotificationAdapter();
  const whatsappOutbound =
    whatsappToken !== undefined &&
    whatsappToken !== "" &&
    whatsappPhoneId !== undefined &&
    whatsappPhoneId !== ""
      ? new MetaWhatsAppOutboundAdapter({
          accessToken: whatsappToken,
          phoneNumberId: whatsappPhoneId,
        })
      : new NoopWhatsAppOutboundAdapter();

  const libraryRouter = createLibraryRouter({ prisma, webOrigin: config.api.webOrigin });
  const eventsRouter = createEventsRouter({
    prisma,
    webOrigin: config.api.webOrigin,
    pushAdapter,
  });
  const notificationsRouter = createNotificationsRouter({
    prisma,
    webOrigin: config.api.webOrigin,
    pushAdapter,
  });
  const whatsappWebhookRouter = createWhatsAppWebhookRouter({
    prisma,
    verifyToken:
      process.env["WHATSAPP_VERIFY_TOKEN"] ?? process.env["WHATSAPP_WEBHOOK_VERIFY_TOKEN"],
    appSecret: process.env["WHATSAPP_APP_SECRET"],
    outbound: whatsappOutbound,
    pushAdapter,
    ingestion: ingestionService,
  });

  const whatsappLinkRouter = createWhatsAppLinkRouter({
    prisma,
    otpDeliveryAdapter,
    otpHmacSecret: authSecrets.otpHmacSecret,
    otpTtlMinutes: config.auth.otpTtlMinutes,
    otpMaxAttempts: config.auth.otpMaxAttempts,
    otpResendCooldownSeconds: config.auth.otpResendCooldownSeconds,
    otpMaxResends: config.auth.otpMaxResends,
    webOrigin: config.api.webOrigin,
  });

  const app = createApp({
    serviceName: SERVICE_NAME,
    version: VERSION,
    webOrigin: config.api.webOrigin,
    logLevel: config.logLevel,
    requestIdHeader: config.api.requestIdHeader,
    bodyLimitBytes: config.api.bodyLimitBytes,
    sessionMiddleware,
    routers: [
      authRouter,
      onboardingRouter,
      approvalsRouter,
      adminRouter,
      academicRouter,
      timetableRouter,
      filesRouter,
      libraryRouter,
      eventsRouter,
      notificationsRouter,
      whatsappLinkRouter,
      whatsappWebhookRouter,
    ],
  });

  const reminderScheduler = startReminderScheduler({
    prisma,
    pushAdapter,
    onError: (err) => {
      logger.error("reminder scheduler error", {
        reason: err instanceof Error ? err.message : "unknown error",
      });
    },
  });

  const server = app.listen(config.api.port, config.api.host, () => {
    logger.info("api listening", {
      host: config.api.host,
      port: config.api.port,
      nodeEnv: config.nodeEnv,
    });
  });

  const shutdown = (signal: string): void => {
    logger.info("shutting down", { signal });
    reminderScheduler.stop();
    server.close(() => {
      void prisma.$disconnect().finally(() => {
        process.exit(0);
      });
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

try {
  main();
} catch (error) {
  // Never echo configuration values — only the failure itself.
  console.error(
    JSON.stringify({
      level: "error",
      service: SERVICE_NAME,
      message: "failed to start api",
      reason: error instanceof Error ? error.message : "unknown error",
    }),
  );
  process.exit(1);
}
