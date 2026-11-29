import { getUsageSummary } from "@/server/chat-usage";
import { api, json, workspaceAccess } from "@/server/http/request";

export const GET = api(async (request) => {
  const { user } = await workspaceAccess(request);
  return json(await getUsageSummary(user.id));
});
