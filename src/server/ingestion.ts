import { access, readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { assertEmbeddingProfile, embedDocuments } from "./ai";
import { maxExtractedCharacters, splitPages, type ExtractedPage, type PreparedChunk } from "./chunking";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import type { IngestionStage } from "./documents";
import { AppError } from "./errors";
import { logger } from "./logger";
import { storagePath, type DocumentMime } from "./storage";

export { estimateTokens, normalizePage, splitPages } from "./chunking";

const parseErrors = {
  PAGE_LIMIT: "This PDF has more pages than the workspace allows.",
  TEXT_LIMIT: "This document contains too much text to index.",
  NO_EXTRACTABLE_TEXT: "This PDF has no extractable text. Import a text-based PDF or TXT file.",
  ENCRYPTED_PDF: "This PDF is password-protected. Import an unencrypted copy.",
  INVALID_PDF: "Cognelle could not read this PDF. Export a fresh copy and retry.",
  PARSE_TIMEOUT: "This PDF took too long to read. Try a smaller document.",
  FILE_UNAVAILABLE: "The original upload is missing. Remove this document and import it again.",
} as const;

type ParseError = keyof typeof parseErrors;
const parseResult = z.union([
  z.object({ pages: z.array(z.object({ page: z.number().int().positive(), text: z.string() })) }),
  z.object({ error: z.enum(["PAGE_LIMIT", "TEXT_LIMIT", "NO_EXTRACTABLE_TEXT", "ENCRYPTED_PDF", "INVALID_PDF"]) }),
]);

function parseFailure(code: ParseError) {
  return new AppError(code, parseErrors[code], 422);
}

async function extractPdf(path: string, signal: AbortSignal): Promise<ExtractedPage[]> {
  const timeout = AbortSignal.timeout(22000);
  const combined = AbortSignal.any([signal, timeout]);
  combined.throwIfAborted();
  const pdfWorker = new Worker(new URL("../worker/parse-pdf.mjs", import.meta.url), {
    workerData: { path, maxPages: getConfig().MAX_PDF_PAGES, maxCharacters: maxExtractedCharacters },
    resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      const abort = () => reject(combined.reason);
      combined.addEventListener("abort", abort, { once: true });
      pdfWorker.once("message", (value: unknown) => {
        combined.removeEventListener("abort", abort);
        resolve(value);
      });
      pdfWorker.once("error", () => {
        combined.removeEventListener("abort", abort);
        reject(parseFailure("INVALID_PDF"));
      });
      pdfWorker.once("exit", () => {
        combined.removeEventListener("abort", abort);
        reject(parseFailure("INVALID_PDF"));
      });
    });
    const parsed = parseResult.parse(result);
    if ("error" in parsed) throw parseFailure(parsed.error);
    return parsed.pages;
  } catch (error) {
    if (timeout.aborted && !signal.aborted) throw parseFailure("PARSE_TIMEOUT");
    throw error;
  } finally {
    await pdfWorker.terminate();
  }
}

type ActiveRun = {
  id: string;
  documentId: string;
  workspaceId: string;
  version: number;
  stage: IngestionStage;
  storageKey: string;
  mime: DocumentMime;
};

const runQuery = `
  SELECT r.id,r.stage,r.version,r.workspace_id AS "workspaceId",
    r.document_id AS "documentId",d.storage_key AS "storageKey",d.mime
  FROM ingestion_runs r JOIN documents d ON d.id=r.document_id AND d.workspace_id=r.workspace_id
`;
const isActive = "r.stage NOT IN ('ready','failed') AND NOT EXISTS (SELECT 1 FROM ingestion_runs newer WHERE newer.document_id=r.document_id AND newer.version > r.version)";

async function extract(run: ActiveRun, signal: AbortSignal): Promise<ExtractedPage[]> {
  const path = storagePath(run.storageKey);
  // An access check gives missing originals a recoverable Library state.
  try {
    await access(path);
    if (run.mime === "application/pdf") return await extractPdf(path, signal);
    const text = await readFile(path, { encoding: "utf8", signal });
    return [{ page: null, text }];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw parseFailure("FILE_UNAVAILABLE");
    throw error;
  }
}

async function markStage(
  run: ActiveRun, stage: IngestionStage, progress: number | null = null, failure?: AppError,
) {
  return transaction(async (client) => {
    const locked = await client.query("SELECT id FROM documents WHERE id=$1 AND workspace_id=$2 FOR UPDATE", [run.documentId, run.workspaceId]);
    if (!locked.rowCount) return false;
    const touched = await client.query(
      `UPDATE ingestion_runs r SET stage=$2, progress=$3, updated_at=now() WHERE r.id=$1 AND ${isActive}`,
      [run.id, stage, progress],
    );
    if (!touched.rowCount) return false;
    const status = stage === "failed" ? "failed" : stage === "queued" ? "queued" : "processing";
    await client.query(`
      UPDATE documents SET status=CASE WHEN active_version IS NOT NULL THEN 'ready' ELSE $2 END,
        error_code=$3,error_message=$4,updated_at=now()
      WHERE id=$1
    `, [run.documentId, status, failure?.code ?? null, failure?.message ?? null]);
    return true;
  });
}

async function publish(
  run: ActiveRun, pages: number, profile: string, chunks: (PreparedChunk & { embedding: number[] })[],
) {
  return transaction(async (client) => {
    const locked = await client.query("SELECT id FROM documents WHERE workspace_id=$1 AND id=$2 FOR UPDATE", [run.workspaceId, run.documentId]);
    if (!locked.rowCount) return false;
    const { rowCount } = await client.query(
      `SELECT r.id FROM ingestion_runs r WHERE r.id=$1 AND ${isActive}`, [run.id],
    );
    if (!rowCount) return false;
    // Insert the whole version and switch the pointer in the same transaction.
    for (let offset = 0; offset < chunks.length; offset += 16) {
      const batch = chunks.slice(offset, offset + 16);
      await client.query(`
        INSERT INTO document_chunks(workspace_id,document_id,version,profile,
          ordinal,page,start_offset,end_offset,text,token_estimate,embedding)
        SELECT $1,$2,$3,$4,c.ordinal,c.page,c."startOffset",c."endOffset",c.text,c."tokenEstimate",c.embedding::vector
        FROM jsonb_to_recordset($5::jsonb) AS c(
          ordinal int,page int,"startOffset" int,"endOffset" int,text text,"tokenEstimate" int,embedding text
        )
      `, [run.workspaceId, run.documentId, run.version, profile,
        JSON.stringify(batch.map(({ embedding, ...chunk }) => ({ ...chunk, embedding: JSON.stringify(embedding) })))]);
    }
    await client.query(`
      UPDATE documents SET status='ready', active_version=$2, pages=$3,
        error_code=NULL,error_message=NULL,updated_at=now() WHERE id=$1
    `, [run.documentId, run.version, pages]);
    await client.query("UPDATE ingestion_runs SET stage='ready', progress=100, updated_at=now() WHERE id=$1", [run.id]);
    return true;
  });
}

function safeIngestionError(error: unknown) {
  if (error instanceof AppError) return error;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return new AppError("INDEX_TIMEOUT", "Indexing took too long. Retry or import a smaller document.", 503);
  }
  return new AppError("INGESTION_FAILED", "Cognelle could not index this file. Retry the import.", 503);
}

export async function processRun(runId: string, jobSignal?: AbortSignal, retryOnTransient = false) {
  const lease = await getPool().connect();
  let acquired = false;
  try {
    const lock = await lease.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired", [runId],
    );
    acquired = lock.rows[0].acquired;
    if (!acquired) return;
    const { rows: [run] } = await lease.query<ActiveRun>(
      `${runQuery} WHERE r.id=$1 AND ${isActive}`, [runId],
    );
    if (!run) return;
    const end = AbortSignal.timeout(210000);
    const signal = jobSignal ? AbortSignal.any([jobSignal, end]) : end;
    try {
      signal.throwIfAborted();
      if (!await markStage(run, "extracting")) return;
      const pages = await extract(run, signal);
      signal.throwIfAborted();
      if (!await markStage(run, "splitting")) return;
      const chunks = await splitPages(pages);
      if (!chunks.length) throw parseFailure("NO_EXTRACTABLE_TEXT");
      const profile = await assertEmbeddingProfile();
      if (!await markStage(run, "embedding", 0)) return;
      const embedded: (PreparedChunk & { embedding: number[] })[] = [];
      for (let offset = 0; offset < chunks.length; offset += 16) {
        signal.throwIfAborted();
        const batch = chunks.slice(offset, offset + 16);
        const embeddings = await embedDocuments(run.workspaceId, batch.map(({ text }) => text), signal);
        batch.forEach((chunk, index) => embedded.push({ ...chunk, embedding: embeddings[index] }));
        if (!await markStage(run, "embedding", Math.floor(embedded.length / chunks.length * 100))) return;
      }
      signal.throwIfAborted();
      const completed = await publish(run, pages.length, profile, embedded);
      if (completed) logger.info({ passages: embedded.length, pages: pages.length }, "Document indexing finished");
    } catch (error) {
      if (jobSignal?.aborted) throw jobSignal.reason;
      const safe = safeIngestionError(error);
      if (retryOnTransient && ["PROVIDER_RATE_LIMIT", "EMBEDDING_UNAVAILABLE", "INDEX_TIMEOUT", "INGESTION_FAILED"].includes(safe.code)) {
        await markStage(run, "queued");
        throw new Error("A transient indexing error will be retried by the queue.");
      }
      await markStage(run, "failed", null, safe);
      logger.warn({ code: safe.code }, "Document indexing failed");
    }
  } finally {
    if (acquired) {
      const unlocked = await lease.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [runId]).catch(() => null);
      lease.release(!unlocked);
    } else {
      lease.release();
    }
  }
}

export async function reconcileIngestion(isTerminal: (runId: string) => Promise<boolean>) {
  const { rows } = await getPool().query<ActiveRun>(`
    ${runQuery} WHERE ${isActive} AND r.updated_at < now()-interval '5 minutes' LIMIT 100
  `);
  for (const run of rows) {
    if (!await isTerminal(run.id)) continue;
    await markStage(run, "failed", null, new AppError(
      "INGESTION_INTERRUPTED", "Indexing was interrupted. Retry this document from the Library.", 503,
    ));
  }
}
