import type { Pool, PoolClient } from "pg";
import { getConfig } from "./config";
import { getPool } from "./db";
import { AppError } from "./errors";

export const leaseSeconds = 100;

export async function lockChatQuota(client: PoolClient) {
  await client.query("SELECT pg_advisory_xact_lock(761402812)");
}

export async function reserveGeneration(
  client: PoolClient, workspaceId: string, userId: string, requestId: string, conversationId?: string,
) {
  const duplicate = await client.query("SELECT 1 FROM usage_events WHERE kind='chat' AND request_id=$1", [requestId]);
  if (duplicate.rowCount) throw new AppError("DUPLICATE_REQUEST", "This request has already been received. Reload the conversation.", 409);

  const { rows: [usage] } = await client.query<{ day: number; active: number; globalActive: number }>(`
    SELECT
      count(*) FILTER (WHERE user_id=$1 AND created_at >= date_trunc('day', now(), 'UTC'))::int AS day,
      count(*) FILTER (WHERE user_id=$1 AND finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS active,
      count(*) FILTER (WHERE finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS "globalActive"
    FROM usage_events
    WHERE kind='chat' AND (created_at >= date_trunc('day', now(), 'UTC') OR
      (finished_at IS NULL AND created_at > now()-make_interval(secs => $2)))
  `, [userId, leaseSeconds]);
  if (usage.day >= getConfig().DAILY_MESSAGE_LIMIT) {
    throw new AppError("DAILY_QUOTA", "You reached your daily message allowance. Try again after midnight UTC.", 429);
  }
  if (usage.active > 0) throw new AppError("GENERATION_ACTIVE", "An answer is already being generated for your account.", 429);
  if (usage.globalActive >= 2) throw new AppError("GENERATION_BUSY", "The workspace server is busy. Try again shortly.", 429);

  await client.query(`
    INSERT INTO usage_events(workspace_id,user_id,conversation_id,request_id,kind,units)
    VALUES($1,$2,$3,$4,'chat',1)
  `, [workspaceId, userId, conversationId ?? null, requestId]);
}

export async function finishGeneration(requestId: string, connection: Pool | PoolClient = getPool()) {
  await connection.query("UPDATE usage_events SET finished_at=coalesce(finished_at,now()) WHERE request_id=$1 AND kind='chat'", [requestId]);
}
