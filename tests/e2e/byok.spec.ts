import { expect, test } from "@playwright/test";
import type { IntelligenceSettings, ProviderConnection, ProviderModel, ProviderType } from "@/lib/ai-providers";
import type { UsageSummary } from "@/lib/contracts";
import { approvedFixtureOrigin, fixtureProviderKey, startProviderFixture } from "../fixtures/provider-endpoint";
import { createConversation, getConversation, importDocument, pathFor, signIn, streamRetrievalStages } from "./fixtures";

test.skip(process.env.COGNELLE_E2E_BYOK !== "1", "Requires an isolated BYOK instance with the documented loopback fixture origin.");

test("switches owned provider models and uses the separate index without sending credentials to the browser", async ({ page }) => {
  const email = process.env.COGNELLE_E2E_BYOK_EMAIL;
  const password = process.env.COGNELLE_E2E_BYOK_PASSWORD;
  if (!email || !password) throw new Error("Configure a disposable BYOK test account.");
  const workspaceId = await signIn(page, { email, password });
  const fixture = await startProviderFixture();
  const intelligence = (path = "") => pathFor(`/api/intelligence${path}`, workspaceId);
  const connections: string[] = [];
  let conversationId: string | undefined;
  let documentId: string | undefined;

  async function addProvider(provider: ProviderType, name: string, key: string) {
    const created = await page.request.post(intelligence("/providers"), {
      data: { provider, displayName: name, baseUrl: approvedFixtureOrigin + (provider === "openai-compatible" ? "/v1" : ""), apiKey: key },
    });
    expect(created.status()).toBe(201);
    const text = await created.text();
    expect(text).not.toContain(key);
    const { connection } = JSON.parse(text) as { connection: ProviderConnection };
    connections.push(connection.id);
    return connection.id;
  }

  async function discover(id: string) {
    return page.request.post(intelligence(`/providers/${id}/discover`));
  }

  function ask(text: string, modelId?: string | null, mode: "general" | "auto" | "knowledge" = "general") {
    return page.request.post(pathFor("/api/chat", workspaceId), {
      data: { conversationId, requestId: crypto.randomUUID(), text, mode, modelId },
    });
  }

  try {
    const invalid = await addProvider("openai-compatible", "Invalid fixture connection", "cognelle-fixture-invalid");
    expect((await discover(invalid)).ok()).toBe(false);
    const first = await addProvider("openai-compatible", "Compatible fixture", fixtureProviderKey);
    const second = await addProvider("ollama", "Ollama fixture", fixtureProviderKey);
    for (const id of [first, second]) {
      const discovery = await discover(id);
      expect(discovery.ok()).toBe(true);
      expect(await discovery.text()).not.toContain(fixtureProviderKey);
    }
    const catalogResponse = await page.request.get(intelligence());
    expect(catalogResponse.ok()).toBe(true);
    const publicCatalog = await catalogResponse.text();
    expect(publicCatalog).not.toContain(fixtureProviderKey);
    const catalog = JSON.parse(publicCatalog) as IntelligenceSettings;
    expect(catalog.connections.filter(({ status }) => status === "connected")).toHaveLength(2);
    const findModel = (connectionId: string) => {
      const model = catalog.models.find((entry) => entry.connectionId === connectionId && entry.modelType === "chat");
      expect(model).toBeDefined();
      return model as ProviderModel;
    };
    const compatible = findModel(first);
    const local = findModel(second);
    const chooseDefault = (modelId: string | null) =>
      page.request.patch(intelligence("/preferences"), { data: { defaultChatModelId: modelId } });
    expect((await chooseDefault(compatible.id)).ok()).toBe(true);

    ({ id: conversationId } = await createConversation(page, workspaceId, "BYOK deterministic journey"));
    const firstTurn = await ask("Remember the phrase moonlit harbour.");
    expect(firstTurn.ok()).toBe(true);
    const firstStream = await firstTurn.text();
    expect(firstStream).toContain("Compatible fixture response.");
    expect(streamRetrievalStages(firstStream)).toEqual([]);

    const secondTurn = await ask("Keep the previous phrase in context.", local.id);
    expect(secondTurn.ok()).toBe(true);
    expect(await secondTurn.text()).toContain("Ollama fixture response.");
    const secondCall = fixture.calls.findLast(({ model }) => model === local.externalModelId);
    expect(JSON.stringify(secondCall?.messages)).toContain("Remember the phrase moonlit harbour.");

    ({ id: documentId } = await importDocument(page, workspaceId, "BYOK integration notes.txt",
      Buffer.from("The sapphire access code is RIVER-84."), "text/plain"));
    const knowledgeTurn = await ask("What is the sapphire access code in my Library?", undefined, "knowledge");
    expect(knowledgeTurn.ok()).toBe(true);
    const knowledgeStream = await knowledgeTurn.text();
    expect(knowledgeStream).toContain("RIVER-84");
    expect(streamRetrievalStages(knowledgeStream)).toEqual(["searching", "reviewing", "generating"]);
    const { conversation, messages } = await getConversation(page, workspaceId, conversationId);
    expect(conversation.modelId).toBe(local.id);
    expect(messages.filter(({ role }) => role === "assistant").map(({ metadata }) => metadata?.model))
      .toMatchObject([
        { provider: "openai-compatible", id: compatible.externalModelId },
        { provider: "ollama", id: local.externalModelId },
        { provider: "ollama", id: local.externalModelId },
      ]);
    expect(messages.at(-1)?.parts.some((part) => part.type === "data-sources")).toBe(true);
    const usage = await (await page.request.get(intelligence("/usage"))).json() as UsageSummary;
    expect(usage.today.totalTokens).toBeGreaterThanOrEqual(49);
    expect(usage.recent[0]).toMatchObject({ estimatedCost: null, status: "complete" });

    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(`/w/${workspaceId}/chat?conversation=${conversationId}`);
      const modelPicker = page.getByRole("button", { name: /^Model: cognelle-local/ });
      await expect(modelPicker).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Send question" })).toBeInViewport({ ratio: 1 });
      await expect.poll(() => page.locator(".message-user").first().evaluate((bubble) =>
        bubble.getBoundingClientRect().right <= innerWidth)).toBe(true);
      await modelPicker.click();
      const sheet = page.getByRole("dialog", { name: "Choose a model" });
      const modelSearch = sheet.getByRole("combobox", { name: "Search models" });
      await modelSearch.click();
      await expect(modelSearch).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(modelPicker).toBeFocused();
    }

    expect((await chooseDefault(local.id)).ok()).toBe(true);
    expect((await page.request.delete(intelligence(`/providers/${second}`))).ok()).toBe(true);
    const callsBefore = fixture.calls.length;
    expect((await ask("This request must wait for a new selection.")).ok()).toBe(false);
    expect((await ask("A missing personal default also needs a new selection.", null)).ok()).toBe(false);
    expect(fixture.calls).toHaveLength(callsBefore);
    const preserved = await getConversation(page, workspaceId, conversationId);
    expect(preserved.messages.at(-1)?.metadata?.model?.id).toBe(local.externalModelId);
  } finally {
    if (conversationId) await page.request.delete(pathFor(`/api/conversations/${conversationId}`, workspaceId));
    if (documentId) await page.request.delete(pathFor(`/api/documents/${documentId}`, workspaceId));
    await page.request.patch(intelligence("/preferences"), { data: { defaultChatModelId: null } });
    for (const id of connections) await page.request.delete(intelligence(`/providers/${id}`));
    await fixture.stop();
  }
});
