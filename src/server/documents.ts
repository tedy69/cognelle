import { z } from "zod";
import { writtenSourceCharacterLimit, type SourceType, type WrittenSourceType } from "../lib/source-types";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import { AppError, missing } from "./errors";
import { enqueueIngestion, initializeQueue } from "./jobs";
import { logger } from "./logger";
import {
  readDocumentFile, removeDocumentFile, writeDocument, type DocumentMime, type DocumentUpload,
} from "./storage";

type DocumentStatus = "queued" | "processing" | "ready" | "failed";
export type IngestionStage = "queued" | "extracting" | "splitting" | "embedding" | "ready" | "failed";
export type DocumentPublic = {
  id: string;
  name: string;
  mime: DocumentMime;
  sourceType: SourceType;
  bytes: number;
  status: DocumentStatus;
  pages: number | null;
  stage: IngestionStage;
  progress: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};
type DocumentRow = DocumentPublic & { storageKey: string };

const documentQuery = `
  SELECT d.id, d.name, d.mime, d.source_type AS "sourceType", d.bytes, d.status, d.pages,
    coalesce(r.stage,'queued') AS stage, r.progress, d.storage_key AS "storageKey",
    d.error_code AS "errorCode", d.error_message AS "errorMessage",
    d.created_at AS "createdAt", d.updated_at AS "updatedAt"
  FROM documents d
  LEFT JOIN LATERAL (
    SELECT stage, progress FROM ingestion_runs WHERE document_id=d.id ORDER BY version DESC LIMIT 1
  ) r ON true
`;

function publicDocument({ storageKey, ...document }: DocumentRow): DocumentPublic {
  void storageKey;
  return document;
}

export async function listDocuments(workspaceId: string) {
  const { rows } = await getPool().query<DocumentRow>(
    `${documentQuery} WHERE d.workspace_id=$1 ORDER BY d.updated_at DESC, d.id`,
    [workspaceId],
  );
  return rows.map(publicDocument);
}

async function documentRow(workspaceId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) throw missing("Document");
  const { rows: [document] } = await getPool().query<DocumentRow>(
    `${documentQuery} WHERE d.workspace_id=$1 AND d.id=$2`,
    [workspaceId, documentId],
  );
  if (!document) throw missing("Document");
  return document;
}

export async function getDocument(workspaceId: string, documentId: string) {
  return publicDocument(await documentRow(workspaceId, documentId));
}

async function discardFileIfUnreferenced(storageKey: string) {
  try {
    const used = await getPool().query("SELECT id FROM documents WHERE storage_key=$1", [storageKey]);
    if (!used.rowCount) await removeDocumentFile(storageKey);
  } catch {
    logger.warn("An unreferenced upload is pending storage cleanup");
  }
}

export async function importDocument(workspaceId: string, upload: DocumentUpload, sourceType?: WrittenSourceType) {
  await initializeQueue();
  const file = await writeDocument(upload, sourceType);
  try {
    const outcome = await transaction(async (client) => {
      const locked = await client.query("SELECT id FROM workspaces WHERE id=$1 FOR UPDATE", [workspaceId]);
      if (!locked.rowCount) throw missing("Workspace");
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM documents WHERE workspace_id=$1 AND sha256=$2 AND source_type=$3",
        [workspaceId, file.sha256, file.sourceType],
      );
      if (existing.rows[0]) return { id: existing.rows[0].id, duplicate: true };
      const count = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM documents WHERE workspace_id=$1", [workspaceId],
      );
      if (count.rows[0].count >= getConfig().MAX_DOCUMENTS_PER_WORKSPACE) {
        throw new AppError("DOCUMENT_LIMIT", "Remove a document before importing another.", 409);
      }
      const { rows: [created] } = await client.query<{ id: string }>(`
        INSERT INTO documents(workspace_id,name,mime,bytes,sha256,storage_key,source_type,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,'queued') RETURNING id
      `, [workspaceId, file.name, file.mime, file.bytes, file.sha256, file.storageKey, file.sourceType]);
      const { rows: [run] } = await client.query<{ id: string }>(`
        INSERT INTO ingestion_runs(workspace_id,document_id,version,stage)
        VALUES($1,$2,1,'queued') RETURNING id
      `, [workspaceId, created.id]);
      await enqueueIngestion(client, run.id);
      return { id: created.id, duplicate: false };
    });
    if (outcome.duplicate) await discardFileIfUnreferenced(file.storageKey);
    return { document: await getDocument(workspaceId, outcome.id), duplicate: outcome.duplicate };
  } catch (error) {
    await discardFileIfUnreferenced(file.storageKey);
    throw error;
  }
}

export function importTextSource(
  workspaceId: string, { sourceType, name, text }: { sourceType: WrittenSourceType; name: string; text: string },
) {
  if (text.length > writtenSourceCharacterLimit) {
    throw new AppError("TEXT_LIMIT", "Enter up to 100,000 characters.", 413);
  }
  return importDocument(workspaceId, { name, stream: new Blob([text]).stream() }, sourceType);
}

export async function readExtractedDocument(workspaceId: string, documentId: string) {
  const { rows: [document] } = await getPool().query<{ text: string | null }>(
    "SELECT extracted_text AS text FROM documents WHERE workspace_id=$1 AND id=$2",
    [workspaceId, documentId],
  );
  if (!document) throw missing("Document");
  if (document.text === null) {
    throw new AppError("PREVIEW_UNAVAILABLE", "The text preview becomes available after the source is indexed.", 409);
  }
  return document.text;
}

export async function readDocument(workspaceId: string, documentId: string, range?: { start: number; end: number }) {
  const document = await documentRow(workspaceId, documentId);
  if (range && (range.start < 0 || range.end < range.start || range.end >= document.bytes)) {
    throw new AppError("INVALID_RANGE", "That byte range is unavailable.", 416);
  }
  const stream = await readDocumentFile(document.storageKey, range);
  return { document: publicDocument(document), stream };
}

export async function deleteDocument(workspaceId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) throw missing("Document");
  const storageKey = await transaction(async (client) => {
    const { rows: [document] } = await client.query<{ storage_key: string }>(
      "DELETE FROM documents WHERE workspace_id=$1 AND id=$2 RETURNING storage_key",
      [workspaceId, documentId],
    );
    if (!document) throw missing("Document");
    return document.storage_key;
  });
  await removeDocumentFile(storageKey).catch(() => logger.warn("A deleted upload is pending storage cleanup"));
}

export async function retryDocument(workspaceId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) throw missing("Document");
  await initializeQueue();
  await transaction(async (client) => {
    const { rows: [document] } = await client.query<{ status: DocumentStatus }>(
      "SELECT status FROM documents WHERE workspace_id=$1 AND id=$2 FOR UPDATE", [workspaceId, documentId],
    );
    if (!document) throw missing("Document");
    if (document.status !== "failed") throw new AppError("CANNOT_RETRY", "Only failed imports can be retried.", 409);
    await client.query(`
      UPDATE documents SET status='queued', error_code=NULL, error_message=NULL, updated_at=now()
      WHERE workspace_id=$1 AND id=$2
    `, [workspaceId, documentId]);
    const { rows: [run] } = await client.query<{ id: string }>(`
      INSERT INTO ingestion_runs(workspace_id, document_id, version, stage)
      SELECT $1, $2, coalesce(max(version),0)+1, 'queued' FROM ingestion_runs WHERE document_id=$2
      RETURNING id
    `, [workspaceId, documentId]);
    await enqueueIngestion(client, run.id);
  });
  return getDocument(workspaceId, documentId);
}
