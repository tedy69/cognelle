import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { DocumentItem, RetrievalResult, WorkspaceSettings } from "@/lib/contracts";
import { makeFixturePdf } from "../fixtures/pdf";
import { clearFixtureData, createConversation, expectTextContrast, importDocument, pathFor, screenshot, screenshotMode, signIn } from "./fixtures";

const prefix = "Cognelle fixture ";
const pdfName = `${prefix}reading.pdf`;
const heading = /cognelle ask/i;
const quotaCredentials = process.env.COGNELLE_E2E_QUOTA_EMAIL && process.env.COGNELLE_E2E_QUOTA_PASSWORD
  ? { email: process.env.COGNELLE_E2E_QUOTA_EMAIL, password: process.env.COGNELLE_E2E_QUOTA_PASSWORD }
  : undefined;
const composer = (page: Page) => page.getByRole("textbox", { name: "Ask about your sources" });

async function expectPdfPage(page: Page) {
  const canvas = page.locator(".react-pdf__Page__canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((element) => {
    const page = element as HTMLCanvasElement;
    return page.height > page.width;
  })).toBe(true);
}

async function submit(page: Page, question: string) {
  await composer(page).fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
}

test("rejects anonymous document access and opens the sign-in screen", async ({ page }) => {
  const response = await page.request.get(pathFor("/api/documents", randomUUID()));
  expect(response.status()).toBe(401);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await screenshot(page, "login");
});

test("imports a two-page PDF, streams grounded chat and opens its exact citation page", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  await expect(page.getByRole("heading", { name: /ask your sources/i })).toBeVisible();
  await expectTextContrast(page.getByRole("button", { name: "New chat", exact: true }).first());
  await expectTextContrast(page.getByRole("button", { name: /source scope/i }));
  await screenshot(page, "ask-empty-desktop");
  const content = makeFixturePdf([
    "The North star route begins at the lighthouse.",
    "COGNELLE-P2 glacier beacon interval: seventeen minutes.",
  ]);

  let conversationId: string | null = null;
  try {
    await page.getByRole("link", { name: "Library", exact: true }).first().click();
    await page.getByRole("button", { name: "Import", exact: true }).first().click();
    const upload = page.getByRole("dialog", { name: "Import documents" });
    await upload.getByLabel("Choose documents").setInputFiles({ name: pdfName, mimeType: "application/pdf", buffer: content });
    await upload.getByRole("button", { name: "Import", exact: true }).click();
    await upload.getByRole("button", { name: "Done", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: pdfName });
    await expect(row.getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
    await screenshot(page, "library-desktop");

    await page.getByRole("link", { name: heading }).first().click();
    const question = "COGNELLE-P2 glacier beacon interval";
    await submit(page, question);
    await expect(page).toHaveURL(/conversation=[0-9a-f-]+/);
    conversationId = new URL(page.url()).searchParams.get("conversation");
    expect(conversationId).toBeTruthy();
    await expect(page.getByRole("article", { name: "Your question" }).getByText(question, { exact: true })).toBeVisible();
    const links = page.getByRole("button", { name: /^Source \d+: Cognelle fixture reading.pdf$/i });
    await expect(links.first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);
    await links.first().click();
    await expect(page.getByRole("heading", { name: "Sources", exact: true })).toBeVisible();
    await expect(page.getByText(/page 2 of 2/i)).toBeVisible();
    await expect(page.getByRole("region", { name: "Supporting excerpt" })).toContainText(/glacier beacon interval: seventeen minutes/i);
    await expectPdfPage(page);
    await screenshot(page, "chat-sources-desktop");

    if (screenshotMode) {
      for (const [width, height] of [[1280, 800], [1024, 768], [768, 1024], [390, 844], [320, 720]]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await expect(page.getByRole("heading", { name: "Sources", exact: true })).toBeVisible();
        await expectPdfPage(page);
        await screenshot(page, `chat-sources-${width}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      await expectTextContrast(page.getByRole("button", { name: "New chat", exact: true }).first());
      await expectTextContrast(page.getByRole("button", { name: /source scope/i }));
      await expectPdfPage(page);
      await screenshot(page, "chat-sources-dark");
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    }

    await page.reload();
    await expect(page.getByRole("article", { name: "Your question" }).getByText(question, { exact: true })).toBeVisible();
    await expect(links.first()).toBeVisible();
    const list = await page.request.get(pathFor("/api/documents", workspaceId));
    const { documents }: { documents: DocumentItem[] } = await list.json();
    const documentId = documents.find(({ name }) => name === pdfName)?.id;
    expect(documentId).toBeTruthy();

    await page.getByRole("link", { name: "Library", exact: true }).first().click();
    await page.getByRole("button", { name: `Actions for ${pdfName}` }).click();
    await page.getByRole("menuitem", { name: "Delete document" }).click();
    await expect(page.getByRole("dialog")).toContainText(pdfName);
    await page.getByRole("dialog").getByRole("button", { name: "Delete document", exact: true }).click();
    await expect(row).toHaveCount(0);
    expect((await page.request.get(pathFor(`/api/documents/${documentId}/content`, workspaceId))).status()).toBe(404);

    await page.goto(`/w/${workspaceId}/chat?conversation=${conversationId}`);
    await page.getByRole("button", { name: /^Source \d+: Cognelle fixture reading\.pdf \(unavailable\)$/i }).first().click();
    await expect(page.getByText("This document has been removed or is no longer available.")).toBeVisible();
  } finally {
    if (conversationId) await page.request.delete(pathFor(`/api/conversations/${conversationId}`, workspaceId));
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("compares retrieval branches and supports keyboard search, dark mode and mobile navigation", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  try {
    const doc = await importDocument(page, workspaceId, `${prefix}harbor.txt`, Buffer.from("HBR-204 acknowledgment is required within 12 minutes."), "text/plain");
    await page.reload();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    const search = page.getByRole("dialog");
    await expect(search).toBeVisible();
    await search.getByRole("combobox", { name: "Search documents and conversations" }).fill("harbor");
    await expect(search.getByText(doc.name, { exact: true })).toBeVisible();
    await screenshot(page, "quick-search-desktop");
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);

    await page.getByRole("link", { name: /lab/i }).first().click();
    await page.getByRole("textbox", { name: "Query", exact: true }).fill("HBR-204");
    await page.getByRole("button", { name: "Compare all" }).click();
    await expect(page.getByRole("heading", { name: "Retrieval results" })).toBeVisible();
    await expect(page.getByText(doc.name, { exact: true }).first()).toBeVisible();
    await screenshot(page, "lab-desktop");

    for (const strategy of ["semantic", "keyword", "hybrid"]) {
      const result = await page.request.post(pathFor("/api/retrieval", workspaceId), {
        data: { query: "HBR-204", documentIds: [doc.id], strategy },
      });
      expect(result.ok()).toBe(true);
      const body: RetrievalResult = await result.json();
      expect(body.chunks[0]?.documentId).toBe(doc.id);
    }

    await page.getByRole("link", { name: "Settings", exact: true }).first().click();
    const appearance = page.getByRole("radiogroup", { name: "Appearance" });
    await appearance.getByRole("radio", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await screenshot(page, "settings-dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot(page, "settings-mobile-dark");
    await appearance.getByRole("radio", { name: "Light", exact: true }).click();
    await page.getByRole("link", { name: "Library", exact: true }).filter({ visible: true }).first().click();
    await expect(page.getByText(doc.name, { exact: true })).toBeVisible();
    await screenshot(page, "library-mobile");
  } finally {
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("enforces membership on a second signed-in account", async ({ browser, page }) => {
  test.skip(!quotaCredentials, "A second disposable account is needed for workspace isolation.");
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  const otherContext = await browser.newContext();
  try {
    const doc = await importDocument(page, workspaceId, `${prefix}private.txt`, Buffer.from("Rime star calibration requires ten minutes."), "text/plain");
    const conversation = await createConversation(page, workspaceId, `${prefix}member check`);
    const other = await otherContext.newPage();
    const otherWorkspaceId = await signIn(other, quotaCredentials);
    expect(otherWorkspaceId).not.toBe(workspaceId);

    for (const resource of [
      pathFor("/api/documents", workspaceId),
      pathFor(`/api/documents/${doc.id}/content`, otherWorkspaceId),
      pathFor(`/api/conversations/${conversation.id}`, otherWorkspaceId),
    ]) {
      const rejected = await other.request.get(resource);
      expect(rejected.status()).toBe(404);
    }
    const retrieval = await other.request.post(pathFor("/api/retrieval", otherWorkspaceId), {
      data: { query: "Rime star", strategy: "semantic", documentIds: [doc.id] },
    });
    expect(retrieval.status()).toBe(404);
  } finally {
    await otherContext.close();
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("handles empty evidence, stopped activity, a provider failure and quota exhaustion", async ({ page }) => {
  const workspaceId = await signIn(page, quotaCredentials);
  await clearFixtureData(page, workspaceId, prefix);
  try {
    await importDocument(page, workspaceId, `${prefix}signal.txt`, Buffer.from("A luminous signal report observes seven luminous beacons."), "text/plain");
    const conversation = await createConversation(page, workspaceId, `${prefix}chat states`);
    await page.goto(`/w/${workspaceId}/chat?conversation=${conversation.id}`);

    await submit(page, "luminous signal beacons");
    await expect(page.getByRole("article", { name: "Cognelle answer" })).toBeVisible();
    await page.getByRole("button", { name: "Stop generating" }).click();
    await expect(page.getByRole("button", { name: "Retry answer" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Retry answer" }).first().click();
    await expect(page.getByRole("button", { name: /^Source \d+:/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);

    const route = pathFor("/api/chat", workspaceId);
    const absent = await page.request.post(route, {
      data: { requestId: randomUUID(), conversationId: conversation.id, text: "Unsupported question", documentIds: [] },
    });
    expect(absent.ok()).toBe(true);
    const evidenceStream = await absent.text();
    expect(evidenceStream).toContain("enough information");

    await submit(page, "luminous [fixture:provider-error]");
    await expect(page.getByRole("alert").filter({ hasText: /provider|intelligence|generate|answer/i }).first()).toBeVisible();

    const settingsResponse = await page.request.get(pathFor("/api/workspace", workspaceId));
    expect(settingsResponse.ok()).toBe(true);
    const settings: WorkspaceSettings = await settingsResponse.json();
    const remaining = settings.usage.dailyMessageLimit - settings.usage.messagesUsed;
    expect(remaining).toBeLessThanOrEqual(25);
    for (let attempt = 0; attempt < remaining; attempt++) {
      const accepted = await page.request.post(route, {
        data: { requestId: randomUUID(), conversationId: conversation.id, text: "Unsupported question", documentIds: [] },
      });
      expect(accepted.ok()).toBe(true);
      await accepted.body();
    }
    const capped = await page.request.post(route, {
      data: { requestId: randomUUID(), conversationId: conversation.id, text: "Unsupported question", documentIds: [] },
    });
    expect(capped.status()).toBe(429);
    expect((await capped.json()).error.code).toMatch(/quota|limit/i);
  } finally {
    await clearFixtureData(page, workspaceId, prefix);
  }
});
