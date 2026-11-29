import { z } from "zod";
import { validateGenerationSelection } from "@/server/ai/generation";
import { createConversation, listConversations } from "@/server/conversations";
import { api, conversationSettings, json, readJson, workspaceAccess } from "@/server/http/request";

const createInput = z.object({ title: z.string().trim().min(1).max(120).optional(), ...conversationSettings }).strict();

export const GET = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  return json({ conversations: await listConversations(workspace.id, user.id) });
});

export const POST = api(async (request) => {
  const { workspace, user } = await workspaceAccess(request);
  const { title, ...preferences } = createInput.parse(await readJson(request, true));
  await validateGenerationSelection(user.id, preferences.modelId);
  return json({ conversation: await createConversation(workspace.id, user.id, title, preferences) }, 201);
});
