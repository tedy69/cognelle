import { z } from "zod";
import type { WorkspaceSettings } from "@/lib/contracts";
import { getIntelligenceStatus } from "@/server/ai";
import { renameWorkspace } from "@/server/auth";
import { getConfig } from "@/server/config";
import { getPool } from "@/server/db";
import { AppError } from "@/server/errors";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

type Access = Awaited<ReturnType<typeof workspaceAccess>>;
const renameInput = z.object({ name: z.string().trim().min(1).max(100) }).strict();

async function settings(access: Access, name = access.workspace.name): Promise<WorkspaceSettings> {
  const config = getConfig();
  const { rows } = await getPool().query<{ messages: number; embeddings: number }>(
    `SELECT coalesce(sum(units) FILTER (WHERE kind = 'chat' AND user_id = $1), 0)::integer AS messages,
            coalesce(sum(units) FILTER (WHERE kind = 'embedding'), 0)::integer AS embeddings
       FROM usage_events WHERE created_at >= date_trunc('day', now(), 'UTC')`,
    [access.user.id],
  );
  return {
    workspace: { id: access.workspace.id, name },
    role: access.role,
    user: { name: access.user.name, email: access.user.email },
    usage: {
      messagesUsed: rows[0].messages,
      dailyMessageLimit: config.DAILY_MESSAGE_LIMIT,
      embeddingsUsed: rows[0].embeddings,
      dailyEmbeddingLimit: config.DAILY_EMBEDDING_LIMIT,
    },
    intelligence: getIntelligenceStatus(),
    limits: {
      maxUploadBytes: config.MAX_UPLOAD_BYTES,
      maxPdfPages: config.MAX_PDF_PAGES,
      maxDocuments: config.MAX_DOCUMENTS_PER_WORKSPACE,
    },
  };
}

export const GET = api(async (request) => json(await settings(await workspaceAccess(request))));

export const PATCH = api(async (request) => {
  const access = await workspaceAccess(request);
  if (access.role !== "owner") throw new AppError("FORBIDDEN", "Only the workspace owner can rename it.", 403);
  const { name } = renameInput.parse(await readJson(request));
  await renameWorkspace(access.workspace.id, name);
  return json(await settings(access, name));
});
