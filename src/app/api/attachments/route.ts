import { createTemporaryAttachment } from "@/server/attachments";
import { getConfig } from "@/server/config";
import { api, json, readUpload, workspaceAccess } from "@/server/http/request";

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const file = await readUpload(request, getConfig().MAX_UPLOAD_BYTES);
  const attachment = await createTemporaryAttachment(workspace.id, user.id, {
    name: file.name, stream: file.stream(),
  }, request.signal);
  return json({ attachment }, 201);
});
