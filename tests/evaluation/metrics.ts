export type RankingObservation = {
  latencyMs: number;
  ranked: string[];
  expected: readonly string[];
};

function observedRecall(ranked: string[], expected: readonly string[], cutoff: number) {
  const found = new Set(ranked.slice(0, cutoff));
  return expected.filter((id) => found.has(id)).length / expected.length;
}

function percentile(values: number[], proportion: number) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * proportion) - 1] ?? 0;
}

export function evaluateRankings(observations: RankingObservation[]) {
  const answerable = observations.filter(({ expected }) => expected.length > 0);
  const mean = (score: (item: RankingObservation) => number) =>
    answerable.reduce((sum, item) => sum + score(item), 0) / (answerable.length || 1);

  return {
    queries: observations.length,
    answerable: answerable.length,
    recall5: mean(({ ranked, expected }) => observedRecall(ranked, expected, 5)),
    recall10: mean(({ ranked, expected }) => observedRecall(ranked, expected, 10)),
    mrr10: mean(({ ranked, expected }) => {
      const index = ranked.slice(0, 10).findIndex((id) => expected.includes(id));
      return index === -1 ? 0 : 1 / (index + 1);
    }),
    p50Ms: percentile(observations.map(({ latencyMs }) => latencyMs), 0.5),
    p95Ms: percentile(observations.map(({ latencyMs }) => latencyMs), 0.95),
  };
}

export type GroundingObservation = {
  cited: string[];
  expected: readonly string[];
  abstained: boolean;
};

export function evaluateGrounding(observations: GroundingObservation[]) {
  let citations = 0;
  let relevantCitations = 0;
  let correctAbstentions = 0;
  for (const { cited, expected, abstained } of observations) {
    const unique = new Set(cited);
    citations += unique.size;
    relevantCitations += [...unique].filter((id) => expected.includes(id)).length;
    correctAbstentions += Number(abstained === (expected.length === 0));
  }
  return {
    citationCount: citations,
    citationPrecision: citations === 0 ? null : relevantCitations / citations,
    abstentionAccuracy: observations.length === 0 ? null : correctAbstentions / observations.length,
  };
}
