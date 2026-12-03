import { Router } from "express";
import { z } from "zod";
import { success } from "@smartcampus/contracts";
import type { PrismaClient } from "@smartcampus/database";
import { ApiError } from "../lib/errors.js";
import type { IngestionPipelineService } from "../services/ingestion.js";
import type { PushNotificationAdapter } from "../services/notifications.js";
import {
  handleIncomingWhatsAppMessage,
  verifyMetaWebhookSignature,
  type WhatsAppOutboundAdapter,
} from "../services/whatsapp-bot.js";

export interface WhatsAppWebhookRouterOptions {
  readonly prisma: PrismaClient;
  readonly verifyToken?: string;
  readonly appSecret?: string;
  readonly outbound?: WhatsAppOutboundAdapter;
  readonly pushAdapter?: PushNotificationAdapter;
  readonly ingestion?: IngestionPipelineService;
  readonly now?: () => Date;
}

const metaWebhookPayloadSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z.object({
                messages: z
                  .array(
                    z.object({
                      from: z.string().min(6),
                      type: z.string().optional(),
                      text: z.object({ body: z.string() }).optional(),
                    }),
                  )
                  .optional(),
              }),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

export function createWhatsAppWebhookRouter(options: WhatsAppWebhookRouterOptions): Router {
  const router = Router();

  router.get("/webhooks/whatsapp", (req, res, next) => {
    try {
      const mode = req.query["hub.mode"];
      const token = req.query["hub.verify_token"];
      const challenge = req.query["hub.challenge"];
      if (
        mode === "subscribe" &&
        options.verifyToken &&
        token === options.verifyToken &&
        typeof challenge === "string"
      ) {
        res.status(200).type("text/plain").send(challenge);
        return;
      }
      throw new ApiError(403, "FORBIDDEN", "Invalid WhatsApp webhook verification token");
    } catch (err) {
      next(err);
    }
  });

  router.post("/webhooks/whatsapp", async (req, res, next) => {
    try {
      if (options.appSecret) {
        const signature = req.header("x-hub-signature-256");
        const rawBody = JSON.stringify(req.body ?? {});
        if (!verifyMetaWebhookSignature(rawBody, signature, options.appSecret)) {
          throw new ApiError(403, "FORBIDDEN", "Invalid WhatsApp webhook signature");
        }
      }

      const parsed = metaWebhookPayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(200).json(success({ processed: 0 }));
        return;
      }

      let processed = 0;
      const results: Array<{ action: string; verified: boolean; replyText: string }> = [];

      for (const entry of parsed.data.entry ?? []) {
        for (const change of entry.changes ?? []) {
          for (const msg of change.value.messages ?? []) {
            const result = await handleIncomingWhatsAppMessage(
              options.prisma,
              {
                outbound: options.outbound,
                pushAdapter: options.pushAdapter,
                ingestion: options.ingestion,
                now: options.now,
              },
              {
                fromPhone: msg.from,
                text: msg.text?.body,
              },
            );
            processed += 1;
            results.push({
              action: result.action,
              verified: result.verified,
              replyText: result.replyText,
            });
          }
        }
      }

      res.status(200).json(success({ processed, results }));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
