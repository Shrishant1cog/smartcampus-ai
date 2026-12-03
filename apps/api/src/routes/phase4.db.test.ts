import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  createDatabaseClient,
  createSessionRecord,
  type PrismaClient,
} from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import {
  MagicByteValidationAdapter,
  type DocumentAnalyzerInput,
  type DocumentAnalyzerPort,
  type ExtendedAiAnalysisResult,
} from "@smartcampus/ingest";
import { FileStorageService, LocalFileSystemStorage } from "@smartcampus/storage";
import { createApp } from "../app.js";
import { createSessionMiddleware } from "../auth/session-middleware.js";
import { IngestionPipelineService } from "../services/ingestion.js";
import { createFilesRouter } from "./files.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

class FakeDocumentAnalyzer implements DocumentAnalyzerPort {
  nextResult!: ExtendedAiAnalysisResult | Error;
  lastContext?: DocumentAnalyzerInput["context"];

  async analyzeDocument(input: DocumentAnalyzerInput): Promise<ExtendedAiAnalysisResult> {
    this.lastContext = input.context;
    if (this.nextResult instanceof Error) {
      throw this.nextResult;
    }
    return this.nextResult;
  }
}

describeWithDatabase("Phase 4 file intelligence pipeline (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let analyzer: FakeDocumentAnalyzer;
  let storageAdapter: LocalFileSystemStorage;
  let tempRoot: string;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;

  async function bearerFor(userId: string): Promise<string> {
    const { token } = await createSessionRecord(prisma, {
      userId,
      surface: "mobile",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return token;
  }

  async function uploadFile(
    token: string,
    filename: string,
    content: Uint8Array,
    mimeType: string,
  ) {
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(content)], { type: mimeType }), filename);
    return fetch(`${baseUrl}/files/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
    analyzer = new FakeDocumentAnalyzer();

    tempRoot = await mkdtemp(path.join(tmpdir(), "sc-p4-"));
    storageAdapter = new LocalFileSystemStorage({
      quarantineRoot: path.join(tempRoot, "quarantine"),
      permanentRoot: path.join(tempRoot, "permanent"),
    });
    const storageService = new FileStorageService({
      adapter: storageAdapter,
      temporaryTtlHours: 24,
    });
    const ingestion = new IngestionPipelineService({
      prisma,
      storage: storageService,
      validator: new MagicByteValidationAdapter({ maxUploadBytes: 1_048_576 }),
      analyzer,
    });

    const app = createApp({
      serviceName: "api-p4-test",
      version: "0.1.0",
      webOrigin: "http://localhost:3000",
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
      }),
      routers: [
        createFilesRouter({
          prisma,
          storage: storageService,
          ingestion,
          maxUploadBytes: 1_048_576,
          webOrigin: "http://localhost:3000",
        }),
      ],
    });

    server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    server?.close();
    await prisma?.$disconnect();
    await rm(tempRoot, { recursive: true, force: true });
  });

  it("rejects unsafe executables and irrelevant PDFs without ever writing to permanent storage", async () => {
    const teacherToken = await bearerFor(fixture.teacherId);

    const exeRes = await uploadFile(
      teacherToken,
      "bad.pdf",
      Uint8Array.from([0x4d, 0x5a, 0x90, 0x00]),
      "application/pdf",
    );
    assert.equal(exeRes.status, 422);
    const exeBody = (await exeRes.json()) as {
      data: { outcome: string; file: { id: string; rejectionReason: string } };
    };
    assert.equal(exeBody.data.outcome, "rejected");
    assert.equal(exeBody.data.file.rejectionReason, "unsafe_file");

    const exeRow = await prisma.file.findUniqueOrThrow({ where: { id: exeBody.data.file.id } });
    assert.equal(exeRow.permanentKey, null);
    assert.equal(exeRow.quarantineKey, null);

    // Irrelevant PDF rejected by AI acceptance gate
    analyzer.nextResult = {
      isAcademicRelevant: false,
      classification: "other",
      subjectResolved: false,
      moduleName: null,
      generatedFilename: "meme.pdf",
      confidence: 0.95,
      summary: "Non-academic receipt",
      pagesAnalyzed: 1,
      totalPages: 1,
      model: "fake-gemini",
      promptVersion: "v1.0.0",
      rawOutput: { relevant: false },
      events: [],
    };

    const irrelRes = await uploadFile(
      teacherToken,
      "receipt.pdf",
      Buffer.from("%PDF-1.7\nCoffee shop receipt", "ascii"),
      "application/pdf",
    );
    assert.equal(irrelRes.status, 422);
    const irrelBody = (await irrelRes.json()) as {
      data: { outcome: string; file: { id: string; rejectionReason: string } };
    };
    assert.equal(irrelBody.data.file.rejectionReason, "irrelevant_content");

    const irrelRow = await prisma.file.findUniqueOrThrow({ where: { id: irrelBody.data.file.id } });
    assert.equal(irrelRow.permanentKey, null);
  });

  it("renames, promotes, detects exact duplicates, tracks versions, and streams authenticated content", async () => {
    const studentToken = await bearerFor(fixture.studentId);
    const otherStudentToken = await bearerFor(fixture.otherStudentId);

    analyzer.nextResult = {
      isAcademicRelevant: true,
      classification: "module",
      subjectId: fixture.subjectAssignedId,
      subjectResolved: true,
      moduleName: "Module 1",
      generatedFilename: "Mathematics_Module_1.pdf",
      confidence: 0.93,
      summary: "Module 1 notes",
      pagesAnalyzed: 3,
      totalPages: 5,
      model: "fake-gemini",
      promptVersion: "v1.0.0",
      rawOutput: { ok: true },
      events: [],
    };

    const v1Bytes = Buffer.from("%PDF-1.7\nModule 1 content v1", "ascii");
    const v1Res = await uploadFile(studentToken, "IMG_001.pdf", v1Bytes, "application/pdf");
    assert.equal(v1Res.status, 201);
    const v1Body = (await v1Res.json()) as {
      data: {
        outcome: string;
        file: { id: string; generatedName: string; version: number; originalName: string };
      };
    };
    assert.equal(v1Body.data.outcome, "accepted");
    assert.equal(v1Body.data.file.originalName, "IMG_001.pdf");
    assert.equal(v1Body.data.file.generatedName, "Mathematics_Module_1.pdf");
    assert.equal(v1Body.data.file.version, 1);

    // Exact duplicate is rejected
    const dupRes = await uploadFile(studentToken, "copy.pdf", v1Bytes, "application/pdf");
    assert.equal(dupRes.status, 422);
    const dupBody = (await dupRes.json()) as {
      data: { duplicateOfFileId?: string; file: { rejectionReason: string } };
    };
    assert.equal(dupBody.data.file.rejectionReason, "exact_duplicate");
    assert.equal(dupBody.data.duplicateOfFileId, v1Body.data.file.id);

    // Updated content for same subject + module + category increments version
    const v2Bytes = Buffer.from("%PDF-1.7\nModule 1 content v2 updated", "ascii");
    const v2Res = await uploadFile(studentToken, "IMG_002.pdf", v2Bytes, "application/pdf");
    assert.equal(v2Res.status, 201);
    const v2Body = (await v2Res.json()) as {
      data: { file: { version: number; parentFileId: string } };
    };
    assert.equal(v2Body.data.file.version, 2);
    assert.equal(v2Body.data.file.parentFileId, v1Body.data.file.id);

    // Searchable via GET /files and viewable via authenticated GET /files/:id/content
    const listRes = await fetch(`${baseUrl}/files?q=Mathematics`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { data: { files: Array<{ id: string }> } };
    assert.ok(listBody.data.files.some((f) => f.id === v1Body.data.file.id));

    const contentRes = await fetch(`${baseUrl}/files/${v1Body.data.file.id}/content`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(contentRes.status, 200);
    assert.equal(contentRes.headers.get("content-type"), "application/pdf");
    assert.equal(await contentRes.text(), "%PDF-1.7\nModule 1 content v1");

    // Cross-branch student is denied access to Alpha file
    const crossRead = await fetch(`${baseUrl}/files/${v1Body.data.file.id}/content`, {
      headers: { Authorization: `Bearer ${otherStudentToken}` },
    });
    assert.equal(crossRead.status, 403);
  });

  it("queues low-confidence uploads for HOD review and promotes only after explicit acceptance", async () => {
    const teacherToken = await bearerFor(fixture.teacherId);
    const hodToken = await bearerFor(fixture.hodId);

    analyzer.nextResult = {
      isAcademicRelevant: true,
      classification: "notes",
      subjectResolved: false,
      moduleName: "Module 3",
      generatedFilename: "Unclear_Module_3.pdf",
      confidence: 0.42,
      summary: "Low confidence draft",
      pagesAnalyzed: 3,
      totalPages: 4,
      model: "fake-gemini",
      promptVersion: "v1.0.0",
      rawOutput: { low: true },
      events: [],
    };

    const uploadRes = await uploadFile(
      teacherToken,
      "scan_mod3.pdf",
      Buffer.from("%PDF-1.7\nAmbiguous notes", "ascii"),
      "application/pdf",
    );
    assert.equal(uploadRes.status, 202);
    const uploadBody = (await uploadRes.json()) as {
      data: { outcome: string; file: { id: string } };
    };
    assert.equal(uploadBody.data.outcome, "needs_review");

    // File must remain in quarantine with null permanentKey
    const pendingRow = await prisma.file.findUniqueOrThrow({
      where: { id: uploadBody.data.file.id },
    });
    assert.equal(pendingRow.permanentKey, null);
    assert.ok(pendingRow.quarantineKey !== null);

    // Teacher cannot decide AI review queue (403)
    const teacherDecide = await fetch(`${baseUrl}/files/${uploadBody.data.file.id}/decide`, {
      method: "POST",
      headers: { Authorization: `Bearer ${teacherToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "accept", subjectId: fixture.subjectAssignedId }),
    });
    assert.equal(teacherDecide.status, 403);

    // HOD sees it in review queue and promotes it
    const queueRes = await fetch(`${baseUrl}/files/review-queue`, {
      headers: { Authorization: `Bearer ${hodToken}` },
    });
    assert.equal(queueRes.status, 200);

    const decideRes = await fetch(`${baseUrl}/files/${uploadBody.data.file.id}/decide`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        decision: "accept",
        subjectId: fixture.subjectAssignedId,
        generatedName: "Verified_Module_3.pdf",
      }),
    });
    assert.equal(decideRes.status, 200);
    const decidedRow = await prisma.file.findUniqueOrThrow({
      where: { id: uploadBody.data.file.id },
    });
    assert.equal(decidedRow.status, "accepted");
    assert.ok(decidedRow.permanentKey !== null);
  });

  it("cleans up temporary quarantine files when AI analysis fails unexpectedly", async () => {
    const teacherToken = await bearerFor(fixture.teacherId);
    analyzer.nextResult = new Error("Simulated AI service outage");

    const failRes = await uploadFile(
      teacherToken,
      "outage.pdf",
      Buffer.from("%PDF-1.7\nValid PDF during outage", "ascii"),
      "application/pdf",
    );
    assert.equal(failRes.status, 500);

    const remainingQuarantine = await storageAdapter.listQuarantine(new Date(Date.now() + 60_000));
    assert.equal(
      remainingQuarantine.some((k) => k.includes("outage")),
      false,
    );
  });
});
