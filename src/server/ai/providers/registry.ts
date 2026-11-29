import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createXai } from "@ai-sdk/xai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { EmbeddingModel, LanguageModel } from "ai";
import { providerTypes, type ModelCapabilities, type ProviderDefinition, type ProviderModelType, type ProviderType } from "@/lib/ai-providers";
import { AppError } from "../../errors";
import { parseProviderEndpoint, providerFetch } from "./transport";

export type ProviderConfig = {
  provider: ProviderType;
  apiKey?: string;
  baseUrl: string | null;
  timeoutMs: number;
};

const hosted = {
  google: { label: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta", embedding: true },
  openai: { label: "OpenAI", base: "https://api.openai.com/v1", embedding: true },
  anthropic: { label: "Anthropic", base: "https://api.anthropic.com/v1", embedding: false },
  groq: { label: "Groq", base: "https://api.groq.com/openai/v1", embedding: false },
  openrouter: { label: "OpenRouter", base: "https://openrouter.ai/api/v1", embedding: true },
  deepseek: { label: "DeepSeek", base: "https://api.deepseek.com/v1", embedding: false },
  mistral: { label: "Mistral", base: "https://api.mistral.ai/v1", embedding: true },
  xai: { label: "xAI", base: "https://api.x.ai/v1", embedding: false },
};

const suggestedModels: Record<ProviderType, Partial<Record<ProviderModelType, string>>> = {
  google: { chat: "gemini-3.1-flash-lite", embedding: "gemini-embedding-001" },
  openai: { chat: "gpt-4.1-mini", embedding: "text-embedding-3-small" },
  anthropic: { chat: "claude-haiku-4-5" },
  groq: { chat: "llama-3.3-70b-versatile" },
  openrouter: { chat: "openai/gpt-4.1-mini", embedding: "openai/text-embedding-3-small" },
  deepseek: { chat: "deepseek-chat" },
  mistral: { chat: "mistral-small-latest", embedding: "mistral-embed" },
  xai: { chat: "grok-4.20-0309-non-reasoning" },
  ollama: { chat: "gemma3", embedding: "embeddinggemma" },
  "openai-compatible": {},
};

export function customProvider(provider: ProviderType): provider is "ollama" | "openai-compatible" {
  return provider === "ollama" || provider === "openai-compatible";
}

export function providerDefinition(provider: ProviderType): ProviderDefinition {
  const custom = customProvider(provider);
  return {
    id: provider,
    label: custom ? provider === "ollama" ? "Ollama" : "OpenAI-compatible" : hosted[provider].label,
    keyRequired: !custom,
    baseUrlRequired: custom,
    embeddingSupported: custom || hosted[provider].embedding,
    suggestedModels: (["chat", "embedding"] as const).flatMap((modelType) => {
      const externalModelId = suggestedModels[provider][modelType];
      return externalModelId ? [{ externalModelId, modelType }] : [];
    }),
  };
}

export const providerDefinitions = providerTypes.map(providerDefinition);

export function providerBaseUrl(config: ProviderConfig) {
  if (!customProvider(config.provider)) return hosted[config.provider].base;
  if (!config.baseUrl) throw new AppError("PROVIDER_ENDPOINT_REQUIRED", "Enter this provider’s API base URL.", 422);
  const base = parseProviderEndpoint(config.baseUrl);
  return config.provider === "ollama" && !/\/v1$/u.test(base) ? `${base}/v1` : base;
}

export function providerClient(config: ProviderConfig, testFetch?: typeof fetch) {
  if (!customProvider(config.provider) && !config.apiKey) {
    throw new AppError("PROVIDER_CREDENTIAL_REQUIRED", "Enter an API key for this provider in Intelligence.", 422);
  }
  const baseURL = providerBaseUrl(config);
  return { apiKey: config.apiKey, baseURL, fetch: providerFetch(baseURL, config.timeoutMs, customProvider(config.provider), testFetch) };
}

export function createLanguageModel(
  config: ProviderConfig, modelId: string, capabilities?: Partial<ModelCapabilities>, testFetch?: typeof fetch,
): LanguageModel {
  const client = providerClient(config, testFetch);
  switch (config.provider) {
    case "google": return createGoogleGenerativeAI(client)(modelId);
    case "openai": return createOpenAI(client).chat(modelId);
    case "anthropic": return createAnthropic(client)(modelId);
    case "groq": return createGroq(client)(modelId);
    case "openrouter": return createOpenRouter(client).chat(modelId, { provider: { allow_fallbacks: false } });
    case "deepseek": return createDeepSeek(client)(modelId);
    case "mistral": return createMistral(client)(modelId);
    case "xai": return createXai(client)(modelId);
    case "ollama":
    case "openai-compatible":
      return createOpenAICompatible({
        ...client, name: config.provider, includeUsage: true,
        supportsStructuredOutputs: capabilities?.structuredOutput === true,
      }).chatModel(modelId);
  }
}

export function createEmbeddingModel(config: ProviderConfig, modelId: string, testFetch?: typeof fetch): EmbeddingModel {
  const client = providerClient(config, testFetch);
  switch (config.provider) {
    case "google": return createGoogleGenerativeAI(client).embedding(modelId);
    case "openai": return createOpenAI(client).embedding(modelId);
    case "openrouter": return createOpenRouter(client).embedding(modelId);
    case "mistral": return createMistral(client).embedding(modelId);
    case "ollama":
    case "openai-compatible":
      return createOpenAICompatible({ ...client, name: config.provider }).embeddingModel(modelId);
    default:
      throw new AppError("EMBEDDING_UNSUPPORTED", "This provider does not offer an embedding adapter. Choose a different provider.", 422);
  }
}
