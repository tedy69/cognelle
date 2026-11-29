import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getConfig } from "./config";
import { AppError } from "./errors";

export { deterministicEmbedding } from "./ai/embeddings/driver";
export { embeddingProfile } from "./ai/embeddings/profiles";

type Evidence = { text: string };
type ChatModelOptions = {
  evidence?: readonly Evidence[];
  toolEvidence?: () => readonly Evidence[] | undefined;
  toolQuery?: string;
  prompt?: string;
  previousQuestion?: string;
};

function google() {
  const key = getConfig().GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new AppError("PROVIDER_UNCONFIGURED", "Configure a Gemini API key to enable AI processing.", 503);
  return createGoogleGenerativeAI({ apiKey: key });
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
