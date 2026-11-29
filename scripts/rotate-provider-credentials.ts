import { getCredentialKeyRing } from "../src/server/ai/providers/credentials";
import { connectionConfig, getConnectionRecord } from "../src/server/ai/providers/repository";
import { getPool } from "../src/server/db";

async function rotate() {
  const { currentVersion } = getCredentialKeyRing();
  const pool = getPool();
  let after: string | null = null;
  let failures = 0;
  try {
    while (true) {
      const { rows }: { rows: { user_id: string; id: string }[] } = await pool.query(`
        SELECT user_id,id FROM ai_provider_connections
        WHERE encryption_key_version <> $1 AND ($2::uuid IS NULL OR id > $2)
        ORDER BY id LIMIT 100
      `, [currentVersion, after]);
      if (!rows.length) break;
      for (const { user_id: owner, id } of rows) {
        try {
          await connectionConfig(await getConnectionRecord(owner, id));
        } catch {
          failures++;
        }
        after = id;
      }
    }
    const { rows: [result] } = await pool.query<{ remaining: number }>(`
      SELECT count(*)::int AS remaining FROM ai_provider_connections WHERE encryption_key_version <> $1
    `, [currentVersion]);
    console.log(`Credential rotation checked. Current key version: ${currentVersion}. Older credentials remaining: ${result.remaining}.`);
    if (result.remaining || failures) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

rotate().catch(() => {
  console.error("Cognelle could not rotate stored credentials. Verify the key ring and database connection.");
  process.exitCode = 1;
});
