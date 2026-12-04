import type { UploadKind } from "./adapters.js";
import type { ExtendedAiAnalysisResult } from "./gate.js";

export interface AiAnalyzeContext {
  readonly collegeName?: string;
  readonly branchName?: string;
  readonly semesterName?: string;
  readonly subjects: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
  }[];
}

export interface RuntimeProviderOverride {
  readonly providerType: string;
  readonly apiKey: string;
  readonly baseUrl?: string | null;
  readonly organizationId?: string | null;
  readonly modelId: string;
}

export interface DocumentAnalyzerInput {
  readonly filename: string;
  readonly kind: UploadKind;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly context: AiAnalyzeContext;
  readonly runtimeProvider?: RuntimeProviderOverride | null;
}

export interface DocumentAnalyzerPort {
  analyzeDocument(input: DocumentAnalyzerInput): Promise<ExtendedAiAnalysisResult>;
}

export class AiServiceUnavailableError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "AiServiceUnavailableError";
    if (statusCode !== undefined) {
      this.statusCode = statusCode;
    }
  }
}

export class AiServiceExtractionError extends Error {
  readonly reason: string;

  constructor(reason: string, message: string) {
    super(message);
    this.name = "AiServiceExtractionError";
    this.reason = reason;
  }
}

interface PythonAnalyzeResponse {
  readonly is_academic_relevant: boolean;
  readonly classification: string;
  readonly subject_id: string | null;
  readonly subject_resolved: boolean;
  readonly module_name: string | null;
  readonly generated_filename: string;
  readonly confidence: number;
  readonly summary: string;
  readonly events: readonly {
    readonly title: string;
    readonly starts_at?: string | null;
    readonly ends_at?: string | null;
  }[];
  readonly pages_analyzed: number;
  readonly total_pages: number | null;
  readonly model: string;
  readonly prompt_version: string;
  readonly raw_output: Record<string, unknown>;
}

/**
 * HTTP client calling the Python FastAPI `services/ai` `/analyze` endpoint.
 */
export class HttpAiServiceAdapter implements DocumentAnalyzerPort {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: { readonly baseUrl: string; readonly timeoutSeconds: number }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutSeconds * 1000;
  }

  async analyzeDocument(input: DocumentAnalyzerInput): Promise<ExtendedAiAnalysisResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          filename: input.filename,
          kind: input.kind,
          mime_type: input.mimeType,
          content_base64: Buffer.from(input.bytes).toString("base64"),
          context: {
            college_name: input.context.collegeName ?? null,
            branch_name: input.context.branchName ?? null,
            semester_name: input.context.semesterName ?? null,
            subjects: input.context.subjects,
          },
          ...(input.runtimeProvider
            ? {
                runtime_provider: {
                  provider_type: input.runtimeProvider.providerType,
                  api_key: input.runtimeProvider.apiKey,
                  base_url: input.runtimeProvider.baseUrl ?? null,
                  organization_id: input.runtimeProvider.organizationId ?? null,
                  model_id: input.runtimeProvider.modelId,
                },
              }
            : {}),
        }),
      });
    } catch {
      throw new AiServiceUnavailableError("Unable to reach the AI analysis service");
    }

    if (response.status === 422) {
      const errBody = (await response.json()) as {
        detail?: { reason?: string; message?: string };
      };
      throw new AiServiceExtractionError(
        errBody.detail?.reason ?? "corrupted_file",
        errBody.detail?.message ?? "Document could not be extracted",
      );
    }

    if (!response.ok) {
      throw new AiServiceUnavailableError(
        `AI analysis service returned status ${response.status}`,
        response.status,
      );
    }

    const body = (await response.json()) as PythonAnalyzeResponse;
    return {
      isAcademicRelevant: body.is_academic_relevant,
      classification: body.classification,
      ...(body.subject_id === null ? {} : { subjectId: body.subject_id }),
      subjectResolved: body.subject_resolved,
      moduleName: body.module_name,
      generatedFilename: body.generated_filename,
      confidence: body.confidence,
      summary: body.summary,
      pagesAnalyzed: body.pages_analyzed,
      totalPages: body.total_pages,
      model: body.model,
      promptVersion: body.prompt_version,
      rawOutput: body.raw_output,
      events: body.events.map((e) => ({
        title: e.title,
        ...(e.starts_at === null || e.starts_at === undefined ? {} : { startsAt: e.starts_at }),
        ...(e.ends_at === null || e.ends_at === undefined ? {} : { endsAt: e.ends_at }),
      })),
    };
  }
}
