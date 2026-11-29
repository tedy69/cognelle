import { deleteConnection, updateConnection } from "@/server/ai/providers/repository";
import { updateProviderInput } from "@/server/ai/providers/requests";
import { api, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const PATCH = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  const id = await routeId(context);
  const input = updateProviderInput.parse(await readJson(request));
  return json({ connection: await updateConnection(user.id, id, input) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  await deleteConnection(user.id, await routeId(context));
  return new Response(null, { status: 204 });
});
