import type { PoolClient } from "pg";
import { PgBoss } from "pg-boss";
import { getConfig } from "./config";
import { logger } from "./logger";

export const ingestionQueue = "cognelle-ingestion";
export const embeddingMigrationQueue = "cognelle-embedding-migration";
type JobGlobal = typeof globalThis & { cognelleQueue?: Promise<PgBoss> };
const global = globalThis as JobGlobal;

export function initializeQueue(): Promise<PgBoss> {
  global.cognelleQueue ??= (async () => {
    const boss = new PgBoss({
      connectionString: getConfig().DATABASE_URL,
      max: 4,
      monitorIntervalSeconds: 20,
      superviseIntervalSeconds: 20,
    });
    boss.on("error", () => logger.error("The ingestion queue reported an error"));
    try {
      await boss.start({ attempts: 4 });
      await boss.createQueue(ingestionQueue, {
        retryLimit: 2,
        retryDelay: 10,
        retryBackoff: true,
        retryDelayMax: 60,
        expireInSeconds: 240,
        heartbeatSeconds: 30,
      });
      await boss.createQueue(embeddingMigrationQueue, {
        retryLimit: 0,
        expireInSeconds: 120,
        heartbeatSeconds: 30,
      });
      return boss;
    } catch (error) {
      await boss.stop().catch(() => {});
      throw error;
    }
  })().catch((error: unknown) => {
    delete global.cognelleQueue;
    throw error;
  });
  return global.cognelleQueue;
}

export async function enqueueIngestion(client: PoolClient, runId: string) {
  const boss = await initializeQueue();
  const id = await boss.send(ingestionQueue, { runId }, {
    id: runId,
    db: { executeSql: (sql, values) => client.query(sql, values) },
  });
  if (!id) throw new Error("The ingestion job could not be queued.");
}

export async function enqueueEmbeddingMigration(client: PoolClient, migrationId: string, jobId: string) {
  const boss = await initializeQueue();
  const id = await boss.send(embeddingMigrationQueue, { migrationId }, {
    id: jobId,
    db: { executeSql: (sql, values) => client.query(sql, values) },
  });
  if (!id) throw new Error("The embedding migration could not be queued.");
}

export async function stopQueue() {
  const queue = global.cognelleQueue;
  delete global.cognelleQueue;
  const boss = await queue?.catch(() => undefined);
  await boss?.stop({ graceful: true, timeout: 15000, close: true });
}
