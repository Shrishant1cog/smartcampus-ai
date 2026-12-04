import crypto from "node:crypto";
import { resolvePrincipal, type PrismaClient } from "@smartcampus/database";
import { listVisibleEvents } from "./events.js";
import type { AiRouterService } from "./ai-router.js";
import type { IngestionPipelineService } from "./ingestion.js";
import { listVisibleNotes } from "./notes.js";
import {
  dispatchNotificationToUsers,
  NoopPushNotificationAdapter,
  resolveTargetStudentIds,
  type PushNotificationAdapter,
} from "./notifications.js";
import { listVisibleTimetable, resolveCurrentAndNextClass } from "./timetable.js";

export interface WhatsAppOutboundAdapter {
  sendText(toE164: string, body: string): Promise<{ delivered: boolean }>;
  downloadMedia?(mediaId: string): Promise<{ bytes: Buffer; mimeType: string } | null>;
}

export class NoopWhatsAppOutboundAdapter implements WhatsAppOutboundAdapter {
  async sendText(): Promise<{ delivered: boolean }> {
    return { delivered: false };
  }
}

export class MetaWhatsAppOutboundAdapter implements WhatsAppOutboundAdapter {
  private readonly accessToken: string;
  private readonly phoneNumberId: string;
  private readonly graphBaseUrl: string;

  constructor(options: {
    readonly accessToken: string;
    readonly phoneNumberId: string;
    readonly graphBaseUrl?: string;
  }) {
    this.accessToken = options.accessToken;
    this.phoneNumberId = options.phoneNumberId;
    this.graphBaseUrl = options.graphBaseUrl ?? "https://graph.facebook.com/v26.0";
  }

  async sendText(toE164: string, body: string): Promise<{ delivered: boolean }> {
    try {
      const toDigits = toE164.replace(/[^\d]/g, "");
      const res = await fetch(`${this.graphBaseUrl}/${this.phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: toDigits,
          type: "text",
          text: { body },
        }),
      });
      return { delivered: res.ok };
    } catch {
      return { delivered: false };
    }
  }

  async downloadMedia(mediaId: string): Promise<{ bytes: Buffer; mimeType: string } | null> {
    try {
      const metaRes = await fetch(`${this.graphBaseUrl}/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!metaRes.ok) return null;
      const metaJson = (await metaRes.json()) as { url?: string; mime_type?: string };
      if (!metaJson.url) return null;

      const mediaRes = await fetch(metaJson.url, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!mediaRes.ok) return null;
      const bytes = Buffer.from(await mediaRes.arrayBuffer());
      return {
        bytes,
        mimeType: metaJson.mime_type ?? "application/octet-stream",
      };
    } catch {
      return null;
    }
  }
}

export type ParsedWhatsAppIntent =
  | { readonly kind: "timetable" }
  | { readonly kind: "events" }
  | { readonly kind: "notify_student"; readonly query: string; readonly message: string }
  | { readonly kind: "announce_semester"; readonly semesterQuery: string; readonly message: string }
  | {
      readonly kind: "schedule_event";
      readonly eventType: "hackathon" | "workshop" | "seminar" | "exam" | "academic";
      readonly title: string;
      readonly dateIso: string;
    }
  | { readonly kind: "help" };

/**
 * Parses both explicit commands and natural-language requests for timetable,
 * events, named-student instructions, semester announcements, and event creation.
 */
export function parseNaturalLanguageIntent(rawText: string): ParsedWhatsAppIntent {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  if (
    lower === "/timetable" ||
    lower === "timetable" ||
    /\b(next\s+class|current\s+class|today'?s?\s+(?:classes|schedule|timetable)|show\s+(?:my\s+)?timetable)\b/i.test(
      text,
    )
  ) {
    return { kind: "timetable" };
  }

  if (
    lower === "/events" ||
    lower === "events" ||
    /\b(upcoming\s+events?|any\s+(?:events|hackathons|workshops|exams)|event\s+schedule)\b/i.test(
      text,
    )
  ) {
    return { kind: "events" };
  }

  // Explicit or natural-language named-student instruction
  const explicitNotify = /^notify\s+student\s+([^:]+):\s*(.+)$/i.exec(text);
  if (explicitNotify) {
    return {
      kind: "notify_student",
      query: explicitNotify[1]!.trim(),
      message: explicitNotify[2]!.trim(),
    };
  }
  const nlNotify =
    /^(?:tell|inform|remind|message)\s+(?:student\s+)?([A-Za-z0-9.\- ]{2,40}?)\s+(?:to|that|about)\s+(.+)$/i.exec(
      text,
    );
  if (nlNotify && !/\b(semester|sem|all\s+students)\b/i.test(nlNotify[1]!)) {
    return {
      kind: "notify_student",
      query: nlNotify[1]!.trim(),
      message: nlNotify[2]!.trim(),
    };
  }

  // Explicit or natural-language semester announcement
  const explicitAnnounce = /^announce\s+semester\s+([^:]+):\s*(.+)$/i.exec(text);
  if (explicitAnnounce) {
    return {
      kind: "announce_semester",
      semesterQuery: explicitAnnounce[1]!.trim(),
      message: explicitAnnounce[2]!.trim(),
    };
  }
  const nlAnnounce =
    /^(?:announce\s+to|inform\s+all|tell)\s+(?:semester|sem)\s+([A-Za-z0-9\-_]+)(?:\s+students)?(?:\s+(?:that|:))?\s+(.+)$/i.exec(
      text,
    );
  if (nlAnnounce) {
    return {
      kind: "announce_semester",
      semesterQuery: nlAnnounce[1]!.trim(),
      message: nlAnnounce[2]!.trim(),
    };
  }

  // Natural-language event scheduling: "Schedule hackathon Winter Jam on 2026-12-20"
  const eventMatch =
    /^(?:schedule|create|add)\s+(hackathon|workshop|seminar|exam|event)\s+(.+?)\s+on\s+(\d{4}-\d{2}-\d{2})(?:\s+at\s+(\d{1,2}:\d{2}))?/i.exec(
      text,
    );
  if (eventMatch) {
    const rawKind = eventMatch[1]!.toLowerCase();
    const eventType =
      rawKind === "event" ? "academic" : (rawKind as "hackathon" | "workshop" | "seminar" | "exam");
    const timePart = eventMatch[4] ? `${eventMatch[4].padStart(5, "0")}:00.000Z` : "09:00:00.000Z";
    return {
      kind: "schedule_event",
      eventType,
      title: eventMatch[2]!.trim(),
      dateIso: `${eventMatch[3]}T${timePart}`,
    };
  }

  return { kind: "help" };
}

export interface IncomingWhatsAppMessage {
  readonly fromPhone: string;
  readonly replyToJid?: string;
  readonly text?: string;
  readonly attachment?: {
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mimeType: string;
  };
}

export interface WhatsAppBotResult {
  readonly handled: boolean;
  readonly verified: boolean;
  readonly replyText: string;
  readonly action:
    | "unverified_rejected"
    | "timetable"
    | "events"
    | "event_created"
    | "file_ingested"
    | "student_notified"
    | "ambiguous_student"
    | "student_not_found"
    | "semester_notified"
    | "ai_answered"
    | "help";
}

interface ConversationTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly atMs: number;
}

const conversationMemory = new Map<string, ConversationTurn[]>();
const CONVERSATION_TTL_MS = 30 * 60_000;

function recordConversationTurn(userId: string, role: "user" | "assistant", text: string): void {
  const now = Date.now();
  const prev = (conversationMemory.get(userId) ?? []).filter(
    (t) => now - t.atMs < CONVERSATION_TTL_MS,
  );
  prev.push({ role, text: text.slice(0, 600), atMs: now });
  conversationMemory.set(userId, prev.slice(-6));
}

function getConversationContext(userId: string): string {
  const now = Date.now();
  const turns = (conversationMemory.get(userId) ?? []).filter(
    (t) => now - t.atMs < CONVERSATION_TTL_MS,
  );
  if (turns.length === 0) return "";
  return turns.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text}`).join("\n");
}

export function normalizeToE164(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  return `+${digits}`;
}

export function verifyMetaWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const providedHex = signatureHeader.slice("sha256=".length);
  const expectedHex = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const a = Buffer.from(providedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function handleIncomingWhatsAppMessage(
  prisma: PrismaClient,
  deps: {
    readonly outbound?: WhatsAppOutboundAdapter;
    readonly pushAdapter?: PushNotificationAdapter;
    readonly ingestion?: IngestionPipelineService;
    readonly aiRouter?: AiRouterService;
    readonly now?: () => Date;
  },
  incoming: IncomingWhatsAppMessage,
): Promise<WhatsAppBotResult> {
  const outbound = deps.outbound ?? new NoopWhatsAppOutboundAdapter();
  const pushAdapter = deps.pushAdapter ?? new NoopPushNotificationAdapter();
  const now = (deps.now ?? (() => new Date()))();
  const phoneE164 = normalizeToE164(incoming.fromPhone);
  const replyTarget = incoming.replyToJid ?? phoneE164;

  // Security rule: ownership comes ONLY from verified active WhatsAppAccount,
  // never from whatsapp_sessions.
  const account = await prisma.whatsAppAccount.findFirst({
    where: {
      phoneE164,
      revokedAt: null,
      isVerified: true,
      verifiedAt: { not: null },
    },
    select: { id: true, userId: true },
  });

  if (!account) {
    const replyText =
      "Your WhatsApp number is not linked to a verified SmartCampus AI account. Please sign in on the SmartCampus web or mobile app and verify your WhatsApp number via OTP.";
    await outbound.sendText(replyTarget, replyText);
    return { handled: true, verified: false, replyText, action: "unverified_rejected" };
  }

  const principal = await resolvePrincipal(prisma, account.userId);

  // 1. Attachment ingestion through the exact same quarantine-first IngestionPipelineService
  if (incoming.attachment) {
    if (!deps.ingestion) {
      const replyText = "File ingestion is temporarily unavailable.";
      await outbound.sendText(replyTarget, replyText);
      return { handled: true, verified: true, replyText, action: "help" };
    }
    const result = await deps.ingestion.ingest(principal, {
      filename: incoming.attachment.filename,
      declaredMimeType: incoming.attachment.mimeType,
      bytes: incoming.attachment.bytes,
    });

    const replyText =
      result.outcome === "accepted"
        ? `Accepted "${result.file.generatedName ?? incoming.attachment.filename}".`
        : result.outcome === "needs_review"
          ? `Received "${incoming.attachment.filename}" for teacher review: ${result.message}`
          : `Rejected "${incoming.attachment.filename}": ${result.message}`;

    await outbound.sendText(replyTarget, replyText);
    return { handled: true, verified: true, replyText, action: "file_ingested" };
  }

  const text = (incoming.text ?? "").trim();
  const intent = parseNaturalLanguageIntent(text);

  // 2. Timetable query (subject names only — never room numbers)
  if (intent.kind === "timetable") {
    const entries = await listVisibleTimetable(prisma, principal);
    const { currentClass, nextClass } = resolveCurrentAndNextClass(entries, now);
    const lines: string[] = [];
    if (currentClass) {
      lines.push(
        `Now: ${currentClass.subject.name} (${currentClass.startsAt.toISOString().slice(11, 16)}-${currentClass.endsAt.toISOString().slice(11, 16)})`,
      );
    }
    if (nextClass) {
      lines.push(
        `Next: ${nextClass.subject.name} (${nextClass.startsAt.toISOString().slice(11, 16)}-${nextClass.endsAt.toISOString().slice(11, 16)})`,
      );
    }
    if (lines.length === 0) {
      lines.push(
        entries.length > 0
          ? `You have ${entries.length} scheduled classes this week, none active right now.`
          : "No timetable classes found for your account.",
      );
    }
    const replyText = lines.join("\n");
    await outbound.sendText(replyTarget, replyText);
    return { handled: true, verified: true, replyText, action: "timetable" };
  }

  // 3. Events query (non-expired active events only)
  if (intent.kind === "events") {
    const events = await listVisibleEvents(prisma, principal, { limit: 5, now });
    const replyText =
      events.length === 0
        ? "No upcoming active events."
        : events
            .map((e) => `• ${e.title} (${e.type}) — ${e.startsAt.slice(0, 16).replace("T", " ")}`)
            .join("\n");
    await outbound.sendText(replyTarget, replyText);
    return { handled: true, verified: true, replyText, action: "events" };
  }

  // 4. Teacher / HOD / Admin named-student instruction (explicit or natural language)
  if (
    intent.kind === "notify_student" &&
    (principal.role === "teacher" || principal.role === "hod" || principal.role === "admin")
  ) {
    const query = intent.query;
    const message = intent.message;
    const allowedBranchIds = principal.role === "admin" ? undefined : principal.branchIds;

    const matches = await prisma.user.findMany({
      where: {
        role: { name: "student" },
        isActive: true,
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { studentProfile: { rollNumber: { equals: query, mode: "insensitive" } } },
        ],
        ...(allowedBranchIds && allowedBranchIds.length > 0
          ? { studentProfile: { branchId: { in: [...allowedBranchIds] } } }
          : {}),
      },
      select: {
        id: true,
        name: true,
        studentProfile: { select: { rollNumber: true, branchId: true } },
      },
      take: 5,
    });

    if (matches.length === 0) {
      const replyText = `No matching student found for "${query}" in your authorized scope.`;
      await outbound.sendText(phoneE164, replyText);
      return { handled: true, verified: true, replyText, action: "student_not_found" };
    }
    if (matches.length > 1) {
      const candidates = matches
        .map((m) => `${m.name} (${m.studentProfile?.rollNumber ?? "no-roll"})`)
        .join(", ");
      const replyText = `Multiple students matched "${query}": ${candidates}. Please specify full name or roll number.`;
      await outbound.sendText(phoneE164, replyText);
      return { handled: true, verified: true, replyText, action: "ambiguous_student" };
    }

    const target = matches[0]!;
    await dispatchNotificationToUsers(prisma, pushAdapter, {
      userIds: [target.id],
      type: "teacher_instruction",
      title: "Message from Faculty",
      body: message,
      branchId: target.studentProfile?.branchId ?? null,
    });
    const replyText = `Notification sent to ${target.name} (${target.studentProfile?.rollNumber ?? ""}).`;
    await outbound.sendText(phoneE164, replyText);
    return { handled: true, verified: true, replyText, action: "student_notified" };
  }

  // 5. Teacher / HOD / Admin semester announcement (explicit or natural language)
  if (
    intent.kind === "announce_semester" &&
    (principal.role === "teacher" || principal.role === "hod" || principal.role === "admin")
  ) {
    const semQuery = intent.semesterQuery;
    const message = intent.message;
    const semester = await prisma.semester.findFirst({
      where: {
        OR: [
          { code: { equals: semQuery, mode: "insensitive" } },
          { name: { contains: semQuery, mode: "insensitive" } },
        ],
      },
      select: { id: true, branchId: true, name: true },
    });
    if (!semester) {
      const replyText = `Semester "${semQuery}" not found.`;
      await outbound.sendText(phoneE164, replyText);
      return { handled: true, verified: true, replyText, action: "help" };
    }

    const studentIds = await resolveTargetStudentIds(prisma, {
      branchId: semester.branchId,
      semesterId: semester.id,
    });
    const count = await dispatchNotificationToUsers(prisma, pushAdapter, {
      userIds: studentIds,
      type: "announcement",
      title: `Announcement (${semester.name})`,
      body: message,
      branchId: semester.branchId,
      semesterId: semester.id,
    });
    const replyText = `Sent announcement to ${count} verified student(s) in ${semester.name}.`;
    await outbound.sendText(phoneE164, replyText);
    return { handled: true, verified: true, replyText, action: "semester_notified" };
  }

  // 6. Natural-language event creation for faculty/HOD/Admin
  if (
    intent.kind === "schedule_event" &&
    (principal.role === "teacher" || principal.role === "hod" || principal.role === "admin")
  ) {
    const branchId = principal.branchIds[0];
    if (!branchId) {
      const replyText = "No branch scope found on your account to schedule an event.";
      await outbound.sendText(phoneE164, replyText);
      return { handled: true, verified: true, replyText, action: "help" };
    }
    const startsAt = new Date(intent.dateIso);
    const created = await prisma.event.create({
      data: {
        title: intent.title,
        type: intent.eventType,
        status: principal.role === "teacher" ? "pending_approval" : "published",
        branchId,
        startsAt,
        createdById: principal.userId,
        approvedById: principal.role === "teacher" ? null : principal.userId,
        approvedAt: principal.role === "teacher" ? null : now,
      },
      select: { id: true, title: true, status: true },
    });
    const replyText =
      created.status === "published"
        ? `Published event "${created.title}" for ${intent.dateIso.slice(0, 10)}.`
        : `Created event "${created.title}" (pending HOD approval).`;
    await outbound.sendText(replyTarget, replyText);
    return { handled: true, verified: true, replyText, action: "event_created" };
  }

  // 7. Grounded AI Q&A using verified SmartCampus academic records & AI Router
  if (deps.aiRouter && text.length > 0 && text.toLowerCase() !== "/help") {
    try {
      const [events, timetable, notes, files] = await Promise.all([
        listVisibleEvents(prisma, principal, { limit: 6, now }),
        listVisibleTimetable(prisma, principal),
        listVisibleNotes(prisma, principal),
        prisma.file.findMany({
          where: {
            status: "accepted",
            ...(principal.branchIds.length > 0
              ? { branchId: { in: [...principal.branchIds] } }
              : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 6,
          select: {
            generatedName: true,
            originalName: true,
            category: true,
            moduleName: true,
          },
        }),
      ]);

      const contextLines: string[] = [
        `User Role: ${principal.role}`,
        `Upcoming Events: ${
          events.length > 0
            ? events.map((e) => `${e.title} (${e.type}) on ${e.startsAt.slice(0, 16)}`).join("; ")
            : "None"
        }`,
        `Subjects in Timetable: ${
          timetable.length > 0
            ? [...new Set(timetable.map((t) => `${t.subject.code} ${t.subject.name}`))].join(", ")
            : "None"
        }`,
        `Recent Notes: ${
          notes.length > 0
            ? notes
                .slice(0, 4)
                .map((n) => n.title)
                .join("; ")
            : "None"
        }`,
        `Study Files: ${
          files.length > 0
            ? files
                .map(
                  (f) =>
                    `${f.generatedName ?? f.originalName} (${f.category ?? "notes"}${f.moduleName ? `, ${f.moduleName}` : ""})`,
                )
                .join("; ")
            : "None"
        }`,
      ];
      const history = getConversationContext(principal.userId);
      const userPrompt = [
        "Verified SmartCampus Context:",
        ...contextLines,
        ...(history ? ["", "Recent Conversation:", history] : []),
        "",
        `Current Question: ${text}`,
      ].join("\n");

      const aiRes = await deps.aiRouter.executeTaskCompletion("whatsapp_nlu", {
        systemPrompt:
          "You are the SmartCampus AI WhatsApp assistant. Answer concisely using ONLY the verified SmartCampus context when answering college-specific questions (timetable, exams, events, notes, subjects). Never invent room numbers, exam dates, or other students' private data. Keep replies clear for WhatsApp.",
        userPrompt,
        maxTokens: 450,
        temperature: 0.2,
      });

      const replyText = aiRes.text.trim();
      if (replyText.length > 0) {
        recordConversationTurn(principal.userId, "user", text);
        recordConversationTurn(principal.userId, "assistant", replyText);
        await outbound.sendText(replyTarget, replyText);
        return { handled: true, verified: true, replyText, action: "ai_answered" };
      }
    } catch {
      // Fall back safely to static help when no AI provider is configured or AI fails.
    }
  }

  const replyText =
    "SmartCampus AI WhatsApp Bot: ask any academic question, ask for your timetable or upcoming events, send a PDF/DOCX/image to upload notes, or (faculty) 'Tell <student> to <msg>', 'Inform semester <code> that <msg>', or 'Schedule hackathon <title> on YYYY-MM-DD'.";
  await outbound.sendText(replyTarget, replyText);
  return { handled: true, verified: true, replyText, action: "help" };
}
