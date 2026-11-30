import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { approvedFixtureOrigin, fixtureProviderKey, startProviderFixture } from "../fixtures/provider-endpoint";
import { getConversation, pathFor, screenshot } from "./fixtures";

test.skip(process.env.COGNELLE_E2E_KNOWLEDGE_WALKTHROUGH !== "1", "Requires a disposable BYOK instance with public sign-up enabled.");

const cases = [
  {
    title: "sample PDF", viewport: { width: 390, height: 844 },
    name: "Cognelle release checklist.pdf", question: "Which checks are required before publishing the example release?",
    excerpt: "Before publishing the example release, confirm sign-in, upload one PDF, and open a citation on desktop and mobile.",
  },
  {
    title: "personal document", viewport: { width: 1440, height: 900 },
    name: "Local review.txt", question: "What are the main points in this document? Cite the relevant passages.",
    excerpt: "The local review begins on Tuesdays at 09:30.",
  },
] as const;

for (const example of cases) {
  test(`guides a first grounded answer with a ${example.title}`, async ({ page }) => {
    const fixture = await startProviderFixture({ embeddings: true });
    try {
      await page.setViewportSize(example.viewport);
      await page.goto("/signup");
      await page.getByLabel("Name", { exact: true }).fill("Cognelle Library visitor");
      await page.getByLabel("Email", { exact: true }).fill(`library-${randomUUID()}@cognelle.test`);
      await page.getByLabel("Password", { exact: true }).fill(randomUUID());
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      await expect(page).toHaveURL(/\/w\/[0-9a-f-]+\/chat/);
      const workspaceId = new URL(page.url()).pathname.split("/")[2];
      if (example.title === "personal document") {
        const created = await page.request.post(pathFor("/api/intelligence/providers", workspaceId), {
          data: { provider: "openai-compatible", displayName: "Existing provider", baseUrl: `${approvedFixtureOrigin}/v1`,
            apiKey: fixtureProviderKey, discover: true },
        });
        expect(created.status()).toBe(201);
        await page.reload();
      }
      await page.getByRole("link", { name: "Library", exact: true }).first().click();
      await page.getByRole("button", { name: "Get started", exact: true }).click();
      const guide = page.getByRole("dialog", { name: "Try your first cited answer" });
      if (example.title === "sample PDF") {
        await guide.getByRole("button", { name: "Use sample PDF" }).click();
      } else {
        await guide.getByLabel("Choose a document").setInputFiles({
          name: example.name, mimeType: "text/plain", buffer: Buffer.from(example.excerpt),
        });
      }
      await expect(guide.getByText(example.name, { exact: true })).toBeVisible();
      if (example.title === "sample PDF") {
        await screenshot(page, "knowledge-walkthrough-setup");
        await guide.getByRole("button", { name: "Connect an embedding provider" }).click();
        const provider = page.getByRole("dialog", { name: "Connect an embedding provider" });
        await provider.getByRole("combobox", { name: "Provider" }).selectOption("openai-compatible");
        await provider.getByLabel("Base URL").fill(`${approvedFixtureOrigin}/v1`);
        await provider.getByLabel("API key", { exact: true }).fill(fixtureProviderKey);
        await provider.getByRole("button", { name: "Check connection" }).click();
        await page.getByRole("button", { name: "Use embedding model" }).click();
      } else {
        await guide.getByRole("button", { name: "Enable indexing" }).click();
      }
      await guide.getByRole("button", { name: "Index document" }).click();
      await expect(guide.getByRole("status")).toContainText("Ready", { timeout: 25_000 });
      await guide.getByRole("button", { name: "Open question in chat" }).click();
      const composer = page.getByRole("textbox", { name: "Ask Cognelle" });
      await expect(composer).toHaveValue(example.question);
      await expect(page.getByRole("button", { name: "Intelligence mode: Knowledge" })).toBeVisible();
      await expect(page.getByRole("button", { name: `Remove ${example.name}` })).toBeVisible();
      expect(fixture.calls).toHaveLength(0);

      await page.getByRole("button", { name: "Connect an AI provider", exact: true }).click();
      await page.getByRole("button", { name: "Use model and start chat" }).click();
      await expect(composer).toHaveValue(example.question);
      await page.getByRole("button", { name: "Send question" }).click();
      const answer = page.getByRole("article", { name: "Cognelle answer" });
      await expect(answer.getByText("Knowledge answer")).toBeVisible();
      const source = answer.getByRole("button", { name: /^Source 1:/ }).first();
      await source.click();
      await expect(page.getByText(example.excerpt, { exact: false }).last()).toBeVisible();
      if (example.title === "sample PDF") {
        await expect(page.getByRole("dialog", { name: "Sources" }).getByText("Page 2 of 2", { exact: true })).toBeVisible();
        await expect(page.locator(".react-pdf__Page__canvas")).toBeVisible();
        await screenshot(page, "knowledge-walkthrough-citation");
      }
      const conversationId = new URL(page.url()).searchParams.get("conversation");
      expect(conversationId).toBeTruthy();
      const { conversation } = await getConversation(page, workspaceId, conversationId!);
      expect(conversation.mode).toBe("knowledge");
      expect(conversation.documentIds).toHaveLength(1);
      expect(fixture.calls).toHaveLength(1);
    } finally {
      await fixture.stop();
    }
  });
}
