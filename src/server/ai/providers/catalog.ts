import type { ModelCapabilities, ProviderModelType, ProviderType } from "@/lib/ai-providers";
import { AppError } from "../../errors";
import { providerHttpError } from "./errors";
import { customProvider, providerClient, providerDefinition, type ProviderConfig } from "./registry";

export type DiscoveredModel = {
  externalModelId: string;
  displayName: string;
  modelType: ProviderModelType;
  capabilities: Partial<ModelCapabilities>;
  embeddingDimensions?: number;
  available: boolean;
};

export const unknownCapabilities: ModelCapabilities = {
  textGeneration: null, streaming: null, toolCalling: null, structuredOutput: null, reasoning: null,
  imageInput: null, fileInput: null, embeddings: null, contextWindow: null, maxOutputTokens: null,
};

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
const values = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const strings = (value: unknown) => values(value).filter((item): item is string => typeof item === "string");
const boolean = (value: unknown): boolean | undefined => typeof value === "boolean" ? value : undefined;
const number = (...items: unknown[]) => items.find((item): item is number => typeof item === "number" && Number.isSafeInteger(item) && item > 0);
const display = (value: unknown, fallback: string) => typeof value === "string" && value.trim()
  ? value.trim().replace(/[\u0000-\u001f\u007f]/gu, " ").slice(0, 200) : fallback.slice(0, 200);

const modelIdPattern = /^[\p{L}\p{N}][\p{L}\p{N}._:/@+~\-=]{0,249}$/u;
export function validModelIdentifier(id: string) {
  return modelIdPattern.test(id) && id.split("/").every((part) => part && part !== "." && part !== "..");
}

const embeddingName = /(?:embed(?:ding)?|^bge[-_/]|^e5[-_/]|all-minilm|^gte[-_/])/iu;
const unsupportedName = /(?:tts|whisper|moderation|transcrib|speech|realtime|dall-e|text-to-speech|prompt-guard|safeguard|rerank|grok-imagine|imagen|veo|^text-davinci|^babbage|^davinci|^gpt-image|^sora)/iu;

export function modelCapabilities(provider: ProviderType, id: string, modelType: ProviderModelType, data: Record<string, unknown> = {}): ModelCapabilities {
  const embedding = modelType === "embedding";
  const flags = object(data.capabilities);
  const architecture = object(data.architecture);
  const input = strings(data.input_modalities ?? architecture.input_modalities);
  const parameters = strings(data.supported_parameters);
  const hasParameterMetadata = Array.isArray(data.supported_parameters);
  const topProvider = object(data.top_provider);
  const specificKnown = provider === "anthropic" && /^claude-/u.test(id)
    || provider === "google" && /^gemini-(?:2[.]5|3(?:[.]\d+)?)-/u.test(id) && !/audio|image|live/iu.test(id)
    || provider === "openai" && /^(?:gpt-(?:4o|4[.]1|5)|o[134])(?:[-.]|$)/u.test(id)
    || provider === "deepseek" && id === "deepseek-chat"
    || provider === "groq" && /^(?:llama-3[.]1-8b-instant|llama-3[.]3-70b-versatile|openai\/gpt-oss-)/u.test(id);
  return {
    textGeneration: embedding ? false : true,
    streaming: embedding ? false : customProvider(provider) ? null : true,
    embeddings: embedding,
    toolCalling: embedding ? false : boolean(flags.function_calling ?? flags.tools) ?? (hasParameterMetadata ? parameters.includes("tools") : specificKnown ? true : null),
    structuredOutput: embedding ? false : boolean(flags.structured_output) ?? (hasParameterMetadata ? parameters.includes("structured_outputs") : null),
    reasoning: embedding ? false : boolean(flags.reasoning) ?? (hasParameterMetadata ? parameters.includes("reasoning") : flags.reasoning_effort || /reasoner|thinking/u.test(id) ? true : null),
    imageInput: embedding ? null : boolean(flags.vision) ?? (input.length ? input.includes("image") : null),
    fileInput: embedding ? null : input.length ? input.includes("file") || input.includes("pdf") : null,
    contextWindow: number(data.inputTokenLimit, data.context_length, data.context_window, data.max_context_length, data.max_prompt_length) ?? null,
    maxOutputTokens: number(data.outputTokenLimit, data.max_completion_tokens, data.max_output_tokens, topProvider.max_completion_tokens) ?? null,
  };
}

function normalize(provider: ProviderType, value: unknown, kind?: ProviderModelType): DiscoveredModel[] {
  const item = object(value);
  const id = item.id ?? item.name ?? item.model;
  if (typeof id !== "string") return [];
  const externalModelId = provider === "google" ? id.replace(/^models\//u, "") : id;
  if (!validModelIdentifier(externalModelId)) return [];
  const methods = strings(item.supportedGenerationMethods);
  const flags = object(item.capabilities);
  const modalities = strings(item.output_modalities ?? object(item.architecture).output_modalities);
  const embedding = providerDefinition(provider).embeddingSupported &&
    (kind === "embedding" || methods.includes("embedContent") || embeddingName.test(externalModelId));
  const chat = kind === "chat" || (provider === "google"
    ? methods.includes("generateContent") && !unsupportedName.test(externalModelId)
    : !embedding && !unsupportedName.test(externalModelId) && flags.completion_chat !== false
      && (!modalities.length || modalities.includes("text")));
  const types: ProviderModelType[] = [];
  if (embedding) types.push("embedding");
  if (chat) types.push("chat");
  return types.map((modelType) => {
    const dimensions = number(item.dimensions, item.embedding_dimensions);
    return {
      externalModelId, modelType, displayName: display(item.displayName ?? item.display_name ?? item.name, externalModelId),
      capabilities: modelCapabilities(provider, externalModelId, modelType, item),
      ...(dimensions && dimensions <= 2000 && modelType === "embedding" ? { embeddingDimensions: dimensions } : {}),
      available: item.active !== false && item.deprecated !== true,
    };
  });
}

async function catalogJson(url: URL | string, client: ReturnType<typeof providerClient>, provider: ProviderType, signal: AbortSignal) {
  const headers = new Headers({ accept: "application/json" });
  if (provider === "google" || provider === "anthropic") {
    if (client.apiKey) headers.set(provider === "google" ? "x-goog-api-key" : "x-api-key", client.apiKey);
    if (provider === "anthropic") headers.set("anthropic-version", "2023-06-01");
  } else if (client.apiKey) {
    headers.set("authorization", `Bearer ${client.apiKey}`);
  }
  const response = await client.fetch(url, { method: "GET", headers, signal });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      throw new AppError("PROVIDER_DISCOVERY_UNAVAILABLE", "Model discovery is unavailable. Register a model identifier and test it directly.", 422);
    }
    throw providerHttpError(response.status, provider);
  }
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("PROVIDER_RESPONSE_INVALID", "The provider returned an unreadable model catalog.", 502);
  }
  return object(body);
}

export async function discoverProviderModels(config: ProviderConfig, options: { signal?: AbortSignal; testFetch?: typeof fetch } = {}) {
  const { provider } = config;
  const client = providerClient(config, options.testFetch);
  const { baseURL } = client;
  const timeout = AbortSignal.timeout(Math.min(config.timeoutMs, 30_000));
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const catalog: DiscoveredModel[] = [];
  let complete = true;
  if (provider === "openrouter") {
    await catalogJson(`${baseURL}/key`, client, provider, signal);
    const [chat, embeddings] = await Promise.all([
      catalogJson(`${baseURL}/models`, client, provider, signal),
      catalogJson(`${baseURL}/embeddings/models`, client, provider, signal).catch((error: unknown) => {
        if (error instanceof AppError && error.code === "PROVIDER_DISCOVERY_UNAVAILABLE") {
          complete = false;
          return {};
        }
        throw error;
      }),
    ]);
    catalog.push(...values(chat.data).flatMap((row) => normalize(provider, row)));
    catalog.push(...values(object(embeddings).data).flatMap((row) => normalize(provider, row, "embedding")));
  } else if (provider === "google" || provider === "anthropic") {
    let cursor = "";
    for (let page = 0; page < 6; page++) {
      const url = new URL(`${baseURL}/models`);
      if (provider === "google") url.searchParams.set("pageSize", "200");
      if (cursor) url.searchParams.set(provider === "google" ? "pageToken" : "after_id", cursor);
      const body = await catalogJson(url, client, provider, signal);
      const rows = provider === "google" ? body.models : body.data;
      if (!Array.isArray(rows)) throw new AppError("PROVIDER_RESPONSE_INVALID", "The provider returned an unreadable model catalog.", 502);
      catalog.push(...rows.flatMap((row) => normalize(provider, row)));
      const next = provider === "google" ? body.nextPageToken : body.has_more === true ? body.last_id : undefined;
      if (typeof next !== "string" || !next || next === cursor) {
        if (next === cursor && cursor) complete = false;
        break;
      }
      cursor = next;
      if (page === 5) complete = false;
    }
  } else {
    const url = provider === "ollama" ? `${baseURL.replace(/\/v1$/u, "")}/api/tags` : `${baseURL}/models`;
    const body = await catalogJson(url, client, provider, signal);
    const models = provider === "ollama" ? body.models : body.data;
    if (!Array.isArray(models)) throw new AppError("PROVIDER_RESPONSE_INVALID", "The provider returned an unreadable model catalog.", 502);
    catalog.push(...models.flatMap((row) => normalize(provider, row)));
  }
  const distinct = [...new Map(catalog.map((model) => [`${model.modelType}:${model.externalModelId}`, model])).values()];
  return { complete: complete && distinct.length <= 1200, models: distinct.slice(0, 1200) };
}
