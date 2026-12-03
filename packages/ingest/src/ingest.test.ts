import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateAcceptanceGate, type ExtendedAiAnalysisResult } from "./gate.js";
import { MagicByteValidationAdapter } from "./validation.js";

describe("MagicByteValidationAdapter", () => {
  const validator = new MagicByteValidationAdapter({ maxUploadBytes: 1024 });

  it("rejects empty, oversized, and executable files", async () => {
    const empty = await validator.validate({
      filename: "empty.pdf",
      declaredMimeType: "application/pdf",
      bytes: new Uint8Array(0),
    });
    assert.equal(empty.accepted, false);
    assert.equal(empty.reason, "empty_file");

    const big = await validator.validate({
      filename: "big.pdf",
      declaredMimeType: "application/pdf",
      bytes: new Uint8Array(2048),
    });
    assert.equal(big.accepted, false);
    assert.equal(big.reason, "file_too_large");

    const exe = await validator.validate({
      filename: "payload.pdf",
      declaredMimeType: "application/pdf",
      bytes: Uint8Array.from([0x4d, 0x5a, 0x90, 0x00]),
    });
    assert.equal(exe.accepted, false);
    assert.equal(exe.reason, "unsafe_file");
  });

  it("validates PDF, PNG, JPEG, DOCX, and TXT by magic bytes and detects spoofing", async () => {
    const pdf = await validator.validate({
      filename: "math.pdf",
      declaredMimeType: "application/octet-stream",
      bytes: Buffer.from("%PDF-1.7\nhello", "ascii"),
    });
    assert.equal(pdf.accepted, true);
    assert.equal(pdf.kind, "pdf");

    const spoofed = await validator.validate({
      filename: "fake.docx",
      declaredMimeType: "application/pdf",
      bytes: Buffer.from("%PDF-1.7\nhello", "ascii"),
    });
    assert.equal(spoofed.accepted, false);
    assert.equal(spoofed.reason, "mime_mismatch");

    const png = await validator.validate({
      filename: "diagram.png",
      declaredMimeType: "image/png",
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    });
    assert.equal(png.accepted, true);
    assert.equal(png.kind, "image");

    const docx = await validator.validate({
      filename: "notes.docx",
      declaredMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes: Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
    });
    assert.equal(docx.accepted, true);
    assert.equal(docx.kind, "word_document");

    const txt = await validator.validate({
      filename: "syllabus.txt",
      declaredMimeType: "text/plain",
      bytes: Buffer.from("CS101 Module 1 Notes", "utf8"),
    });
    assert.equal(txt.accepted, true);
    assert.equal(txt.kind, "text");
  });
});

describe("evaluateAcceptanceGate", () => {
  const catalog = new Set(["sub-math", "sub-cs"]);

  function baseAnalysis(
    overrides: Partial<ExtendedAiAnalysisResult> = {},
  ): ExtendedAiAnalysisResult {
    return {
      isAcademicRelevant: true,
      classification: "module",
      subjectId: "sub-math",
      subjectResolved: true,
      moduleName: "Module 1",
      generatedFilename: "Mathematics_Module_1.pdf",
      confidence: 0.91,
      summary: "Math module 1",
      pagesAnalyzed: 3,
      totalPages: 5,
      model: "gemini-2.5-flash",
      promptVersion: "v1.0.0",
      rawOutput: {},
      events: [],
      ...overrides,
    };
  }

  it("rejects irrelevant content", () => {
    const decision = evaluateAcceptanceGate({
      analysis: baseAnalysis({ isAcademicRelevant: false }),
      catalogSubjectIds: catalog,
    });
    assert.equal(decision.status, "rejected");
  });

  it("routes low-confidence or unresolved subject to needs_review", () => {
    const lowConf = evaluateAcceptanceGate({
      analysis: baseAnalysis({ confidence: 0.55 }),
      catalogSubjectIds: catalog,
    });
    assert.equal(lowConf.status, "needs_review");

    const outsideCatalog = evaluateAcceptanceGate({
      analysis: baseAnalysis({ subjectId: "unknown-sub" }),
      catalogSubjectIds: catalog,
    });
    assert.equal(outsideCatalog.status, "needs_review");
  });

  it("accepts high-confidence catalog-matched academic files", () => {
    const accepted = evaluateAcceptanceGate({
      analysis: baseAnalysis(),
      catalogSubjectIds: catalog,
    });
    assert.equal(accepted.status, "accepted");
  });
});
