import { getConfig } from "@/server/config";
import { importDocument, listDocuments } from "@/server/documents";
import { api, json, readUpload, workspaceAccess } from "@/server/http/request";
import { serializeDocument } from "@/server/http/serialize";

export const GET = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  return json({ documents: (await listDocuments(workspace.id)).map(serializeDocument) });
});

export const POST = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  const file = await readUpload(request, getConfig().MAX_UPLOAD_BYTES);
  const { document, duplicate } = await importDocument(workspace.id, { name: file.name, stream: file.stream() });
  return json({ document: serializeDocument(document), duplicate }, duplicate ? 200 : 202);
});
