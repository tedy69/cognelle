import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import type { SourceType } from "../lib/source-types";
import { maxExtractedCharacters, normalizePage, type ExtractedPage } from "./chunking";
import { getConfig } from "./config";
import { AppError } from "./errors";
import { storagePath } from "./storage";

const parseErrors = {
  PAGE_LIMIT: "This PDF has more pages than the workspace allows.",
  TEXT_LIMIT: "This source contains too much text to process.",
  NO_EXTRACTABLE_TEXT: "There is no extractable text in this source.",
  ENCRYPTED_PDF: "This PDF is password-protected. Import an unencrypted copy.",
  INVALID_PDF: "Cognelle could not read this PDF. Export a fresh copy and retry.",
  INVALID_DOCX: "Cognelle could not read this DOCX. Export a fresh copy and retry.",
  DOCX_LIMIT: "The DOCX package is too large or deeply nested to process.",
  INVALID_CSV: "Cognelle could not read this CSV. Check its quoting and column counts.",
  CSV_LIMIT: "This CSV has too many rows or columns to process.",
  PARSE_TIMEOUT: "This source took too long to read. Try a smaller file.",
  FILE_UNAVAILABLE: "The original upload is missing. Remove this source and import it again.",
};

type ParseError = keyof typeof parseErrors;
const resultSchema = z.union([
  z.object({ sections: z.array(z.object({ page: z.number().int().positive().nullable(), text: z.string() })) }),
  z.object({ error: z.enum(Object.keys(parseErrors) as [ParseError, ...ParseError[]]) }),
]);

function parseFailure(code: ParseError) {
  return new AppError(code, parseErrors[code], 422);
}

const isolatedFormats = {
  pdf: "INVALID_PDF",
  docx: "INVALID_DOCX",
  csv: "INVALID_CSV",
} as const;

async function parseIsolated(
  path: string, sourceType: keyof typeof isolatedFormats, maxCharacters: number, signal: AbortSignal,
): Promise<ExtractedPage[]> {
  signal.throwIfAborted();
  const worker = new Worker(resolve("src/worker/parse-source.mjs"), {
    workerData: { sourceType, path, maxPages: getConfig().MAX_PDF_PAGES, maxCharacters },
    resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    execArgv: [],
  });
  try {
    const result = await new Promise<unknown>((res, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.once("message", (value: unknown) => {
        signal.removeEventListener("abort", abort);
        res(value);
      });
      const failed = () => {
        signal.removeEventListener("abort", abort);
        reject(parseFailure(isolatedFormats[sourceType]));
      };
      worker.once("error", failed);
      worker.once("exit", failed);
    });
    const parsed = resultSchema.parse(result);
    if ("error" in parsed) throw parseFailure(parsed.error);
    return parsed.sections;
  } finally {
    await worker.terminate();
  }
}

export async function parseStoredSource(
  file: { storageKey: string; sourceType: SourceType },
  options: { maxCharacters?: number; signal?: AbortSignal } = {},
) {
  const { maxCharacters = maxExtractedCharacters, signal } = options;
  const timeout = AbortSignal.timeout(22_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const path = storagePath(file.storageKey);
  try {
    const { sourceType } = file;
    const sections = sourceType === "pdf" || sourceType === "docx" || sourceType === "csv"
      ? await parseIsolated(path, sourceType, maxCharacters, combined)
      : [{ page: null, text: await readFile(path, { encoding: "utf8", signal: combined }) }];
    const normalized = sections.map(({ page, text }) => ({ page, text: normalizePage(text) }));
    if (!normalized.some(({ text }) => text)) throw parseFailure("NO_EXTRACTABLE_TEXT");
    if (normalized.reduce((total, { text }) => total + text.length, 0) > maxCharacters) {
      throw parseFailure("TEXT_LIMIT");
    }
    return normalized;
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) throw parseFailure("PARSE_TIMEOUT");
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw parseFailure("FILE_UNAVAILABLE");
    throw error;
  }
}
