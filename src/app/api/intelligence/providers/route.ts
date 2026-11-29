import { createConnection } from "@/server/ai/providers/repository";
import { connectAndDiscover, createProviderInput } from "@/server/ai/providers/requests";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

export const POST = api(async (request) => {
  const { user } = await workspaceAccess(request);
  const { discover, provider, ...input } = createProviderInput.parse(await readJson(request));
  if (discover) return json(await connectAndDiscover(user.id, { provider, ...input }, request.signal), 201);
  return json({ connection: await createConnection(user.id, provider, input) }, 201);
});
