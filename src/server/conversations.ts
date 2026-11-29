import type { LanguageModelUsage } from "ai";
import { z } from "zod";
import type { AnswerKind, Citation, CognelleMessage, ConversationPreferences, IntelligenceMode, ModelIdentity, TurnSelection } from "../lib/contracts";
import { finishGeneration, leaseSeconds, lockChatQuota, reserveGeneration, reportedTokens } from "./chat-usage";
import { loadConversationMemory } from "./conversation-memory";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import { AppError, missing } from "./errors";
import { validateCollectionScope } from "./http/collections";
import { validateDocumentScope } from "./retrieval";

const newTitle = "New conversation";
const selectConversation = 'id, title, mode, document_ids AS "documentIds", collection_ids AS "collectionIds", chat_model AS "modelId", archived_at AS "archivedAt", created_at AS "createdAt", updated_at AS "updatedAt"';
type Conversation = ConversationPreferences & { id: string; title: string; collectionIds: string[]; archivedAt: Date | null; createdAt: Date; updatedAt: Date };
type ConversationChanges = Partial<ConversationPreferences> & { title?: string; archived?: boolean };
type MessageStatus = "generating" | "complete" | "stopped" | "failed";
type MessageRow = {
  id: string;
  role: "user" | "assistant";
  status: MessageStatus;
  parts: CognelleMessage["parts"];
  mode?: IntelligenceMode | null;
  answerKind?: AnswerKind | null;
  selection?: TurnSelection | null;
  model?: ModelIdentity | null;
  sources?: Citation[];
};

function validateId(id: string) {
  if (!z.uuid().safeParse(id).success) throw missing("Conversation");
}

export async function listConversations(workspaceId: string, userId: string) {
  const { rows } = await getPool().query<Conversation>(
    `SELECT ${selectConversation} FROM conversations WHERE workspace_id=$1 AND owner_id=$2
     ORDER BY archived_at IS NOT NULL, updated_at DESC, id LIMIT 250`, [workspaceId, userId],
  );
  return rows;
}

export async function createConversation(
  workspaceId: string, userId: string, title = newTitle, preferences: Partial<ConversationPreferences> = {},
) {
  const selection = await validateDocumentScope(workspaceId, preferences.documentIds);
  const collections = await validateCollectionScope(workspaceId, preferences.collectionIds);
  const { rows: [conversation] } = await getPool().query<Conversation>(
    `INSERT INTO conversations(workspace_id,owner_id,title,mode,document_ids,collection_ids,chat_model)
     VALUES ($1,$2,$3,coalesce($4,(SELECT default_intelligence_mode FROM user_ai_preferences WHERE user_id=$2),'auto'),$5,$6,$7)
     RETURNING ${selectConversation}`,
    [workspaceId, userId, title, preferences.mode ?? null, selection, collections, preferences.modelId ?? null],
  );
  return conversation;
}

export async function updateConversation(workspaceId: string, userId: string, id: string, changes: ConversationChanges) {
  validateId(id);
  return transaction(async (client) => {
    const owned = await client.query(
      "SELECT 1 FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 FOR UPDATE",
      [workspaceId, userId, id],
    );
    if (!owned.rowCount) throw missing("Conversation");
    const selection = await validateDocumentScope(workspaceId, changes.documentIds, client);
    const collections = changes.collectionIds === undefined ? null
      : await validateCollectionScope(workspaceId, changes.collectionIds, client);
    const { rows: [conversation] } = await client.query<Conversation>(`
      UPDATE conversations SET title=coalesce($4,title), mode=coalesce($5,mode),
        document_ids=CASE WHEN $6::boolean THEN $7::uuid[] ELSE document_ids END,
        collection_ids=coalesce($8::uuid[],collection_ids),
        archived_at=CASE WHEN $9::boolean THEN coalesce(archived_at,now()) WHEN NOT $9::boolean THEN NULL ELSE archived_at END,
        chat_model=CASE WHEN $10::boolean THEN $11::text ELSE chat_model END,
        updated_at=CASE WHEN $4::text IS NOT NULL OR $9::boolean IS NOT NULL THEN now() ELSE updated_at END
      WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 RETURNING ${selectConversation}
    `, [workspaceId, userId, id, changes.title, changes.mode, changes.documentIds !== undefined,
      selection, collections, changes.archived, changes.modelId !== undefined, changes.modelId]);
    return conversation;
  });
}

export async function deleteConversation(workspaceId: string, userId: string, id: string) {
  validateId(id);
  return transaction(async (client) => {
    const removed = await client.query("DELETE FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3", [workspaceId, userId, id]);
    if (!removed.rowCount) throw missing("Conversation");
    // Keep billing reservations active until the running provider request exits or its lease expires.
  });
}

function toMessage(row: MessageRow): CognelleMessage {
  const parts = [...row.parts];
  if (row.sources?.length) parts.push({ type: "data-sources", id: "sources", data: { sources: row.sources } });
  return {
    id: row.id, role: row.role, parts,
    ...(row.role === "assistant" && {
      metadata: {
        status: row.status === "generating" ? "streaming" as const : row.status,
        ...(row.mode && { mode: row.mode }),
        ...(row.answerKind && { answerKind: row.answerKind }),
        ...(row.selection && { selection: row.selection }),
        ...(row.model && { model: row.model }),
      },
    }),
  };
}

export async function getConversation(workspaceId: string, userId: string, id: string) {
  validateId(id);
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const { rows: [conversation] } = await client.query<Conversation>(
      `SELECT ${selectConversation} FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3`,
      [workspaceId, userId, id],
    );
    if (!conversation) throw missing("Conversation");
    const { rows } = await client.query<MessageRow>(`
      SELECT m.id,m.role,
        CASE WHEN m.status='generating' AND m.created_at < now()-make_interval(secs => $3)
          THEN 'stopped' ELSE m.status END AS status,
        m.parts, m.intelligence_mode AS mode, m.answer_kind AS "answerKind", m.knowledge_selection AS selection,
        m.generation_model AS model,
        coalesce(s.sources, '[]'::jsonb) AS sources
      FROM messages m
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(ms.metadata || jsonb_build_object('available',
            ms.document_id IS NOT NULL AND dc.id IS NOT NULL,
            'excerpt', coalesce(dc.text,'')) ORDER BY ms.citation) AS sources
        FROM message_sources ms
        LEFT JOIN document_chunks dc ON dc.workspace_id=ms.workspace_id
          AND dc.document_id=ms.document_id AND dc.id=ms.chunk_id
        WHERE ms.message_id=m.id
      ) s ON true
      WHERE m.conversation_id=$1 AND m.workspace_id=$2
      ORDER BY m.sequence
    `, [id, workspaceId, leaseSeconds]);
    return { conversation, messages: rows.map(toMessage) };
  });
}

export async function getConversationModelSelection(workspaceId: string, userId: string, id: string) {
  validateId(id);
  const { rows: [conversation] } = await getPool().query<{ model: string | null }>(
    "SELECT chat_model AS model FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3",
    [workspaceId, userId, id],
  );
  if (!conversation) throw missing("Conversation");
  return conversation.model;
}

type ReserveInput = Partial<ConversationPreferences> & {
  workspaceId: string;
  userId: string;
  conversationId: string;
  requestId: string;
  text: string;
  retry?: boolean;
  attachmentNames?: string[];
  model?: ModelIdentity;
};

export async function reserveChat(input: ReserveInput) {
  const { workspaceId, userId, conversationId, requestId, text, retry } = input;
  validateId(conversationId);
  return transaction(async (client) => {
    await lockChatQuota(client);
    const { rows: [conversation] } = await client.query<Conversation>(
      `SELECT ${selectConversation} FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 FOR UPDATE`,
      [workspaceId, userId, conversationId],
    );
    if (!conversation) throw missing("Conversation");
    if (conversation.archivedAt) throw new AppError("CONVERSATION_ARCHIVED", "Restore this conversation to send a message.", 409);
    const mode = input.mode ?? conversation.mode;
    const documentIds = input.documentIds === undefined ? conversation.documentIds
      : await validateDocumentScope(workspaceId, input.documentIds, client);
    const collectionIds = input.collectionIds === undefined ? conversation.collectionIds
      : await validateCollectionScope(workspaceId, input.collectionIds, client);
    const selection = { documentIds, collectionIds, attachmentNames: mode === "knowledge" ? [] : input.attachmentNames ?? [] };
    await reserveGeneration(client, workspaceId, userId, requestId, { conversationId, model: input.model });

    await client.query(`
      UPDATE messages SET status='stopped'
      WHERE conversation_id=$1 AND status='generating' AND created_at < now()-make_interval(secs => $2)
    `, [conversationId, leaseSeconds]);
    const { rows: recent } = await client.query<MessageRow & { sequence: string }>(`
      SELECT id, role, status, parts, sequence, intelligence_mode AS mode, answer_kind AS "answerKind" FROM messages
      WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 24
    `, [conversationId]);

    const memory = await loadConversationMemory(
      client, workspaceId, conversationId, recent.slice(retry ? 2 : 0).filter((message) => message.status === "complete"),
      getConfig().CHAT_HISTORY_TOKENS,
    );
    let sequence = BigInt(recent[0]?.sequence ?? 0);
    let userMessageId: string;
    if (retry) {
      const [lastAssistant, lastUser] = recent;
      if (lastAssistant?.role !== "assistant" || lastUser?.role !== "user" ||
          !lastUser.parts.some((part) => part.type === "text" && part.text === text)) {
        throw new AppError("INVALID_RETRY", "Only the most recent question can be retried.", 409);
      }
      await client.query("DELETE FROM messages WHERE id=$1", [lastAssistant.id]);
      userMessageId = lastUser.id;
      sequence = BigInt(lastUser.sequence);
    } else {
      sequence++;
      const { rows: [message] } = await client.query<{ id: string }>(`
        INSERT INTO messages(conversation_id,workspace_id,sequence,role,request_id,status,parts)
        VALUES($1,$2,$3,'user',$4,'complete',$5::jsonb) RETURNING id
      `, [conversationId, workspaceId, sequence.toString(), requestId, JSON.stringify([{ type: "text", text, state: "done" }])]);
      userMessageId = message.id;
    }

    const { rows: [assistant] } = await client.query<{ id: string }>(`
      INSERT INTO messages(conversation_id,workspace_id,sequence,role,request_id,status,parts,intelligence_mode,knowledge_selection)
      VALUES($1,$2,$3,'assistant',$4,'generating','[]'::jsonb,$5,$6::jsonb) RETURNING id
    `, [conversationId, workspaceId, (sequence + 1n).toString(), requestId, mode, JSON.stringify(selection)]);
    const title = !recent.length && conversation.title === newTitle
      ? Array.from(text.replace(/\s+/gu, " ").trim()).slice(0, 72).join("")
      : conversation.title;
    await client.query(
      "UPDATE conversations SET updated_at=now(),title=$2,mode=$3,document_ids=$4,collection_ids=$5,chat_model=$6 WHERE id=$1",
      [conversationId, title, mode, documentIds, collectionIds, input.modelId === undefined ? conversation.modelId : input.modelId],
    );
    return { history: memory.history.map(toMessage), summary: memory.summary, userMessageId, assistantMessageId: assistant.id, mode, documentIds, collectionIds, selection };
  });
}

type FinishInput = {
  conversationId: string;
  requestId: string;
  assistantMessageId: string;
  status: Exclude<MessageStatus, "generating">;
  parts: CognelleMessage["parts"];
  sources?: Citation[];
  usage?: LanguageModelUsage | { grounded: LanguageModelUsage; general: LanguageModelUsage };
  answerKind?: AnswerKind;
  model?: ModelIdentity;
  latencyMs?: number;
};

export async function finishChat(input: FinishInput) {
  const { conversationId, requestId, assistantMessageId, status, parts, sources = [], usage, answerKind } = input;
  const tokens = reportedTokens(usage);
  return transaction(async (client) => {
    await finishGeneration(requestId, {
      status, model: input.model, messageId: assistantMessageId, usage: tokens, latencyMs: input.latencyMs,
    }, client);
    const { rows: [message] } = await client.query<{ workspace_id: string }>(`
      UPDATE messages SET status=$4, parts=$5::jsonb, usage=$6::jsonb, answer_kind=$7, generation_model=$8::jsonb
      WHERE conversation_id=$1 AND request_id=$2 AND id=$3 AND role='assistant' AND status='generating'
      RETURNING workspace_id
    `, [conversationId, requestId, assistantMessageId, status,
      JSON.stringify(parts.filter((part) => part.type === "text")), tokens ? JSON.stringify(tokens) : null,
      answerKind ?? (sources.length ? "grounded" : null), input.model ? JSON.stringify(input.model) : null]);
    if (!message) return;
    for (const source of sources) {
      const found = await client.query<{ id: string; chunk_id: string }>(`
        SELECT d.id, dc.id AS chunk_id
        FROM documents d JOIN document_chunks dc ON dc.workspace_id=d.workspace_id AND dc.document_id=d.id
        WHERE d.workspace_id=$1 AND d.id=$2 AND dc.id=$3
        FOR KEY SHARE OF d,dc
      `, [message.workspace_id, source.documentId, source.chunkId]);
      const active = found.rows[0];
      const { excerpt, ...snapshot } = source;
      void excerpt;
      await client.query(`
        INSERT INTO message_sources(workspace_id,message_id,citation,document_id,chunk_id,metadata)
        VALUES($1,$2,$3,$4,$5,$6::jsonb)
      `, [message.workspace_id, assistantMessageId, source.number, active?.id ?? null,
        active?.chunk_id ?? null, JSON.stringify(snapshot)]);
    }
  });
}
