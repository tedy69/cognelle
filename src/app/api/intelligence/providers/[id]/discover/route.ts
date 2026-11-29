import { checkProvider } from "@/server/ai/providers/requests";
import { api, json, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const POST = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  return json(await checkProvider(user.id, await routeId(context), { discover: true, signal: request.signal }));
});
