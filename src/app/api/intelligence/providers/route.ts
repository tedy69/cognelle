import { createConnection } from "@/server/ai/providers/repository";
import { createProviderInput } from "@/server/ai/providers/requests";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

export const POST = api(async (request) => {
  const { user } = await workspaceAccess(request);
  const { provider, ...input } = createProviderInput.parse(await readJson(request));
  return json({ connection: await createConnection(user.id, provider, input) }, 201);
});
