import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { AppError } from "./errors";

export const maxExtractedCharacters = 500_000;
const maxChunks = 750;

export type ExtractedPage = { page: number | null; text: string };
export type PreparedChunk = ExtractedPage & {
  ordinal: number;
  startOffset: number;
  endOffset: number;
  tokenEstimate: number;
};

// The estimate combines a bytes-per-token approximation with a lexical lower bound.
export function estimateTokens(text: string) {
  if (!text.trim()) return 0;
  const lexical = text.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)?.length ?? 0;
  return Math.max(Math.ceil(Buffer.byteLength(text) / 3.5), lexical);
}

export function normalizePage(text: string) {
  return text.replace(/\r\n?/gu, "\n").replace(/\u0000/gu, "").trim();
}

export async function splitPages(pages: ExtractedPage[], chunkSize = 512, chunkOverlap = 64) {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    lengthFunction: estimateTokens,
    separators: ["\n\n", "\n", ". ", " ", ""],
  });
  const chunks: PreparedChunk[] = [];
  let totalCharacters = 0;
  for (const { page, text: rawText } of pages) {
    const text = normalizePage(rawText);
    totalCharacters += text.length;
    if (totalCharacters > maxExtractedCharacters) {
      throw new AppError("TEXT_LIMIT", "This document contains too much text to index.", 413);
    }
    if (!text) continue;
    let previousStart = -1;
    let previousEnd = 0;
    for (const passage of await splitter.splitText(text)) {
      // Restrict lookup to the suffix that the configured overlap could retain.
      const overlapStart = Math.max(previousStart + 1, previousEnd - Math.max(320, chunkOverlap * 5));
      const startOffset = text.indexOf(passage, overlapStart);
      if (startOffset < 0) {
        throw new AppError("SOURCE_MAPPING_FAILED", "Cognelle could not map passages back to their source.", 422);
      }
      const endOffset = startOffset + passage.length;
      chunks.push({ page, text: passage, startOffset, endOffset, ordinal: chunks.length, tokenEstimate: estimateTokens(passage) });
      if (chunks.length > maxChunks) {
        throw new AppError("CHUNK_LIMIT", "This document contains too many passages to index.", 413);
      }
      previousStart = startOffset;
      previousEnd = endOffset;
    }
  }
  return chunks;
}
