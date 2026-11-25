import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { byteStream, createFixtureWorkspace, prepareTestEnvironment, removeFixtureWorkspace } from "../fixtures/database";
import { mostRecentRun, processFixtureRun } from "../fixtures/ingestion";
import { makeFixturePdf } from "../fixtures/pdf";
import { csvFixture, noteFixture, pastedFixture, wordFixture } from "../fixtures/sources";

const databaseUrl = process.env.TEST_DATABASE_URL;
type Workspace = Awaited<ReturnType<typeof createFixtureWorkspace>>;

async function embeddingUsage(pool: Pool, workspaceId: string) {
  const { rows: [usage] } = await pool.query<{ units: number }>(
    "SELECT coalesce(sum(units), 0)::int AS units FROM usage_events WHERE workspace_id = $1 AND kind = 'embedding'",
    [workspaceId],
  );
  return usage.units;
}


describe.skipIf(!databaseUrl)("Cognelle PostgreSQL integration", () => {
  let pool: Pool;
  let first: Workspace;
  let second: Workspace;
  let cleanUploadRoot: () => Promise<void>;

  beforeAll(async () => {
    cleanUploadRoot = await prepareTestEnvironment(databaseUrl!, "test");
    const { getPool } = await import("@/server/db");
    pool = getPool();
    first = await createFixtureWorkspace(pool);
    second = await createFixtureWorkspace(pool);
  });

  afterAll(async () => {
    const { stopQueue } = await import("@/server/jobs");
    try {
      if (first) await removeFixtureWorkspace(pool, first);
      if (second) await removeFixtureWorkspace(pool, second);
    } finally {
      await stopQueue();
      await pool?.end();
      await cleanUploadRoot?.();
    }
  });

  it("runs on PostgreSQL 17 or newer with a real 768-dimensional pgvector column", async () => {
    const { rows: [version] } = await pool.query<{ server_version_num: string }>("SHOW server_version_num");
    expect(Number(version.server_version_num)).toBeGreaterThanOrEqual(170000);
    const { rows: [schema] } = await pool.query<{ type: string; extension: string }>(`
      SELECT format_type(a.atttypid, a.atttypmod) AS type, e.extversion AS extension
      FROM pg_attribute a CROSS JOIN pg_extension e
      WHERE a.attrelid = 'document_chunks'::regclass AND a.attname = 'embedding' AND e.extname = 'vector'
    `);
    expect(schema).toMatchObject({ type: "vector(768)", extension: expect.any(String) });
    const { rows: [index] } = await pool.query<{ indexdef: string }>(`
      SELECT indexdef FROM pg_indexes
      WHERE tablename = 'document_chunks' AND indexname = 'document_chunks_embedding_hnsw_idx'
    `);
    expect(index?.indexdef).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
  });

  it("migrates legacy conversations and backfills only cited assistant responses", async () => {
    const { transaction } = await import("@/server/db");
    const migration = await readFile(new URL("../../drizzle/0003_intelligence_modes.sql", import.meta.url), "utf8");
    await transaction(async (client) => {
      await client.query(`
        CREATE TEMP TABLE conversations(id uuid PRIMARY KEY) ON COMMIT DROP;
        CREATE TEMP TABLE messages(id uuid PRIMARY KEY, workspace_id uuid, role text) ON COMMIT DROP;
        CREATE TEMP TABLE message_sources(workspace_id uuid, message_id uuid) ON COMMIT DROP;
      `);
      const workspaceId = randomUUID();
      const cited = randomUUID();
      const uncited = randomUUID();
      const user = randomUUID();
      await client.query("INSERT INTO conversations (id) VALUES ($1)", [randomUUID()]);
      await client.query(`
        INSERT INTO messages (id, workspace_id, role) VALUES
          ($1, $4, 'assistant'), ($2, $4, 'assistant'), ($3, $4, 'user')
      `, [cited, uncited, user, workspaceId]);
      await client.query("INSERT INTO message_sources (workspace_id, message_id) VALUES ($1, $2), ($1, $3)", [
        workspaceId, cited, user,
      ]);

      for (const statement of migration.split("--> statement-breakpoint")) {
        await client.query(statement);
      }
      const preferences = await client.query("SELECT mode, document_ids FROM conversations");
      expect(preferences.rows).toEqual([{ mode: "auto", document_ids: null }]);
      const metadata = await client.query<{ id: string; mode: string | null; kind: string | null }>(
        "SELECT id, intelligence_mode AS mode, answer_kind AS kind FROM messages",
      );
      expect(metadata.rows).toEqual(expect.arrayContaining([
        { id: cited, mode: "knowledge", kind: "grounded" },
        { id: uncited, mode: null, kind: null },
        { id: user, mode: null, kind: null },
      ]));
    });
  });

  it("publishes a PDF atomically and returns exact page provenance for all retrieval strategies", async () => {
    const { getDocument, importDocument } = await import("@/server/documents");
    const { retrieve } = await import("@/server/retrieval");
    const { shouldRetrieve } = await import("@/server/http/chat-policy");
    const needle = "HM-291 lighthouse mirrors illuminate a north star each Tuesday.";
    const { document } = await importDocument(first.workspaceId, {
      name: "two distinct pages.pdf",
      stream: byteStream(makeFixturePdf(["Bamboo signal inventory on page one.", needle])),
    });
    expect(document.status).toBe("queued");
    const scope = { workspaceId: first.workspaceId, query: needle, documentIds: [document.id] };
    expect((await retrieve({ workspaceId: first.workspaceId, query: needle, strategy: "keyword" })).chunks).toEqual([]);
    await expect(retrieve({ ...scope, strategy: "keyword" })).rejects.toMatchObject({ code: "SOURCE_NOT_READY" });

    await processFixtureRun(pool, document.id);
    expect(await getDocument(first.workspaceId, document.id)).toMatchObject({ status: "ready", pages: 2 });
    const versions = await pool.query<{ page: number; version: number; dimensions: number }>(
      "SELECT page, version, vector_dims(embedding) AS dimensions FROM document_chunks WHERE document_id=$1 ORDER BY ordinal",
      [document.id],
    );
    expect(versions.rows).toEqual([{ page: 1, version: 1, dimensions: 768 }, { page: 2, version: 1, dimensions: 768 }]);
    const automatic = { mode: "auto", documentIds: null } as const;
    expect(await shouldRetrieve(first.workspaceId, automatic, "HM-291")).toBe(true);
    expect(await shouldRetrieve(first.workspaceId, automatic, "How do I boil an egg?")).toBe(false);
    expect(await shouldRetrieve(second.workspaceId, automatic, "HM-291")).toBe(false);

    for (const strategy of ["semantic", "keyword", "hybrid"] as const) {
      const result = await retrieve({ ...scope, strategy });
      const match = result.chunks[0];
      expect(match).toMatchObject({ documentId: document.id, page: 2, text: needle });
      if (strategy === "semantic") expect(match.semanticSimilarity).toBeCloseTo(1, 5);
      if (strategy === "keyword") expect(match.keywordRank).toBeGreaterThan(0);
      if (strategy === "hybrid") expect(match.rrfScore).toBeGreaterThan(0);
    }

    const indexed = await retrieve({ ...scope, strategy: "semantic", vectorSearch: "hnsw", candidateCount: 1, topK: 1 });
    expect(indexed.chunks).toHaveLength(1);
    expect(indexed.chunks[0]).toMatchObject({ documentId: document.id, page: 2 });

    await expect(pool.query("UPDATE document_chunks SET embedding='[1,0]'::vector WHERE document_id=$1", [document.id]))
      .rejects.toMatchObject({ message: expect.stringMatching(/expected 768 dimensions/) });
    expect((await retrieve({ ...scope, documentIds: [], strategy: "hybrid" })).chunks).toEqual([]);
  });

  it("deduplicates simultaneous uploads within one workspace and keeps identical copies isolated", async () => {
    const { getDocument, importDocument, readDocument } = await import("@/server/documents");
    const { retrieve } = await import("@/server/retrieval");
    const upload = (name: string) => ({ name, stream: byteStream("Unique amber trident fixture OY-309.") });
    const before = await embeddingUsage(pool, first.workspaceId);
    const copies = await Promise.all([
      importDocument(first.workspaceId, upload("copy-one.txt")),
      importDocument(first.workspaceId, upload("copy-two.txt")),
    ]);
    expect(copies.map(({ duplicate }) => duplicate).sort()).toEqual([false, true]);
    expect(copies[0].document.id).toBe(copies[1].document.id);
    const outside = await importDocument(second.workspaceId, upload("copy-one.txt"));
    expect(outside.duplicate).toBe(false);
    expect(outside.document.id).not.toBe(copies[0].document.id);
    await processFixtureRun(pool, copies[0].document.id);
    await processFixtureRun(pool, outside.document.id);
    const duplicate = await importDocument(first.workspaceId, upload("duplicate after indexing.txt"));
    expect(duplicate).toMatchObject({ duplicate: true, document: { id: copies[0].document.id } });
    expect(await embeddingUsage(pool, first.workspaceId)).toBe(before + 1);
    await expect(getDocument(first.workspaceId, outside.document.id)).rejects.toMatchObject({ status: 404 });
    await expect(readDocument(first.workspaceId, outside.document.id)).rejects.toMatchObject({ status: 404 });

    const query = "OY-309";
    expect((await retrieve({ workspaceId: first.workspaceId, query, strategy: "keyword" })).chunks
      .map(({ documentId }) => documentId)).toEqual([copies[0].document.id]);
    await expect(retrieve({ workspaceId: first.workspaceId, query, strategy: "hybrid", documentIds: [outside.document.id] }))
      .rejects.toMatchObject({ status: 404 });
  });

  it("normalizes DOCX, CSV, notes and pasted text into searchable indexed sources", async () => {
    const { importDocument, importTextSource, getDocument } = await import("@/server/documents");
    const { retrieve } = await import("@/server/retrieval");
    const fixture = await createFixtureWorkspace(pool);
    const { workspaceId } = fixture;
    try {
      const { document: word } = await importDocument(workspaceId, {
        name: "knowledge-window.docx", stream: byteStream(await wordFixture()),
      });
      const { document: csv } = await importDocument(workspaceId, {
        name: "knowledge-register.csv", stream: byteStream(csvFixture),
      });
      const { document: note } = await importTextSource(workspaceId, {
        sourceType: "note", name: "Inspection note", text: noteFixture,
      });
      const { document: pasted } = await importTextSource(workspaceId, {
        sourceType: "pasted_text", name: "Filter reference", text: pastedFixture,
      });
      for (const [{ id }, sourceType, query, excerpt] of [
        [word, "docx", "LANTERN-47", "14:25 UTC"],
        [csv, "csv", "BIRCH-69", "Inspect valve 7, then sign the register."],
        [note, "note", "NIGHTJAR-38", "every seventeen minutes"],
        [pasted, "pasted_text", "WILLOW-28", "three approved spare filters"],
      ] as const) {
        await processFixtureRun(pool, id);
        expect(await getDocument(workspaceId, id)).toMatchObject({ status: "ready", sourceType });
        const result = await retrieve({ workspaceId, query, documentIds: [id], strategy: "keyword" });
        expect(result.chunks[0]).toMatchObject({ documentId: id, text: expect.stringContaining(excerpt) });
      }
      expect(await embeddingUsage(pool, workspaceId)).toBe(4);
    } finally {
      await removeFixtureWorkspace(pool, fixture);
    }
  });

  it("keeps temporary sources outside the Library and accessible only to their owner", async () => {
    const { createTemporaryAttachment, getTemporaryAttachment, getChatAttachments, deleteTemporaryAttachment } = await import("@/server/attachments");
    const { listDocuments } = await import("@/server/documents");
    const fixture = await createFixtureWorkspace(pool);
    const { workspaceId, userId } = fixture;
    try {
      const attachment = await createTemporaryAttachment(workspaceId, userId, {
        name: "conversation-window.docx", stream: byteStream(await wordFixture()),
      });
      expect(attachment).toMatchObject({ name: "conversation-window.docx", sourceType: "docx" });
      expect(Date.parse(String(attachment.expiresAt))).toBeGreaterThan(Date.now());
      expect(await listDocuments(workspaceId)).toEqual([]);
      expect(await embeddingUsage(pool, workspaceId)).toBe(0);
      expect(await getTemporaryAttachment(workspaceId, userId, attachment.id)).toMatchObject({ id: attachment.id });
      const attached = await getChatAttachments(workspaceId, userId, [attachment.id]);
      expect(attached).toEqual([expect.objectContaining({ id: attachment.id, text: expect.stringContaining("14:25 UTC") })]);
      await expect(getTemporaryAttachment(workspaceId, second.userId, attachment.id)).rejects.toMatchObject({ status: 404 });
      await expect(getChatAttachments(second.workspaceId, second.userId, [attachment.id])).rejects.toMatchObject({ status: 404 });

      const expiring = await createTemporaryAttachment(workspaceId, userId, {
        name: "expiring memo.txt", stream: byteStream("Synthetic expired memo."),
      });
      await pool.query("UPDATE temporary_attachments SET expires_at=now()-interval '1 minute' WHERE id=$1", [expiring.id]);
      await expect(getTemporaryAttachment(workspaceId, userId, expiring.id)).rejects.toMatchObject({ status: 404 });

      await deleteTemporaryAttachment(workspaceId, userId, attachment.id);
      await expect(getChatAttachments(workspaceId, userId, [attachment.id])).rejects.toMatchObject({ status: 404 });
      expect(await listDocuments(workspaceId)).toEqual([]);
    } finally {
      await removeFixtureWorkspace(pool, fixture);
    }
  });

  it("keeps a failed run unpublished, advances the attempt on retry and prevents resurrection on delete", async () => {
    const { deleteDocument, getDocument, importDocument, retryDocument } = await import("@/server/documents");
    const { initializeQueue, ingestionQueue } = await import("@/server/jobs");
    const { processRun } = await import("@/server/ingestion");
    const { document } = await importDocument(first.workspaceId, {
      name: "invalid structure.pdf", stream: byteStream("%PDF-1.4\nThis fixture has no page tree.\n%%EOF\n"),
    });
    await processFixtureRun(pool, document.id).catch(() => {});
    expect(await getDocument(first.workspaceId, document.id)).toMatchObject({ status: "failed", errorCode: expect.any(String) });
    expect((await pool.query("SELECT id FROM document_chunks WHERE document_id=$1", [document.id])).rowCount).toBe(0);
    expect(await retryDocument(first.workspaceId, document.id)).toMatchObject({ id: document.id, status: "queued" });
    const retry = await mostRecentRun(pool, document.id);
    expect(retry).toMatchObject({ stage: "queued", version: 2 });
    await Promise.allSettled([processRun(retry.id), deleteDocument(first.workspaceId, document.id)]);
    await (await initializeQueue()).deleteJob(ingestionQueue, retry.id);
    await expect(getDocument(first.workspaceId, document.id)).rejects.toMatchObject({ status: 404 });
    expect((await pool.query("SELECT id FROM document_chunks WHERE document_id=$1", [document.id])).rowCount).toBe(0);
    expect((await pool.query("SELECT id FROM ingestion_runs WHERE document_id=$1", [document.id])).rowCount).toBe(0);
  });

  it("isolates conversation history even between members of the same workspace", async () => {
    const { createConversation, getConversation, listConversations } = await import("@/server/conversations");
    await pool.query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,'member')", [first.workspaceId, second.userId]);
    const own = await createConversation(first.workspaceId, first.userId, "Owner notes");
    expect(await getConversation(first.workspaceId, first.userId, own.id))
      .toMatchObject({ conversation: { id: own.id }, messages: [] });
    expect(await listConversations(first.workspaceId, second.userId)).toEqual([]);
    await expect(getConversation(first.workspaceId, second.userId, own.id)).rejects.toMatchObject({ status: 404 });
    await expect(getConversation(second.workspaceId, second.userId, own.id)).rejects.toMatchObject({ status: 404 });
  });

  it("persists conversation mode, source scope and each assistant response kind", async () => {
    const { createConversation, finishChat, getConversation, reserveChat, updateConversation } = await import("@/server/conversations");
    const { importDocument } = await import("@/server/documents");
    const fixture = await createFixtureWorkspace(pool);
    try {
      const { workspaceId, userId } = fixture;
      const { document } = await importDocument(workspaceId, {
        name: "mode fixture.txt", stream: byteStream("KINGFISHER-17 firmware maintenance begins at 18:10 UTC."),
      });
      await processFixtureRun(pool, document.id);
      const { document: foreign } = await importDocument(second.workspaceId, {
        name: "other workspace fixture.txt", stream: byteStream("Outside workspace mode preference fixture."),
      });
      await processFixtureRun(pool, foreign.id);

      const conversation = await createConversation(workspaceId, userId, "Mode preferences");
      expect(conversation).toMatchObject({ mode: "auto", documentIds: null });
      await expect(updateConversation(workspaceId, userId, conversation.id, {
        mode: "knowledge", documentIds: [foreign.id],
      })).rejects.toMatchObject({ status: 404 });
      expect((await getConversation(workspaceId, userId, conversation.id)).conversation)
        .toMatchObject({ mode: "auto", documentIds: null });

      expect(await updateConversation(workspaceId, userId, conversation.id, {
        mode: "knowledge", documentIds: [document.id],
      })).toMatchObject({ mode: "knowledge", documentIds: [document.id] });
      expect(await updateConversation(workspaceId, userId, conversation.id, { mode: "general" }))
        .toMatchObject({ mode: "general", documentIds: [document.id] });

      const input = { workspaceId, userId, conversationId: conversation.id, text: "Check the document." };
      await expect(reserveChat({ ...input, requestId: randomUUID(), documentIds: [foreign.id] }))
        .rejects.toMatchObject({ status: 404 });
      const requestId = randomUUID();
      const general = await reserveChat({ ...input, requestId });
      expect(general).toMatchObject({ mode: "general", documentIds: [document.id] });
      await finishChat({
        conversationId: conversation.id, requestId, assistantMessageId: general.assistantMessageId,
        status: "complete", answerKind: "general", parts: [{ type: "text", text: "General test answer." }],
      });

      const abstainId = randomUUID();
      const knowledge = await reserveChat({ ...input, requestId: abstainId, mode: "knowledge", documentIds: [] });
      expect(knowledge).toMatchObject({ mode: "knowledge", documentIds: [] });
      expect(knowledge.history.at(-1)?.metadata).toMatchObject({ mode: "general", answerKind: "general" });
      await finishChat({
        conversationId: conversation.id, requestId: abstainId, assistantMessageId: knowledge.assistantMessageId,
        status: "complete", answerKind: "abstained", parts: [{ type: "text", text: "Insufficient evidence." }],
      });
      const saved = await getConversation(workspaceId, userId, conversation.id);
      expect(saved.conversation).toMatchObject({ mode: "knowledge", documentIds: [] });
      expect(saved.messages.filter(({ role }) => role === "assistant").map(({ metadata }) => metadata)).toEqual([
        {
          mode: "general", answerKind: "general", status: "complete",
          selection: { documentIds: [document.id], collectionIds: [], attachmentNames: [] },
        },
        {
          mode: "knowledge", answerKind: "abstained", status: "complete",
          selection: { documentIds: [], collectionIds: [], attachmentNames: [] },
        },
      ]);

      const resetId = randomUUID();
      const automatic = await reserveChat({ ...input, requestId: resetId, mode: "auto", documentIds: null });
      expect(automatic).toMatchObject({ mode: "auto", documentIds: null });
      await finishChat({
        conversationId: conversation.id, requestId: resetId, assistantMessageId: automatic.assistantMessageId,
        status: "stopped", parts: [],
      });
      expect((await getConversation(workspaceId, userId, conversation.id)).conversation)
        .toMatchObject({ mode: "auto", documentIds: null });
      expect((await pool.query("SELECT id FROM usage_events WHERE user_id=$1 AND kind='chat'", [userId])).rowCount).toBe(3);
    } finally {
      await removeFixtureWorkspace(pool, fixture);
    }
  });

  it("persists a rolling summary while retaining the latest ordered turns", async () => {
    const { createConversation, finishChat, getConversation, reserveChat } = await import("@/server/conversations");
    const { estimateTokens } = await import("@/server/chunking");
    const { getConfig } = await import("@/server/config");
    const fixture = await createFixtureWorkspace(pool);
    try {
      const { workspaceId, userId } = fixture;
      const { id: conversationId } = await createConversation(workspaceId, userId, "Rolling memory fixture", { mode: "general" });
      await pool.query(`
        INSERT INTO messages(conversation_id,workspace_id,sequence,role,request_id,status,parts)
        SELECT $1,$2,step,CASE WHEN step % 2 = 1 THEN 'user' ELSE 'assistant' END,
          gen_random_uuid(),'complete',jsonb_build_array(jsonb_build_object('type','text','text','Synthetic timeline step ' || step || '.'))
        FROM generate_series(1,32) AS fixture(step)
      `, [conversationId, workspaceId]);
      const readSummary = async () => {
        const { rows: [summary] } = await pool.query<{ through: string; summary: string }>(
          "SELECT through_sequence AS through, summary FROM conversation_summaries WHERE workspace_id=$1 AND conversation_id=$2",
          [workspaceId, conversationId],
        );
        return summary;
      };
      const requestId = randomUUID();
      const initial = await reserveChat({ workspaceId, userId, conversationId, requestId, text: "Continue the timeline." });
      expect(initial.history.length).toBeLessThanOrEqual(24);
      expect(initial.history.at(-1)?.parts[0]).toMatchObject({ text: "Synthetic timeline step 32." });
      expect(initial.summary).toContain("Synthetic timeline step");
      const stored = await readSummary();
      expect(stored.summary).toBe(initial.summary);
      expect(Number(stored.through)).toBeGreaterThanOrEqual(8);
      const budget = getConfig().CHAT_HISTORY_TOKENS;
      expect(estimateTokens(stored.summary)).toBeLessThanOrEqual(budget - Math.floor(budget * 0.75));

      await finishChat({
        conversationId, requestId, assistantMessageId: initial.assistantMessageId, status: "complete",
        answerKind: "general", parts: [{ type: "text", text: "The timeline continues with an update." }],
      });
      const followupId = randomUUID();
      const followup = await reserveChat({
        workspaceId, userId, conversationId, requestId: followupId, text: "What did you mention last?",
      });
      expect(followup.history.at(-1)?.parts[0]).toMatchObject({ text: "The timeline continues with an update." });
      const advanced = await readSummary();
      expect(Number(advanced.through)).toBeGreaterThan(Number(stored.through));
      expect(advanced.summary).toBe(followup.summary);
      expect((await getConversation(workspaceId, userId, conversationId)).messages).toHaveLength(36);
    } finally {
      await removeFixtureWorkspace(pool, fixture);
    }
  });

  it("atomically enforces per-user, global concurrency and daily chat allowances", async () => {
    const { createConversation, finishChat, reserveChat } = await import("@/server/conversations");
    const third = await createFixtureWorkspace(pool);
    try {
      const firstChat = await createConversation(first.workspaceId, first.userId, "Concurrent fixture");
      const secondChat = await createConversation(second.workspaceId, second.userId, "Concurrent fixture");
      const thirdChat = await createConversation(third.workspaceId, third.userId, "Concurrent fixture");
      const newRequest = (fixture: Workspace, conversationId: string) => ({
        ...fixture, conversationId, requestId: randomUUID(), text: "Check the document.",
      });

      const firstRequests = [newRequest(first, firstChat.id), newRequest(first, firstChat.id)];
      const concurrent = await Promise.allSettled(firstRequests.map(reserveChat));
      expect(concurrent.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      const succeededAt = concurrent.findIndex(({ status }) => status === "fulfilled");
      const accepted = concurrent[succeededAt];
      const rejected = concurrent[1 - succeededAt];
      expect(rejected).toMatchObject({ status: "rejected", reason: { code: "GENERATION_ACTIVE", status: 429 } });
      if (accepted.status !== "fulfilled") throw new Error("Expected one accepted reservation.");

      const secondRequest = newRequest(second, secondChat.id);
      const secondReservation = await reserveChat(secondRequest);
      await expect(reserveChat(newRequest(third, thirdChat.id))).rejects.toMatchObject({ code: "GENERATION_BUSY", status: 429 });
      const finish = (request: ReturnType<typeof newRequest>, assistantMessageId: string) =>
        finishChat({ ...request, assistantMessageId, status: "stopped", parts: [] });
      await finish(firstRequests[succeededAt], accepted.value.assistantMessageId);
      await finish(secondRequest, secondReservation.assistantMessageId);

      await expect(reserveChat(firstRequests[succeededAt])).rejects.toMatchObject({ code: "DUPLICATE_REQUEST" });
      for (let index = 0; index < 2; index++) {
        const request = newRequest(first, firstChat.id);
        const reservation = await reserveChat(request);
        await finish(request, reservation.assistantMessageId);
      }
      await expect(reserveChat(newRequest(first, firstChat.id))).rejects.toMatchObject({ code: "DAILY_QUOTA", status: 429 });
    } finally {
      await removeFixtureWorkspace(pool, third);
    }
  });

  it("rejects cross-workspace relationships at the database boundary", async () => {
    const { createConversation } = await import("@/server/conversations");
    const own = await createConversation(first.workspaceId, first.userId, "Constraint fixture");
    await expect(pool.query(
      "INSERT INTO messages(conversation_id, workspace_id, sequence, role, request_id, status, parts) VALUES ($1,$2,1,'user',$3,'complete','[]')",
      [own.id, second.workspaceId, randomUUID()],
    )).rejects.toMatchObject({ code: "23503" });
  });
});
