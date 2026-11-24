import { z } from "zod";
import { createCollection, listCollections } from "@/server/http/collections";
import { api, json, readJson, workspaceAccess } from "@/server/http/request";

const input = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export const GET = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  return json({ collections: await listCollections(workspace.id) });
});

export const POST = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  const { name } = input.parse(await readJson(request));
  return json({ collection: await createCollection(workspace.id, name) }, 201);
});
