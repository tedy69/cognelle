import {
  APICallError, consumeStream, createUIMessageStream, createUIMessageStreamResponse, streamText,
  type FinishReason, type LanguageModelUsage, type ModelMessage,
} from "ai";
import { z } from "zod";
import type { AnswerKind, Citation, CognelleMessage, MessageStatus } from "@/lib/contracts";
import { geminiBillingError, getChatModel } from "@/server/ai";
import { getConfig } from "@/server/config";
import { finishChat, reserveChat } from "@/server/conversations";
import { AppError } from "@/server/errors";
import { shouldRetrieve } from "@/server/http/chat-policy";
import {
  GENERAL_INSTRUCTIONS, GROUNDING_INSTRUCTIONS, NO_EVIDENCE,
  generalMessages, generationPrompt, groundedParagraph, retrievalQuery,
} from "@/server/http/grounding";
import { api, conversationSettings, readJson, uuid, workspaceAccess } from "@/server/http/request";
import { serializeChunk } from "@/server/http/retrieval";
import { logger } from "@/server/logger";
import { retrieve } from "@/server/retrieval";

const chatInput = z.object({
  conversationId: uuid,
  requestId: uuid,
  text: z.string().trim().min(1).max(3000),
  ...conversationSettings,
  retry: z.boolean().optional(),
}).strict();

function safeGenerationError(error: unknown) {
  if (error instanceof AppError) return error.message;
  const billing = geminiBillingError(error);
  if (billing) return billing.message;
  if (APICallError.isInstance(error) && error.statusCode === 429) {
    return "The model provider reached its rate limit. Try again shortly.";
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "The answer timed out. Try again.";
  }
  return "Cognelle could not finish the answer. Try again.";
}

async function generate(
  model: ReturnType<typeof getChatModel>,
  instructions: string,
  input: { prompt: string } | { messages: ModelMessage[] },
  signal: AbortSignal,
  onDelta: (text: string) => void,
) {
  const result = streamText({
    model, instructions, ...input,
    maxOutputTokens: 1400, maxRetries: 0, abortSignal: signal, onError: () => {},
  });
  let usage: LanguageModelUsage | undefined;
  let reason: FinishReason = "stop";
  for await (const event of result.stream) {
    if (event.type === "text-delta") onDelta(event.text);
    if (event.type === "error") throw event.error;
    if (event.type === "abort") signal.throwIfAborted();
    if (event.type === "finish") {
      usage = event.totalUsage;
      reason = event.finishReason;
    }
  }
  signal.throwIfAborted();
  if (reason === "error" || reason === "interrupted") throw new Error("Generation did not finish");
  return { reason, usage };
}

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const input = chatInput.parse(await readJson(request));
  const config = getConfig();
  const reservation = await reserveChat({ workspaceId: workspace.id, userId: user.id, ...input });
  const { assistantMessageId, history, mode, documentIds } = reservation;
  const timeout = AbortSignal.timeout(75_000);
  const signal = AbortSignal.any([request.signal, timeout]);

  const stream = createUIMessageStream<CognelleMessage>({
    async execute({ writer }) {
      let text = "";
      let status: Exclude<MessageStatus, "streaming"> = "complete";
      let reason: FinishReason = "stop";
      let answerKind: AnswerKind | undefined;
      let groundedUsage: LanguageModelUsage | undefined;
      let generalUsage: LanguageModelUsage | undefined;
      let failure: unknown;
      const used = new Map<number, Citation>();

      const markAnswer = (kind: AnswerKind) => {
        answerKind = kind;
        writer.write({ type: "message-metadata", messageMetadata: { mode, answerKind: kind } });
      };
      const append = (delta: string) => {
        if (!delta) return;
        if (!text) writer.write({ type: "text-start", id: assistantMessageId });
        text += delta;
        writer.write({ type: "text-delta", id: assistantMessageId, delta });
      };

      writer.write({ type: "start", messageId: assistantMessageId, messageMetadata: { status: "streaming", mode } });
      try {
        signal.throwIfAborted();
        const query = retrievalQuery(input.text, history);
        const lastAnswer = history.findLast((message) => message.role === "assistant");
        const intentQuery = lastAnswer?.metadata?.answerKind === "grounded" ? query : input.text;

        if (await shouldRetrieve(workspace.id, reservation, intentQuery)) {
          const results = await retrieve({
            workspaceId: workspace.id, query, documentIds: documentIds ?? undefined,
            strategy: "hybrid", scopePolicy: "available",
            minSimilarity: config.RAG_PROVIDER === "test" ? 0.01 : 0.5,
            signal,
          });
          const candidates: Citation[] = results.chunks.map((chunk, index) => {
            const { text: excerpt, rank: number, ...metadata } = serializeChunk(chunk, index);
            return { ...metadata, number, excerpt, available: true };
          });

          if (candidates.length) {
            let pending = "";
            const publish = (paragraph: string) => {
              const approved = groundedParagraph(paragraph, candidates);
              if (!approved) return;
              if (!used.size) markAnswer("grounded");
              const before = used.size;
              for (const citation of approved.sources) used.set(citation.number, citation);
              if (used.size !== before) {
                writer.write({ type: "data-sources", id: "sources", data: { sources: [...used.values()] } });
              }
              append(text ? `\n\n${approved.text}` : approved.text);
            };

            const result = await generate(
              getChatModel({ evidence: results.chunks, prompt: input.text }),
              GROUNDING_INSTRUCTIONS,
              { prompt: generationPrompt(input.text, history, candidates) },
              signal,
              (delta) => {
                const paragraphs = (pending + delta).split(/\n[\t \r]*\n/u);
                pending = paragraphs.pop() ?? "";
                paragraphs.forEach(publish);
              },
            );
            publish(pending);
            groundedUsage = result.usage;
            if (used.size) reason = result.reason;
          }
        }

        if (!used.size) {
          if (mode === "knowledge") {
            markAnswer("abstained");
            append(NO_EVIDENCE);
          } else {
            markAnswer("general");
            const messages = generalMessages(input.text, history);
            const previous = messages.slice(0, -1).findLast((message) => message.role === "user");
            const result = await generate(
              getChatModel({ prompt: input.text, previousQuestion: typeof previous?.content === "string" ? previous.content : undefined }),
              GENERAL_INSTRUCTIONS,
              { messages }, signal, append,
            );
            reason = result.reason;
            generalUsage = result.usage;
            if (!text.trim()) throw new Error("The model produced no answer");
          }
        }
        if (reason === "length") status = "stopped";
      } catch (error) {
        status = request.signal.aborted ? "stopped" : "failed";
        failure = error;
        if (status === "failed") {
          logger.warn({ requestId: input.requestId, kind: error instanceof Error ? error.name : typeof error }, "Chat did not finish");
        }
      }

      if (text) writer.write({ type: "text-end", id: assistantMessageId });
      const parts: CognelleMessage["parts"] = text ? [{ type: "text", text, state: "done" }] : [];
      try {
        await finishChat({
          conversationId: input.conversationId,
          requestId: input.requestId,
          assistantMessageId,
          status,
          parts,
          answerKind,
          sources: [...used.values()],
          usage: groundedUsage && generalUsage ? { grounded: groundedUsage, general: generalUsage } : groundedUsage ?? generalUsage,
        });
      } catch {
        logger.error({ requestId: input.requestId }, "Chat persistence failed");
        writer.write({ type: "error", errorText: "Cognelle could not save this answer. Reload the conversation and try again." });
        return;
      }

      if (status === "failed") {
        writer.write({ type: "message-metadata", messageMetadata: { status, mode, answerKind } });
        writer.write({ type: "error", errorText: safeGenerationError(timeout.aborted ? timeout.reason : failure) });
      } else {
        writer.write({ type: "finish", finishReason: reason, messageMetadata: { status, mode, answerKind } });
      }
    },
    onError: safeGenerationError,
  });

  return createUIMessageStreamResponse({
    stream,
    headers: { "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" },
    consumeSseStream: consumeStream,
  });
});
