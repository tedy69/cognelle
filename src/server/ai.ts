import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, embedMany } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import { AppError } from "./errors";

const dimension = 768;

type Evidence = { text: string };
type ChatModelOptions = {
  evidence?: readonly Evidence[];
  toolEvidence?: () => readonly Evidence[] | undefined;
  toolQuery?: string;
  prompt?: string;
  previousQuestion?: string;
};

const queryCache = new Map<string, { vector: number[]; expires: number }>();

export function embeddingProfile() {
  const config = getConfig();
  if (config.RAG_PROVIDER === "test") return "fixture:hash-words-v1:768:l2";
  const task = config.RAG_EMBEDDING_MODEL === "gemini-embedding-001" ? "retrieval-tasks" : "plain-text";
  return `gemini:${config.RAG_EMBEDDING_MODEL}:${config.RAG_EMBEDDING_DIMENSIONS}:l2:${task}`;
}

export async function assertEmbeddingProfile() {
  const requested = embeddingProfile();
  const pool = getPool();
  await pool.query("INSERT INTO embedding_profile(profile) VALUES($1) ON CONFLICT DO NOTHING", [requested]);
  const { rows: [active] } = await pool.query<{ profile: string }>("SELECT profile FROM embedding_profile");
  if (active?.profile !== requested) {
    throw new AppError("PROFILE_MISMATCH", "The configured embedding profile differs from this database. Restore the previous model to continue.", 503);
  }
  return requested;
}

function google() {
  const key = getConfig().GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new AppError("PROVIDER_UNCONFIGURED", "Configure a Gemini API key to enable AI processing.", 503);
  return createGoogleGenerativeAI({ apiKey: key });
}

function normalized(values: number[]) {
  if (values.length !== dimension || values.some((value) => !Number.isFinite(value))) {
    throw new AppError("INVALID_EMBEDDING", "The embedding provider returned an incompatible vector.", 503);
  }
  const norm = Math.hypot(...values);
  if (!norm) throw new AppError("INVALID_EMBEDDING", "The embedding provider returned an empty vector.", 503);
  return values.map((value) => value / norm);
}

export function deterministicEmbedding(input: string) {
  const vector = Array<number>(dimension).fill(0);
  const terms = input.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ["empty"];
  for (const term of terms) {
    const bytes = createHash("sha256").update(term).digest();
    const position = bytes.readUInt32LE() % dimension;
    vector[position] += bytes[4] % 2 ? 1 : -1;
  }
  if (!vector.some(Boolean)) vector[0] = 1;
  return normalized(vector);
}

async function reserveEmbeddings(workspaceId: string, units: number) {
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(761402811)");
    const { rows: [usage] } = await client.query<{ units: number }>(`
      SELECT coalesce(sum(units),0)::int AS units FROM usage_events
      WHERE kind='embedding' AND created_at >= date_trunc('day', now(), 'UTC')
    `);
    if (usage.units + units > getConfig().DAILY_EMBEDDING_LIMIT) {
      throw new AppError("EMBEDDING_LIMIT", "The workspace server reached its daily embedding allowance. Try again after midnight UTC.", 429);
    }
    await client.query(`
      INSERT INTO usage_events(workspace_id,request_id,kind,units,finished_at)
      VALUES ($1,$2,'embedding',$3,now())
    `, [workspaceId, randomUUID(), units]);
  });
}

export function geminiBillingError(error: unknown) {
  if (APICallError.isInstance(error) && error.statusCode === 402) {
    return new AppError(
      "GEMINI_BILLING_UNAVAILABLE",
      "The Gemini project cannot process requests because of its billing status. Check the project in Google AI Studio.",
      503,
    );
  }
}

async function embedInputs(
  workspaceId: string, values: string[], kind: "query" | "document", signal?: AbortSignal,
) {
  if (!values.length) return [];
  signal?.throwIfAborted();
  const config = getConfig();
  const provider = config.RAG_PROVIDER === "test" ? null : google();
  await assertEmbeddingProfile();
  await reserveEmbeddings(workspaceId, values.length);
  if (!provider) return values.map(deterministicEmbedding);
  const taskType = config.RAG_EMBEDDING_MODEL === "gemini-embedding-001"
    ? kind === "document" ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY"
    : undefined;
  const timeout = AbortSignal.timeout(18000);
  try {
    const response = await embedMany({
      model: provider.embedding(config.RAG_EMBEDDING_MODEL),
      values,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      maxRetries: 2,
      providerOptions: { google: { outputDimensionality: dimension, ...(taskType && { taskType }) } },
    });
    if (response.embeddings.length !== values.length) {
      throw new AppError("INVALID_EMBEDDING", "The embedding provider returned an incomplete batch.", 503);
    }
    return response.embeddings.map(normalized);
  } catch (error) {
    signal?.throwIfAborted();
    const billing = geminiBillingError(error);
    if (billing) throw billing;
    if (APICallError.isInstance(error) && error.statusCode === 429) {
      throw new AppError("PROVIDER_RATE_LIMIT", "Gemini reached its embedding rate limit. Try again later.", 429);
    }
    if (error instanceof AppError) throw error;
    throw new AppError("EMBEDDING_UNAVAILABLE", "Gemini could not create embeddings. Check your model and API configuration.", 503);
  }
}

export function embedDocuments(workspaceId: string, values: string[], signal?: AbortSignal) {
  return embedInputs(workspaceId, values, "document", signal);
}

export async function embedQuery(workspaceId: string, query: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const cacheable = getConfig().RAG_PROVIDER !== "test";
  const key = createHash("sha256").update(JSON.stringify([workspaceId, embeddingProfile(), query])).digest("hex");
  const cached = cacheable ? queryCache.get(key) : undefined;
  if (cached && cached.expires > Date.now()) return cached.vector;
  const [embedding] = await embedInputs(workspaceId, [query], "query", signal);
  if (cacheable) {
    if (queryCache.size >= 256) {
      const oldest = queryCache.keys().next().value;
      if (oldest !== undefined) queryCache.delete(oldest);
    }
    queryCache.set(key, { vector: embedding, expires: Date.now() + 600_000 });
  }
  return embedding;
}

export function getChatModel(options: ChatModelOptions = {}) {
  const config = getConfig();
  if (config.RAG_PROVIDER === "gemini") return google()(config.RAG_CHAT_MODEL);
  return new MockLanguageModelV4({
    provider: "cognelle-test",
    modelId: "deterministic-fixture",
    doStream: async ({ abortSignal, toolChoice, tools, prompt }) => {
      if (options.prompt?.includes("[fixture:provider-error]")) {
        throw new Error("Deterministic provider failure");
      }
      if (options.prompt?.includes("[fixture:provider-rate-limit]")) {
        throw new APICallError({
          message: "Deterministic provider rate limit", statusCode: 429, url: "https://fixture.invalid",
          requestBodyValues: undefined, isRetryable: false,
        });
      }
      const callTool = options.toolQuery !== undefined && toolChoice?.type !== "none"
        && tools?.some((entry) => entry.name === "searchKnowledge")
        && !options.prompt?.includes("[fixture:skip-tool]");
      const passages = options.toolEvidence?.() ?? options.evidence;
      const evidence = passages?.[0]?.text;
      const latest = prompt.findLast(({ role }) => role === "user");
      const content = latest?.content;
      const text = typeof content === "string" ? content : content?.find((part) => part.type === "text")?.text;
      let attachment: string | undefined;
      if (text?.startsWith('{"question":') && text.includes('"temporaryAttachments":')) {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && "temporaryAttachments" in parsed && Array.isArray(parsed.temporaryAttachments)) {
          const first: unknown = parsed.temporaryAttachments[0];
          if (first && typeof first === "object" && "text" in first && typeof first.text === "string") {
            attachment = first.text.slice(0, 300);
          }
        }
      }
      const sentence = evidence?.replace(/\s+/gu, " ").split(/(?<=[.!?])\s+/u)[0]?.slice(0, 320);
      const answer = passages?.length
        ? sentence && !options.prompt?.includes("[fixture:unsupported]") ? `${sentence} [1]` : "NO_SOURCE_EVIDENCE"
        : attachment ?? (options.previousQuestion
          ? `You mentioned: ${options.previousQuestion}

General response to ${options.prompt ?? "your question"}`
          : `General response to ${options.prompt ?? "your question"}`);
      type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
      type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
      const chunks: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        ...(callTool ? [{
          type: "tool-call" as const, toolCallId: randomUUID(), toolName: "searchKnowledge",
          input: JSON.stringify({ query: options.toolQuery }),
        }] : [
          { type: "text-start" as const, id: "answer" },
          ...(answer.match(/[\s\S]{1,12}/gu) ?? []).map((delta) => ({ type: "text-delta" as const, id: "answer", delta })),
          { type: "text-end" as const, id: "answer" },
        ]),
        {
          type: "finish",
          finishReason: { unified: callTool ? "tool-calls" : "stop", raw: "fixture-stop" },
          usage: {
            inputTokens: { total: 40, noCache: 40, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 30, text: 30, reasoning: undefined },
          },
        },
      ];
      const stream = new ReadableStream<StreamPart>({
        async pull(controller) {
          await delay(70, undefined, { signal: abortSignal });
          const chunk = chunks.shift();
          if (chunk) controller.enqueue(chunk);
          else controller.close();
        },
      });
      return { stream };
    },
  });
}

export function getIntelligenceStatus() {
  const config = getConfig();
  return {
    provider: config.RAG_PROVIDER,
    configured: config.RAG_PROVIDER === "test" || Boolean(config.GOOGLE_GENERATIVE_AI_API_KEY),
    chatModel: config.RAG_PROVIDER === "test" ? "deterministic-fixture" : config.RAG_CHAT_MODEL,
    embeddingModel: config.RAG_PROVIDER === "test" ? "hash-words-v1" : config.RAG_EMBEDDING_MODEL,
    dimensions: config.RAG_EMBEDDING_DIMENSIONS,
  };
}
