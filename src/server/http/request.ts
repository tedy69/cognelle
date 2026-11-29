import { z } from "zod";
import { intelligenceModes } from "@/lib/contracts";
import { assertMutationOrigin, requireWorkspace } from "../auth";
import { AppError, routeError } from "../errors";

export const uuid = z.uuid();
export const documentScope = z.array(uuid).max(250).optional();
export const collectionScope = z.array(uuid).max(100).optional();
export const modelSelection = z.union([uuid, z.literal("installation")]).nullable().optional();
export const conversationSettings = {
  mode: z.enum(intelligenceModes).optional(),
  documentIds: documentScope.nullable(),
  collectionIds: collectionScope,
  modelId: modelSelection,
};

export function api<T extends unknown[]>(handler: (request: Request, ...args: T) => Promise<Response>) {
  return async (request: Request, ...args: T) => {
    try {
      return await handler(request, ...args);
    } catch (error) {
      return routeError(error);
    }
  };
}

export async function workspaceAccess(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") assertMutationOrigin(request);
  const workspaceId = uuid.parse(new URL(request.url).searchParams.get("workspaceId"));
  return requireWorkspace(request.headers, workspaceId);
}

export type IdRoute = { params: Promise<{ id: string }> };

export async function routeId(context: IdRoute) {
  return uuid.parse((await context.params).id);
}

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

function boundedBody(request: Request, limit: number): ReadableStream<Uint8Array> {
  const tooLarge = () => new AppError("BODY_TOO_LARGE", "The request exceeds the size limit.", 413);
  const length = Number(request.headers.get("content-length"));
  if (length > limit) throw tooLarge();
  if (!request.body) throw new AppError("INVALID_BODY", "A request body is required.", 400);
  let bytes = 0;
  return request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > limit) throw tooLarge();
      controller.enqueue(chunk);
    },
  }));
}

export async function readJson(request: Request, optional = false, maxBytes = 24 * 1024) {
  if (optional && !request.body) return {};
  try {
    return await new Response(boundedBody(request, maxBytes)).json() as unknown;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("INVALID_JSON", "Submit a valid JSON object.", 400);
  }
}

export async function readUpload(request: Request, maximumBytes: number): Promise<File> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.startsWith("multipart/form-data;")) {
    throw new AppError("INVALID_UPLOAD", "Submit a file using the upload form.", 400);
  }
  let data: FormData;
  try {
    data = await new Response(boundedBody(request, maximumBytes + 64 * 1024), {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("INVALID_UPLOAD", "Cognelle could not read that upload.", 400);
  }
  const files = data.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) {
    throw new AppError("INVALID_UPLOAD", "Select one PDF, TXT, Markdown, DOCX, or CSV file.", 400);
  }
  if (files[0].size > maximumBytes) {
    throw new AppError("FILE_TOO_LARGE", "The file exceeds the workspace upload limit.", 413);
  }
  return files[0];
}
