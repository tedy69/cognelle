import { streamText } from "ai";
import { z } from "zod";
import { resolveGeneration } from "@/server/ai/generation";
import { finishGeneration, lockChatQuota, reportedTokens, reserveGeneration } from "@/server/chat-usage";
import { transaction } from "@/server/db";
import type { GenerationUsage } from "@/lib/contracts";
import { generationPrompt, GROUNDING_INSTRUCTIONS, groundedParagraph, NO_EVIDENCE } from "@/server/http/grounding";
import { asCitations } from "@/server/http/knowledge-tool";
import { api, json, modelSelection, readJson, uuid, workspaceAccess } from "@/server/http/request";
import { selectContext, selectedRetrievalChunks } from "@/server/retrieval";

const input = z.object({
  query: z.string().trim().min(1).max(3000),
  chunkIds: z.array(uuid).min(1).max(20),
  modelId: modelSelection,
}).strict();

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const { query, chunkIds, modelId } = input.parse(await readJson(request));
  const chunks = await selectedRetrievalChunks(workspace.id, [...new Set(chunkIds)]);
  const context = selectContext(chunks, 8);
  if (!context.chunks.length) return json({ text: NO_EVIDENCE, sources: [], context: [], tokenEstimate: 0 });
  const generation = await resolveGeneration(user.id, modelId);
  const requestId = crypto.randomUUID();
  await transaction(async (client) => {
    await lockChatQuota(client);
    await reserveGeneration(client, workspace.id, user.id, requestId, { model: generation.identity });
  });
  const start = performance.now();
  let status: "complete" | "stopped" | "failed" = "failed";
  let tokens: GenerationUsage | undefined;
  let invokedModel = false;
  try {
    const candidates = asCitations(context.chunks);
    const model = generation.create({ evidence: context.chunks, prompt: query });
    invokedModel = true;
    const result = streamText({
      model,
      instructions: GROUNDING_INSTRUCTIONS,
      prompt: generationPrompt(query, [], candidates),
      maxOutputTokens: generation.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(75_000)]),
      onError: () => {},
    });
    const response = await result.text;
    const paragraphs = response.split(/\n[\t \r]*\n/u).flatMap((paragraph) => groundedParagraph(paragraph, candidates) ?? []);
    const covered = new Set(paragraphs.flatMap(({ sources }) => sources.map(({ number }) => number)));
    const usage = await result.usage;
    tokens = reportedTokens(usage);
    status = await result.finishReason === "length" ? "stopped" : "complete";
    return json({
      text: paragraphs.map((paragraph) => paragraph.text).join("\n\n") || NO_EVIDENCE,
      sources: candidates.filter(({ number }) => covered.has(number)),
      context: candidates,
      durationMs: performance.now() - start,
      tokenEstimate: context.tokenEstimate,
      usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
      model: generation.identity,
    });
  } catch (error) {
    if (request.signal.aborted) status = "stopped";
    throw generation.normalizeError(error);
  } finally {
    await finishGeneration(requestId, {
      status, model: invokedModel ? generation.identity : undefined, usage: tokens, latencyMs: performance.now() - start,
    });
  }
});
