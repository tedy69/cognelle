import type { LanguageModelUsage } from "ai";
import { z } from "zod";
import type { Citation, CognelleMessage } from "../lib/contracts";
import { getConfig } from "./config";
import { getPool, transaction } from "./db";
import { AppError, missing } from "./errors";

const newTitle = "New conversation";
const leaseSeconds = 100;
const selectConversation = 'id, title, created_at AS "createdAt", updated_at AS "updatedAt"';
type Conversation = { id: string; title: string; createdAt: Date; updatedAt: Date };
type MessageStatus = "generating" | "complete" | "stopped" | "failed";
type MessageRow = {
  id: string;
  role: "user" | "assistant";
  status: MessageStatus;
  parts: CognelleMessage["parts"];
  sources?: Citation[];
};

function validateId(id: string) {
  if (!z.uuid().safeParse(id).success) throw missing("Conversation");
}

export async function listConversations(workspaceId: string, userId: string) {
  const { rows } = await getPool().query<Conversation>(
    `SELECT ${selectConversation} FROM conversations WHERE workspace_id=$1 AND owner_id=$2
     ORDER BY updated_at DESC, id LIMIT 250`, [workspaceId, userId],
  );
  return rows;
}

export async function createConversation(workspaceId: string, userId: string, title = newTitle) {
  const { rows: [conversation] } = await getPool().query<Conversation>(
    `INSERT INTO conversations(workspace_id,owner_id,title) VALUES ($1,$2,$3) RETURNING ${selectConversation}`,
    [workspaceId, userId, title],
  );
  return conversation;
}

export async function renameConversation(workspaceId: string, userId: string, id: string, title: string) {
  validateId(id);
  const { rows: [conversation] } = await getPool().query<Conversation>(`
    UPDATE conversations SET title=$4, updated_at=now()
    WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 RETURNING ${selectConversation}
  `, [workspaceId, userId, id, title]);
  if (!conversation) throw missing("Conversation");
  return conversation;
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
      metadata: { status: row.status === "generating" ? "streaming" as const : row.status },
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
        m.parts,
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

type ReserveInput = {
  workspaceId: string;
  userId: string;
  conversationId: string;
  requestId: string;
  text: string;
  retry?: boolean;
};

export async function reserveChat(input: ReserveInput) {
  const { workspaceId, userId, conversationId, requestId, text, retry } = input;
  validateId(conversationId);
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(761402812)");
    const { rows: [conversation] } = await client.query<{ title: string }>(
      "SELECT title FROM conversations WHERE workspace_id=$1 AND owner_id=$2 AND id=$3 FOR UPDATE",
      [workspaceId, userId, conversationId],
    );
    if (!conversation) throw missing("Conversation");
    const previousRequest = await client.query("SELECT 1 FROM usage_events WHERE kind='chat' AND request_id=$1", [requestId]);
    if (previousRequest.rowCount) throw new AppError("DUPLICATE_REQUEST", "This request has already been received. Reload the conversation.", 409);

    const { rows: [usage] } = await client.query<{ day: number; active: number; globalActive: number }>(`
      SELECT
        count(*) FILTER (WHERE user_id=$1 AND created_at >= date_trunc('day', now(), 'UTC'))::int AS day,
        count(*) FILTER (WHERE user_id=$1 AND finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS active,
        count(*) FILTER (WHERE finished_at IS NULL AND created_at > now()-make_interval(secs => $2))::int AS "globalActive"
      FROM usage_events
      WHERE kind='chat' AND (created_at >= date_trunc('day', now(), 'UTC') OR
        (finished_at IS NULL AND created_at > now()-make_interval(secs => $2)))
    `, [userId, leaseSeconds]);
    if (usage.day >= getConfig().DAILY_MESSAGE_LIMIT) {
      throw new AppError("DAILY_QUOTA", "You reached your daily message allowance. Try again after midnight UTC.", 429);
    }
    if (usage.active > 0) {
      throw new AppError("GENERATION_ACTIVE", "An answer is already being generated for your account.", 429);
    }
    if (usage.globalActive >= 2) {
      throw new AppError("GENERATION_BUSY", "The workspace server is busy. Try again shortly.", 429);
    }

    await client.query(`
      UPDATE messages SET status='stopped'
      WHERE conversation_id=$1 AND status='generating' AND created_at < now()-make_interval(secs => $2)
    `, [conversationId, leaseSeconds]);
    const { rows: recent } = await client.query<MessageRow & { sequence: string }>(`
      SELECT id, role, status, parts, sequence FROM messages
      WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 14
    `, [conversationId]);

    const history = recent
      .slice(retry ? 2 : 0)
      .filter((message) => message.status === "complete")
      .reverse()
      .map(toMessage);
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
      INSERT INTO messages(conversation_id,workspace_id,sequence,role,request_id,status,parts)
      VALUES($1,$2,$3,'assistant',$4,'generating','[]'::jsonb) RETURNING id
    `, [conversationId, workspaceId, (sequence + 1n).toString(), requestId]);
    await client.query(`
      INSERT INTO usage_events(workspace_id,user_id,conversation_id,request_id,kind,units)
      VALUES($1,$2,$3,$4,'chat',1)
    `, [workspaceId, userId, conversationId, requestId]);
    const title = !recent.length && conversation.title === newTitle
      ? Array.from(text.replace(/\s+/gu, " ").trim()).slice(0, 72).join("")
      : conversation.title;
    await client.query("UPDATE conversations SET updated_at=now(),title=$2 WHERE id=$1", [conversationId, title]);
    return { history, userMessageId, assistantMessageId: assistant.id };
  });
}

type FinishInput = {
  conversationId: string;
  requestId: string;
  assistantMessageId: string;
  status: Exclude<MessageStatus, "generating">;
  parts: CognelleMessage["parts"];
  sources?: Citation[];
  usage?: LanguageModelUsage;
};

export async function finishChat(input: FinishInput) {
  const { conversationId, requestId, assistantMessageId, status, parts, sources = [], usage } = input;
  return transaction(async (client) => {
    await client.query(`
      UPDATE usage_events SET finished_at=coalesce(finished_at,now())
      WHERE conversation_id=$1 AND request_id=$2 AND kind='chat'
    `, [conversationId, requestId]);
    const { rows: [message] } = await client.query<{ workspace_id: string }>(`
      UPDATE messages SET status=$4, parts=$5::jsonb, usage=$6::jsonb
      WHERE conversation_id=$1 AND request_id=$2 AND id=$3 AND role='assistant' AND status='generating'
      RETURNING workspace_id
    `, [conversationId, requestId, assistantMessageId, status,
      JSON.stringify(parts.filter((part) => part.type === "text")), usage ? JSON.stringify(usage) : null]);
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
