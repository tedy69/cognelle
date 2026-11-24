import { APICallError, consumeStream, createUIMessageStream, createUIMessageStreamResponse, streamText, type FinishReason, type LanguageModelUsage } from "ai";
import { z } from "zod";
import type { Citation, CognelleMessage, MessageStatus } from "@/lib/contracts";
import { geminiBillingError, getChatModel } from "@/server/ai";
import { getConfig } from "@/server/config";
import { finishChat, reserveChat } from "@/server/conversations";
import { AppError } from "@/server/errors";
import { retrievalQuery, generationPrompt, citedSources, GROUNDING_INSTRUCTIONS, NO_EVIDENCE } from "@/server/http/grounding";
import { api, documentScope, readJson, uuid, workspaceAccess } from "@/server/http/request";
import { serializeChunk } from "@/server/http/retrieval";
import { logger } from "@/server/logger";
import { retrieve, validateDocumentScope } from "@/server/retrieval";

const chatInput = z.object({
  conversationId: uuid,
  requestId: uuid,
  text: z.string().trim().min(1).max(3000),
  documentIds: documentScope,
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

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const input = chatInput.parse(await readJson(request));
  const scope = { workspaceId: workspace.id, userId: user.id };
  const config = getConfig();
  await validateDocumentScope(workspace.id, input.documentIds);
  const { assistantMessageId, history } = await reserveChat({ ...scope, ...input });
  const timeout = AbortSignal.timeout(75_000);
  const signal = AbortSignal.any([request.signal, timeout]);

  const stream = createUIMessageStream<CognelleMessage>({
    async execute({ writer }) {
      const textId = assistantMessageId;
      let text = "";
      let sources: Citation[] = [];
      let status: Exclude<MessageStatus, "streaming"> = "complete";
      let usage: LanguageModelUsage | undefined;
      let reason: FinishReason = "stop";
      let failure: unknown;
      const messages = history;
      const append = (delta: string) => {
        if (!delta) return;
        if (!text) writer.write({ type: "text-start", id: textId });
        text += delta;
        writer.write({ type: "text-delta", id: textId, delta });
      };

      writer.write({ type: "start", messageId: assistantMessageId, messageMetadata: { status: "streaming" } });
      try {
        signal.throwIfAborted();
        const results = await retrieve({
          workspaceId: workspace.id,
          query: retrievalQuery(input.text, messages),
          documentIds: input.documentIds,
          strategy: "hybrid",
          ...(config.RAG_PROVIDER === "test" ? { minSimilarity: 0.01 } : {}),
          signal,
        });
        signal.throwIfAborted();
        sources = results.chunks.map((chunk, index) => {
          const { text: excerpt, rank: number, ...metadata } = serializeChunk(chunk, index);
          return { ...metadata, number, excerpt, available: true };
        });
        if (!sources.length) {
          append(NO_EVIDENCE);
        } else {
          writer.write({ type: "data-sources", id: "sources", data: { sources } });
          const model = getChatModel({ evidence: results.chunks, prompt: input.text });
          const result = streamText({
            model,
            instructions: GROUNDING_INSTRUCTIONS,
            prompt: generationPrompt(input.text, messages, sources),
            maxOutputTokens: 1400,
            maxRetries: 0,
            abortSignal: signal,
            onError: () => {},
          });
          for await (const event of result.stream) {
            if (event.type === "text-delta") append(event.text);
            if (event.type === "error") throw event.error;
            if (event.type === "abort") signal.throwIfAborted();
            if (event.type === "finish") {
              usage = event.totalUsage;
              reason = event.finishReason;
            }
          }
          signal.throwIfAborted();
          if (reason === "error" || reason === "interrupted") throw new Error("Generation did not finish");
          if (!text.trim()) append(NO_EVIDENCE);
          if (reason === "length") status = "stopped";
        }
      } catch (error) {
        status = request.signal.aborted ? "stopped" : "failed";
        failure = error;
        if (status === "failed") {
          logger.warn({ requestId: input.requestId, kind: error instanceof Error ? error.name : typeof error }, "Chat did not finish");
        }
      }
      if (text) writer.write({ type: "text-end", id: textId });
      const validated = citedSources(text, sources);
      const parts: CognelleMessage["parts"] = [];
      if (text) parts.push({ type: "text", text, state: "done" });
      if (validated.length) parts.push({ type: "data-sources", id: "sources", data: { sources: validated } });
      try {
        await finishChat({
          conversationId: input.conversationId,
          requestId: input.requestId,
          assistantMessageId,
          status,
          parts,
          sources: validated,
          usage,
        });
      } catch {
        logger.error({ requestId: input.requestId }, "Chat persistence failed");
        writer.write({ type: "error", errorText: "Cognelle could not save this answer. Reload the conversation and try again." });
        return;
      }

      if (sources.length && !request.signal.aborted) {
        writer.write({ type: "data-sources", id: "sources", data: { sources: validated } });
      }
      if (status === "failed") {
        writer.write({ type: "message-metadata", messageMetadata: { status } });
        writer.write({ type: "error", errorText: safeGenerationError(timeout.aborted ? timeout.reason : failure) });
      } else {
        writer.write({ type: "finish", finishReason: reason, messageMetadata: { status } });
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
