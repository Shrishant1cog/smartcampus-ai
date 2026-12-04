import type { AdminWhatsAppStatusPayload, WhatsAppConnectionState } from "@smartcampus/contracts";
import type { PrismaClient } from "@smartcampus/database";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import type { Logger } from "../lib/logger.js";
import type { AiRouterService } from "./ai-router.js";
import {
  clearBaileysAuthState,
  hasStoredBaileysCreds,
  usePostgresBaileysAuthState,
} from "./baileys-auth-state.js";
import type { IngestionPipelineService } from "./ingestion.js";
import type { PushNotificationAdapter } from "./notifications.js";
import { handleIncomingWhatsAppMessage, type WhatsAppOutboundAdapter } from "./whatsapp-bot.js";

const ACCOUNT_KEY = "primary";
const QR_TTL_MS = 60_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_MESSAGES = 12;
const PROCESS_TIMEOUT_MS = 25_000;

// Silent pino-compatible logger so Baileys never dumps auth keys or QR strings to stdout.
const silentBaileysLogger = {
  level: "silent",
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  child: () => silentBaileysLogger,
} as unknown as Parameters<typeof makeWASocket>[0]["logger"];

export function maskPhoneForLog(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  if (digits.length <= 4) return "****";
  return `***${digits.slice(-4)}`;
}

export function toBaileysTargetJid(target: string): string {
  if (target.includes("@")) {
    return jidNormalizedUser(target);
  }
  const digits = target.replace(/[^\d]/g, "");
  return `${digits}@s.whatsapp.net`;
}

export function extractSenderPhoneFromKey(key: {
  readonly remoteJid?: string | null;
  readonly remoteJidAlt?: string | null;
  readonly participant?: string | null;
  readonly participantAlt?: string | null;
}): string | null {
  const remote = key.remoteJid ?? "";
  const isGroup = remote.endsWith("@g.us");
  const candidate = isGroup
    ? (key.participantAlt ?? key.participant ?? "")
    : (key.remoteJidAlt ?? remote);
  if (!candidate || candidate.endsWith("@lid")) {
    return null;
  }
  const userPart = candidate.split("@")[0]?.split(":")[0] ?? "";
  const digits = userPart.replace(/[^\d]/g, "");
  return digits.length >= 7 ? `+${digits}` : null;
}

export function shouldIgnoreBaileysMessage(msg: WAMessage): boolean {
  const jid = msg.key.remoteJid ?? "";
  if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) {
    return true;
  }
  if (msg.key.fromMe) {
    return true;
  }
  if (!msg.message) {
    return true;
  }
  if (msg.message.protocolMessage || msg.message.reactionMessage) {
    return true;
  }
  return false;
}

export interface BaileysWhatsAppManagerOptions {
  readonly prisma: PrismaClient;
  readonly masterKey: Buffer;
  readonly logger: Logger;
  readonly maxUploadBytes: number;
  readonly pushAdapter?: PushNotificationAdapter;
  readonly ingestion?: IngestionPipelineService;
  readonly aiRouter?: AiRouterService;
}

export class BaileysWhatsAppManager implements WhatsAppOutboundAdapter {
  private readonly prisma: PrismaClient;
  private readonly masterKey: Buffer;
  private readonly logger: Logger;
  private readonly maxUploadBytes: number;
  private readonly pushAdapter?: PushNotificationAdapter;
  private readonly ingestion?: IngestionPipelineService;
  private readonly aiRouter?: AiRouterService;

  private socket: WASocket | null = null;
  private status: WhatsAppConnectionState = "disconnected";
  private connectedPhone: string | null = null;
  private qrDataUrl: string | null = null;
  private qrExpiresAt: Date | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;
  private shuttingDown = false;
  private connectPromise: Promise<void> | null = null;
  private readonly rateBuckets = new Map<string, number[]>();

  constructor(options: BaileysWhatsAppManagerOptions) {
    this.prisma = options.prisma;
    this.masterKey = options.masterKey;
    this.logger = options.logger;
    this.maxUploadBytes = options.maxUploadBytes;
    this.pushAdapter = options.pushAdapter;
    this.ingestion = options.ingestion;
    this.aiRouter = options.aiRouter;
  }

  private isRateLimited(senderKey: string): boolean {
    const now = Date.now();
    const recent = (this.rateBuckets.get(senderKey) ?? []).filter(
      (ts) => now - ts < RATE_LIMIT_WINDOW_MS,
    );
    if (recent.length >= RATE_LIMIT_MAX_MESSAGES) {
      this.rateBuckets.set(senderKey, recent);
      return true;
    }
    recent.push(now);
    this.rateBuckets.set(senderKey, recent);
    return false;
  }

  private async upsertChannelConfig(data: {
    readonly status?: WhatsAppConnectionState;
    readonly connectedPhone?: string | null;
    readonly connectedJid?: string | null;
    readonly reconnectAttempts?: number;
    readonly lastConnectedAt?: Date | null;
    readonly lastDisconnectedAt?: Date | null;
    readonly lastError?: string | null;
  }): Promise<void> {
    await this.prisma.whatsAppChannelConfig.upsert({
      where: { accountKey: ACCOUNT_KEY },
      create: {
        accountKey: ACCOUNT_KEY,
        status: data.status ?? this.status,
        connectedPhone: data.connectedPhone ?? this.connectedPhone,
        connectedJid: data.connectedJid ?? null,
        reconnectAttempts: data.reconnectAttempts ?? this.reconnectAttempts,
        lastConnectedAt: data.lastConnectedAt ?? null,
        lastDisconnectedAt: data.lastDisconnectedAt ?? null,
        lastError: data.lastError ?? null,
      },
      update: {
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.connectedPhone !== undefined ? { connectedPhone: data.connectedPhone } : {}),
        ...(data.connectedJid !== undefined ? { connectedJid: data.connectedJid } : {}),
        ...(data.reconnectAttempts !== undefined
          ? { reconnectAttempts: data.reconnectAttempts }
          : {}),
        ...(data.lastConnectedAt !== undefined ? { lastConnectedAt: data.lastConnectedAt } : {}),
        ...(data.lastDisconnectedAt !== undefined
          ? { lastDisconnectedAt: data.lastDisconnectedAt }
          : {}),
        ...(data.lastError !== undefined ? { lastError: data.lastError } : {}),
      },
    });
  }

  private async recordMessageLog(entry: {
    readonly messageId?: string | null;
    readonly direction: "inbound" | "outbound";
    readonly chatType: "dm" | "group";
    readonly senderMasked: string;
    readonly action: string;
    readonly status: "ok" | "error" | "ignored";
    readonly errorSummary?: string | null;
  }): Promise<void> {
    await this.prisma.whatsAppMessageLog
      .create({
        data: {
          messageId: entry.messageId ?? null,
          direction: entry.direction,
          chatType: entry.chatType,
          senderMasked: entry.senderMasked,
          action: entry.action,
          status: entry.status,
          errorSummary: entry.errorSummary ? entry.errorSummary.slice(0, 240) : null,
        },
      })
      .catch(() => undefined);
  }

  async restoreIfSessionExists(): Promise<void> {
    try {
      const hasCreds = await hasStoredBaileysCreds(this.prisma, ACCOUNT_KEY);
      if (hasCreds) {
        this.logger.info("Restoring persisted WhatsApp Baileys session");
        await this.connect();
      }
    } catch (err) {
      this.logger.warn("Failed to restore WhatsApp session at startup", {
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  async connect(): Promise<void> {
    if (this.shuttingDown) return;
    if (this.status === "connected" && this.socket) return;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = this.startSocketInternal().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async startSocketInternal(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.manualDisconnect = false;
    this.status = "connecting";
    this.qrDataUrl = null;
    this.qrExpiresAt = null;
    await this.upsertChannelConfig({ status: "connecting", lastError: null });

    if (this.socket) {
      try {
        this.socket.end(undefined);
      } catch {
        // Ignore cleanup errors on stale socket
      }
      this.socket = null;
    }

    const [{ version }, { state, saveCreds }] = await Promise.all([
      fetchLatestBaileysVersion(),
      usePostgresBaileysAuthState(this.prisma, {
        accountKey: ACCOUNT_KEY,
        masterKey: this.masterKey,
      }),
    ]);

    const sock = makeWASocket({
      version,
      logger: silentBaileysLogger,
      browser: Browsers.ubuntu("SmartCampus AI"),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, silentBaileysLogger),
      },
      printQRInTerminal: false,
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    this.socket = sock;

    sock.ev.on("creds.update", () => {
      void saveCreds().catch((err) => {
        this.logger.error("Failed to persist Baileys creds update", {
          reason: err instanceof Error ? err.message : "unknown",
        });
      });
    });

    sock.ev.on("connection.update", (update) => {
      void this.handleConnectionUpdate(sock, update);
    });

    sock.ev.on("messages.upsert", (upsert) => {
      if (upsert.type !== "notify") {
        // Never treat historical sync payloads as new student questions.
        return;
      }
      for (const msg of upsert.messages) {
        void this.handleInboundMessage(sock, msg);
      }
    });
  }

  private async handleConnectionUpdate(
    sock: WASocket,
    update: {
      readonly connection?: string;
      readonly lastDisconnect?: { readonly error?: unknown };
      readonly qr?: string;
    },
  ): Promise<void> {
    if (this.socket !== sock) return;

    if (update.qr) {
      try {
        this.qrDataUrl = await QRCode.toDataURL(update.qr, {
          width: 280,
          margin: 2,
        });
        this.qrExpiresAt = new Date(Date.now() + QR_TTL_MS);
        this.status = "qr_ready";
        await this.upsertChannelConfig({ status: "qr_ready" });
      } catch {
        this.qrDataUrl = null;
      }
    }

    if (update.connection === "open") {
      const rawJid = sock.user?.id ?? "";
      const normalizedJid = rawJid ? jidNormalizedUser(rawJid) : null;
      const phoneDigits = normalizedJid?.split("@")[0]?.replace(/[^\d]/g, "") ?? "";
      this.connectedPhone = phoneDigits ? `+${phoneDigits}` : null;
      this.status = "connected";
      this.qrDataUrl = null;
      this.qrExpiresAt = null;
      this.reconnectAttempts = 0;
      await this.upsertChannelConfig({
        status: "connected",
        connectedPhone: this.connectedPhone,
        connectedJid: normalizedJid,
        reconnectAttempts: 0,
        lastConnectedAt: new Date(),
        lastError: null,
      });
      this.logger.info("WhatsApp Baileys connected", {
        phone: this.connectedPhone ? maskPhoneForLog(this.connectedPhone) : "unknown",
      });
      return;
    }

    if (update.connection === "close") {
      this.qrDataUrl = null;
      this.qrExpiresAt = null;
      this.socket = null;
      const statusCode = (
        update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
      )?.output?.statusCode;
      const reasonMsg =
        update.lastDisconnect?.error instanceof Error
          ? update.lastDisconnect.error.message
          : "Connection closed";

      if (statusCode === DisconnectReason.loggedOut) {
        this.status = "logged_out";
        this.connectedPhone = null;
        this.reconnectAttempts = 0;
        await clearBaileysAuthState(this.prisma, ACCOUNT_KEY);
        await this.upsertChannelConfig({
          status: "logged_out",
          connectedPhone: null,
          connectedJid: null,
          reconnectAttempts: 0,
          lastDisconnectedAt: new Date(),
          lastError: "Device logged out from WhatsApp",
        });
        return;
      }

      if (this.manualDisconnect || this.shuttingDown) {
        this.status = "disconnected";
        await this.upsertChannelConfig({
          status: "disconnected",
          lastDisconnectedAt: new Date(),
        });
        return;
      }

      this.reconnectAttempts += 1;
      const delayMs = Math.min(60_000, 1500 * 2 ** Math.min(this.reconnectAttempts - 1, 5));
      this.status = "reconnecting";
      await this.upsertChannelConfig({
        status: "reconnecting",
        reconnectAttempts: this.reconnectAttempts,
        lastDisconnectedAt: new Date(),
        lastError: reasonMsg.slice(0, 200),
      });

      this.reconnectTimer = setTimeout(() => {
        void this.connect().catch(() => undefined);
      }, delayMs);
    }
  }

  private async handleInboundMessage(sock: WASocket, msg: WAMessage): Promise<void> {
    if (this.socket !== sock) return;
    if (shouldIgnoreBaileysMessage(msg)) return;

    const remoteJid = msg.key.remoteJid!;
    const isGroup = remoteJid.endsWith("@g.us");
    const messageId = msg.key.id ?? null;
    const senderPhone = extractSenderPhoneFromKey(msg.key);
    const senderMasked = senderPhone ? maskPhoneForLog(senderPhone) : "unknown";

    if (!senderPhone) {
      await this.recordMessageLog({
        messageId,
        direction: "inbound",
        chatType: isGroup ? "group" : "dm",
        senderMasked,
        action: "ignored_no_phone",
        status: "ignored",
      });
      return;
    }

    if (isGroup) {
      const cfg = await this.prisma.whatsAppChannelConfig.findUnique({
        where: { accountKey: ACCOUNT_KEY },
        select: { groupsEnabled: true },
      });
      if (!cfg?.groupsEnabled) {
        return;
      }
      const allowed = await this.prisma.whatsAppAllowedGroup.findFirst({
        where: { groupJid: jidNormalizedUser(remoteJid), isEnabled: true },
        select: { id: true },
      });
      if (!allowed) {
        return;
      }
    }

    if (this.isRateLimited(senderPhone)) {
      await this.recordMessageLog({
        messageId,
        direction: "inbound",
        chatType: isGroup ? "group" : "dm",
        senderMasked,
        action: "rate_limited",
        status: "error",
        errorSummary: "Rate limit exceeded",
      });
      return;
    }

    if (messageId) {
      const claimed = await this.prisma.whatsAppWebhookEvent.createMany({
        data: [{ messageId, fromPhone: senderPhone }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) {
        return;
      }
    }

    const content = msg.message!;
    const text =
      content.conversation ??
      content.extendedTextMessage?.text ??
      content.imageMessage?.caption ??
      content.documentMessage?.caption ??
      content.documentWithCaptionMessage?.message?.documentMessage?.caption ??
      undefined;

    let attachment: { bytes: Buffer; filename: string; mimeType: string } | undefined;
    const docMsg =
      content.documentMessage ?? content.documentWithCaptionMessage?.message?.documentMessage;
    const imgMsg = content.imageMessage;

    if (docMsg || imgMsg) {
      try {
        const bytes = (await downloadMediaMessage(
          msg,
          "buffer",
          {},
          {
            logger: silentBaileysLogger as NonNullable<
              Parameters<typeof makeWASocket>[0]["logger"]
            >,
            reuploadRequest: sock.updateMediaMessage,
          },
        )) as Buffer;

        if (bytes.length > this.maxUploadBytes) {
          await this.sendText(
            isGroup ? remoteJid : senderPhone,
            `Attachment exceeds the ${Math.round(this.maxUploadBytes / (1024 * 1024))} MB limit.`,
          );
          return;
        }

        attachment = {
          bytes,
          filename:
            docMsg?.fileName ??
            (imgMsg
              ? `whatsapp-image-${messageId ?? Date.now()}.jpg`
              : `document-${Date.now()}.bin`),
          mimeType: docMsg?.mimetype ?? imgMsg?.mimetype ?? "application/octet-stream",
        };
      } catch (err) {
        await this.recordMessageLog({
          messageId,
          direction: "inbound",
          chatType: isGroup ? "group" : "dm",
          senderMasked,
          action: "media_download_failed",
          status: "error",
          errorSummary: err instanceof Error ? err.message : "Media download error",
        });
        return;
      }
    }

    if (!text && !attachment) {
      return;
    }

    try {
      const result = await Promise.race([
        handleIncomingWhatsAppMessage(
          this.prisma,
          {
            outbound: this,
            pushAdapter: this.pushAdapter,
            ingestion: this.ingestion,
            aiRouter: this.aiRouter,
          },
          {
            fromPhone: senderPhone,
            replyToJid: isGroup ? jidNormalizedUser(remoteJid) : undefined,
            text,
            attachment,
          },
        ),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("WhatsApp message processing timed out")),
            PROCESS_TIMEOUT_MS,
          ),
        ),
      ]);

      await this.recordMessageLog({
        messageId,
        direction: "inbound",
        chatType: isGroup ? "group" : "dm",
        senderMasked,
        action: result.action,
        status: "ok",
      });
    } catch (err) {
      if (messageId) {
        await this.prisma.whatsAppWebhookEvent
          .deleteMany({ where: { messageId } })
          .catch(() => undefined);
      }
      await this.recordMessageLog({
        messageId,
        direction: "inbound",
        chatType: isGroup ? "group" : "dm",
        senderMasked,
        action: "processing_failed",
        status: "error",
        errorSummary: err instanceof Error ? err.message : "Unknown processing error",
      });
    }
  }

  async sendText(target: string, body: string): Promise<{ delivered: boolean }> {
    if (!this.socket || this.status !== "connected") {
      return { delivered: false };
    }
    try {
      const jid = toBaileysTargetJid(target);
      await this.socket.sendMessage(jid, { text: body });
      return { delivered: true };
    } catch {
      return { delivered: false };
    }
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.end(undefined);
      } catch {
        // Ignore socket close error
      }
      this.socket = null;
    }
    this.status = "disconnected";
    this.qrDataUrl = null;
    this.qrExpiresAt = null;
    await this.upsertChannelConfig({
      status: "disconnected",
      lastDisconnectedAt: new Date(),
    });
  }

  async logout(): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        await this.socket.logout();
      } catch {
        try {
          this.socket.end(undefined);
        } catch {
          // Ignore
        }
      }
      this.socket = null;
    }
    this.status = "logged_out";
    this.connectedPhone = null;
    this.qrDataUrl = null;
    this.qrExpiresAt = null;
    this.reconnectAttempts = 0;
    await clearBaileysAuthState(this.prisma, ACCOUNT_KEY);
    await this.upsertChannelConfig({
      status: "logged_out",
      connectedPhone: null,
      connectedJid: null,
      reconnectAttempts: 0,
      lastDisconnectedAt: new Date(),
      lastError: null,
    });
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.end(undefined);
      } catch {
        // Ignore
      }
      this.socket = null;
    }
  }

  async getAdminStatus(): Promise<AdminWhatsAppStatusPayload> {
    if (this.qrExpiresAt && this.qrExpiresAt.getTime() < Date.now()) {
      this.qrDataUrl = null;
      this.qrExpiresAt = null;
    }

    const [cfg, allowedGroups, recentLogs] = await Promise.all([
      this.prisma.whatsAppChannelConfig.findUnique({ where: { accountKey: ACCOUNT_KEY } }),
      this.prisma.whatsAppAllowedGroup.findMany({ orderBy: { createdAt: "desc" } }),
      this.prisma.whatsAppMessageLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
    ]);

    return {
      transport: "baileys",
      status: this.status,
      connectedPhone: this.connectedPhone ?? cfg?.connectedPhone ?? null,
      qrDataUrl: this.status === "qr_ready" ? this.qrDataUrl : null,
      qrExpiresAt:
        this.status === "qr_ready" && this.qrExpiresAt ? this.qrExpiresAt.toISOString() : null,
      reconnectAttempts: this.reconnectAttempts,
      lastConnectedAt: cfg?.lastConnectedAt?.toISOString() ?? null,
      lastDisconnectedAt: cfg?.lastDisconnectedAt?.toISOString() ?? null,
      lastError: cfg?.lastError ?? null,
      groupsEnabled: cfg?.groupsEnabled ?? false,
      allowedGroups: allowedGroups.map((g) => ({
        id: g.id,
        groupJid: g.groupJid,
        name: g.name,
        isEnabled: g.isEnabled,
        createdAt: g.createdAt.toISOString(),
      })),
      recentLogs: recentLogs.map((l) => ({
        id: l.id,
        messageId: l.messageId,
        direction: l.direction,
        chatType: l.chatType,
        senderMasked: l.senderMasked,
        action: l.action,
        status: l.status,
        errorSummary: l.errorSummary,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  }
}
