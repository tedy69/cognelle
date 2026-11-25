import { getDocument, readDocument, readExtractedDocument } from "@/server/documents";
import { byteRange } from "@/server/http/range";
import { api, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const GET = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  const documentId = await routeId(context);
  const metadata = await getDocument(workspace.id, documentId);
  const attachment = new URL(request.url).searchParams.get("download") === "1";
  const textPreview = !attachment && (metadata.sourceType === "docx" || metadata.sourceType === "csv");
  const requestedRange = request.headers.get("range");
  const baseHeaders = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" };
  if (textPreview) {
    return new Response(await readExtractedDocument(workspace.id, documentId), {
      headers: { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const range = requestedRange ? byteRange(requestedRange, metadata.bytes) : null;
  if (requestedRange && !range) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, "Content-Range": `bytes */${metadata.bytes}` },
    });
  }
  const { document, stream } = await readDocument(workspace.id, documentId, range ?? undefined);
  const writtenFile = (document.sourceType === "note" || document.sourceType === "pasted_text") && !/\.txt$/iu.test(document.name);
  const filename = writtenFile ? `${document.name}.txt` : document.name;
  const name = encodeURIComponent(filename).replace(/['()]/g, (char) => "%" + char.charCodeAt(0).toString(16));
  return new Response(stream, {
    status: range ? 206 : 200,
    headers: {
      ...baseHeaders,
      "Content-Type": attachment || document.mime === "application/pdf" ? document.mime : "text/plain; charset=utf-8",
      "Content-Length": String(range ? range.end - range.start + 1 : document.bytes),
      "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
      "Accept-Ranges": "bytes",
      ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${document.bytes}` } : {}),
    },
  });
});
