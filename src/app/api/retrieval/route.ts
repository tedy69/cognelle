import { z } from "zod";
import { recordRetrieval, retrieve } from "@/server/retrieval";
import { api, documentScope, json, readJson, workspaceAccess } from "@/server/http/request";
import { serializeRetrieval } from "@/server/http/retrieval";

const input = z.object({
  query: z.string().trim().min(1).max(3000),
  strategy: z.enum(["semantic", "keyword", "hybrid"]).default("hybrid"),
  documentIds: documentScope,
  topK: z.number().int().min(1).max(20).optional(),
  candidateCount: z.number().int().min(1).max(50).optional(),
  rrfK: z.number().int().min(1).max(120).optional(),
  contextBudget: z.number().int().min(128).max(8000).optional(),
  minSimilarity: z.number().min(-1).max(1).optional(),
}).strict();

export const POST = api(async (request) => {
  const { workspace } = await workspaceAccess(request);
  const { query, documentIds, ...config } = input.parse(await readJson(request));
  const result = await retrieve({ ...config, query, documentIds, workspaceId: workspace.id, signal: request.signal });
  await recordRetrieval(workspace.id, result, config);
  return json(serializeRetrieval(result));
});
