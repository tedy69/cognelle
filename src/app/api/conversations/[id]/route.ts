import { z } from "zod";
import { deleteConversation, getConversation, renameConversation } from "@/server/conversations";
import { api, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

const renameInput = z.object({ title: z.string().trim().min(1).max(120) }).strict();

export const GET = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  return json(await getConversation(workspace.id, user.id, await routeId(context)));
});

export const PATCH = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  const { title } = renameInput.parse(await readJson(request));
  return json({ conversation: await renameConversation(workspace.id, user.id, await routeId(context), title) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  await deleteConversation(workspace.id, user.id, await routeId(context));
  return new Response(null, { status: 204 });
});
