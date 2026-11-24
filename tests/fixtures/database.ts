import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";

export async function prepareTestEnvironment(url: string, provider: "test" | "gemini") {
  const databaseName = new URL(url).pathname;
  if (!/^\/cognelle_(?:integration|eval|live)(?:_[a-zA-Z0-9]+)?$/.test(databaseName)) {
    throw new Error("Use a disposable PostgreSQL database named cognelle_integration, cognelle_eval or cognelle_live.");
  }

  const uploadRoot = await mkdtemp(join(tmpdir(), "cognelle-verification-"));
  process.env.DATABASE_URL = url;
  process.env.UPLOAD_ROOT = uploadRoot;
  process.env.RAG_PROVIDER = provider;
  process.env.COGNELLE_ALLOW_TEST_PROVIDER = "true";
  process.env.BETTER_AUTH_SECRET = "isolated-cognelle-verification-secret";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  process.env.MAX_DOCUMENTS_PER_WORKSPACE = "20";
  process.env.DAILY_MESSAGE_LIMIT = "3";
  return () => rm(uploadRoot, { recursive: true, force: true });
}

export async function createFixtureWorkspace(pool: Pool, name = "Cognelle verification") {
  const userId = randomUUID();
  const workspaceId = randomUUID();
  await pool.query(
    'INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
    [userId, name, `${userId}@example.invalid`],
  );
  await pool.query(
    "INSERT INTO workspaces (id, name, owner_id) VALUES ($1, $2, $3)",
    [workspaceId, name, userId],
  );
  await pool.query(
    "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
    [workspaceId, userId],
  );
  return { userId, workspaceId };
}

export async function removeFixtureWorkspace(pool: Pool, fixture: Awaited<ReturnType<typeof createFixtureWorkspace>>) {
  await pool.query("DELETE FROM usage_events WHERE workspace_id = $1", [fixture.workspaceId]);
  await pool.query("DELETE FROM workspaces WHERE id = $1", [fixture.workspaceId]);
  await pool.query('DELETE FROM "user" WHERE id = $1', [fixture.userId]);
}

export function byteStream(content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}
