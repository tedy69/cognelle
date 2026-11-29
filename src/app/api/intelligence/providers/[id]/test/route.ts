import { checkProvider, testProviderInput } from "@/server/ai/providers/requests";
import { api, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const POST = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  const { modelId } = testProviderInput.parse(await readJson(request, true));
  return json(await checkProvider(user.id, await routeId(context), { modelId, signal: request.signal }));
});
