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
import { createLibraryRouter } from "./library.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

class FakeDocumentAnalyzer implements DocumentAnalyzerPort {
  nextResult!: ExtendedAiAnalysisResult;

  async analyzeDocument(_input: DocumentAnalyzerInput): Promise<ExtendedAiAnalysisResult> {
    return this.nextResult;
  }
}

describeWithDatabase("Phase 5 academic file library (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let analyzer: FakeDocumentAnalyzer;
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

  async function uploadPdf(token: string, name: string, bodyText: string) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from(`%PDF-1.7\n${bodyText}`)], { type: "application/pdf" }),
      name,
    );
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

    tempRoot = await mkdtemp(path.join(tmpdir(), "sc-p5-"));
    const storageAdapter = new LocalFileSystemStorage({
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
      serviceName: "api-p5-test",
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
        createLibraryRouter({ prisma, webOrigin: "http://localhost:3000" }),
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

  it("supports search, relevant notes, bookmarks, version history, and scoped metadata corrections", async () => {
    const teacherToken = await bearerFor(fixture.teacherId);
    const studentToken = await bearerFor(fixture.studentId);
    const otherStudentToken = await bearerFor(fixture.otherStudentId);

    // Upload v1 and v2 of an accepted resource
    analyzer.nextResult = {
      isAcademicRelevant: true,
      classification: "notes",
      subjectId: fixture.subjectAssignedId,
      subjectResolved: true,
      moduleName: "Module 1",
      generatedFilename: "Algorithms_Module_1.pdf",
      confidence: 0.94,
      summary: "Dynamic programming and recursion patterns",
      pagesAnalyzed: 3,
      totalPages: 3,
      model: "fake-gemini",
      promptVersion: "v1.0.0",
      rawOutput: {},
      events: [],
    };
    const v1Res = await uploadPdf(teacherToken, "raw1.pdf", "v1 content");
    assert.equal(v1Res.status, 201);
    const v1Id = ((await v1Res.json()) as { data: { file: { id: string } } }).data.file.id;

    const v2Res = await uploadPdf(teacherToken, "raw2.pdf", "v2 updated content");
    assert.equal(v2Res.status, 201);
    const v2Id = ((await v2Res.json()) as { data: { file: { id: string } } }).data.file.id;

    // Upload a low-confidence file (needs_review) — must NOT appear in library
    analyzer.nextResult = {
      ...analyzer.nextResult,
      subjectResolved: false,
      confidence: 0.3,
      generatedFilename: "Unresolved.pdf",
    };
    const reviewRes = await uploadPdf(teacherToken, "uncertain.pdf", "uncertain");
    assert.equal(reviewRes.status, 202);
    const reviewId = ((await reviewRes.json()) as { data: { file: { id: string } } }).data.file.id;

    // Student searches by content summary ("recursion")
    const searchRes = await fetch(`${baseUrl}/library/resources?q=recursion`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(searchRes.status, 200);
    const searchBody = (await searchRes.json()) as {
      data: { resources: Array<{ id: string; isBookmarked: boolean }> };
    };
    assert.ok(searchBody.data.resources.some((r) => r.id === v2Id));
    assert.equal(
      searchBody.data.resources.some((r) => r.id === reviewId),
      false,
    );

    // Student bookmarks v2
    const bmRes = await fetch(`${baseUrl}/library/resources/${v2Id}/bookmark`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(bmRes.status, 200);

    // Cross-branch student cannot bookmark Alpha file
    const crossBm = await fetch(`${baseUrl}/library/resources/${v2Id}/bookmark`, {
      method: "POST",
      headers: { Authorization: `Bearer ${otherStudentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(crossBm.status, 403);

    // Relevant endpoint returns relevant, recent, and bookmarked
    const relRes = await fetch(`${baseUrl}/library/relevant`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(relRes.status, 200);
    const relBody = (await relRes.json()) as {
      data: {
        relevant: Array<{ id: string }>;
        bookmarked: Array<{ id: string; isBookmarked: boolean }>;
      };
    };
    assert.ok(relBody.data.relevant.some((r) => r.id === v2Id));
    assert.ok(relBody.data.bookmarked.some((r) => r.id === v2Id && r.isBookmarked));

    // Version history preserves both v1 and v2
    const verRes = await fetch(`${baseUrl}/library/resources/${v2Id}/versions`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(verRes.status, 200);
    const verBody = (await verRes.json()) as {
      data: { versions: Array<{ id: string; version: number }> };
    };
    assert.equal(verBody.data.versions.length, 2);
    assert.equal(verBody.data.versions[0]?.id, v2Id);
    assert.equal(verBody.data.versions[1]?.id, v1Id);

    // Cross-branch student cannot edit metadata (403); owning teacher can (200)
    const crossPatch = await fetch(`${baseUrl}/library/resources/${v2Id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${otherStudentToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ moduleName: "Hacked" }),
    });
    assert.equal(crossPatch.status, 403);

    const teacherPatch = await fetch(`${baseUrl}/library/resources/${v2Id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${teacherToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ moduleName: "Module 1 (Revised)", category: "module" }),
    });
    assert.equal(teacherPatch.status, 200);

    // Same-origin/WEB_ORIGIN PDF iframe viewer is permitted via CSP frame-ancestors without X-Frame-Options: DENY
    const contentRes = await fetch(`${baseUrl}/files/${v2Id}/content`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(contentRes.status, 200);
    assert.equal(contentRes.headers.get("x-frame-options"), null);
    assert.ok(
      contentRes.headers
        .get("content-security-policy")
        ?.includes("frame-ancestors 'self' http://localhost:3000"),
    );
  });
});
