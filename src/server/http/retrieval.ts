import type { RetrievalChunk, RetrievalResult } from "@/lib/contracts";
import type { retrieve } from "../retrieval";

type ServerResult = Awaited<ReturnType<typeof retrieve>>;

export function serializeChunk(chunk: ServerResult["chunks"][number], index: number): RetrievalChunk {
  return {
    chunkId: chunk.id,
    documentId: chunk.documentId,
    name: chunk.name,
    page: chunk.page,
    text: chunk.text,
    startOffset: chunk.startOffset,
    endOffset: chunk.endOffset,
    tokenEstimate: chunk.tokenEstimate,
    semanticSimilarity: chunk.semanticSimilarity ?? null,
    keywordRank: chunk.keywordRank ?? null,
    rrfScore: chunk.rrfScore ?? null,
    rank: index + 1,
  };
}

export function serializeRetrieval(result: ServerResult): RetrievalResult {
  return {
    strategy: result.strategy,
    chunks: result.chunks.map(serializeChunk),
    semantic: result.semantic.map(serializeChunk),
    keyword: result.keyword.map(serializeChunk),
    durationMs: result.timing.elapsedMs,
    timings: {
      embeddingMs: result.timing.embeddingMs,
      semanticMs: result.timing.semanticMs,
      keywordMs: result.timing.keywordMs,
      fusionMs: result.timing.rankingMs,
    },
    tokenEstimate: result.tokenEstimate,
  };
}
