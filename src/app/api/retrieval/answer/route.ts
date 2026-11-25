import { APICallError, streamText } from "ai";
import { z } from "zod";
import { geminiBillingError, getChatModel } from "@/server/ai";
import { finishGeneration, lockChatQuota, reserveGeneration } from "@/server/chat-usage";
import { getConfig } from "@/server/config";
import { transaction } from "@/server/db";
import { AppError } from "@/server/errors";
import { generationPrompt, GROUNDING_INSTRUCTIONS, groundedParagraph, NO_EVIDENCE } from "@/server/http/grounding";
import { asCitations } from "@/server/http/knowledge-tool";
import { api, json, readJson, uuid, workspaceAccess } from "@/server/http/request";
import { selectContext, selectedRetrievalChunks } from "@/server/retrieval";

const input = z.object({
  query: z.string().trim().min(1).max(3000),
  chunkIds: z.array(uuid).min(1).max(20),
}).strict();

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const { query, chunkIds } = input.parse(await readJson(request));
  const chunks = await selectedRetrievalChunks(workspace.id, [...new Set(chunkIds)]);
  const context = selectContext(chunks, 8);
  if (!context.chunks.length) return json({ text: NO_EVIDENCE, sources: [], context: [], tokenEstimate: 0 });
  const requestId = crypto.randomUUID();
  await transaction(async (client) => {
    await lockChatQuota(client);
    await reserveGeneration(client, workspace.id, user.id, requestId);
  });
  const start = performance.now();
  try {
    const candidates = asCitations(context.chunks);
    const result = streamText({
      model: getChatModel({ evidence: context.chunks, prompt: query }),
      instructions: GROUNDING_INSTRUCTIONS,
      prompt: generationPrompt(query, [], candidates),
      maxOutputTokens: getConfig().CHAT_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(75_000)]),
      onError: () => {},
    });
    const response = await result.text;
    const paragraphs = response.split(/\n[\t \r]*\n/u).flatMap((paragraph) => groundedParagraph(paragraph, candidates) ?? []);
    const covered = new Set(paragraphs.flatMap(({ sources }) => sources.map(({ number }) => number)));
    const usage = await result.usage;
    return json({
      text: paragraphs.map((paragraph) => paragraph.text).join("\n\n") || NO_EVIDENCE,
      sources: candidates.filter(({ number }) => covered.has(number)),
      context: candidates,
      durationMs: performance.now() - start,
      tokenEstimate: context.tokenEstimate,
      usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
    });
  } catch (error) {
    const billing = geminiBillingError(error);
    if (billing) throw billing;
    if (APICallError.isInstance(error) && error.statusCode === 429) {
      throw new AppError("PROVIDER_RATE_LIMIT", "The model provider reached its rate limit. Try again shortly.", 429);
    }
    throw new AppError("GENERATION_FAILED", "Cognelle could not generate a lab answer.", 503);
  } finally {
    await finishGeneration(requestId);
  }
});
