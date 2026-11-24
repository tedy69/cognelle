import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { createFixtureWorkspace, prepareTestEnvironment, removeFixtureWorkspace } from "../fixtures/database";

const documentCount = 6;
const chunksPerDocument = 150;

async function stageDocuments(
  client: PoolClient,
  workspaceId: string,
  profile: string,
  embedding: (text: string) => number[],
) {
  for (let document = 0; document < documentCount; document++) {
    const documentId = randomUUID();
    const rows = Array.from({ length: chunksPerDocument }, (_, ordinal) => {
      const identifier = ordinal === 70 ? "PLAN-472" : `NOTE ${document}-${ordinal}`;
      const text = `${identifier} chapter summary and worked example with synthetic operational guidance.`;
      return { ordinal, text, vector: JSON.stringify(embedding(text)) };
    });
    await client.query(
      `INSERT INTO documents(id,workspace_id,name,mime,bytes,sha256,storage_key,status,pages,active_version)
       VALUES ($1,$2,$3,'text/plain',10000,$4,$5,'ready',1,1)`,
      [documentId, workspaceId, `Plan sample ${document}.txt`, createHash("sha256").update(documentId).digest("hex"), randomUUID()],
    );
    await client.query(
      `INSERT INTO document_chunks(workspace_id,document_id,version,ordinal,start_offset,end_offset,text,token_estimate,embedding,profile)
       SELECT $1,$2,1,q.ordinal,q.ordinal*100,q.ordinal*100+length(q.text),q.text,24,q.vector::vector,$3
       FROM jsonb_to_recordset($4::jsonb) AS q(ordinal int, text text, vector text)`,
      [workspaceId, documentId, profile, JSON.stringify(rows)],
    );
  }
}

async function explain() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Set TEST_DATABASE_URL for a migrated, disposable cognelle_eval database.");
  const cleanUploadRoot = await prepareTestEnvironment(url, "test");
  const { getPool, transaction } = await import("../../src/server/db");
  const { deterministicEmbedding, embeddingProfile } = await import("../../src/server/ai");
  const pool = getPool();
  const fixtures: Awaited<ReturnType<typeof createFixtureWorkspace>>[] = [];
  try {
    for (let index = 0; index < 2; index++) {
      const fixture = await createFixtureWorkspace(pool, "Cognelle explain fixture");
      fixtures.push(fixture);
      await transaction((client) => stageDocuments(client, fixture.workspaceId, embeddingProfile(), deterministicEmbedding));
    }
    await pool.query("ANALYZE documents, document_chunks");
    const eligible = `
      FROM document_chunks c
      JOIN documents d ON d.id=c.document_id AND d.workspace_id=c.workspace_id
      WHERE c.workspace_id=$1 AND ($2::uuid[] IS NULL OR c.document_id=ANY($2::uuid[]))
        AND d.status='ready' AND d.active_version=c.version
    `;
    const vector = JSON.stringify(deterministicEmbedding("PLAN-472"));
    const semanticSql = `
      EXPLAIN (ANALYZE, BUFFERS)
      SELECT c.id,c.document_id,d.name,c.page,c.start_offset,c.end_offset,c.text,c.token_estimate,1-(c.embedding <=> $3::vector)
      ${eligible} AND c.profile=$4
        AND ($5::double precision IS NULL OR 1-(c.embedding <=> $3::vector) >= $5)
      ORDER BY c.embedding <=> $3::vector,c.id LIMIT $6
    `;
    const keywordSql = `
      EXPLAIN (ANALYZE, BUFFERS)
      SELECT c.id,c.document_id,d.name,c.page,c.start_offset,c.end_offset,c.text,c.token_estimate,
        ts_rank_cd(c.search_vector,websearch_to_tsquery('simple',$3)) AS rank
      ${eligible} AND c.search_vector @@ websearch_to_tsquery('simple',$3)
      ORDER BY rank DESC,c.id LIMIT $4
    `;
    const workspaceId = fixtures[0].workspaceId;
    const plans = await Promise.all([
      pool.query<{ "QUERY PLAN": string }>(semanticSql, [workspaceId, null, vector, embeddingProfile(), null, 20]),
      pool.query<{ "QUERY PLAN": string }>(keywordSql, [workspaceId, null, "PLAN-472", 20]),
    ]);
    console.log(`${2 * documentCount * chunksPerDocument} indexed passages, ${documentCount * chunksPerDocument} in query scope.`);
    for (const [index, plan] of plans.entries()) {
      const label = index === 0 ? "Exact cosine" : "Keyword";
      const lines = plan.rows.map((row) => row["QUERY PLAN"].replace(/'\[[\d.,-]+\]'::vector/g, "[fixture vector]"));
      console.log(`\n${label}\n${lines.join("\n")}`);
    }
  } finally {
    try {
      for (const fixture of fixtures) await removeFixtureWorkspace(pool, fixture);
    } finally {
      await pool.end();
      await cleanUploadRoot();
    }
  }
}

explain().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cognelle plan analysis failed.");
  process.exitCode = 1;
});
