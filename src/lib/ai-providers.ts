import type { IntelligenceMode } from "./contracts";

export const providerTypes = [
  "google", "openai", "anthropic", "groq", "openrouter", "deepseek", "mistral", "xai", "ollama", "openai-compatible",
] as const;
export type ProviderType = (typeof providerTypes)[number];
export type ProviderStatus = "unverified" | "connected" | "invalid" | "unreachable" | "disconnected";
export type ProviderModelType = "chat" | "embedding";

export type ModelCapabilities = {
  textGeneration: boolean | null;
  streaming: boolean | null;
  toolCalling: boolean | null;
  structuredOutput: boolean | null;
  reasoning: boolean | null;
  imageInput: boolean | null;
  fileInput: boolean | null;
  embeddings: boolean | null;
  contextWindow: number | null;
  maxOutputTokens: number | null;
};

export type ModelIdentity = {
  modelId: string;
  connectionId: string | null;
  provider: ProviderType | "test";
  externalModelId: string;
  displayName: string;
};

export type ProviderDefinition = {
  id: ProviderType;
  label: string;
  keyRequired: boolean;
  baseUrlRequired: boolean;
  embeddingSupported: boolean;
  suggestedModels: { externalModelId: string; modelType: ProviderModelType }[];
};

export type ProviderConnection = {
  id: string;
  provider: ProviderType;
  displayName: string;
  baseUrl: string | null;
  credentialMask: string | null;
  status: ProviderStatus;
  enabled: boolean;
  timeoutMs: number;
  lastValidatedAt: string | null;
  lastDiscoveredAt: string | null;
  lastError: string | null;
};

export type ProviderModel = {
  id: string;
  connectionId: string;
  provider: ProviderType;
  externalModelId: string;
  displayName: string;
  modelType: ProviderModelType;
  capabilities: ModelCapabilities;
  embeddingDimensions: number | null;
  enabled: boolean;
  favorite: boolean;
  available: boolean;
  source: "discovered" | "manual";
};

export type AiPreferences = {
  defaultChatModelId: string | null;
  useInstallationDefault: boolean;
  defaultIntelligenceMode: IntelligenceMode;
  maxOutputTokens: number | null;
  dailyTokenBudget: number | null;
};

export type InstallationModel = ModelIdentity & { capabilities: ModelCapabilities };
export type IntelligenceSettings = {
  providers: ProviderDefinition[];
  connections: ProviderConnection[];
  models: ProviderModel[];
  preferences: AiPreferences;
  installation: InstallationModel | null;
  credentialStorageConfigured: boolean;
};

export type AIModel = ProviderModel;
export type IntelligenceCatalog = IntelligenceSettings;
