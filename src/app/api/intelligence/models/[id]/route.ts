import { deleteModel, updateModel } from "@/server/ai/providers/repository";
import { updateModelInput } from "@/server/ai/providers/requests";
import { api, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const PATCH = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  const input = updateModelInput.parse(await readJson(request));
  return json({ model: await updateModel(user.id, await routeId(context), input) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  await deleteModel(user.id, await routeId(context));
  return new Response(null, { status: 204 });
});
