import type { LanguageModelUsage } from "ai";
import type { Pool, PoolClient } from "pg";
import type { GenerationUsage, ModelIdentity, UsageSummary } from "../lib/contracts";
import { getConfig } from "./config";
import { getPool } from "./db";
import { AppError } from "./errors";

export const leaseSeconds = 100;

export async function lockChatQuota(client: PoolClient) {
  await client.query("SELECT pg_advisory_xact_lock(761402812)");
}

export async function reserveGeneration(
  client: PoolClient, workspaceId: string, userId: string, requestId: string,
  { conversationId, model }: { conversationId?: string; model?: ModelIdentity } = {},
) {
  const duplicate = await client.query("SELECT 1 FROM usage_events WHERE kind='chat' AND request_id=$1", [requestId]);
  if (duplicate.rowCount) throw new AppError("DUPLICATE_REQUEST", "This request has already been received. Reload the conversation.", 409);

  const { rows: [usage] } = await client.query<{
    day: number; active: number; globalActive: number; providerActive: number; tokens: number; budget: number | null;
  }>(`
    SELECT
      count(*) FILTER (WHERE user_id=$1 AND created_at >= date_trunc('day', now(), 'UTC'))::int AS day,
      count(*) FILTER (WHERE user_id=$1 AND finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS active,
      count(*) FILTER (WHERE finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS "globalActive",
      count(*) FILTER (WHERE generation_model->>'provider'=$3 AND finished_at IS NULL
        AND created_at > now()-make_interval(secs => $2))::int AS "providerActive",
      coalesce(sum((token_usage->>'totalTokens')::bigint) FILTER (WHERE user_id=$1
        AND created_at >= date_trunc('day', now(), 'UTC')),0)::float8 AS tokens,
      (SELECT daily_token_budget FROM user_ai_preferences WHERE user_id=$1) AS budget
    FROM usage_events
    WHERE kind='chat' AND (created_at >= date_trunc('day', now(), 'UTC') OR
      (finished_at IS NULL AND created_at > now()-make_interval(secs => $2)))
  `, [userId, leaseSeconds, model?.provider ?? null]);
  if (usage.day >= getConfig().DAILY_MESSAGE_LIMIT) {
    throw new AppError("DAILY_QUOTA", "You reached your daily message allowance. Try again after midnight UTC.", 429);
  }
  if (usage.active > 0) throw new AppError("GENERATION_ACTIVE", "An answer is already being generated for your account.", 429);
  if (usage.budget !== null && usage.tokens >= usage.budget) {
    throw new AppError("TOKEN_BUDGET", "You reached your daily token budget. Adjust it in Intelligence or try again after midnight UTC.", 429);
  }
  if (usage.providerActive >= getConfig().AI_PROVIDER_CONCURRENCY_LIMIT) {
    throw new AppError("PROVIDER_BUSY", "This provider is handling too many requests. Try again shortly.", 429);
  }
  if (usage.globalActive >= 2) throw new AppError("GENERATION_BUSY", "The workspace server is busy. Try again shortly.", 429);

  await client.query(`
    INSERT INTO usage_events(workspace_id,user_id,conversation_id,request_id,kind,units,generation_model)
    VALUES($1,$2,$3,$4,'chat',1,$5::jsonb)
  `, [workspaceId, userId, conversationId ?? null, requestId, model ? JSON.stringify(model) : null]);
}

export function reportedTokens(usage?: LanguageModelUsage | { grounded: LanguageModelUsage; general: LanguageModelUsage }): GenerationUsage | undefined {
  if (!usage) return;
  const reports = "grounded" in usage ? [usage.grounded, usage.general] : [usage];
  const total = (read: (report: LanguageModelUsage) => number | undefined) => {
    const values = reports.map(read).filter((value): value is number => Number.isSafeInteger(value) && (value ?? -1) >= 0);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  return {
    inputTokens: total((report) => report.inputTokens),
    outputTokens: total((report) => report.outputTokens),
    cachedTokens: total((report) => report.inputTokenDetails.cacheReadTokens),
    reasoningTokens: total((report) => report.outputTokenDetails.reasoningTokens),
    totalTokens: total((report) => report.totalTokens
      ?? (report.inputTokens === undefined || report.outputTokens === undefined
        ? undefined : report.inputTokens + report.outputTokens)),
  };
}

type GenerationResult = {
  model?: ModelIdentity;
  usage?: GenerationUsage;
  messageId?: string;
  latencyMs?: number;
  status: "complete" | "stopped" | "failed";
};

export async function finishGeneration(requestId: string, result: GenerationResult, connection: Pool | PoolClient = getPool()) {
  await connection.query(`
    UPDATE usage_events SET finished_at=now(), generation_model=$2::jsonb,
      message_id=$3, token_usage=$4::jsonb, latency_ms=$5, generation_status=$6
    WHERE request_id=$1 AND kind='chat' AND finished_at IS NULL
  `, [requestId, result.model ? JSON.stringify(result.model) : null,
    result.messageId ?? null, result.usage ? JSON.stringify(result.usage) : null,
    result.latencyMs === undefined ? null : Math.round(result.latencyMs), result.status]);
}

export async function getUsageSummary(userId: string): Promise<UsageSummary> {
  const pool = getPool();
  const [today, recent] = await Promise.all([
    pool.query<UsageSummary["today"]>(`
      SELECT count(*)::int AS requests,
        sum((token_usage->>'inputTokens')::bigint)::float8 AS "inputTokens",
        sum((token_usage->>'outputTokens')::bigint)::float8 AS "outputTokens",
        sum((token_usage->>'cachedTokens')::bigint)::float8 AS "cachedTokens",
        sum((token_usage->>'reasoningTokens')::bigint)::float8 AS "reasoningTokens",
        sum((token_usage->>'totalTokens')::bigint)::float8 AS "totalTokens",
        (SELECT daily_token_budget FROM user_ai_preferences WHERE user_id=$1) AS "dailyTokenBudget"
      FROM usage_events WHERE user_id=$1 AND kind='chat' AND created_at >= date_trunc('day',now(),'UTC')
    `, [userId]),
    pool.query<Omit<UsageSummary["recent"][number], "at" | "estimatedCost"> & { at: Date }>(`
      SELECT request_id AS id, generation_model AS model, token_usage AS usage, latency_ms AS "latencyMs",
        coalesce(generation_status, CASE WHEN finished_at IS NULL AND created_at > now()-make_interval(secs => $2)
          THEN 'running' WHEN finished_at IS NULL THEN 'stopped' ELSE 'complete' END) AS status, created_at AS at
      FROM usage_events
      WHERE user_id=$1 AND kind='chat' ORDER BY created_at DESC LIMIT 30
    `, [userId, leaseSeconds]),
  ]);
  return { today: today.rows[0], recent: recent.rows.map((event) => ({
    ...event, at: event.at.toISOString(), estimatedCost: null,
  })) };
}
