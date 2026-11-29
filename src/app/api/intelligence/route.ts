import { getIntelligenceSettings } from "@/server/ai/providers/repository";
import { api, json, workspaceAccess } from "@/server/http/request";

export const GET = api(async (request) => {
  const { user } = await workspaceAccess(request);
  return json(await getIntelligenceSettings(user.id));
});
