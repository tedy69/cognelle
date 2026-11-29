import type { ModelCapabilities, ProviderConnection, ProviderModel, ProviderStatus, ProviderType } from "@/lib/ai-providers";

export const providerLabels: Record<ProviderType | "test", string> = {
  google: "Google Gemini",
  openai: "OpenAI",
  anthropic: "Anthropic",
  groq: "Groq",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  xai: "xAI",
  ollama: "Ollama",
  "openai-compatible": "OpenAI-compatible",
  test: "Deterministic test provider",
};

export const keyLinks: Partial<Record<ProviderType, string>> = {
  google: "https://aistudio.google.com/app/apikey",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com/settings/keys",
  groq: "https://console.groq.com/keys",
  openrouter: "https://openrouter.ai/settings/keys",
  deepseek: "https://platform.deepseek.com/api_keys",
  mistral: "https://console.mistral.ai/api-keys",
  xai: "https://console.x.ai/",
};

export const providerStatuses: Record<ProviderStatus, string> = {
  unverified: "Not tested",
  connected: "Connected",
  invalid: "Invalid credentials",
  unreachable: "Connection failed",
  disconnected: "Disconnected",
};

export const capabilityOptions = [
  { id: "toolCalling", label: "Tools" },
  { id: "reasoning", label: "Reasoning" },
  { id: "imageInput", label: "Vision" },
  { id: "structuredOutput", label: "Structured output" },
  { id: "fileInput", label: "File input" },
  { id: "streaming", label: "Streaming" },
] as const satisfies readonly { id: keyof ModelCapabilities; label: string }[];

export function modelCapabilities(capabilities: ModelCapabilities) {
  return capabilityOptions.filter(({ id }) => capabilities[id] === true).map(({ label }) => label);
}

export function unavailableModelReason(model: ProviderModel, connections: readonly ProviderConnection[]) {
  const connection = connections.find(({ id }) => id === model.connectionId);
  if (!model.enabled) return "Model disabled";
  if (!connection?.enabled) return "Provider disabled";
  if (connection.status === "invalid" || connection.status === "disconnected" || connection.status === "unreachable") {
    return providerStatuses[connection.status];
  }
  if (!model.available) return "Model unavailable";
  if (model.modelType === "chat" && (model.capabilities.textGeneration === false || model.capabilities.streaming === false)) {
    return "Streaming text unavailable";
  }
  return null;
}
