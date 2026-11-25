import { streamText } from "ai";
import type { Citation } from "../../src/lib/contracts";
import { byteStream, createFixtureWorkspace, prepareTestEnvironment, removeFixtureWorkspace } from "../fixtures/database";
import { processFixtureRun } from "../fixtures/ingestion";
import { corpus, queries, type EvaluationQuery } from "./corpus";
import { evaluateGrounding, evaluateRankings, type GroundingObservation, type RankingObservation } from "./metrics";

const strategies = ["semantic", "keyword", "hybrid"] as const;
const smokeIds = new Set(["exact-01", "adversarial-02", "unsupported-02"]);

export async function runEvaluation(provider: "test" | "gemini") {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Set TEST_DATABASE_URL for a migrated, disposable evaluation database.");
  if (provider === "gemini" && (!process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.COGNELLE_LIVE_SMOKE !== "true")) {
    throw new Error("To send the synthetic fixtures to Gemini, set COGNELLE_LIVE_SMOKE=true and GOOGLE_GENERATIVE_AI_API_KEY for an eligible account.");
  }

  const cleanUploadRoot = await prepareTestEnvironment(url, provider);
  const { getPool } = await import("../../src/server/db");
  const { importDocument, getDocument } = await import("../../src/server/documents");
  const { stopQueue } = await import("../../src/server/jobs");
  const { retrieve } = await import("../../src/server/retrieval");
  const { getChatModel } = await import("../../src/server/ai");
  const { serializeChunk } = await import("../../src/server/http/retrieval");
  const { GROUNDING_INSTRUCTIONS, NO_EVIDENCE, generationPrompt, citedSources, groundedParagraph } = await import("../../src/server/http/grounding");
  const pool = getPool();
  const evaluationQueries: EvaluationQuery[] = provider === "test" || process.env.COGNELLE_LIVE_FULL === "true"
    ? queries
    : queries.filter(({ id }) => smokeIds.has(id));

  let fixture: Awaited<ReturnType<typeof createFixtureWorkspace>> | undefined;
  try {
    fixture = await createFixtureWorkspace(pool, "Cognelle bilingual evaluation");
    const { workspaceId } = fixture;
    const ids = new Map<string, string>();
    for (const file of corpus) {
      const { document } = await importDocument(workspaceId, { name: file.filename, stream: byteStream(file.text) });
      await processFixtureRun(pool, document.id);
      const status = await getDocument(workspaceId, document.id);
      if (status.status !== "ready") throw new Error(`Fixture ${file.id} did not ingest (${status.errorCode ?? status.status}).`);
      ids.set(document.id, file.id);
    }

    const samples = new Map<string, RankingObservation[]>(strategies.map((strategy) => [strategy, []]));
    for (const strategy of strategies) {
      await retrieve({ workspaceId, strategy, query: "warm-up", topK: 10, candidateCount: 20, contextBudget: 8000 });
    }
    for (const query of evaluationQueries) {
      for (const strategy of strategies) {
        const result = await retrieve({
          workspaceId, strategy, query: query.text, topK: 10, candidateCount: 20, contextBudget: 8000,
        });
        const ranked = [...new Set(result.chunks.flatMap(({ documentId }) => {
          const label = ids.get(documentId);
          return label ? [label] : [];
        }))];
        samples.get(strategy)?.push({ latencyMs: result.timing.elapsedMs, ranked, expected: query.expected });
      }
    }

    const grounding: GroundingObservation[] = [];
    const answers = [];
    for (const query of evaluationQueries) {
      const result = await retrieve({
        workspaceId, strategy: "hybrid", query: query.text,
        ...(provider === "test" ? { minSimilarity: 0.01 } : {}),
      });
      const sources: Citation[] = result.chunks.map((chunk, index) => {
        const { text: excerpt, rank: number, ...metadata } = serializeChunk(chunk, index);
        return { ...metadata, number, excerpt, available: true };
      });
      let answer = NO_EVIDENCE;
      let generationMs: number | null = null;
      if (sources.length) {
        const started = performance.now();
        const generation = streamText({
          model: getChatModel({ evidence: result.chunks, prompt: query.text }),
          instructions: GROUNDING_INSTRUCTIONS,
          prompt: generationPrompt(query.text, [], sources),
          maxOutputTokens: 1400,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(75_000),
        });
        answer = (await generation.text).split(/\n[\t \r]*\n/u)
          .flatMap((paragraph) => groundedParagraph(paragraph, sources)?.text ?? [])
          .join("\n\n") || NO_EVIDENCE;
        generationMs = Math.round(performance.now() - started);
      }
      const cited = citedSources(answer, sources).map(({ documentId }) => ids.get(documentId) ?? "unmapped");
      const abstained = cited.length === 0 && /enough information|don.t have enough|does not contain|cannot find|tidak (cukup|mencantumkan|menyebutkan|memuat|dapat)|informasi yang cukup/i.test(answer);
      grounding.push({ cited, expected: query.expected, abstained });
      answers.push({ query: query.id, answer, expected: query.answerCriteria, cited, abstained, generationMs });
    }

    const report = Object.fromEntries(strategies.map((strategy) => [strategy, evaluateRankings(samples.get(strategy) ?? [])]));
    console.log(JSON.stringify({
      mode: provider === "test" ? "PostgreSQL retrieval with deterministic test embeddings and generation" : "PostgreSQL retrieval with live Gemini embeddings and generation",
      fixtureDocuments: corpus.length,
      strategies: report,
      grounding: {
        ...evaluateGrounding(grounding),
        methodology: "Document labels for citation precision and phrase matching for abstention. Answer text requires human review.",
      },
      ...(provider === "gemini" ? { answers } : {}),
    }, null, 2));
  } finally {
    try {
      if (fixture) await removeFixtureWorkspace(pool, fixture);
    } finally {
      await stopQueue();
      await pool.end();
      await cleanUploadRoot();
    }
  }
}
