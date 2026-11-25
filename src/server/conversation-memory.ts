import type { PoolClient } from "pg";
import type { CognelleMessage } from "@/lib/contracts";
import { estimateTokens } from "./chunking";

type MemoryTurn = {
  sequence: string;
  role: "user" | "assistant";
  status: string;
  parts: CognelleMessage["parts"];
};
type SavedSummary = { throughSequence: string; summary: string };

function turnText(turn: MemoryTurn, limit: number) {
  return turn.parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n").trim().slice(0, limit);
}

function fitText(text: string, budget: number) {
  if (estimateTokens(text) <= budget) return text;
  const characters = Array.from(text);
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (estimateTokens(characters.slice(0, middle).join("")) <= budget) low = middle;
    else high = middle - 1;
  }
  return characters.slice(0, low).join("");
}

export function summarizeTurns(previous: string, turns: MemoryTurn[], budget: number) {
  const entries = turns.flatMap((turn) => {
    const text = turnText(turn, turn.role === "user" ? 320 : 200).replace(/\s+/gu, " ");
    return text ? [`${turn.role === "user" ? "User" : "Assistant"}: ${text}`] : [];
  });
  const old = previous ? previous.split("\n") : [];
  const combined = [...new Set([...old, ...entries])];
  let summary = "";
  for (const line of combined.reverse()) {
    const next = summary ? `${line}\n${summary}` : line;
    if (estimateTokens(next) <= budget) summary = next;
  }
  return summary;
}

export async function loadConversationMemory<T extends MemoryTurn>(
  client: PoolClient, workspaceId: string, conversationId: string, recent: T[], tokenBudget: number,
) {
  const maxRecent = Math.floor(tokenBudget * 0.75);
  let used = 0;
  const retained: T[] = [];
  for (const turn of recent) {
    const text = turnText(turn, 1400);
    const tokens = estimateTokens(text) + 12;
    const remaining = maxRecent - used - 12;
    if (remaining <= 0) break;
    if (tokens > maxRecent - used && retained.length) break;
    const content = fitText(text, remaining);
    if (!content) continue;
    retained.push({ ...turn, parts: [{ type: "text", text: content }] });
    used += estimateTokens(content) + 12;
  }
  const oldest = retained.at(-1)?.sequence;
  if (!oldest) return { history: retained, summary: "" };
  const { rows: [saved] } = await client.query<SavedSummary>(`
    SELECT through_sequence AS "throughSequence", summary FROM conversation_summaries
    WHERE workspace_id=$1 AND conversation_id=$2
  `, [workspaceId, conversationId]);
  const { rows } = await client.query<MemoryTurn>(`
    SELECT sequence, role, status, parts FROM messages
    WHERE workspace_id=$1 AND conversation_id=$2 AND status='complete' AND sequence < $3 AND sequence > $4
    ORDER BY sequence DESC LIMIT 80
  `, [workspaceId, conversationId, oldest, saved?.throughSequence ?? "0"]);
  const summary = summarizeTurns(saved?.summary ?? "", rows.slice().reverse(), tokenBudget - maxRecent);
  if (rows.length && summary) {
    await client.query(`
      INSERT INTO conversation_summaries(workspace_id, conversation_id, through_sequence, summary)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(conversation_id) DO UPDATE SET through_sequence=excluded.through_sequence, summary=excluded.summary
    `, [workspaceId, conversationId, rows[0].sequence, summary]);
  }
  return { history: retained.reverse(), summary };
}
