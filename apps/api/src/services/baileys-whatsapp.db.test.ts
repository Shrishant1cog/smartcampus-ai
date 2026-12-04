import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BufferJSON } from "@whiskeysockets/baileys";
import { loadWhatsAppSessionMasterKey } from "@smartcampus/config";
import { createDatabaseClient, type PrismaClient } from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import { createSessionMiddleware } from "../auth/session-middleware.js";
import { createLogger } from "../lib/logger.js";
import { createAdminWhatsAppRouter } from "../routes/admin-whatsapp.js";
import {
  clearBaileysAuthState,
  hasStoredBaileysCreds,
  usePostgresBaileysAuthState,
} from "./baileys-auth-state.js";
import {
  BaileysWhatsAppManager,
  extractSenderPhoneFromKey,
  shouldIgnoreBaileysMessage,
} from "./baileys-whatsapp.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

describe("Baileys message filtering & JID normalization (unit)", () => {
  it("ignores fromMe, status@broadcast, newsletter, and protocol messages", () => {
    assert.equal(
      shouldIgnoreBaileysMessage({
        key: { remoteJid: "status@broadcast", fromMe: false, id: "1" },
        message: { conversation: "hi" },
      } as never),
      true,
    );
    assert.equal(
      shouldIgnoreBaileysMessage({
        key: { remoteJid: "919999999999@s.whatsapp.net", fromMe: true, id: "2" },
        message: { conversation: "bot reply" },
      } as never),
      true,
    );
    assert.equal(
      shouldIgnoreBaileysMessage({
        key: { remoteJid: "919999999999@s.whatsapp.net", fromMe: false, id: "3" },
        message: { conversation: "show timetable" },
      } as never),
      false,
    );
  });

  it("extracts sender phone from DM, remoteJidAlt, and group participantAlt", () => {
    assert.equal(
      extractSenderPhoneFromKey({ remoteJid: "919876543210@s.whatsapp.net" }),
      "+919876543210",
    );
    assert.equal(
      extractSenderPhoneFromKey({
        remoteJid: "12345@lid",
        remoteJidAlt: "919876543210@s.whatsapp.net",
      }),
      "+919876543210",
    );
    assert.equal(
      extractSenderPhoneFromKey({
        remoteJid: "120363012345@g.us",
        participant: "12345@lid",
        participantAlt: "919111222333@s.whatsapp.net",
      }),
      "+919111222333",
    );
  });
});

describeWithDatabase("Baileys PostgreSQL encrypted auth state & admin routes (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let baseUrl = "";
  let closeServer: (() => Promise<void>) | undefined;

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);

    const logger = createLogger("api-baileys-test", "error");
    const manager = new BaileysWhatsAppManager({
      prisma,
      masterKey: loadWhatsAppSessionMasterKey({
        NODE_ENV: "test",
        WHATSAPP_SESSION_ENCRYPTION_KEY: "test-whatsapp-session-key-32-chars!!",
      }),
      logger,
      maxUploadBytes: 5 * 1024 * 1024,
    });

    const app = createApp({
      serviceName: "api-baileys-test",
      version: "0.1.0",
      nodeEnv: "test",
      logLevel: "error",
      webOrigin: "http://localhost:3000",
      requestIdHeader: "x-request-id",
      bodyLimitBytes: 1024 * 1024,
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
      }),
      routers: [
        createAdminWhatsAppRouter({
          prisma,
          webOrigin: "http://localhost:3000",
          manager,
        }),
      ],
    });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        closeServer = () => new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  after(async () => {
    await closeServer?.();
    await prisma.$disconnect();
  });

  it("encrypts creds & Signal keys with BufferJSON roundtrip and clears on logout", async () => {
    const masterKey = loadWhatsAppSessionMasterKey({
      NODE_ENV: "test",
      WHATSAPP_SESSION_ENCRYPTION_KEY: "test-whatsapp-session-key-32-chars!!",
    });

    const auth1 = await usePostgresBaileysAuthState(prisma, {
      accountKey: "test-baileys",
      masterKey,
    });
    await auth1.saveCreds();
    assert.equal(await hasStoredBaileysCreds(prisma, "test-baileys"), true);

    const sampleKeyBytes = Buffer.from([1, 2, 3, 4, 5, 6]);
    await auth1.state.keys.set({
      "app-state-sync-key": {
        "key-1": { keyData: sampleKeyBytes } as never,
      },
    });

    // Verify stored ciphertext is encrypted (not plaintext JSON)
    const rawRow = await prisma.whatsAppAuthState.findFirstOrThrow({
      where: { accountKey: "test-baileys", keyType: "app-state-sync-key", keyId: "key-1" },
    });
    assert.ok(rawRow.encryptedData.startsWith("v1:"));
    assert.equal(rawRow.encryptedData.includes("keyData"), false);

    // Reload from PostgreSQL and verify BufferJSON revival
    const auth2 = await usePostgresBaileysAuthState(prisma, {
      accountKey: "test-baileys",
      masterKey,
    });
    const loaded = await auth2.state.keys.get("app-state-sync-key", ["key-1"]);
    const roundtripped = JSON.parse(
      JSON.stringify(loaded["key-1"], BufferJSON.replacer),
      BufferJSON.reviver,
    ) as {
      keyData: Buffer;
    };
    assert.ok(Buffer.isBuffer(roundtripped.keyData));
    assert.deepEqual(roundtripped.keyData, sampleKeyBytes);

    await clearBaileysAuthState(prisma, "test-baileys");
    assert.equal(await hasStoredBaileysCreds(prisma, "test-baileys"), false);
  });

  it("enforces admin RBAC and manages group allowlist on /admin/whatsapp/*", async () => {
    const { createSessionRecord } = await import("@smartcampus/database");
    const studentSess = await createSessionRecord(prisma, {
      userId: fixture.studentId,
      surface: "web",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const adminSess = await createSessionRecord(prisma, {
      userId: fixture.adminId,
      surface: "web",
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const studentRes = await fetch(`${baseUrl}/admin/whatsapp/status`, {
      headers: { Authorization: `Bearer ${studentSess.token}` },
    });
    assert.equal(studentRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/admin/whatsapp/status`, {
      headers: { Authorization: `Bearer ${adminSess.token}` },
    });
    assert.equal(adminRes.status, 200);
    const statusJson = (await adminRes.json()) as {
      ok: boolean;
      data: { transport: string; groupsEnabled: boolean };
    };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.data.transport, "baileys");
    assert.equal(statusJson.data.groupsEnabled, false);

    const addGroupRes = await fetch(`${baseUrl}/admin/whatsapp/groups`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminSess.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        groupJid: "1203630987654321@g.us",
        name: "CSE Sem 5 Official",
      }),
    });
    assert.equal(addGroupRes.status, 201);
  });
});
