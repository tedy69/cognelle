import { z } from "zod";
import { editCollection, removeCollection } from "@/server/http/collections";
import { api, documentScope, json, readJson, routeId, workspaceAccess, type IdRoute } from "@/server/http/request";

const input = z.object({ name: z.string().trim().min(1).max(80).optional(), documentIds: documentScope }).strict()
  .refine((value) => value.name !== undefined || value.documentIds !== undefined);

export const PATCH = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  const changes = input.parse(await readJson(request));
  return json({ collection: await editCollection(workspace.id, await routeId(context), changes) });
});

export const DELETE = api(async (request, context: IdRoute) => {
  const { workspace } = await workspaceAccess(request);
  await removeCollection(workspace.id, await routeId(context));
  return new Response(null, { status: 204 });
});
