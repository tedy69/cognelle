import { describe, expect, it } from "vitest";
import { estimateTokens, normalizePage, splitPages } from "@/server/chunking";

describe("page-aware document splitting", () => {
  it("maps each chunk to exact offsets and keeps the configured overlap", async () => {
    const text = Array.from({ length: 950 }, (_, index) => `word${index}`).join(" ");
    const pages = [
      { page: 1, text: "  Page one.\r\nSecond line. " },
      { page: 2, text },
      { page: 3, text: "   \n " },
    ];
    const chunks = await splitPages(pages);
    expect(chunks[0]).toMatchObject({ page: 1, startOffset: 0, endOffset: 22, text: "Page one.\nSecond line." });
    const split = chunks.filter(({ page }) => page === 2);
    expect(split.length).toBeGreaterThan(1);
    expect(chunks.map(({ ordinal }) => ordinal)).toEqual(chunks.map((_, index) => index));
    expect(split[0].startOffset).toBe(0);
    expect(split.at(-1)?.endOffset).toBe(text.length);
    for (const [index, chunk] of split.entries()) {
      const normalized = normalizePage(text);
      expect(normalized.slice(chunk.startOffset, chunk.endOffset)).toBe(chunk.text);
      expect(chunk.tokenEstimate).toBe(estimateTokens(chunk.text));
      expect(chunk.tokenEstimate).toBeLessThanOrEqual(530);
      if (index > 0) {
        const overlap = normalized.slice(chunk.startOffset, split[index - 1].endOffset);
        expect(estimateTokens(overlap)).toBeGreaterThanOrEqual(35);
        expect(estimateTokens(overlap)).toBeLessThanOrEqual(75);
      }
    }
  });

  it("preserves normalized repeated passage offsets and nullable source pages", async () => {
    const repeated = "Repeating identical reference paragraph.\n\n".repeat(240);
    const chunks = await splitPages([{ page: null, text: repeated }]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const [index, chunk] of chunks.entries()) {
      expect(chunk.page).toBeNull();
      expect(normalizePage(repeated).slice(chunk.startOffset, chunk.endOffset)).toBe(chunk.text);
      if (index > 0) expect(chunk.startOffset).toBeGreaterThan(chunks[index - 1].startOffset);
    }
  });
});
