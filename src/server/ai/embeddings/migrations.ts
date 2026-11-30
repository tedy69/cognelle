import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getPool, transaction } from "../../db";
import { AppError } from "../../errors";
import { enqueueEmbeddingMigration, initializeQueue } from "../../jobs";
import { logger } from "../../logger";
import { getEmbeddingModelMetadata } from "../providers/resolver";
import { embedProfileDocuments } from "./driver";
import {
  activateEmbeddingProfile, activeEmbeddingProfile, createManagedProfile, lockEmbeddingWorkspace,
  managedProfile, publicEmbeddingProfile, verifyConnection, type ManagedEmbeddingProfile,
} from "./profiles";

const batchSize = 16;
const fields = `id,workspace_id AS "workspaceId",profile_id AS "profileId",job_id AS "jobId",status,
  embedded_chunks AS "embeddedChunks",total_chunks AS "totalChunks",
  error_code AS "errorCode",error_message AS "errorMessage"`;

type Migration = {
  id: string;
  workspaceId: string;
  profileId: string;
  jobId: string;
  status: "queued" | "running" | "failed" | "complete";
  embeddedChunks: number;
  totalChunks: number;
  errorCode: string | null;
  errorMessage: string | null;
};

const readyChunks = `
  FROM document_chunks c JOIN documents d ON d.id=c.document_id AND d.workspace_id=c.workspace_id
  WHERE c.workspace_id=$1 AND d.status='ready' AND d.active_version=c.version
`;

async function latestMigration(workspaceId: string, db: Pick<PoolClient, "query"> = getPool()) {
  const { rows: [migration] } = await db.query<Migration>(`
    SELECT ${fields} FROM embedding_migrations WHERE workspace_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1
  `, [workspaceId]);
  return migration;
}

function publicMigration(record: Migration) {
  const { id, status, totalChunks, embeddedChunks, errorCode, errorMessage } = record;
  return { id, status, totalChunks, embeddedChunks, errorCode, errorMessage };
}

export async function getEmbeddingSettings(workspaceId: string) {
  const profile = await activeEmbeddingProfile(workspaceId);
  const migration = await latestMigration(workspaceId);
  const pending = migration && migration.status !== "complete" ? await managedProfile(workspaceId, migration.profileId) : null;
  return {
    active: await publicEmbeddingProfile(profile),
    pending: pending ? await publicEmbeddingProfile(pending) : null,
    migration: migration ? publicMigration(migration) : null,
  };
}

export async function startEmbeddingMigration(
  workspaceId: string, userId: string, input: { modelId: string; dimensions?: number; initial?: true },
) {
  const metadata = await getEmbeddingModelMetadata(userId, input.modelId);
  const dimensions = input.dimensions ?? metadata.dimensions ?? 768;
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 2000) {
    throw new AppError("EMBEDDING_DIMENSIONS_INVALID", "Choose output dimensions from 1 to 2,000.", 400);
  }
  await initializeQueue();
  return transaction(async (client) => {
    const owner = await lockEmbeddingWorkspace(client, workspaceId);
    if (owner !== userId) throw new AppError("FORBIDDEN", "Only the workspace owner can change embeddings.", 403);
    const existing = await latestMigration(workspaceId, client);
    if (existing?.status === "running" || existing?.status === "queued") throw migrationInProgress();
    if (input.initial) {
      const { rows: [index] } = await client.query<{ populated: boolean }>(
        `SELECT EXISTS (SELECT 1 ${readyChunks}) AS populated`, [workspaceId],
      );
      if (index.populated) {
        throw new AppError("EMBEDDING_INDEX_POPULATED", "Review the existing index in Knowledge & Embeddings before changing its model.", 409);
      }
    }
    const { rows: [active] } = await client.query<{ id: string }>(`
      SELECT p.id FROM workspace_embedding_state s JOIN embedding_profiles p ON p.workspace_id=s.workspace_id AND p.id=s.active_profile_id
      WHERE s.workspace_id=$1 AND p.connection_id=$2 AND p.model_id=$3 AND p.external_model_id=$4 AND p.dimensions=$5
    `, [workspaceId, metadata.connectionId, metadata.modelId, metadata.externalModelId, dimensions]);
    if (active) throw new AppError("EMBEDDING_PROFILE_ACTIVE", "This embedding profile is already active.", 409);
    const profile = await createManagedProfile(client, {
      workspaceId, ownerId: userId, connectionId: metadata.connectionId, modelId: metadata.modelId,
      provider: metadata.provider, model: metadata.externalModelId, dimensions,
    });
    const jobId = randomUUID();
    const { rows: [migration] } = await client.query<Migration>(`
      INSERT INTO embedding_migrations(workspace_id,profile_id,job_id,total_chunks)
      VALUES($1,$2,$3,(SELECT count(*)::int ${readyChunks})) RETURNING ${fields}
    `, [workspaceId, profile.id, jobId]);
    await enqueueEmbeddingMigration(client, migration.id, jobId);
    return publicMigration(migration);
  });
}

function migrationInProgress() {
  return new AppError("EMBEDDING_MIGRATION_ACTIVE", "The workspace already has an embedding migration in progress.", 409);
}

export async function retryEmbeddingMigration(workspaceId: string, userId: string) {
  await initializeQueue();
  return transaction(async (client) => {
    const owner = await lockEmbeddingWorkspace(client, workspaceId);
    if (owner !== userId) throw new AppError("FORBIDDEN", "Only the workspace owner can change embeddings.", 403);
    const previous = await latestMigration(workspaceId, client);
    if (previous?.status === "running" || previous?.status === "queued") throw migrationInProgress();
    if (!previous || previous.status !== "failed") {
      throw new AppError("EMBEDDING_MIGRATION_NOT_FAILED", "There is no failed embedding migration to retry.", 409);
    }
    const jobId = randomUUID();
    const { rows: [migration] } = await client.query<Migration>(`
      UPDATE embedding_migrations SET job_id=$2,status='queued',error_code=NULL,error_message=NULL,updated_at=now()
      WHERE id=$1 AND workspace_id=$3 RETURNING ${fields}
    `, [previous.id, jobId, workspaceId]);
    await enqueueEmbeddingMigration(client, migration.id, jobId);
    return publicMigration(migration);
  });
}

export async function storeProfileVectors(
  client: PoolClient, profile: ManagedEmbeddingProfile, batch: { id: string; embedding: number[] }[],
) {
  if (!batch.length) return;
  await client.query(`
    INSERT INTO document_chunk_embeddings(workspace_id,profile_id,chunk_id,dimensions,embedding)
    SELECT $1,$2,c.id,$3,v.embedding::vector
    FROM jsonb_to_recordset($4::jsonb) AS v(id uuid, embedding text)
    JOIN document_chunks c ON c.workspace_id=$1 AND c.id=v.id
    FOR KEY SHARE OF c
    ON CONFLICT(workspace_id,profile_id,chunk_id) DO NOTHING
  `, [profile.workspaceId, profile.id, profile.dimensions, JSON.stringify(
    batch.map(({ id, embedding }) => ({ id, embedding: JSON.stringify(embedding) })),
  )]);
}

async function failMigration(id: string, jobId: string, failure: AppError) {
  await getPool().query(`
    UPDATE embedding_migrations SET status='failed',error_code=$3,error_message=$4,updated_at=now()
    WHERE id=$1 AND job_id=$2 AND status IN ('queued','running')
  `, [id, jobId, failure.code, failure.message]);
}

export async function processEmbeddingMigration(migrationId: string, jobId: string, signal?: AbortSignal) {
  const { rows: [migration] } = await getPool().query<Migration>(`
    UPDATE embedding_migrations SET status='running',updated_at=now()
    WHERE id=$1 AND job_id=$2 AND status='queued' RETURNING ${fields}
  `, [migrationId, jobId]);
  if (!migration) return;
  try {
    signal?.throwIfAborted();
    const profile = await managedProfile(migration.workspaceId, migration.profileId);
    const { rows } = await getPool().query<{ id: string; text: string }>(`
      SELECT c.id,c.text ${readyChunks}
      AND NOT EXISTS (
        SELECT 1 FROM document_chunk_embeddings v
        WHERE v.workspace_id=c.workspace_id AND v.chunk_id=c.id AND v.profile_id=$2
      )
      ORDER BY c.id LIMIT $3
    `, [profile.workspaceId, profile.id, batchSize]);
    const embeddings = await embedProfileDocuments(profile, rows.map(({ text }) => text), signal);
    signal?.throwIfAborted();
    if (!rows.length && !migration.totalChunks) {
      await embedProfileDocuments(profile, ["Cognelle embedding profile validation."], signal);
    }
    await verifyConnection(profile);
    await transaction(async (client) => {
      await lockEmbeddingWorkspace(client, profile.workspaceId);
      const current = await client.query(
        "SELECT 1 FROM embedding_migrations WHERE id=$1 AND job_id=$2 AND status='running' FOR UPDATE",
        [migrationId, jobId],
      );
      if (!current.rowCount) return;
      await storeProfileVectors(client, profile, rows.map(({ id }, index) => ({ id, embedding: embeddings[index] })));
      const { rows: [count] } = await client.query<{ total: number; done: number }>(`
        SELECT count(*)::int AS total,count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM document_chunk_embeddings v
          WHERE v.workspace_id=c.workspace_id AND v.chunk_id=c.id AND v.profile_id=$2
        ))::int AS done ${readyChunks}
      `, [profile.workspaceId, profile.id]);
      if (count.total === count.done) {
        await activateEmbeddingProfile(client, profile);
        await client.query(`
          UPDATE embedding_migrations SET status='complete',embedded_chunks=$2,total_chunks=$2,updated_at=now() WHERE id=$1
        `, [migrationId, count.total]);
      } else {
        const nextJob = randomUUID();
        await client.query(`
          UPDATE embedding_migrations SET status='queued',embedded_chunks=$2,total_chunks=$3,job_id=$4,updated_at=now()
          WHERE id=$1
        `, [migrationId, count.done, count.total, nextJob]);
        await enqueueEmbeddingMigration(client, migrationId, nextJob);
      }
    });
  } catch (error) {
    const failure = error instanceof AppError ? error : new AppError(
      "EMBEDDING_MIGRATION_INTERRUPTED", "The embedding migration was interrupted. Retry it to continue.", 503,
    );
    await failMigration(migrationId, jobId, failure);
    logger.warn({ code: failure.code }, "Embedding migration paused");
  }
}

export async function reconcileEmbeddingMigrations(isTerminal: (jobId: string) => Promise<boolean>) {
  const { rows } = await getPool().query<Pick<Migration,"id" | "jobId">>(`
    SELECT id,job_id AS "jobId" FROM embedding_migrations WHERE status IN ('queued','running')
    AND updated_at < now()-interval '5 minutes' LIMIT 100
  `);
  for (const { id, jobId } of rows) {
    if (await isTerminal(jobId)) {
      await failMigration(id, jobId, new AppError("EMBEDDING_MIGRATION_INTERRUPTED", "The embedding migration was interrupted. Retry it to continue.", 503));
    }
  }
}
