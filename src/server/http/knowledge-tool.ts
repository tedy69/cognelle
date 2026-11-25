import { tool } from "ai";
import { z } from "zod";
import type { Citation, RetrievalStage } from "@/lib/contracts";
import { getConfig } from "../config";
import { recordRetrieval, retrieve, validateDocumentScope } from "../retrieval";
import { resolveKnowledgeScope, validateCollectionScope } from "./collections";
import { serializeChunk } from "./retrieval";

export const knowledgeInput = z.object({
  query: z.string().trim().min(1).max(3000),
  sourceIds: z.array(z.uuid()).max(20).optional(),
  collectionIds: z.array(z.uuid()).max(20).optional(),
  limit: z.number().int().min(1).max(8).optional(),
}).strict();

type Input = z.infer<typeof knowledgeInput>;

export function intersectScope(allowed: string[] | null, requested: string[] | null) {
  if (requested === null) return allowed;
  if (allowed === null) return requested;
  const selected = new Set(requested);
  return allowed.filter((id) => selected.has(id));
}

export function asCitations(chunks: Parameters<typeof serializeChunk>[0][]): Citation[] {
  return chunks.map((chunk, index) => {
    const { text: excerpt, rank: number, ...metadata } = serializeChunk(chunk, index);
    return { ...metadata, number, excerpt, available: true };
  });
}

export function createKnowledgeSearch(options: {
  workspaceId: string;
  scope: string[] | null;
  signal: AbortSignal;
  stage: (stage: RetrievalStage) => void;
  onResults: (sources: Citation[]) => void;
}) {
  let searched = false;
  const execute = async ({ query, sourceIds, collectionIds, limit = getConfig().RAG_CONTEXT_CHUNKS }: Input) => {
    if (searched) return { strategy: "hybrid", sources: [] as Citation[] };
    searched = true;
    options.signal.throwIfAborted();
    options.stage("searching");
    await validateDocumentScope(options.workspaceId, sourceIds);
    await validateCollectionScope(options.workspaceId, collectionIds);
    const requested = await resolveKnowledgeScope(options.workspaceId, sourceIds ?? null, collectionIds);
    const scope = intersectScope(options.scope, requested);
    const result = await retrieve({
      workspaceId: options.workspaceId, query, documentIds: scope ?? undefined, scopePolicy: "available",
      strategy: "hybrid", topK: limit,
      minSimilarity: getConfig().RAG_PROVIDER === "test" ? 0.01 : 0.5,
      signal: options.signal,
    });
    await recordRetrieval(options.workspaceId, result, { strategy: "hybrid", topK: limit });
    const sources = asCitations(result.chunks);
    options.stage("reviewing");
    options.onResults(sources);
    return { strategy: result.strategy, sources };
  };

  return {
    execute,
    wasSearched: () => searched,
    tool: tool({
      description: "Search the authorized, indexed personal knowledge sources. Use one search with concrete keywords and context from the conversation.",
      inputSchema: knowledgeInput,
      execute,
    }),
  };
}
