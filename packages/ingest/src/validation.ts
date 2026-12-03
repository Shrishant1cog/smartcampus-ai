import type {
  UploadKind,
  UploadPayload,
  ValidationAdapter,
  ValidationOutcome,
} from "./adapters.js";

export interface MagicByteValidationOptions {
  readonly maxUploadBytes: number;
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot).toLowerCase();
}

function looksLikeExecutable(bytes: Uint8Array): boolean {
  // Windows PE ("MZ"), Linux ELF ("\x7fELF"), Shebang script ("#!")
  return (
    startsWithBytes(bytes, [0x4d, 0x5a]) ||
    startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) ||
    startsWithBytes(bytes, [0x23, 0x21])
  );
}

function looksLikePlainText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  for (const b of sample) {
    if (b === 0) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return true;
  } catch {
    return false;
  }
}

const ZIP_MIME_BY_EXT: Record<string, { kind: UploadKind; mime: string }> = {
  ".docx": {
    kind: "word_document",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  ".xlsx": {
    kind: "spreadsheet",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  ".pptx": {
    kind: "presentation",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
};

const OLE2_MIME_BY_EXT: Record<string, { kind: UploadKind; mime: string }> = {
  ".doc": { kind: "word_document", mime: "application/msword" },
  ".xls": { kind: "spreadsheet", mime: "application/vnd.ms-excel" },
  ".ppt": { kind: "presentation", mime: "application/vnd.ms-powerpoint" },
};

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".csv"]);

/**
 * Technical validation adapter using magic-byte inspection, size ceilings,
 * and executable rejection (AGENTS.md §5).
 */
export class MagicByteValidationAdapter implements ValidationAdapter {
  private readonly maxUploadBytes: number;

  constructor(options: MagicByteValidationOptions) {
    this.maxUploadBytes = options.maxUploadBytes;
  }

  async validate(payload: UploadPayload): Promise<ValidationOutcome> {
    const { bytes, filename } = payload;

    if (bytes.byteLength === 0) {
      return {
        accepted: false,
        kind: "unknown",
        reason: "empty_file",
        message: "The uploaded file is empty and cannot be processed.",
      };
    }

    if (bytes.byteLength > this.maxUploadBytes) {
      return {
        accepted: false,
        kind: "unknown",
        reason: "file_too_large",
        message: `File exceeds the maximum allowed size of ${this.maxUploadBytes} bytes.`,
      };
    }

    if (looksLikeExecutable(bytes)) {
      return {
        accepted: false,
        kind: "unknown",
        reason: "unsafe_file",
        message: "Executable or script files are not allowed.",
      };
    }

    const ext = extensionOf(filename);

    // PDF: %PDF-
    if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      if (ext !== "" && ext !== ".pdf") {
        return {
          accepted: false,
          kind: "pdf",
          reason: "mime_mismatch",
          message: `File content is a PDF but filename has extension "${ext}".`,
        };
      }
      return {
        accepted: true,
        kind: "pdf",
        detectedMimeType: "application/pdf",
      };
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      if (ext !== "" && ext !== ".png") {
        return {
          accepted: false,
          kind: "image",
          reason: "mime_mismatch",
          message: `File content is a PNG image but filename has extension "${ext}".`,
        };
      }
      return {
        accepted: true,
        kind: "image",
        detectedMimeType: "image/png",
      };
    }

    // JPEG: FF D8 FF
    if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
      if (ext !== "" && ext !== ".jpg" && ext !== ".jpeg") {
        return {
          accepted: false,
          kind: "image",
          reason: "mime_mismatch",
          message: `File content is a JPEG image but filename has extension "${ext}".`,
        };
      }
      return {
        accepted: true,
        kind: "image",
        detectedMimeType: "image/jpeg",
      };
    }

    // ZIP-based Office Open XML (.docx, .xlsx, .pptx)
    if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) {
      const match = ZIP_MIME_BY_EXT[ext];
      if (match === undefined) {
        return {
          accepted: false,
          kind: "unknown",
          reason: "unsupported_type",
          message: "Only DOCX, XLSX, and PPTX are supported for archive-based documents.",
        };
      }
      return {
        accepted: true,
        kind: match.kind,
        detectedMimeType: match.mime,
      };
    }

    // Legacy OLE2 Office (.doc, .xls, .ppt)
    if (startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
      const match = OLE2_MIME_BY_EXT[ext];
      if (match === undefined) {
        return {
          accepted: false,
          kind: "unknown",
          reason: "unsupported_type",
          message: "Unsupported legacy binary document format.",
        };
      }
      return {
        accepted: true,
        kind: match.kind,
        detectedMimeType: match.mime,
      };
    }

    // Plain text (.txt, .md, .csv)
    if (TEXT_EXTENSIONS.has(ext) && looksLikePlainText(bytes)) {
      return {
        accepted: true,
        kind: "text",
        detectedMimeType: ext === ".csv" ? "text/csv" : "text/plain",
      };
    }

    return {
      accepted: false,
      kind: "unknown",
      reason: "unsupported_type",
      message: `Unsupported or unreadable file format${ext ? ` (${ext})` : ""}.`,
    };
  }
}
