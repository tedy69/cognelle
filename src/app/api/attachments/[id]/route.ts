import { deleteTemporaryAttachment, getTemporaryAttachment } from "@/server/attachments";
import { api, json, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const GET = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  const { sections, text, ...attachment } = await getTemporaryAttachment(workspace.id, user.id, await routeId(context));
  void text;
  return json({ attachment, sections });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { workspace, user } = await workspaceAccess(request);
  await deleteTemporaryAttachment(workspace.id, user.id, await routeId(context));
  return new Response(null, { status: 204 });
});
