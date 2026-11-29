import { embed, generateText } from "ai";
import { z } from "zod";
import { providerTypes } from "@/lib/ai-providers";
import { AppError, missing } from "../../errors";
import { discoverProviderModels, validModelIdentifier } from "./catalog";
import { normalizeProviderError } from "./errors";
import { createEmbeddingModel, createLanguageModel } from "./registry";
import { connectionConfig, createConnection, getConnectionRecord, getModelRecord, listModels, markConnectionResult, saveDiscoveredModels } from "./repository";

const apiKey = z.string().min(1).max(2048).refine((value) => !/\s|[\u0000-\u001f\u007f]/u.test(value));
const baseUrl = z.string().trim().min(1).max(2048);
const displayName = z.string().trim().min(1).max(100);
const timeoutMs = z.number().int().min(3000).max(75000);
const optionalBoolean = z.boolean().nullable().optional();
const tokenCount = z.number().int().positive().max(10_000_000).nullable().optional();

const providerFields = z.object({
  provider: z.enum(providerTypes), displayName, baseUrl: baseUrl.optional(), apiKey: apiKey.optional(), timeoutMs: timeoutMs.optional(),
}).strict();
export const createProviderInput = providerFields.extend({ discover: z.boolean().optional() });

export const updateProviderInput = z.object({
  displayName: displayName.optional(), baseUrl: baseUrl.nullable().optional(), apiKey: apiKey.nullable().optional(),
  timeoutMs: timeoutMs.optional(), enabled: z.boolean().optional(),
}).strict();

const capabilities = z.object({
  textGeneration: optionalBoolean, streaming: optionalBoolean, toolCalling: optionalBoolean, structuredOutput: optionalBoolean,
  reasoning: optionalBoolean, imageInput: optionalBoolean, fileInput: optionalBoolean, embeddings: optionalBoolean,
  contextWindow: tokenCount, maxOutputTokens: tokenCount,
}).strict();

const modelName = z.string().trim().min(1).max(200);
const dimensions = z.number().int().min(1).max(2000).nullable();

export const registerModelInput = z.object({
  externalModelId: z.string().trim().refine(validModelIdentifier), modelType: z.enum(["chat", "embedding"]),
  displayName: modelName.optional(), capabilities: capabilities.optional(), embeddingDimensions: dimensions.optional(),
}).strict();

export const updateModelInput = z.object({
  displayName: modelName.optional(), capabilities: capabilities.optional(), embeddingDimensions: dimensions.optional(),
  enabled: z.boolean().optional(), favorite: z.boolean().optional(),
}).strict();

export const preferencesInput = z.object({
  defaultChatModelId: z.uuid().nullable().optional(),
  defaultIntelligenceMode: z.enum(["auto", "general", "knowledge"]).optional(),
  maxOutputTokens: z.number().int().min(16).max(6000).nullable().optional(),
  dailyTokenBudget: z.number().int().min(100).max(1_000_000_000).nullable().optional(),
}).strict();

export const testProviderInput = z.object({ modelId: z.uuid().optional() }).strict();

const activeCatalogChecks = new Set<string>();

export async function connectAndDiscover(userId: string, { provider, ...input }: z.infer<typeof providerFields>, signal: AbortSignal) {
  const key = `setup:${userId}`;
  if (activeCatalogChecks.has(key) || activeCatalogChecks.size >= 4) {
    throw new AppError("PROVIDER_VALIDATION_BUSY", "A provider check is already in progress. Try again shortly.", 429);
  }
  activeCatalogChecks.add(key);
  try {
    const connection = await createConnection(userId, provider, input, signal);
    return { connection, models: await listModels(userId, connection.id) };
  } finally {
    activeCatalogChecks.delete(key);
  }
}

export async function checkProvider(
  userId: string, connectionId: string,
  options: { discover?: boolean; modelId?: string; signal: AbortSignal; testFetch?: typeof fetch },
) {
  const record = await getConnectionRecord(userId, connectionId);
  if (!record.enabled) throw new AppError("PROVIDER_DISCONNECTED", "Enable the connection before testing it.", 409);
  if (activeCatalogChecks.has(connectionId) || activeCatalogChecks.size >= 4) {
    throw new AppError("PROVIDER_VALIDATION_BUSY", "A provider check is already in progress. Try again shortly.", 429);
  }
  const freshness = options.discover ? record.lastDiscoveredAt : record.lastValidatedAt;
  if (freshness && Date.now() - freshness.getTime() < 3000 && !options.modelId) {
    throw new AppError("PROVIDER_VALIDATION_BUSY", "Wait a moment before checking this provider again.", 429);
  }
  activeCatalogChecks.add(connectionId);
  try {
    const model = options.modelId ? await getModelRecord(userId, options.modelId) : null;
    if (model && model.connectionId !== connectionId) throw missing("Model on this provider");
    let connection;
    try {
      const config = await connectionConfig(record);
      if (model && !options.discover) {
        const signal = AbortSignal.any([options.signal, AbortSignal.timeout(config.timeoutMs)]);
        const external = model.externalModelId;
        if (model.modelType === "embedding") {
          await embed({ model: createEmbeddingModel(config, external, options.testFetch), value: "Cognelle connection test", maxRetries: 0, abortSignal: signal });
        } else {
          await generateText({
            model: createLanguageModel(config, external, model.capabilities, options.testFetch),
            prompt: "Reply with OK.", maxOutputTokens: Math.min(model.capabilities.maxOutputTokens ?? 32, 32),
            maxRetries: 0, abortSignal: signal,
          });
        }
        connection = await markConnectionResult(record);
      } else {
        const results = await discoverProviderModels(config, options);
        connection = options.discover
          ? await saveDiscoveredModels(record, results.models, results.complete)
          : await markConnectionResult(record);
      }
    } catch (error) {
      const normalized = normalizeProviderError(error, record.provider);
      if (!options.signal.aborted && normalized.code !== "PROVIDER_CONNECTION_CHANGED") {
        await markConnectionResult(record, normalized).catch(() => {});
      }
      throw normalized;
    }
    return { connection, models: await listModels(userId, connectionId) };
  } finally {
    activeCatalogChecks.delete(connectionId);
  }
}
