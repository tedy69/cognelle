import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { providerTypes, type ProviderType } from "../../../lib/ai-providers";
import { getConfig } from "../../config";
import { getPool, transaction } from "../../db";
import { AppError, missing } from "../../errors";
import { getEmbeddingModelMetadata } from "../providers/resolver";
import { customProvider, providerBaseUrl, providerDefinition } from "../providers/registry";

type Queryable = Pool | PoolClient;

type ProfileDetails = {
  workspaceId: string;
  provider: string;
  model: string;
  dimensions: number;
  modelVersion: string;
};

export type ManagedEmbeddingProfile = ProfileDetails & {
  id: string;
  ownerId: string;
  connectionId: string | null;
  modelId: string | null;
};

type LegacyProfile = ProfileDetails & {
  id: null;
  connectionId: null;
  modelId: null;
};

export type EmbeddingProfile = ManagedEmbeddingProfile | LegacyProfile;
type InstallationProvider = ProviderType | "gemini" | "test";
type InstallationEmbedding = {
  provider: InstallationProvider;
  model: string;
  dimensions: number;
  apiKey?: string;
  baseURL?: string;
};

const profileColumns = `p.id,p.workspace_id AS "workspaceId",p.owner_id AS "ownerId",
  p.connection_id AS "connectionId",p.model_id AS "modelId",p.provider,p.external_model_id AS model,
  p.dimensions,p.model_version AS "modelVersion"`;

export function embeddingVersion(provider: string, model: string, dimensions: number, baseURL?: string) {
  if (provider === "test" && model === "hash-words-v1" && dimensions === 768) return "fixture:hash-words-v1:768:l2";
  const task = (provider === "gemini" || provider === "google") && model === "gemini-embedding-001"
    ? "retrieval-tasks"
    : "plain-text";
  const endpoint = baseURL ? `:endpoint-${createHash("sha256").update(baseURL).digest("hex")}` : "";
  return `${provider}:${model}:${dimensions}:l2:${task}${endpoint}`;
}

function installationCandidates(): InstallationEmbedding[] {
  const config = getConfig();
  if (config.RAG_PROVIDER === "test") return [{ provider: "test", model: "hash-words-v1", dimensions: 768 }];
  const candidates: InstallationEmbedding[] = [];
  const wanted = config.DEFAULT_EMBEDDING_PROVIDER === "gemini" ? "google" : config.DEFAULT_EMBEDDING_PROVIDER;
  const provider = providerTypes.find((option) => option === wanted);
  if (provider && config.DEFAULT_EMBEDDING_MODEL && providerDefinition(provider).embeddingSupported) {
    const custom = customProvider(provider);
    if (custom ? config.DEFAULT_EMBEDDING_BASE_URL : config.DEFAULT_EMBEDDING_API_KEY) {
      const apiKey = config.DEFAULT_EMBEDDING_API_KEY;
      const timeoutMs = 18000;
      try {
        const baseURL = custom ? providerBaseUrl({
          provider, apiKey, timeoutMs, baseUrl: config.DEFAULT_EMBEDDING_BASE_URL ?? null,
        }) : undefined;
        candidates.push({
          provider: provider === "google" ? "gemini" : provider, model: config.DEFAULT_EMBEDDING_MODEL,
          dimensions: config.DEFAULT_EMBEDDING_DIMENSIONS, apiKey, baseURL,
        });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
  }
  if (config.GOOGLE_GENERATIVE_AI_API_KEY) {
    candidates.push({
      provider: "gemini", model: config.RAG_EMBEDDING_MODEL, dimensions: config.RAG_EMBEDDING_DIMENSIONS,
      apiKey: config.GOOGLE_GENERATIVE_AI_API_KEY,
    });
  }
  return candidates;
}

export function installationEmbedding(profile: EmbeddingProfile) {
  return installationCandidates().find((candidate) =>
    embeddingVersion(candidate.provider, candidate.model, candidate.dimensions, candidate.baseURL) === profile.modelVersion,
  );
}

export function embeddingProfile() {
  const config = getConfig();
  const candidate = installationCandidates()[0];
  return candidate
    ? embeddingVersion(candidate.provider, candidate.model, candidate.dimensions, candidate.baseURL)
    : embeddingVersion("gemini", config.RAG_EMBEDDING_MODEL, config.RAG_EMBEDDING_DIMENSIONS);
}

function legacyDetails(version: string) {
  if (version === "fixture:hash-words-v1:768:l2") {
    return { provider: "test", model: "hash-words-v1", dimensions: 768 };
  }
  const match = /^(gemini|openai|openrouter|mistral|ollama|openai-compatible):(.+):(\d+):l2:[a-z-]+(?::endpoint-[0-9a-f]{64})?$/u.exec(version);
  return match
    ? { provider: match[1], model: match[2], dimensions: Number(match[3]) }
    : { provider: "unknown", model: "Legacy index", dimensions: 768 };
}

async function readActiveProfile(workspaceId: string, db: Queryable = getPool()): Promise<EmbeddingProfile> {
  const { rows: [saved] } = await db.query<ManagedEmbeddingProfile>(`
    SELECT ${profileColumns} FROM workspace_embedding_state s
    JOIN embedding_profiles p ON p.id=s.active_profile_id AND p.workspace_id=s.workspace_id
    WHERE s.workspace_id=$1
  `, [workspaceId]);
  if (saved) return saved;

  const { rows: [legacy] } = await db.query<{ profile: string }>(`
    SELECT profile FROM document_chunks WHERE workspace_id=$1 AND embedding IS NOT NULL LIMIT 1
  `, [workspaceId]);
  const modelVersion = legacy?.profile ?? embeddingProfile();
  return {
    ...legacyDetails(modelVersion),
    id: null, workspaceId, connectionId: null, modelId: null, modelVersion,
  };
}

export async function lockEmbeddingWorkspace(client: PoolClient, workspaceId: string) {
  const result = await client.query<{ ownerId: string }>(
    'SELECT owner_id AS "ownerId" FROM workspaces WHERE id=$1 FOR UPDATE',
    [workspaceId],
  );
  if (!result.rows[0]) throw missing("Workspace");
  return result.rows[0].ownerId;
}

export async function createManagedProfile(
  client: PoolClient, details: Omit<ManagedEmbeddingProfile, "id" | "modelVersion"> & { modelVersion?: string },
) {
  const { workspaceId, ownerId, connectionId, modelId, provider, model, dimensions } = details;
  const { rows: [created] } = await client.query<ManagedEmbeddingProfile>(`
    INSERT INTO embedding_profiles AS p (workspace_id,owner_id,connection_id,model_id,provider,external_model_id,dimensions,model_version)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${profileColumns}
  `, [workspaceId, ownerId, connectionId, modelId, provider, model, dimensions, details.modelVersion ?? embeddingVersion(provider, model, dimensions)]);
  return created;
}

export async function activateEmbeddingProfile(client: PoolClient, profile: ManagedEmbeddingProfile) {
  await client.query(`
    INSERT INTO workspace_embedding_state (workspace_id,active_profile_id) VALUES($1,$2)
    ON CONFLICT(workspace_id) DO UPDATE SET active_profile_id=excluded.active_profile_id
  `, [profile.workspaceId, profile.id]);
}

export async function managedProfile(workspaceId: string, id: string, db: Queryable = getPool()) {
  const { rows: [profile] } = await db.query<ManagedEmbeddingProfile>(
    `SELECT ${profileColumns} FROM embedding_profiles p WHERE p.workspace_id=$1 AND p.id=$2`,
    [workspaceId, id],
  );
  if (!profile) throw missing("Embedding profile");
  return profile;
}

export async function activeEmbeddingProfile(workspaceId: string) {
  const profile = await readActiveProfile(workspaceId);
  const installation = installationEmbedding(profile);
  if (profile.id || !installation || (profile.dimensions === 768 && !installation.baseURL)) return profile;
  return transaction(async (client) => {
    const ownerId = await lockEmbeddingWorkspace(client, workspaceId);
    const current = await readActiveProfile(workspaceId, client);
    const selected = installationEmbedding(current);
    if (current.id || !selected || (current.dimensions === 768 && !selected.baseURL)) return current;
    const created = await createManagedProfile(client, {
      workspaceId, ownerId, connectionId: null, modelId: null,
      provider: current.provider, model: current.model, dimensions: current.dimensions, modelVersion: current.modelVersion,
    });
    await activateEmbeddingProfile(client, created);
    return created;
  });
}

export async function verifyActiveEmbeddingProfile(client: PoolClient, expected: EmbeddingProfile) {
  const active = await readActiveProfile(expected.workspaceId, client);
  if (active.id !== expected.id || active.modelVersion !== expected.modelVersion) {
    throw new AppError("EMBEDDING_PROFILE_CHANGED", "The workspace embedding model changed during indexing. The source will be retried.", 409);
  }
}

export async function verifyConnection(profile: ManagedEmbeddingProfile) {
  if (!profile.modelId || !profile.connectionId) return;
  const metadata = await getEmbeddingModelMetadata(profile.ownerId, profile.modelId, profile.connectionId);
  if (metadata.provider !== profile.provider || metadata.externalModelId !== profile.model) {
    throw new AppError("EMBEDDING_PROFILE_MISMATCH", "This embedding model changed. Choose it again to rebuild your index.", 409);
  }
}

export function embeddingSetupError() {
  return new AppError("EMBEDDING_NOT_CONFIGURED", "Connect an embedding provider to search your knowledge base.", 503);
}

export async function profileAvailable(profile: EmbeddingProfile) {
  if (profile.id && profile.modelId) {
    try {
      await verifyConnection(profile);
      return true;
    } catch (error) {
      if (error instanceof AppError) return false;
      throw error;
    }
  }
  return Boolean(installationEmbedding(profile));
}

export async function embeddingAvailable(workspaceId: string) {
  return profileAvailable(await activeEmbeddingProfile(workspaceId));
}

export async function publicEmbeddingProfile(profile: EmbeddingProfile) {
  return {
    id: profile.id, provider: profile.provider, model: profile.model, dimensions: profile.dimensions,
    connectionId: profile.connectionId, modelId: profile.modelId,
    legacy: !profile.id, available: await profileAvailable(profile),
  };
}
