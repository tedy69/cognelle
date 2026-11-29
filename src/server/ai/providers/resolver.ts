import { z } from "zod";
import type { ModelIdentity, ProviderModel } from "@/lib/ai-providers";
import { getConfig } from "../../config";
import { AppError, missing } from "../../errors";
import { getInstallationChatModel, installationProviderConfig } from "./installation";
import { connectionConfig, getConnectionRecord, getModelRecord, getPreferences } from "./repository";
import { createEmbeddingModel, createLanguageModel } from "./registry";

export { getInstallationChatModel } from "./installation";

function unavailable() {
  return new AppError("PROVIDER_MODEL_UNAVAILABLE", "This model or its provider connection is unavailable. Select an enabled model in Intelligence.", 409);
}

function identity(model: ProviderModel): ModelIdentity {
  return {
    modelId: model.id, connectionId: model.connectionId, provider: model.provider,
    externalModelId: model.externalModelId, displayName: model.displayName,
  };
}

async function availableModel(userId: string, modelId: string, type: ProviderModel["modelType"]) {
  if (!z.uuid().safeParse(modelId).success) throw missing("Model");
  const record = await getModelRecord(userId, modelId);
  if (!record.available || !record.enabled || !record.connectionEnabled || record.modelType !== type) throw unavailable();
  return record;
}

export async function resolveUserChatModel(userId: string, modelId?: string | null) {
  const preferences = await getPreferences(userId);
  if (!modelId && !preferences.defaultChatModelId && !preferences.useInstallationDefault) {
    throw new AppError("PROVIDER_DEFAULT_REMOVED", "Your saved default model was removed. Choose a model or explicitly switch to the installation default.", 409);
  }
  const wanted = modelId ?? preferences.defaultChatModelId;
  const maxOutput = (cap: number | null) => Math.min(
    getConfig().CHAT_OUTPUT_TOKENS, preferences.maxOutputTokens ?? Number.MAX_SAFE_INTEGER,
    cap ?? Number.MAX_SAFE_INTEGER,
  );
  if (!wanted || wanted === "installation") {
    const display = getInstallationChatModel();
    const config = installationProviderConfig();
    if (!config || !display) {
      if (wanted === "installation" && display?.provider !== "test") {
        throw new AppError("INSTALLATION_MODEL_UNAVAILABLE", "The installation default is unavailable. Choose one of your connected models.", 409);
      }
      return null;
    }
    return {
      model: createLanguageModel(config, display.externalModelId, display.capabilities),
      identity: identityForInstallation(display), capabilities: display.capabilities,
      maxOutputTokens: maxOutput(display.capabilities.maxOutputTokens),
    };
  }

  const record = await availableModel(userId, wanted, "chat");
  if (record.capabilities.textGeneration === false || record.capabilities.streaming === false) {
    throw new AppError("MODEL_CAPABILITY_UNSUPPORTED", "Choose a model that supports streaming text answers.", 422);
  }
  const connection = await getConnectionRecord(userId, record.connectionId);
  if (!connection.enabled) throw unavailable();
  const config = await connectionConfig(connection);
  return {
    model: createLanguageModel(config, record.externalModelId, record.capabilities), identity: identity(record),
    capabilities: record.capabilities, maxOutputTokens: maxOutput(record.capabilities.maxOutputTokens),
  };
}

function identityForInstallation(display: NonNullable<ReturnType<typeof getInstallationChatModel>>): ModelIdentity {
  const { capabilities, ...identity } = display;
  void capabilities;
  return identity;
}

export async function getEmbeddingModelMetadata(userId: string, modelId: string, expectedConnectionId?: string) {
  const record = await availableModel(userId, modelId, "embedding");
  if (expectedConnectionId && record.connectionId !== expectedConnectionId) throw missing("Embedding model");
  return {
    modelId: record.id, connectionId: record.connectionId, provider: record.provider,
    externalModelId: record.externalModelId, displayName: record.displayName,
    dimensions: record.embeddingDimensions ?? undefined,
  };
}

export async function resolveEmbeddingModel(userId: string, modelId: string, expectedConnectionId?: string) {
  const metadata = await getEmbeddingModelMetadata(userId, modelId, expectedConnectionId);
  const connection = await getConnectionRecord(userId, metadata.connectionId);
  if (!connection.enabled) throw unavailable();
  const config = await connectionConfig(connection);
  return { ...metadata, model: createEmbeddingModel(config, metadata.externalModelId), providerOptions: undefined };
}
