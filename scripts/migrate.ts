import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getDb, getPool } from "../src/server/db";
import { initializeQueue, stopQueue } from "../src/server/jobs";

async function main() {
  const pool = getPool();
  const lock = await pool.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(761402810)");
    await migrate(getDb(), { migrationsFolder: "drizzle" });
    await initializeQueue();
    console.log("Cognelle database and ingestion queue are ready.");
  } finally {
    await lock.query("SELECT pg_advisory_unlock(761402810)").catch(() => {});
    lock.release(true);
    await stopQueue();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Cognelle migration failed.", error instanceof Error ? error.name : "Unknown error");
  process.exitCode = 1;
});
