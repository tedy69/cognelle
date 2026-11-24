import { retryDocument } from "@/server/documents";
import { api, json, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";
import { serializeDocument } from "@/server/http/serialize";

export const POST = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  const document = await retryDocument(workspace.id, await routeId(context));
  return json({ document: serializeDocument(document) }, 202);
});
