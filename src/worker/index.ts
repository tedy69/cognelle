import { removeExpiredAttachments } from "../server/attachments";
import { processEmbeddingMigration, reconcileEmbeddingMigrations } from "../server/ai/embeddings/migrations";
import { getConfig } from "../server/config";
import { getPool } from "../server/db";
import { processRun, reconcileIngestion } from "../server/ingestion";
import { embeddingMigrationQueue, ingestionQueue, initializeQueue, stopQueue } from "../server/jobs";
import { logger } from "../server/logger";
import { removeOrphanFiles } from "../server/storage";

async function main() {
  const config = getConfig();
  const boss = await initializeQueue();
  await boss.work<{ runId: string }>(ingestionQueue, {
    localConcurrency: config.WORKER_CONCURRENCY,
    pollingIntervalSeconds: 1,
    heartbeatRefreshSeconds: 10,
  }, async ([job]) => {
    await processRun(job.data.runId, job.signal, job.retryCount < 2);
  });

  await boss.work<{ migrationId: string }>(embeddingMigrationQueue, {
    localConcurrency: 1,
    pollingIntervalSeconds: 1,
    heartbeatRefreshSeconds: 10,
  }, async ([job]) => {
    await processEmbeddingMigration(job.data.migrationId, job.id, job.signal);
  });

  let maintenance: Promise<void> | undefined;
  const maintain = () => {
    maintenance ??= (async () => {
      await reconcileIngestion(async (id) => {
        const job = await boss.getJobById(ingestionQueue, id);
        return !job || job.state === "failed" || job.state === "cancelled" || job.state === "completed";
      });
      await reconcileEmbeddingMigrations(async (id) => {
        const job = await boss.getJobById(embeddingMigrationQueue, id);
        return !job || job.state === "failed" || job.state === "cancelled" || job.state === "completed";
      });
      await removeOrphanFiles(async (key) => {
        const used = await getPool().query("SELECT 1 FROM documents WHERE storage_key=$1", [key]);
        return Boolean(used.rowCount);
      });
      await removeExpiredAttachments();
    })().catch(() => logger.warn("Worker housekeeping did not finish")).finally(() => {
      maintenance = undefined;
    });
  };
  const interval = setInterval(maintain, 60_000);
  maintain();
  logger.info({ concurrency: config.WORKER_CONCURRENCY }, "Cognelle ingestion worker started");

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(interval);
    await maintenance;
    await stopQueue();
    await getPool().end();
    logger.info("Cognelle ingestion worker stopped");
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      stop().catch(() => {
        logger.error("The worker did not stop cleanly");
        process.exitCode = 1;
      });
    });
  }
}

main().catch(() => {
  logger.error("Cognelle could not start the ingestion worker");
  void stopQueue().finally(() => process.exit(1));
});
