import type { SourceType } from "../lib/source-types";
import { embedProfileDocuments } from "./ai/embeddings/driver";
import { storeProfileVectors } from "./ai/embeddings/migrations";
import { activeEmbeddingProfile, lockEmbeddingWorkspace, verifyActiveEmbeddingProfile, type EmbeddingProfile } from "./ai/embeddings/profiles";
import { splitPages, type ExtractedPage, type PreparedChunk } from "./chunking";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import type { IngestionStage } from "./documents";
import { AppError } from "./errors";
import { logger } from "./logger";
import { parseStoredSource } from "./source-parser";

export { estimateTokens, normalizePage, splitPages } from "./chunking";

type ActiveRun = {
  id: string;
  documentId: string;
  workspaceId: string;
  version: number;
  stage: IngestionStage;
  storageKey: string;
  sourceType: SourceType;
};

const runQuery = `
  SELECT r.id,r.stage,r.version,r.workspace_id AS "workspaceId",
    r.document_id AS "documentId",d.storage_key AS "storageKey",d.source_type AS "sourceType"
  FROM ingestion_runs r JOIN documents d ON d.id=r.document_id AND d.workspace_id=r.workspace_id
`;
const isActive = "r.stage NOT IN ('ready','failed') AND NOT EXISTS (SELECT 1 FROM ingestion_runs newer WHERE newer.document_id=r.document_id AND newer.version > r.version)";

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
  run: ActiveRun, sections: ExtractedPage[], profile: EmbeddingProfile, chunks: (PreparedChunk & { embedding: number[] })[],
) {
  return transaction(async (client) => {
    await lockEmbeddingWorkspace(client, run.workspaceId);
    await verifyActiveEmbeddingProfile(client, profile);
    const locked = await client.query("SELECT id FROM documents WHERE workspace_id=$1 AND id=$2 FOR UPDATE", [run.workspaceId, run.documentId]);
    if (!locked.rowCount) return false;
    const { rowCount } = await client.query(
      `SELECT r.id FROM ingestion_runs r WHERE r.id=$1 AND ${isActive}`, [run.id],
    );
    if (!rowCount) return false;
    // Insert the whole version and switch the pointer in the same transaction.
    for (let offset = 0; offset < chunks.length; offset += 16) {
      const batch = chunks.slice(offset, offset + 16);
      const { rows: written } = await client.query<{ id: string; ordinal: number }>(`
        INSERT INTO document_chunks(workspace_id,document_id,version,profile,
          ordinal,page,start_offset,end_offset,text,token_estimate,embedding)
        SELECT $1,$2,$3,$4,c.ordinal,c.page,c."startOffset",c."endOffset",c.text,c."tokenEstimate",c.embedding::vector
        FROM jsonb_to_recordset($5::jsonb) AS c(
          ordinal int,page int,"startOffset" int,"endOffset" int,text text,"tokenEstimate" int,embedding text
        )
        RETURNING id,ordinal
      `, [run.workspaceId, run.documentId, run.version, profile.modelVersion,
        JSON.stringify(batch.map(({ embedding, ...chunk }) => ({
          ...chunk, embedding: profile.id ? null : JSON.stringify(embedding),
        })))]);
      if (profile.id) {
        const vectors = new Map(batch.map(({ ordinal, embedding }) => [ordinal, embedding]));
        await storeProfileVectors(client, profile, written.map(({ id, ordinal }) => {
          const embedding = vectors.get(ordinal);
          if (!embedding) throw new Error("The saved chunk has no corresponding embedding.");
          return { id, embedding };
        }));
      }
    }
    const extractedText = run.sourceType === "docx" || run.sourceType === "csv" ? sections[0].text : null;
    await client.query(`
      UPDATE documents SET status='ready', active_version=$2, pages=$3, extracted_text=$4,
        error_code=NULL,error_message=NULL,updated_at=now() WHERE id=$1
    `, [run.documentId, run.version, sections.length, extractedText]);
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
      const pages = await parseStoredSource(run, { signal });
      signal.throwIfAborted();
      if (!await markStage(run, "splitting")) return;
      const config = getConfig();
      const chunks = await splitPages(pages, config.RAG_CHUNK_TOKENS, config.RAG_CHUNK_OVERLAP_TOKENS);
      const profile = await activeEmbeddingProfile(run.workspaceId);
      if (!await markStage(run, "embedding", 0)) return;
      const embedded: (PreparedChunk & { embedding: number[] })[] = [];
      for (let offset = 0; offset < chunks.length; offset += 16) {
        signal.throwIfAborted();
        const batch = chunks.slice(offset, offset + 16);
        const embeddings = await embedProfileDocuments(profile, batch.map(({ text }) => text), signal);
        batch.forEach((chunk, index) => embedded.push({ ...chunk, embedding: embeddings[index] }));
        if (!await markStage(run, "embedding", Math.floor(embedded.length / chunks.length * 100))) return;
      }
      signal.throwIfAborted();
      const completed = await publish(run, pages, profile, embedded);
      if (completed) logger.info({ passages: embedded.length, pages: pages.length }, "Document indexing finished");
    } catch (error) {
      if (jobSignal?.aborted) throw jobSignal.reason;
      const safe = safeIngestionError(error);
      if (retryOnTransient && ["PROVIDER_RATE_LIMIT", "PROVIDER_UNAVAILABLE", "PROVIDER_TIMEOUT", "EMBEDDING_PROFILE_CHANGED", "INDEX_TIMEOUT", "INGESTION_FAILED"].includes(safe.code)) {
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
