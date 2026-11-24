import { deleteDocument, getDocument } from "@/server/documents";
import { api, json, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";
import { serializeDocument } from "@/server/http/serialize";

export const GET = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  const document = await getDocument(workspace.id, await routeId(context));
  return json({ document: serializeDocument(document) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  await deleteDocument(workspace.id, await routeId(context));
  return new Response(null, { status: 204 });
});
