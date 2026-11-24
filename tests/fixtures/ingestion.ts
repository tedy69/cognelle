import type { Pool } from "pg";

export async function mostRecentRun(pool: Pool, documentId: string) {
  const result = await pool.query<{ id: string; version: number; stage: string }>(
    "SELECT id, version, stage FROM ingestion_runs WHERE document_id = $1 ORDER BY version DESC LIMIT 1",
    [documentId],
  );
  const run = result.rows[0];
  if (!run) throw new Error("Fixture has no ingestion run.");
  return run;
}

export async function processFixtureRun(pool: Pool, documentId: string) {
  const { processRun } = await import("../../src/server/ingestion");
  const { initializeQueue, ingestionQueue } = await import("../../src/server/jobs");
  const run = await mostRecentRun(pool, documentId);
  try {
    await processRun(run.id);
  } finally {
    const queue = await initializeQueue();
    await queue.deleteJob(ingestionQueue, run.id);
  }
}
