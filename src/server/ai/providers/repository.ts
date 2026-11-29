import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  AiPreferences, IntelligenceSettings, ModelCapabilities, ProviderConnection, ProviderModel, ProviderModelType, ProviderType,
} from "@/lib/ai-providers";
import { getPool, transaction } from "../../db";
import { AppError, missing } from "../../errors";
import { discoverProviderModels, modelCapabilities, unknownCapabilities, validModelIdentifier, type DiscoveredModel } from "./catalog";
import { credentialStorageConfigured, encryptCredential, rewrapCredential, type CredentialContext, type EncryptedCredential } from "./credentials";
import { normalizeProviderError } from "./errors";
import { customProvider, providerDefinition, providerDefinitions, type ProviderConfig } from "./registry";
import { getInstallationChatModel } from "./installation";
import { parseProviderEndpoint, resolveProviderAddresses } from "./transport";

type ProviderConnectionRow = Omit<ProviderConnection, "credentialMask" | "lastValidatedAt" | "lastDiscoveredAt"> & {
  credentialLastFour: string | null;
  lastValidatedAt: Date | null;
  lastDiscoveredAt: Date | null;
};
export type ConnectionRecord = ProviderConnectionRow & {
  userId: string;
  encryptedApiKey: Buffer | null;
  encryptionNonce: Buffer | null;
  authenticationTag: Buffer | null;
  encryptionKeyVersion: number | null;
  updatedAt: string;
};
type ModelRecord = Omit<ProviderModel, "capabilities"> & { capabilities: Partial<ModelCapabilities>; connectionEnabled: boolean };
type Database = ReturnType<typeof getPool> | PoolClient;
type ConnectionInput = { displayName: string; baseUrl?: string | null; apiKey?: string | null; timeoutMs?: number };
type ModelInput = {
  externalModelId: string;
  modelType: ProviderModelType;
  displayName?: string;
  capabilities?: Partial<ModelCapabilities>;
  embeddingDimensions?: number | null;
};
type ModelChanges = Partial<Pick<ModelInput, "displayName" | "capabilities" | "embeddingDimensions">> & { enabled?: boolean; favorite?: boolean };
type PreferenceChanges = Partial<Omit<AiPreferences, "useInstallationDefault">>;

const publicConnectionColumns = `id, provider_type AS provider, display_name AS "displayName", base_url AS "baseUrl",
  credential_last_four AS "credentialLastFour", status, enabled, timeout_ms AS "timeoutMs", last_error AS "lastError",
  last_validated_at AS "lastValidatedAt", last_discovered_at AS "lastDiscoveredAt"`;
const privateConnectionColumns = `${publicConnectionColumns}, user_id AS "userId", updated_at::text AS "updatedAt",
  encrypted_api_key AS "encryptedApiKey", encryption_nonce AS "encryptionNonce", authentication_tag AS "authenticationTag",
  encryption_key_version AS "encryptionKeyVersion"`;
const publicModelColumns = `m.id,m.provider_connection_id AS "connectionId",c.provider_type AS provider,
  m.external_model_id AS "externalModelId",coalesce(m.display_name_override,m.display_name) AS "displayName",
  m.model_type AS "modelType",m.capabilities || m.capability_overrides AS capabilities,
  m.embedding_dimensions AS "embeddingDimensions",m.enabled,m.favorite,m.available,m.source,c.enabled AS "connectionEnabled"`;
const modelQuery = `SELECT ${publicModelColumns} FROM ai_models m
  JOIN ai_provider_connections c ON c.user_id=m.user_id AND c.id=m.provider_connection_id`;
const preferenceColumns = `default_chat_model_id AS "defaultChatModelId",use_installation_default AS "useInstallationDefault",
  default_intelligence_mode AS "defaultIntelligenceMode",max_output_tokens AS "maxOutputTokens", daily_token_budget AS "dailyTokenBudget"`;

export function publicConnection(row: ProviderConnectionRow): ProviderConnection {
  return {
    id: row.id, provider: row.provider, displayName: row.displayName, baseUrl: row.baseUrl,
    status: row.status, enabled: row.enabled, timeoutMs: row.timeoutMs, lastError: row.lastError,
    credentialMask: row.credentialLastFour === null ? null : `••••••••${row.credentialLastFour}`,
    lastValidatedAt: row.lastValidatedAt?.toISOString() ?? null,
    lastDiscoveredAt: row.lastDiscoveredAt?.toISOString() ?? null,
  };
}

function publicModel(row: ModelRecord): ProviderModel {
  const { connectionEnabled, ...model } = row;
  void connectionEnabled;
  return { ...model, capabilities: { ...unknownCapabilities, ...model.capabilities } };
}

async function listConnections(userId: string) {
  const { rows } = await getPool().query<ProviderConnectionRow>(`
    SELECT ${publicConnectionColumns} FROM ai_provider_connections WHERE user_id=$1 ORDER BY created_at,id
  `, [userId]);
  return rows.map(publicConnection);
}

export async function listModels(userId: string, connectionId?: string) {
  const { rows } = await getPool().query<ModelRecord>(`${modelQuery}
    WHERE m.user_id=$1 AND ($2::uuid IS NULL OR m.provider_connection_id=$2)
    ORDER BY m.favorite DESC, lower(coalesce(m.display_name_override,m.display_name)),m.id
  `, [userId, connectionId ?? null]);
  return rows.map(publicModel);
}

export async function getPreferences(userId: string, db: Database = getPool()): Promise<AiPreferences> {
  const { rows: [row] } = await db.query<AiPreferences>(`
    SELECT ${preferenceColumns} FROM user_ai_preferences WHERE user_id=$1
  `, [userId]);
  return row ?? { defaultChatModelId: null, useInstallationDefault: true, defaultIntelligenceMode: "auto", maxOutputTokens: null, dailyTokenBudget: null };
}

export async function getIntelligenceSettings(userId: string): Promise<IntelligenceSettings> {
  const [connections, models, preferences] = await Promise.all([listConnections(userId), listModels(userId), getPreferences(userId)]);
  return {
    connections, models, preferences, providers: providerDefinitions,
    installation: getInstallationChatModel(), credentialStorageConfigured: credentialStorageConfigured(),
  };
}

export async function getConnectionRecord(userId: string, id: string, db: Database = getPool(), lock = false) {
  const { rows: [row] } = await db.query<ConnectionRecord>(`
    SELECT ${privateConnectionColumns} FROM ai_provider_connections WHERE user_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}
  `, [userId, id]);
  if (!row) throw missing("Provider connection");
  return row;
}

async function getDefinedBaseUrl(provider: ProviderType, input?: string | null) {
  if (!customProvider(provider)) {
    if (input) throw new AppError("PROVIDER_ENDPOINT_INVALID", "Use an OpenAI-compatible connection to configure a custom URL.", 422);
    return null;
  }
  if (!input) throw new AppError("PROVIDER_ENDPOINT_REQUIRED", "Enter this provider’s API base URL.", 422);
  const baseUrl = parseProviderEndpoint(input);
  await resolveProviderAddresses(baseUrl, AbortSignal.timeout(5000));
  return baseUrl;
}

function credentialContext(userId: string, connectionId: string, provider: ProviderType): CredentialContext {
  return { userId, connectionId, provider };
}

export async function createConnection(userId: string, provider: ProviderType, input: ConnectionInput, discoverySignal?: AbortSignal) {
  if (providerDefinition(provider).keyRequired && !input.apiKey) {
    throw new AppError("PROVIDER_CREDENTIAL_REQUIRED", "Enter an API key for this provider.", 422);
  }
  const baseUrl = await getDefinedBaseUrl(provider, input.baseUrl);
  const id = randomUUID();
  const timeoutMs = input.timeoutMs ?? 30000;
  const credential = input.apiKey ? encryptCredential(input.apiKey, credentialContext(userId, id, provider)) : null;
  const discovered = discoverySignal
    ? await discoverProviderModels({ provider, baseUrl, apiKey: input.apiKey ?? undefined, timeoutMs }, { signal: discoverySignal })
      .catch((error) => { throw normalizeProviderError(error, provider); })
    : undefined;
  discoverySignal?.throwIfAborted();
  return transaction(async (client) => {
    await client.query('SELECT id FROM "user" WHERE id=$1 FOR UPDATE', [userId]);
    const count = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM ai_provider_connections WHERE user_id=$1", [userId]);
    if (count.rows[0].count >= 32) throw new AppError("PROVIDER_LIMIT", "Remove a provider connection before adding another.", 409);
    const { rows: [row] } = await client.query<ProviderConnectionRow>(`
      INSERT INTO ai_provider_connections(id,user_id,provider_type,display_name,base_url,encrypted_api_key,
        encryption_nonce,authentication_tag,encryption_key_version,credential_last_four,timeout_ms)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${publicConnectionColumns}
    `, [id, userId, provider, input.displayName, baseUrl, credential?.encryptedApiKey, credential?.encryptionNonce,
      credential?.authenticationTag, credential?.encryptionKeyVersion, credential?.credentialLastFour, timeoutMs]);
    return discovered
      ? writeDiscoveredModels(client, userId, id, discovered.models, false)
      : publicConnection(row);
  });
}

function encryptedFields(record: ConnectionRecord): EncryptedCredential | null {
  const { encryptedApiKey, encryptionNonce, authenticationTag, encryptionKeyVersion, credentialLastFour } = record;
  if (encryptedApiKey === null) return null;
  if (!encryptionNonce || !authenticationTag || !encryptionKeyVersion || credentialLastFour === null) {
    throw new AppError("CREDENTIAL_DECRYPTION_FAILED", "Cognelle could not unlock this credential. Enter the provider key again.", 503);
  }
  return { encryptedApiKey, encryptionNonce, authenticationTag, encryptionKeyVersion, credentialLastFour };
}

export async function connectionConfig(record: ConnectionRecord): Promise<ProviderConfig> {
  const saved = encryptedFields(record);
  let apiKey: string | undefined;
  if (saved) {
    const decrypted = rewrapCredential(saved, credentialContext(record.userId, record.id, record.provider));
    apiKey = decrypted.key;
    if (decrypted.replacement) {
      const next = decrypted.replacement;
      const { rowCount } = await getPool().query(`
        UPDATE ai_provider_connections SET encrypted_api_key=$4,encryption_nonce=$5,
          authentication_tag=$6,encryption_key_version=$7
        WHERE user_id=$1 AND id=$2 AND encryption_nonce=$3
      `, [record.userId, record.id, saved.encryptionNonce, next.encryptedApiKey, next.encryptionNonce,
        next.authenticationTag, next.encryptionKeyVersion]);
      if (!rowCount) throw new AppError("PROVIDER_CONNECTION_CHANGED", "This provider connection changed. Try the request again.", 409);
    }
  }
  return { provider: record.provider, baseUrl: record.baseUrl, apiKey, timeoutMs: record.timeoutMs };
}

export async function updateConnection(userId: string, id: string, changes: Partial<ConnectionInput> & { enabled?: boolean }) {
  const saved = await getConnectionRecord(userId, id);
  const nextUrl = changes.baseUrl !== undefined ? await getDefinedBaseUrl(saved.provider, changes.baseUrl) : undefined;
  return transaction(async (client) => {
    const previous = await getConnectionRecord(userId, id, client, true);
    const baseChanged = nextUrl !== undefined && nextUrl !== previous.baseUrl;
    if (baseChanged) {
      throw new AppError("PROVIDER_ENDPOINT_IMMUTABLE", "Add a new connection for a different API base URL.", 422);
    }
    const credential = changes.apiKey === undefined ? encryptedFields(previous)
      : changes.apiKey ? encryptCredential(changes.apiKey, credentialContext(userId, id, previous.provider)) : null;
    const disconnected = providerDefinition(previous.provider).keyRequired && !credential;
    const enabled = disconnected ? false : changes.enabled ?? previous.enabled;
    const reset = changes.apiKey !== undefined || enabled !== previous.enabled;
    const status = !enabled ? "disconnected" : reset ? "unverified" : previous.status;
    const { rows: [row] } = await client.query<ProviderConnectionRow>(`
      UPDATE ai_provider_connections SET display_name=$3,base_url=$4,encrypted_api_key=$5,encryption_nonce=$6,
        authentication_tag=$7,encryption_key_version=$8,credential_last_four=$9,enabled=$10,status=$11,
        timeout_ms=$12,last_validated_at=CASE WHEN $13 THEN NULL ELSE last_validated_at END,
        last_discovered_at=CASE WHEN $13 THEN NULL ELSE last_discovered_at END,
        last_error=CASE WHEN $13 THEN NULL ELSE last_error END,updated_at=now()
      WHERE user_id=$1 AND id=$2 RETURNING ${publicConnectionColumns}
    `, [userId, id, changes.displayName ?? previous.displayName, nextUrl ?? previous.baseUrl, credential?.encryptedApiKey,
      credential?.encryptionNonce, credential?.authenticationTag, credential?.encryptionKeyVersion, credential?.credentialLastFour,
      enabled, status, changes.timeoutMs ?? previous.timeoutMs, reset]);
    return publicConnection(row);
  });
}

export async function deleteConnection(userId: string, id: string) {
  const deleted = await getPool().query("DELETE FROM ai_provider_connections WHERE user_id=$1 AND id=$2", [userId, id]);
  if (!deleted.rowCount) throw missing("Provider connection");
}

export async function markConnectionResult(record: ConnectionRecord, error?: AppError) {
  const status = !error ? "connected"
    : [401, 403].includes(error.status) ? "invalid"
      : error.status >= 500 ? "unreachable" : record.status;
  const { rows: [row] } = await getPool().query<ProviderConnectionRow>(`
    UPDATE ai_provider_connections SET status=$4,last_validated_at=now(),last_error=$5
    WHERE user_id=$1 AND id=$2 AND updated_at=$3 RETURNING ${publicConnectionColumns}
  `, [record.userId, record.id, record.updatedAt, status, error?.message ?? null]);
  if (!row) throw new AppError("PROVIDER_CONNECTION_CHANGED", "This provider connection changed. Try again.", 409);
  return publicConnection(row);
}

export async function saveDiscoveredModels(record: ConnectionRecord, models: DiscoveredModel[], complete: boolean) {
  return transaction(async (client) => {
    const current = await getConnectionRecord(record.userId, record.id, client, true);
    if (current.updatedAt !== record.updatedAt) {
      throw new AppError("PROVIDER_CONNECTION_CHANGED", "This provider connection changed. Refresh its models again.", 409);
    }
    return writeDiscoveredModels(client, record.userId, record.id, models, complete);
  });
}

async function writeDiscoveredModels(client: PoolClient, userId: string, connectionId: string, models: DiscoveredModel[], complete: boolean) {
  if (complete) {
    await client.query("UPDATE ai_models SET available=false WHERE user_id=$1 AND provider_connection_id=$2 AND source='discovered'", [userId, connectionId]);
  }
  if (models.length) {
    await client.query(`
        INSERT INTO ai_models(user_id,provider_connection_id,external_model_id,display_name,model_type,capabilities,
          embedding_dimensions,available,source,discovered_at)
        SELECT $1,$2,t."externalModelId",t."displayName",t."modelType",t.capabilities,t."embeddingDimensions",t.available,'discovered',now()
        FROM jsonb_to_recordset($3::jsonb) AS t("externalModelId" text,"displayName" text,"modelType" text,
          capabilities jsonb,"embeddingDimensions" integer,available boolean)
        ON CONFLICT (provider_connection_id,external_model_id,model_type) DO UPDATE
        SET display_name=excluded.display_name,capabilities=excluded.capabilities,
          embedding_dimensions=coalesce(ai_models.embedding_dimensions,excluded.embedding_dimensions),
          available=excluded.available,discovered_at=now(),updated_at=now()
        WHERE ai_models.source='discovered'
    `, [userId, connectionId, JSON.stringify(models)]);
  }
  const { rows: [row] } = await client.query<ProviderConnectionRow>(`
    UPDATE ai_provider_connections SET status='connected',last_discovered_at=now(),last_validated_at=now(),last_error=NULL
    WHERE user_id=$1 AND id=$2 RETURNING ${publicConnectionColumns}
  `, [userId, connectionId]);
  return publicConnection(row);
}

export async function getModelRecord(userId: string, modelId: string, db: Database = getPool()) {
  const { rows: [row] } = await db.query<ModelRecord>(`${modelQuery} WHERE m.user_id=$1 AND m.id=$2`, [userId, modelId]);
  if (!row) throw missing("Model");
  return { ...publicModel(row), connectionEnabled: row.connectionEnabled };
}

function enforceModelType(modelType: ProviderModelType, capabilities?: Partial<ModelCapabilities>, dimensions?: number | null) {
  if (modelType === "chat" && (capabilities?.embeddings === true || (dimensions !== undefined && dimensions !== null))) {
    throw new AppError("MODEL_CAPABILITY_INVALID", "Register an embedding model to configure dimensions.", 422);
  }
  if (modelType === "embedding" && (capabilities?.textGeneration === true || capabilities?.toolCalling === true || capabilities?.embeddings === false)) {
    throw new AppError("MODEL_CAPABILITY_INVALID", "Register a chat model to configure generation or tools.", 422);
  }
}

export async function registerModel(userId: string, connectionId: string, input: ModelInput) {
  if (!validModelIdentifier(input.externalModelId)) {
    throw new AppError("MODEL_ID_INVALID", "Enter the provider’s model identifier.", 422);
  }
  enforceModelType(input.modelType, input.capabilities, input.embeddingDimensions);
  return transaction(async (client) => {
    const connection = await getConnectionRecord(userId, connectionId, client, true);
    if (input.modelType === "embedding" && !providerDefinition(connection.provider).embeddingSupported) {
      throw new AppError("EMBEDDING_UNSUPPORTED", "This provider does not offer an embedding adapter.", 422);
    }
    const count = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM ai_models WHERE user_id=$1 AND provider_connection_id=$2 AND source='manual'", [userId, connectionId]);
    if (count.rows[0].count >= 100) throw new AppError("MODEL_LIMIT", "Remove a registered model before adding another.", 409);
    const capabilities = modelCapabilities(connection.provider, input.externalModelId, input.modelType);
    const { rows: [row] } = await client.query<{ id: string }>(`
      INSERT INTO ai_models(user_id,provider_connection_id,external_model_id,display_name,model_type,capabilities,
        capability_overrides,embedding_dimensions,source) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,'manual')
      ON CONFLICT (provider_connection_id,external_model_id,model_type) DO UPDATE SET
        display_name_override=excluded.display_name,capability_overrides=ai_models.capability_overrides || excluded.capability_overrides,
        embedding_dimensions=coalesce(excluded.embedding_dimensions,ai_models.embedding_dimensions),
        source='manual',available=true,updated_at=now()
      RETURNING id
    `, [userId, connectionId, input.externalModelId, input.displayName ?? input.externalModelId, input.modelType,
      JSON.stringify(capabilities), JSON.stringify(input.capabilities ?? {}), input.embeddingDimensions ?? null]);
    return publicModel(await getModelRecord(userId, row.id, client));
  });
}

export async function updateModel(userId: string, modelId: string, changes: ModelChanges) {
  return transaction(async (client) => {
    const previous = await getModelRecord(userId, modelId, client);
    enforceModelType(previous.modelType, changes.capabilities, changes.embeddingDimensions);
    const changed = await client.query(`
      UPDATE ai_models SET display_name_override=coalesce($3,display_name_override),enabled=coalesce($4,enabled),
        favorite=coalesce($5,favorite),capability_overrides=capability_overrides || $6::jsonb,
        embedding_dimensions=CASE WHEN $7 THEN $8 ELSE embedding_dimensions END,updated_at=now()
      WHERE user_id=$1 AND id=$2
    `, [userId, modelId, changes.displayName, changes.enabled, changes.favorite, JSON.stringify(changes.capabilities ?? {}),
      changes.embeddingDimensions !== undefined, changes.embeddingDimensions ?? null]);
    if (!changed.rowCount) throw missing("Model");
    return publicModel(await getModelRecord(userId, modelId, client));
  });
}

export async function deleteModel(userId: string, modelId: string) {
  const removed = await getPool().query("DELETE FROM ai_models WHERE user_id=$1 AND id=$2", [userId, modelId]);
  if (!removed.rowCount) throw missing("Model");
}

export async function updatePreferences(userId: string, changes: PreferenceChanges) {
  return transaction(async (client) => {
    if (changes.defaultChatModelId) {
      const model = await getModelRecord(userId, changes.defaultChatModelId, client);
      if (!model.enabled || !model.available || !model.connectionEnabled || model.modelType !== "chat" || model.capabilities.textGeneration === false) {
        throw new AppError("PROVIDER_MODEL_UNAVAILABLE", "Choose an enabled and available chat model.", 422);
      }
    }
    const { rows: [row] } = await client.query<AiPreferences>(`
      INSERT INTO user_ai_preferences(user_id,default_chat_model_id,use_installation_default,default_intelligence_mode,
        max_output_tokens,daily_token_budget)
      VALUES($1,$2,$2::uuid IS NULL,coalesce($3,'auto'),$4,$5)
      ON CONFLICT(user_id) DO UPDATE SET
        default_chat_model_id=CASE WHEN $6 THEN excluded.default_chat_model_id ELSE user_ai_preferences.default_chat_model_id END,
        use_installation_default=CASE WHEN $6 THEN excluded.use_installation_default ELSE user_ai_preferences.use_installation_default END,
        default_intelligence_mode=coalesce($3,user_ai_preferences.default_intelligence_mode),
        max_output_tokens=CASE WHEN $7 THEN excluded.max_output_tokens ELSE user_ai_preferences.max_output_tokens END,
        daily_token_budget=CASE WHEN $8 THEN excluded.daily_token_budget ELSE user_ai_preferences.daily_token_budget END,updated_at=now()
      RETURNING ${preferenceColumns}
    `, [userId, changes.defaultChatModelId ?? null, changes.defaultIntelligenceMode, changes.maxOutputTokens ?? null,
      changes.dailyTokenBudget ?? null, changes.defaultChatModelId !== undefined, changes.maxOutputTokens !== undefined,
      changes.dailyTokenBudget !== undefined]);
    return row;
  });
}
