import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  byteStream, createFixtureWorkspace, prepareTestEnvironment, removeFixtureWorkspace,
} from "../fixtures/database";
import { processFixtureRun } from "../fixtures/ingestion";
import { makeFixturePdf } from "../fixtures/pdf";

const databaseUrl = process.env.TEST_DATABASE_URL;
type Workspace = Awaited<ReturnType<typeof createFixtureWorkspace>>;

describe.skipIf(!databaseUrl)("workspace embedding profiles", () => {
  let pool: Pool;
  let owner: Workspace;
  let outside: Workspace;
  let cleanUploadRoot: () => Promise<void>;

  beforeAll(async () => {
    cleanUploadRoot = await prepareTestEnvironment(databaseUrl!, "test");
    const { getPool } = await import("@/server/db");
    pool = getPool();
    owner = await createFixtureWorkspace(pool);
    outside = await createFixtureWorkspace(pool);
  });

  afterAll(async () => {
    const { stopQueue } = await import("@/server/jobs");
    try {
      if (owner) await removeFixtureWorkspace(pool, owner);
      if (outside) await removeFixtureWorkspace(pool, outside);
    } finally {
      await stopQueue();
      await pool?.end();
      await cleanUploadRoot?.();
    }
  });

  async function providerFixture(userId: string) {
    const { rows: [connection] } = await pool.query<{ id: string }>(`
      INSERT INTO ai_provider_connections (user_id,provider_type,display_name,base_url,status,last_validated_at)
      VALUES($1,'ollama','Synthetic embeddings','http://127.0.0.1:11434/v1','connected',now()) RETURNING id
    `, [userId]);
    const { rows: models } = await pool.query<{ id: string }>(`
      INSERT INTO ai_models(user_id,provider_connection_id,external_model_id,display_name,model_type,capabilities,embedding_dimensions,source)
      VALUES
        ($1,$2,'fixture-embed-one','Synthetic embeddings one','embedding','{"embeddings":true}',96,'manual'),
        ($1,$2,'fixture-embed-two','Synthetic embeddings two','embedding','{"embeddings":true}',96,'manual')
      RETURNING id
    `, [userId, connection.id]);
    return { connectionId: connection.id, firstModel: models[0].id, secondModel: models[1].id };
  }

  async function runMigrationJob(migrationId: string) {
    const { processEmbeddingMigration } = await import("@/server/ai/embeddings/migrations");
    const { initializeQueue, embeddingMigrationQueue } = await import("@/server/jobs");
    const { rows: [row] } = await pool.query<{ jobId: string }>(
      'SELECT job_id AS "jobId" FROM embedding_migrations WHERE id=$1',
      [migrationId],
    );
    const boss = await initializeQueue();
    try {
      expect(await boss.getJobById(embeddingMigrationQueue, row.jobId)).toMatchObject({ data: { migrationId } });
      await processEmbeddingMigration(migrationId, row.jobId);
    } finally {
      await boss.deleteJob(embeddingMigrationQueue, row.jobId);
    }
  }

  it("preserves the legacy index on failure and cuts over only after all batches succeed", async () => {
    const { getEmbeddingSettings, retryEmbeddingMigration, startEmbeddingMigration } = await import("@/server/ai/embeddings/migrations");
    const { importDocument } = await import("@/server/documents");
    const { retrieve } = await import("@/server/retrieval");
    const query = "TEST-123 compass calibration uses a blue dial.";
    const fixture = await providerFixture(owner.userId);
    const { document: original } = await importDocument(owner.workspaceId, {
      name: "legacy-source.txt", stream: byteStream(query),
    });
    await processFixtureRun(pool, original.id);
    const { document: extra } = await importDocument(owner.workspaceId, {
      name: "chapters.pdf", stream: byteStream(makeFixturePdf(Array.from(
        { length: 18 }, (_, i) => `Chapter ${i + 1} covers reservoir fixtures and reading instructions.`,
      ))),
    });
    await processFixtureRun(pool, extra.id);
    const options: Parameters<typeof retrieve>[0] = {
      workspaceId: owner.workspaceId, query, documentIds: [original.id], strategy: "semantic",
    };
    const legacyChunk = (await retrieve(options)).chunks[0];
    expect(legacyChunk.semanticSimilarity).toBeCloseTo(1);

    await expect(startEmbeddingMigration(outside.workspaceId, outside.userId, { modelId: fixture.firstModel }))
      .rejects.toMatchObject({ status: 404 });
    await expect(startEmbeddingMigration(owner.workspaceId, owner.userId, { modelId: fixture.firstModel, initial: true }))
      .rejects.toMatchObject({ code: "EMBEDDING_INDEX_POPULATED" });
    const migration = await startEmbeddingMigration(owner.workspaceId, owner.userId, { modelId: fixture.firstModel });
    expect(migration).toMatchObject({ status: "queued", totalChunks: 19, embeddedChunks: 0 });
    await expect(startEmbeddingMigration(owner.workspaceId, owner.userId, { modelId: fixture.secondModel }))
      .rejects.toMatchObject({ status: 409 });

    await pool.query("UPDATE ai_provider_connections SET enabled=false WHERE id=$1", [fixture.connectionId]);
    await runMigrationJob(migration.id);
    expect(await getEmbeddingSettings(owner.workspaceId)).toMatchObject({
      active: { id: null, legacy: true }, pending: { modelId: fixture.firstModel, available: false },
      migration: { status: "failed", embeddedChunks: 0 },
    });
    expect((await retrieve(options)).chunks[0].id).toBe(legacyChunk.id);

    await pool.query("UPDATE ai_provider_connections SET enabled=true WHERE id=$1", [fixture.connectionId]);
    await retryEmbeddingMigration(owner.workspaceId, owner.userId);
    await runMigrationJob(migration.id);
    expect(await getEmbeddingSettings(owner.workspaceId)).toMatchObject({
      active: { id: null, legacy: true }, pending: { modelId: fixture.firstModel },
      migration: { status: "queued", embeddedChunks: 16, totalChunks: 19 },
    });
    expect((await retrieve(options)).chunks[0].id).toBe(legacyChunk.id);

    await runMigrationJob(migration.id);
    const migrated = await getEmbeddingSettings(owner.workspaceId);
    expect(migrated).toMatchObject({
      active: { modelId: fixture.firstModel, dimensions: 96, available: true, legacy: false },
      pending: null, migration: { status: "complete", embeddedChunks: 19, totalChunks: 19 },
    });
    const firstProfile = migrated.active.id;
    const activeChunk = (await retrieve(options)).chunks[0];
    expect(activeChunk.id).toBe(legacyChunk.id);
    expect(activeChunk.semanticSimilarity).toBeCloseTo(1);
    const before = await pool.query<{ dim: number }>("SELECT vector_dims(embedding) AS dim FROM document_chunks WHERE id=$1", [legacyChunk.id]);
    expect(before.rows).toEqual([{ dim: 768 }]);

    const { document: importedDuringActive } = await importDocument(owner.workspaceId, {
      name: "new-source.txt", stream: byteStream("TEST-321 section finds a red scale on shelf seven."),
    });
    await processFixtureRun(pool, importedDuringActive.id);
    const { rows: fresh } = await pool.query<{ legacy: number | null; dimension: number }>(`
      SELECT vector_dims(c.embedding) AS legacy,vector_dims(v.embedding) AS dimension
      FROM document_chunks c JOIN document_chunk_embeddings v ON v.chunk_id=c.id AND v.workspace_id=c.workspace_id
      WHERE c.document_id=$1 AND v.profile_id=$2
    `, [importedDuringActive.id, firstProfile]);
    expect(fresh).toEqual([{ legacy: null, dimension: 96 }]);
    const otherMigration = await startEmbeddingMigration(owner.workspaceId, owner.userId, { modelId: fixture.secondModel });
    await runMigrationJob(otherMigration.id);
    await runMigrationJob(otherMigration.id);
    const other = await getEmbeddingSettings(owner.workspaceId);
    expect(other.active.id).not.toBe(firstProfile);
    expect(other.active).toMatchObject({ modelId: fixture.secondModel, dimensions: 96 });
    const { rows: vectors } = await pool.query<{ vector: string }>(`
      SELECT embedding::text AS vector FROM document_chunk_embeddings WHERE chunk_id=$1 AND profile_id IN ($2,$3)
    `, [legacyChunk.id, firstProfile, other.active.id]);
    expect(new Set(vectors.map(({ vector }) => vector)).size).toBe(2);
    expect((await retrieve(options)).chunks[0].semanticSimilarity).toBeCloseTo(1);
    await expect(pool.query(
      "UPDATE document_chunk_embeddings SET embedding='[1,0]'::vector WHERE chunk_id=$1 AND profile_id=$2",
      [legacyChunk.id, other.active.id],
    )).rejects.toMatchObject({ code: "23514" });
    expect(await getEmbeddingSettings(outside.workspaceId)).toMatchObject({ active: { id: null, legacy: true }, pending: null });
  });

  it("runs an empty-workspace format check in a durable pg-boss worker", async () => {
    const { getEmbeddingSettings, processEmbeddingMigration, startEmbeddingMigration } = await import("@/server/ai/embeddings/migrations");
    const { initializeQueue, embeddingMigrationQueue } = await import("@/server/jobs");
    const fixture = await providerFixture(outside.userId);
    const boss = await initializeQueue();
    const workerId = await boss.work<{ migrationId: string }>(
      embeddingMigrationQueue,
      { pollingIntervalSeconds: 1 },
      async ([job]) => processEmbeddingMigration(job.data.migrationId, job.id, job.signal),
    );
    try {
      await startEmbeddingMigration(outside.workspaceId, outside.userId, { modelId: fixture.firstModel });
      await vi.waitFor(async () => {
        expect(await getEmbeddingSettings(outside.workspaceId)).toMatchObject({
          active: { modelId: fixture.firstModel, dimensions: 96 },
          pending: null, migration: { status: "complete", embeddedChunks: 0, totalChunks: 0 },
        });
      }, { timeout: 7000, interval: 100 });
      const { rows } = await pool.query<{ n: number }>(
        "SELECT coalesce(sum(units),0)::int AS n FROM usage_events WHERE workspace_id=$1 AND kind='embedding'",
        [outside.workspaceId],
      );
      expect(rows[0].n).toBe(1);
    } finally {
      await boss.offWork(embeddingMigrationQueue, { id: workerId, wait: true });
    }
  });
});
