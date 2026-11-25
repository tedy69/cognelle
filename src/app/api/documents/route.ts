import { z } from "zod";
import { writtenSourceCharacterLimit } from "@/lib/source-types";
import { getConfig } from "@/server/config";
import { importDocument, importTextSource, listDocuments } from "@/server/documents";
import { api, json, readJson, readUpload, workspaceAccess } from "@/server/http/request";
import { serializeDocument } from "@/server/http/serialize";

const writtenSource = z.object({
  sourceType: z.enum(["note", "pasted_text"]),
  name: z.string().trim().min(1).max(200),
  text: z.string().max(writtenSourceCharacterLimit).refine((text) => Boolean(text.trim())),
}).strict();

export const GET = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  return json({ documents: (await listDocuments(workspace.id)).map(serializeDocument) });
});

export const POST = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  if (request.headers.get("content-type")?.split(";")[0].trim() === "application/json") {
    const input = writtenSource.parse(await readJson(request, false, writtenSourceCharacterLimit * 6 + 2048));
    const { document, duplicate } = await importTextSource(workspace.id, input);
    return json({ document: serializeDocument(document), duplicate }, duplicate ? 200 : 202);
  }
  const file = await readUpload(request, getConfig().MAX_UPLOAD_BYTES);
  const { document, duplicate } = await importDocument(workspace.id, { name: file.name, stream: file.stream() });
  return json({ document: serializeDocument(document), duplicate }, duplicate ? 200 : 202);
});
