import { z } from "zod";
import type { TemporaryAttachment } from "../lib/source-types";
import type { ExtractedPage } from "./chunking";
import { getPool, transaction } from "./db";
import { AppError, missing } from "./errors";
import { logger } from "./logger";
import { parseStoredSource } from "./source-parser";
import { removeDocumentFile, writeDocument, type DocumentUpload } from "./storage";

type AttachmentRecord = Omit<TemporaryAttachment, "expiresAt"> & { expiresAt: Date };
type AttachmentContent = AttachmentRecord & { sections: ExtractedPage[] };
const publicColumns = 'id, name, mime AS "mimeType", source_type AS "sourceType", bytes, expires_at AS "expiresAt"';
const activeLimit = 12;
const maxExtractedCharacters = 100_000;
const maxTurnAttachments = 3;
let parsing = 0;

function serializeAttachment(row: AttachmentRecord): TemporaryAttachment {
  return {
    id: row.id, name: row.name, mimeType: row.mimeType, sourceType: row.sourceType,
    bytes: row.bytes, expiresAt: row.expiresAt.toISOString(),
  };
}

function withContent(row: AttachmentContent) {
  const text = row.sections
    .filter(({ text }) => Boolean(text))
    .map(({ page, text }) => page === null ? text : `Page ${page}\n${text}`)
    .join("\n\n");
  return { ...serializeAttachment(row), sections: row.sections, text };
}

const activeCount = `
  SELECT count(*)::int AS count FROM temporary_attachments
  WHERE workspace_id=$1 AND owner_id=$2 AND expires_at > now()
`;

function ensureSlot(count: number) {
  if (count >= activeLimit) {
    throw new AppError("ATTACHMENT_LIMIT", "Remove a temporary attachment before adding another.", 429);
  }
}

export async function createTemporaryAttachment(
  workspaceId: string, userId: string, upload: DocumentUpload, signal?: AbortSignal,
) {
  if (parsing >= 2) throw new AppError("ATTACHMENT_BUSY", "File previews are busy. Try again shortly.", 429);
  parsing++;
  try {
    const { rows: [active] } = await getPool().query<{ count: number }>(activeCount, [workspaceId, userId]);
    ensureSlot(active.count);
    signal?.throwIfAborted();
    const file = await writeDocument(upload);
    try {
      const sections = await parseStoredSource(file, { maxCharacters: maxExtractedCharacters, signal });
      signal?.throwIfAborted();
      return await transaction(async (client) => {
        const member = await client.query(`
          SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE
        `, [workspaceId, userId]);
        if (!member.rowCount) throw missing("Workspace");
        const { rows: [current] } = await client.query<{ count: number }>(activeCount, [workspaceId, userId]);
        ensureSlot(current.count);
        const { rows: [attachment] } = await client.query<AttachmentRecord>(`
          INSERT INTO temporary_attachments(workspace_id,owner_id,name,mime,source_type,bytes,sections)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING ${publicColumns}
        `, [workspaceId, userId, file.name, file.mime, file.sourceType, file.bytes, JSON.stringify(sections)]);
        return serializeAttachment(attachment);
      });
    } finally {
      await removeDocumentFile(file.storageKey).catch(() => logger.warn("A temporary file is pending storage cleanup"));
    }
  } finally {
    parsing--;
  }
}

export async function getChatAttachments(workspaceId: string, userId: string, attachmentIds: string[]) {
  if (attachmentIds.length > maxTurnAttachments) {
    throw new AppError("ATTACHMENT_LIMIT", "Add up to three attachments to a question.", 400);
  }
  const ids = [...new Set(attachmentIds)];
  if (ids.length === 0) return [];
  if (ids.some((id) => !z.uuid().safeParse(id).success)) throw missing("Attachment");
  const { rows } = await getPool().query<AttachmentContent>(`
    SELECT ${publicColumns}, sections FROM temporary_attachments
    WHERE workspace_id=$1 AND owner_id=$2 AND id=ANY($3::uuid[]) AND expires_at > now()
    ORDER BY array_position($3::uuid[],id)
  `, [workspaceId, userId, ids]);
  if (rows.length !== ids.length) throw missing("Attachment");
  return rows.map(withContent);
}

export async function getTemporaryAttachment(workspaceId: string, userId: string, id: string) {
  const [attachment] = await getChatAttachments(workspaceId, userId, [id]);
  return attachment;
}

export async function deleteTemporaryAttachment(workspaceId: string, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw missing("Attachment");
  const removed = await getPool().query(`
    DELETE FROM temporary_attachments WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 AND expires_at > now()
  `, [workspaceId, userId, id]);
  if (!removed.rowCount) throw missing("Attachment");
}

export async function removeExpiredAttachments() {
  await getPool().query("DELETE FROM temporary_attachments WHERE expires_at <= now()");
}
