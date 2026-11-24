import { describe, expect, it } from "vitest";
import { rankFusion, selectContext, type RetrievalChunk } from "@/server/retrieval";

function chunk(id: string, overrides: Partial<RetrievalChunk> = {}): RetrievalChunk {
  return {
    id, documentId: `document-${id}`, name: `${id}.txt`, mime: "text/plain", page: null,
    ordinal: 0, startOffset: 0, endOffset: 100, text: `Text associated with ${id}`, tokenEstimate: 20,
    ...overrides,
  };
}

describe("retrieval ranking and context", () => {
  it("combines branches with reciprocal ranks and retains branch-specific scores", () => {
    const x = chunk("x");
    const y = chunk("y");
    const z = chunk("z");
    const ranked = rankFusion(
      [{ ...x, semanticSimilarity: 0.75 }, { ...y, semanticSimilarity: 0.2 }],
      [{ ...z, keywordRank: 0.9 }, { ...x, keywordRank: 0.05 }],
    );
    expect(ranked.map(({ id }) => id)).toEqual(["x", "z", "y"]);
    expect(ranked[0]).toMatchObject({ semanticSimilarity: 0.75, keywordRank: 0.05, semanticPosition: 1, keywordPosition: 2 });
    expect(ranked[0].rrfScore).toBeCloseTo(1 / 61 + 1 / 62, 9);
  });

  it("breaks matching floating-point scores by chunk ID", () => {
    const ranked = rankFusion([chunk("b")], [chunk("a")]);
    expect(ranked.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("accounts for source overhead, excludes duplicates and overlaps, and fits smaller later sources", () => {
    const first = chunk("a", { page: 2 });
    const tooLarge = chunk("large", { tokenEstimate: 500 });
    const exactCopy = chunk("copied", { text: first.text });
    const overlap = chunk("overlap", { documentId: first.documentId, page: first.page, startOffset: 20, endOffset: 120 });
    const otherPage = chunk("other", { documentId: first.documentId, page: 3 });
    const last = chunk("last");

    const picked = selectContext([first, tooLarge, exactCopy, overlap, otherPage, last], 3, 104);
    expect(picked.chunks.map(({ id }) => id)).toEqual(["a", "other"]);
    expect(picked.tokenEstimate).toBe(104);
    expect(selectContext([first, otherPage], 1, 1000).chunks).toEqual([first]);
  });
});
