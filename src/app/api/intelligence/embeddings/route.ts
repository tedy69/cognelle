import { z } from "zod";
import { getEmbeddingSettings, retryEmbeddingMigration, startEmbeddingMigration } from "@/server/ai/embeddings/migrations";
import { AppError } from "@/server/errors";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

const migrationInput = z.union([
  z.object({ modelId: z.uuid(), dimensions: z.number().int().min(1).max(2000).optional(), initial: z.literal(true).optional() }).strict(),
  z.object({ retry: z.literal(true) }).strict(),
]);

export const GET = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  return json(await getEmbeddingSettings(workspace.id));
});

export const POST = api(async (request) => {
  const { user, workspace, role } = await workspaceAccess(request);
  if (role !== "owner") throw new AppError("FORBIDDEN", "Only the workspace owner can change embeddings.", 403);
  const input = migrationInput.parse(await readJson(request, false, 4096));
  if ("retry" in input) await retryEmbeddingMigration(workspace.id, user.id);
  else await startEmbeddingMigration(workspace.id, user.id, input);
  return json(await getEmbeddingSettings(workspace.id), 202);
});
