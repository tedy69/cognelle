import { registerModel } from "@/server/ai/providers/repository";
import { registerModelInput } from "@/server/ai/providers/requests";
import { api, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const POST = api(async (request, context: IdRoute) => {
  const { user } = await workspaceAccess(request);
  const input = registerModelInput.parse(await readJson(request));
  return json({ model: await registerModel(user.id, await routeId(context), input) }, 201);
});
