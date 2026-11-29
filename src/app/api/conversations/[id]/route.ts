import { z } from "zod";
import { validateGenerationSelection } from "@/server/ai/generation";
import { deleteConversation, getConversation, updateConversation } from "@/server/conversations";
import { api, conversationSettings, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

const changesInput = z.object({ title: z.string().trim().min(1).max(120).optional(), archived: z.boolean().optional(), ...conversationSettings })
  .strict().refine((changes) => Object.keys(changes).length > 0);

export const GET = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  return json(await getConversation(workspace.id, user.id, await routeId(context)));
});

export const PATCH = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  const changes = changesInput.parse(await readJson(request));
  await validateGenerationSelection(user.id, changes.modelId);
  return json({ conversation: await updateConversation(workspace.id, user.id, await routeId(context), changes) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  await deleteConversation(workspace.id, user.id, await routeId(context));
  return new Response(null, { status: 204 });
});
