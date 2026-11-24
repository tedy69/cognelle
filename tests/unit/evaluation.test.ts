import { describe, expect, it } from "vitest";
import { corpus, queries } from "../evaluation/corpus";
import { evaluateGrounding, evaluateRankings } from "../evaluation/metrics";

describe("evaluation fixtures and metrics", () => {
  it("ships at least 24 unique queries with valid labels and answer criteria", () => {
    expect(queries.length).toBeGreaterThanOrEqual(24);
    expect(new Set(queries.map(({ id }) => id)).size).toBe(queries.length);
    const allowed = new Set(corpus.map(({ id }) => id));
    for (const query of queries) {
      expect(query.answerCriteria).not.toBe("");
      expect(query.expected.every((id) => allowed.has(id))).toBe(true);
      expect(query.expected.length === 0).toBe(query.category === "unsupported");
    }
  });

  it("scores multi-source recall and first relevant rank while retaining all latencies", () => {
    const metrics = evaluateRankings([
      { expected: ["a", "b"], ranked: ["b"], latencyMs: 10 },
      { expected: ["c"], ranked: ["a", "c"], latencyMs: 15 },
      { expected: [], ranked: ["a"], latencyMs: 30 },
    ]);
    expect(metrics).toEqual({
      queries: 3, answerable: 2, recall5: 0.75, recall10: 0.75, mrr10: 0.75,
      p50Ms: 15, p95Ms: 30,
    });
  });

  it("scores unique cited sources and distinguishes unavailable precision", () => {
    expect(evaluateGrounding([
      { cited: ["a", "a", "b"], expected: ["a"], abstained: false },
      { cited: [], expected: [], abstained: true },
      { cited: ["c"], expected: [], abstained: false },
    ])).toEqual({ citationCount: 3, citationPrecision: 1 / 3, abstentionAccuracy: 2 / 3 });
    expect(evaluateGrounding([])).toEqual({ citationCount: 0, citationPrecision: null, abstentionAccuracy: null });
  });
});
