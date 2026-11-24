import { getDocument, readDocument } from "@/server/documents";
import { byteRange } from "@/server/http/range";
import { api, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

export const GET = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  const documentId = await routeId(context);
  const requestedRange = request.headers.get("range");
  let size: number | undefined;
  let range: ReturnType<typeof byteRange> = null;
  if (requestedRange) {
    size = (await getDocument(workspace.id, documentId)).bytes;
    range = byteRange(requestedRange, size);
    if (!range) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${size}`, "Cache-Control": "private, no-store" },
      });
    }
  }
  const { document, stream } = await readDocument(workspace.id, documentId, range ?? undefined);
  const attachment = new URL(request.url).searchParams.get("download") === "1";
  const name = encodeURIComponent(document.name).replace(/['()]/g, (char) => "%" + char.charCodeAt(0).toString(16));
  return new Response(stream, {
    status: range ? 206 : 200,
    headers: {
      "Content-Type": document.mime === "application/pdf" ? "application/pdf" : "text/plain; charset=utf-8",
      "Content-Length": String(range ? range.end - range.start + 1 : document.bytes),
      "Content-Disposition": `${attachment ? "attachment" : "inline"}; filename*=UTF-8''${name}`,
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Accept-Ranges": "bytes",
      ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${document.bytes}` } : {}),
    },
  });
});
