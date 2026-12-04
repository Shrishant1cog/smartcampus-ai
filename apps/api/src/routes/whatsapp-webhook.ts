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
  readonly isProduction?: boolean;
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
                      id: z.string().min(1).optional(),
                      from: z.string().min(6),
                      type: z.string().optional(),
                      text: z.object({ body: z.string() }).optional(),
                      document: z
                        .object({
                          id: z.string().min(1),
                          filename: z.string().optional(),
                          mime_type: z.string().optional(),
                        })
                        .optional(),
                      image: z
                        .object({
                          id: z.string().min(1),
                          mime_type: z.string().optional(),
                        })
                        .optional(),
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
      if (options.isProduction && !options.appSecret) {
        throw new ApiError(503, "INTERNAL_ERROR", "WhatsApp webhook secret is not configured");
      }
      if (options.appSecret) {
        const signature = req.header("x-hub-signature-256");
        const rawBodyBuffer = (req as { rawBody?: Buffer }).rawBody;
        const rawBody =
          rawBodyBuffer !== undefined
            ? rawBodyBuffer.toString("utf8")
            : JSON.stringify(req.body ?? {});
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
            if (msg.id) {
              const claimed = await options.prisma.whatsAppWebhookEvent.createMany({
                data: [{ messageId: msg.id, fromPhone: msg.from }],
                skipDuplicates: true,
              });
              if (claimed.count === 0) {
                continue;
              }
            }
            let attachment: { bytes: Buffer; filename: string; mimeType: string } | undefined;
            try {
              if (options.outbound?.downloadMedia) {
                const mediaId = msg.document?.id ?? msg.image?.id;
                if (mediaId) {
                  const downloaded = await options.outbound.downloadMedia(mediaId);
                  if (downloaded) {
                    attachment = {
                      bytes: downloaded.bytes,
                      filename:
                        msg.document?.filename ??
                        (msg.image ? `whatsapp-image-${mediaId}.jpg` : `whatsapp-${mediaId}.bin`),
                      mimeType:
                        msg.document?.mime_type ?? msg.image?.mime_type ?? downloaded.mimeType,
                    };
                  }
                }
              }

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
                  attachment,
                },
              );
              processed += 1;
              results.push({
                action: result.action,
                verified: result.verified,
                replyText: result.replyText,
              });
            } catch (err) {
              if (msg.id) {
                await options.prisma.whatsAppWebhookEvent
                  .deleteMany({ where: { messageId: msg.id } })
                  .catch(() => undefined);
              }
              throw err;
            }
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
