import type { Pool, PoolClient } from "pg";
import { embedQuery, embeddingProfile } from "./ai";
import { getPool } from "./db";
import { AppError, missing } from "./errors";
import type { DocumentMime } from "./storage";

export type RetrievalStrategy = "semantic" | "keyword" | "hybrid";
export type RetrievalChunk = {
  id: string;
  documentId: string;
  name: string;
  mime: DocumentMime;
  page: number | null;
  ordinal: number;
  startOffset: number;
  endOffset: number;
  text: string;
  tokenEstimate: number;
  semanticSimilarity?: number;
  keywordRank?: number;
  rrfScore?: number;
  semanticPosition?: number;
  keywordPosition?: number;
};
export type RetrievalOptions = {
  workspaceId: string;
  query: string;
  documentIds?: string[];
  strategy?: RetrievalStrategy;
  topK?: number;
  candidateCount?: number;
  rrfK?: number;
  contextBudget?: number;
  minSimilarity?: number;
  signal?: AbortSignal;
  scopePolicy?: "available";
};
export type RetrievalResult = {
  strategy: RetrievalStrategy;
  chunks: RetrievalChunk[];
  semantic: RetrievalChunk[];
  keyword: RetrievalChunk[];
  tokenEstimate: number;
  timing: { elapsedMs: number; semanticMs: number; keywordMs: number; embeddingMs: number; rankingMs: number };
  candidateCount: number;
};

export function rankFusion(semantic: RetrievalChunk[], keyword: RetrievalChunk[], k = 60) {
  const ranked = new Map<string, RetrievalChunk>();
  semantic.forEach((chunk, index) => {
    ranked.set(chunk.id, { ...chunk, semanticPosition: index + 1, rrfScore: 1 / (k + index + 1) });
  });
  keyword.forEach((chunk, index) => {
    const previous = ranked.get(chunk.id);
    ranked.set(chunk.id, {
      ...previous,
      ...chunk,
      keywordPosition: index + 1,
      rrfScore: (previous?.rrfScore ?? 0) + 1 / (k + index + 1),
    });
  });
  return [...ranked.values()].sort((a, b) => (b.rrfScore ?? 0) - (a.rrfScore ?? 0) || a.id.localeCompare(b.id));
}

const sourceBlockOverhead = 32;

export function selectContext(ranked: RetrievalChunk[], topK = 5, contextBudget = 3000) {
  const selected: RetrievalChunk[] = [];
  const texts = new Set<string>();
  let tokenEstimate = 0;
  for (const chunk of ranked) {
    if (selected.length >= topK) break;
    const cost = chunk.tokenEstimate + sourceBlockOverhead;
    if (tokenEstimate + cost > contextBudget) continue;
    const normalized = chunk.text.replace(/\s+/gu, " ").trim();
    if (texts.has(normalized)) continue;
    const overlaps = selected.some((previous) => {
      if (chunk.documentId !== previous.documentId || chunk.page !== previous.page) return false;
      const intersection = Math.min(chunk.endOffset, previous.endOffset) - Math.max(chunk.startOffset, previous.startOffset);
      const shortest = Math.min(chunk.endOffset - chunk.startOffset, previous.endOffset - previous.startOffset);
      return intersection > 0 && intersection / shortest >= 0.65;
    });
    if (overlaps) continue;
    texts.add(normalized);
    selected.push(chunk);
    tokenEstimate += cost;
  }
  return { chunks: selected, tokenEstimate };
}

export async function validateDocumentScope(
  workspaceId: string, ids?: readonly string[] | null, db: Pool | PoolClient = getPool(),
) {
  if (ids == null) return null;
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const { rows } = await db.query<{ status: string }>(`
    SELECT status FROM documents WHERE workspace_id=$1 AND id=ANY($2::uuid[])
  `, [workspaceId, unique]);
  if (rows.length !== unique.length) throw missing("Selected source");
  if (rows.some(({ status }) => status !== "ready")) {
    throw new AppError("SOURCE_NOT_READY", "Wait for the selected sources to finish indexing.", 409);
  }
  return unique;
}

const projection = `
  c.id, c.document_id AS "documentId", d.name, d.mime, c.page, c.ordinal,
  c.start_offset AS "startOffset", c.end_offset AS "endOffset", c.text, c.token_estimate AS "tokenEstimate"
`;
const eligible = `
  FROM document_chunks c
  JOIN documents d ON d.id=c.document_id AND d.workspace_id=c.workspace_id
  WHERE c.workspace_id=$1 AND ($2::uuid[] IS NULL OR c.document_id=ANY($2::uuid[]))
    AND d.status='ready' AND d.active_version=c.version
`;

export async function hasKnowledgeMatch(
  workspaceId: string, documentIds: string[] | null, terms: string[], identifiers: string[],
) {
  if (!terms.length || (terms.length < 2 && !identifiers.length) || documentIds?.length === 0) return false;
  const query = terms.map((term) => `"${term}"`).join(" OR ");
  const result = await getPool().query(`
    SELECT 1 ${eligible}
      AND c.search_vector @@ websearch_to_tsquery('simple', $3)
      AND (
        EXISTS (
          SELECT 1 FROM unnest($5::text[]) AS id(value)
          WHERE c.search_vector @@ phraseto_tsquery('simple', id.value)
        )
        OR (
          SELECT count(*) FROM unnest($4::text[]) AS term(value)
          WHERE c.search_vector @@ phraseto_tsquery('simple', term.value)
        ) >= 2
      )
    LIMIT 1
  `, [workspaceId, documentIds, query, terms, identifiers]);
  return Boolean(result.rowCount);
}

export async function retrieve(options: RetrievalOptions): Promise<RetrievalResult> {
  const {
    workspaceId, query, documentIds, strategy = "hybrid", topK = 5, candidateCount = 20,
    rrfK = 60, contextBudget = 3000, minSimilarity, signal, scopePolicy,
  } = options;
  const start = performance.now();
  const scope = scopePolicy === "available" ? documentIds ?? null : await validateDocumentScope(workspaceId, documentIds);
  const pool = getPool();
  let semanticMs = 0;
  let keywordMs = 0;
  let embeddingMs = 0;
  signal?.throwIfAborted();
  const hasSources = scope === null || scope.length > 0
    ? Boolean((await pool.query(`SELECT 1 ${eligible} LIMIT 1`, [workspaceId, scope])).rowCount)
    : false;

  const semanticBranch = async (): Promise<RetrievalChunk[]> => {
    if (!hasSources || strategy === "keyword") return [];
    let started = performance.now();
    const embedding = await embedQuery(workspaceId, query, signal);
    embeddingMs = performance.now() - started;
    signal?.throwIfAborted();
    started = performance.now();
    const { rows } = await pool.query<RetrievalChunk>(`
      SELECT ${projection}, 1 - (c.embedding <=> $3::vector) AS "semanticSimilarity"
      ${eligible} AND c.profile=$4
        AND ($5::double precision IS NULL OR 1 - (c.embedding <=> $3::vector) >= $5)
      ORDER BY c.embedding <=> $3::vector, c.id
      LIMIT $6
    `, [workspaceId, scope, JSON.stringify(embedding), embeddingProfile(), minSimilarity ?? null, candidateCount]);
    semanticMs = performance.now() - started;
    return rows.map((chunk, index) => ({ ...chunk, semanticPosition: index + 1 }));
  };

  const keywordBranch = async (): Promise<RetrievalChunk[]> => {
    if (!hasSources || strategy === "semantic") return [];
    const started = performance.now();
    const tsQuery = "websearch_to_tsquery('simple', $3)";
    const { rows } = await pool.query<RetrievalChunk>(`
      SELECT ${projection}, ts_rank_cd(c.search_vector, ${tsQuery}) AS "keywordRank"
      ${eligible} AND c.search_vector @@ ${tsQuery}
      ORDER BY "keywordRank" DESC, c.id
      LIMIT $4
    `, [workspaceId, scope, query, candidateCount]);
    keywordMs = performance.now() - started;
    return rows.map((chunk, index) => ({ ...chunk, keywordPosition: index + 1 }));
  };

  const [semantic, keyword] = await Promise.all([semanticBranch(), keywordBranch()]);
  signal?.throwIfAborted();
  const rankStart = performance.now();
  const ranked = strategy === "hybrid" ? rankFusion(semantic, keyword, rrfK) : strategy === "semantic" ? semantic : keyword;
  const context = selectContext(ranked, topK, contextBudget);
  const timing = {
    semanticMs, keywordMs, embeddingMs,
    rankingMs: performance.now() - rankStart,
    elapsedMs: performance.now() - start,
  };
  return { strategy, ...context, semantic, keyword, timing, candidateCount: ranked.length };
}

export async function recordRetrieval(workspaceId: string, result: RetrievalResult, config: Omit<RetrievalOptions, "query" | "signal" | "workspaceId" | "documentIds">) {
  await getPool().query(
    "INSERT INTO retrieval_runs(workspace_id,strategy,info) VALUES($1,$2,$3::jsonb)",
    [workspaceId, result.strategy, JSON.stringify({
      ...config, semantic: result.semantic.length, keyword: result.keyword.length,
      final: result.chunks.length, tokenEstimate: result.tokenEstimate, timing: result.timing,
    })],
  );
}
