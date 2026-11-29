import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import { approvedFixtureOrigin, fixtureProviderKey, startProviderFixture } from "../fixtures/provider-endpoint";
import { pathFor, screenshot } from "./fixtures";

test("checks a provider and prepares the first chat with the chosen default model", async ({ page }) => {
  test.skip(process.env.COGNELLE_E2E_PROVIDER_SETUP !== "1", "Requires a disposable BYOK instance with public sign-up enabled.");
  const fixture = await startProviderFixture();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/signup");
    await page.getByLabel("Name", { exact: true }).fill("Cognelle setup visitor");
    await page.getByLabel("Email", { exact: true }).fill(`setup-${randomUUID()}@cognelle.test`);
    await page.getByLabel("Password", { exact: true }).fill(randomUUID());
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]+\/chat/);
    const workspace = new URL(page.url()).pathname.split("/")[2];
    const readCatalog = async () => {
      const response = await page.request.get(pathFor("/api/intelligence", workspace));
      expect(response.ok()).toBe(true);
      const body = await response.text();
      expect(body).not.toContain(fixtureProviderKey);
      return JSON.parse(body) as IntelligenceSettings;
    };

    const setup = page.getByRole("button", { name: "Connect an AI provider", exact: true });
    await expect(setup).toBeInViewport();
    await setup.click();
    const connectionDialog = page.getByRole("dialog", { name: "Connect an AI provider" });
    const provider = connectionDialog.getByRole("combobox", { name: "Provider", exact: true });
    await expect(provider).toHaveValue("google");
    await screenshot(page, "guided-provider-setup");
    await provider.selectOption("openai-compatible");
    await connectionDialog.getByLabel("Base URL").fill(`${approvedFixtureOrigin}/v1`);
    const key = connectionDialog.getByLabel("API key", { exact: true });
    const check = connectionDialog.getByRole("button", { name: "Check connection" });
    await key.fill("cognelle-fixture-invalid");
    await check.click();
    await expect(connectionDialog.getByRole("alert")).toContainText("rejected the API key");
    expect((await readCatalog()).connections).toHaveLength(0);

    await key.fill(fixtureProviderKey);
    await check.click();
    const modelDialog = page.getByRole("dialog", { name: "Choose a chat model" });
    await expect(modelDialog.getByRole("option", { name: /cognelle-compatible/ })).toBeAttached();
    await screenshot(page, "guided-model-choice");
    expect(fixture.calls).toHaveLength(0);
    await modelDialog.getByRole("button", { name: "Close dialog" }).click();
    await setup.click();
    await modelDialog.getByRole("button", { name: "Use model and start chat" }).click();
    const composer = page.getByRole("textbox", { name: "Ask Cognelle" });
    await expect(composer).toHaveValue("Explain the difference between a goal and a milestone.");
    await expect(composer).toBeFocused();
    const catalog = await readCatalog();
    expect(catalog.connections).toHaveLength(1);
    expect(catalog.preferences.defaultChatModelId).toBe(catalog.models[0].id);
    expect(fixture.calls).toHaveLength(0);

    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByText("Compatible fixture response.", { exact: true })).toBeVisible();
    expect(fixture.calls).toHaveLength(1);
  } finally {
    await fixture.stop();
  }
});
