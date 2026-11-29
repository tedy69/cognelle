import { updatePreferences } from "@/server/ai/providers/repository";
import { preferencesInput } from "@/server/ai/providers/requests";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

export const PATCH = api(async (request) => {
  const { user } = await workspaceAccess(request);
  const input = preferencesInput.parse(await readJson(request));
  return json({ preferences: await updatePreferences(user.id, input) });
});
