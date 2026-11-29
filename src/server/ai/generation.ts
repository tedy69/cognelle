import type { LanguageModel } from "ai";
import type { ModelIdentity } from "@/lib/contracts";
import { getChatModel } from "../ai";
import { getConfig } from "../config";
import { AppError } from "../errors";
import { normalizeProviderError } from "./providers/errors";
import { getInstallationChatModel, resolveUserChatModel } from "./providers/resolver";

type ModelOptions = Parameters<typeof getChatModel>[0];

export type GenerationModel = {
  identity: ModelIdentity;
  canUseTools: boolean;
  maxOutputTokens: number;
  create(options?: ModelOptions): LanguageModel;
  normalizeError(error: unknown): AppError;
};

export async function resolveGeneration(userId: string, modelId?: string | null): Promise<GenerationModel> {
  const resolved = await resolveUserChatModel(userId, modelId);
  if (resolved) {
    const { identity, capabilities } = resolved;
    if (capabilities.streaming === false) {
      throw new AppError("STREAMING_UNSUPPORTED", "Choose a model that can stream text answers.", 422);
    }
    return {
      identity: {
        provider: identity.provider,
        id: identity.externalModelId,
        name: identity.displayName,
        modelId: identity.modelId,
        ...(identity.connectionId && { connectionId: identity.connectionId }),
      },
      canUseTools: capabilities.toolCalling === true,
      maxOutputTokens: Math.min(getConfig().CHAT_OUTPUT_TOKENS, resolved.maxOutputTokens ?? Infinity),
      create: () => resolved.model,
      normalizeError: (error) => normalizeProviderError(error, identity.provider),
    };
  }

  if ((!modelId || modelId === "installation") && getInstallationChatModel()?.provider === "test") {
    return {
      identity: { provider: "test", id: "deterministic-fixture", name: "Deterministic fixture", modelId: "installation" },
      canUseTools: true,
      maxOutputTokens: getConfig().CHAT_OUTPUT_TOKENS,
      create: getChatModel,
      normalizeError: (error) => normalizeProviderError(error),
    };
  }

  throw new AppError("PROVIDER_UNCONFIGURED", "Connect a provider and choose a chat model in AI Providers to send a message.", 409);
}

export async function validateGenerationSelection(userId: string, modelId?: string | null) {
  if (modelId) await resolveGeneration(userId, modelId);
}
