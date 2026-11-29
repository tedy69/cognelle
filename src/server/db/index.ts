import { drizzle } from "drizzle-orm/node-postgres";
import pg, { type PoolClient } from "pg";
import { getConfig } from "../config";
import { logger } from "../logger";
import * as embeddingSchema from "./embedding-schema";
import * as providerSchema from "./provider-schema";
import * as schema from "./schema";

function createPool() {
  const pool = new pg.Pool({
    connectionString: getConfig().DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 5000,
    statement_timeout: 18000,
    idle_in_transaction_session_timeout: 15000,
  });
  pool.on("error", () => logger.error("An idle database connection failed"));
  return pool;
}

type DatabaseGlobal = typeof globalThis & { cognellePool?: pg.Pool };
const global = globalThis as DatabaseGlobal;

export function getPool(): pg.Pool {
  global.cognellePool ??= createPool();
  return global.cognellePool;
}

export function getDb() {
  return drizzle(getPool(), { schema: { ...schema, ...providerSchema, ...embeddingSchema } });
}

export async function transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
