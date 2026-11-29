import { createHash, randomUUID } from "node:crypto";
import { embedMany, type EmbeddingModel } from "ai";
import type { ProviderType } from "../../../lib/ai-providers";
import { getConfig } from "../../config";
import { transaction } from "../../db";
import { AppError } from "../../errors";
import { normalizeProviderError } from "../providers/errors";
import { resolveEmbeddingModel } from "../providers/resolver";
import { createEmbeddingModel } from "../providers/registry";
import { embeddingSetupError, installationEmbedding, verifyConnection, type EmbeddingProfile } from "./profiles";

type ProviderOptions = Parameters<typeof embedMany>[0]["providerOptions"];
type EmbeddingKind = "query" | "document";

const queryCache = new Map<string, { vector: number[]; expires: number }>();

export function normalizeEmbedding(values: number[], dimensions: number) {
  if (values.length !== dimensions || values.some((value) => !Number.isFinite(value))) {
    throw new AppError("INVALID_EMBEDDING", "The provider returned a vector with incompatible dimensions.", 503);
  }
  const norm = Math.hypot(...values);
  if (!norm || !Number.isFinite(norm)) {
    throw new AppError("INVALID_EMBEDDING", "The provider returned a vector that could not be normalized.", 503);
  }
  return values.map((value) => value / norm);
}

export function deterministicEmbedding(input: string, dimensions = 768, salt = "") {
  const vector = Array<number>(dimensions).fill(0);
  const terms = input.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ["empty"];
  for (const term of terms) {
    const bytes = createHash("sha256").update(salt).update(term).digest();
    const position = bytes.readUInt32LE() % dimensions;
    vector[position] += bytes[4] % 2 ? 1 : -1;
  }
  if (!vector.some(Boolean)) vector[0] = 1;
  return normalizeEmbedding(vector, dimensions);
}

async function reserveEmbeddings(workspaceId: string, units: number) {
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(761402811)");
    const { rows: [usage] } = await client.query<{ units: number }>(`
      SELECT coalesce(sum(units),0)::int AS units FROM usage_events
      WHERE kind='embedding' AND created_at >= date_trunc('day', now(), 'UTC')
    `);
    if (usage.units + units > getConfig().DAILY_EMBEDDING_LIMIT) {
      throw new AppError("EMBEDDING_LIMIT", "The workspace server reached its daily embedding allowance. Try again after midnight UTC.", 429);
    }
    await client.query(`
      INSERT INTO usage_events(workspace_id,request_id,kind,units,finished_at)
      VALUES ($1,$2,'embedding',$3,now())
    `, [workspaceId, randomUUID(), units]);
  });
}

type Embedder = { model: EmbeddingModel; providerOptions?: ProviderOptions; provider?: ProviderType };

async function resolveEmbedder(profile: EmbeddingProfile): Promise<Embedder | null> {
  const test = getConfig().RAG_PROVIDER === "test";
  if (profile.id && profile.modelId && profile.connectionId) {
    if (test) {
      await verifyConnection(profile);
      return null;
    }
    const model = await resolveEmbeddingModel(profile.ownerId, profile.modelId, profile.connectionId);
    if (model.provider !== profile.provider || model.externalModelId !== profile.model) {
      throw new AppError("EMBEDDING_PROFILE_MISMATCH", "The configured model changed. Rebuild the embedding profile to continue.", 409);
    }
    return model;
  }
  const installation = installationEmbedding(profile);
  if (!installation) throw embeddingSetupError();
  if (test) return null;
  const { provider, model, apiKey, baseURL } = installation;
  if (provider === "test") throw embeddingSetupError();
  const kind = provider === "gemini" ? "google" : provider;
  return { model: createEmbeddingModel({ provider: kind, apiKey, baseUrl: baseURL ?? null, timeoutMs: 18000 }, model), provider: kind };
}

function providerOptions(profile: EmbeddingProfile, kind: EmbeddingKind, options?: ProviderOptions): ProviderOptions {
  if (profile.provider === "gemini" || profile.provider === "google") {
    const taskType = profile.model === "gemini-embedding-001"
      ? kind === "document" ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY"
      : undefined;
    return { ...options, google: {
      ...options?.google, outputDimensionality: profile.dimensions, ...(taskType && { taskType }),
    } };
  }
  if (profile.provider === "openai" && /^text-embedding-3-/u.test(profile.model)) {
    return { ...options, openai: { ...options?.openai, dimensions: profile.dimensions } };
  }
  return options;
}

export async function embedProfileDocuments(profile: EmbeddingProfile, values: string[], signal?: AbortSignal) {
  return embed(profile, values, "document", signal);
}

async function embed(profile: EmbeddingProfile, values: string[], kind: EmbeddingKind, signal?: AbortSignal) {
  if (!values.length) return [];
  signal?.throwIfAborted();
  const provider = await resolveEmbedder(profile);
  await reserveEmbeddings(profile.workspaceId, values.length);
  if (!provider) {
    return values.map((text) => deterministicEmbedding(text, profile.dimensions, profile.id ?? ""));
  }
  const timeout = AbortSignal.timeout(18000);
  try {
    const result = await embedMany({
      model: provider.model, values, maxRetries: 2,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      providerOptions: providerOptions(profile, kind, provider.providerOptions),
    });
    if (result.embeddings.length !== values.length) {
      throw new AppError("INVALID_EMBEDDING", "The provider returned an incomplete embedding batch.", 503);
    }
    return result.embeddings.map((vector) => normalizeEmbedding(vector, profile.dimensions));
  } catch (error) {
    signal?.throwIfAborted();
    throw normalizeProviderError(error, provider.provider);
  }
}

export async function embedProfileQuery(profile: EmbeddingProfile, query: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const cacheable = getConfig().RAG_PROVIDER !== "test";
  const key = createHash("sha256").update(JSON.stringify([profile.workspaceId, profile.id, profile.modelVersion, query])).digest("hex");
  const cached = cacheable ? queryCache.get(key) : undefined;
  if (cached && cached.expires > Date.now()) {
    if (profile.id && profile.modelId) await verifyConnection(profile);
    return cached.vector;
  }
  const [embedding] = await embed(profile, [query], "query", signal);
  if (cacheable) {
    if (queryCache.size >= 256) {
      const oldest = queryCache.keys().next().value;
      if (oldest !== undefined) queryCache.delete(oldest);
    }
    queryCache.set(key, { vector: embedding, expires: Date.now() + 600_000 });
  }
  return embedding;
}
