import { providerTypes, type InstallationModel, type ProviderType } from "@/lib/ai-providers";
import { getConfig } from "../../config";
import { modelCapabilities, unknownCapabilities, validModelIdentifier } from "./catalog";
import { customProvider, providerDefinition, type ProviderConfig } from "./registry";
import { parseProviderEndpoint } from "./transport";

function isProviderType(value: string | undefined): value is ProviderType {
  return Boolean(value && providerTypes.some((item) => item === value));
}

export function installationProviderConfig(): (ProviderConfig & { externalModelId: string }) | null {
  const explicit = [process.env.DEFAULT_AI_PROVIDER, process.env.DEFAULT_AI_MODEL, process.env.DEFAULT_AI_API_KEY, process.env.DEFAULT_AI_BASE_URL].some(Boolean);
  if (explicit) {
    const provider = process.env.DEFAULT_AI_PROVIDER;
    const externalModelId = process.env.DEFAULT_AI_MODEL?.trim();
    const apiKey = process.env.DEFAULT_AI_API_KEY?.trim() || undefined;
    const base = process.env.DEFAULT_AI_BASE_URL?.trim();
    if (!isProviderType(provider) || !externalModelId || !validModelIdentifier(externalModelId) ||
        (providerDefinition(provider).keyRequired && !apiKey)) return null;
    if (customProvider(provider) && !base) return null;
    try {
      const baseUrl = customProvider(provider) && base ? parseProviderEndpoint(base) : null;
      return { provider, externalModelId, apiKey, baseUrl, timeoutMs: 30000 };
    } catch {
      return null;
    }
  }
  const config = getConfig();
  if (config.RAG_PROVIDER !== "gemini" || !config.GOOGLE_GENERATIVE_AI_API_KEY) return null;
  return {
    provider: "google", externalModelId: config.RAG_CHAT_MODEL, apiKey: config.GOOGLE_GENERATIVE_AI_API_KEY,
    baseUrl: null, timeoutMs: 30000,
  };
}

export function getInstallationChatModel(): InstallationModel | null {
  const installation = installationProviderConfig();
  if (installation) {
    const { provider, externalModelId } = installation;
    return {
      modelId: "installation", connectionId: null, provider, externalModelId,
      displayName: externalModelId,
      capabilities: modelCapabilities(provider, externalModelId, "chat"),
    };
  }
  const explicit = [process.env.DEFAULT_AI_PROVIDER, process.env.DEFAULT_AI_MODEL, process.env.DEFAULT_AI_API_KEY, process.env.DEFAULT_AI_BASE_URL].some(Boolean);
  if (!explicit && getConfig().RAG_PROVIDER === "test") {
    return {
      modelId: "installation", connectionId: null, provider: "test", externalModelId: "deterministic-fixture",
      displayName: "Deterministic fixture",
      capabilities: { ...unknownCapabilities, textGeneration: true, streaming: true, toolCalling: true, embeddings: false },
    };
  }
  return null;
}
