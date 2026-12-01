import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { DocumentItem, RetrievalResult } from "@/lib/contracts";
import { makeFixturePdf } from "../fixtures/pdf";
import {
  changeMode, clearFixtureData, createConversation, expectAnswer, expectTextContrast,
  getConversation, getWorkspaceSettings, importDocument, modePicker, nextChatResponse,
  pathFor, recordedAnswers, screenshot, screenshotMode, signIn, sourceScope,
  streamRetrievalStages, submitQuestion,
} from "./fixtures";

const prefix = "Cognelle fixture ";
const pdfName = `${prefix}reading.pdf`;
const heading = /cognelle ask/i;
const quotaCredentials = process.env.COGNELLE_E2E_QUOTA_EMAIL && process.env.COGNELLE_E2E_QUOTA_PASSWORD
  ? { email: process.env.COGNELLE_E2E_QUOTA_EMAIL, password: process.env.COGNELLE_E2E_QUOTA_PASSWORD }
  : undefined;
async function expectPdfPage(page: Page) {
  const canvas = page.locator(".react-pdf__Page__canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((element) => {
    const page = element as HTMLCanvasElement;
    return page.height > page.width;
  })).toBe(true);
}

test("rejects anonymous document access and opens the sign-in screen", async ({ page }) => {
  const response = await page.request.get(pathFor("/api/documents", randomUUID()));
  expect(response.status()).toBe(401);
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await screenshot(page, "login");
});

test("uses Auto, General and Knowledge with persistent modes and source scopes", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  const documentList = await page.request.get(pathFor("/api/documents", workspaceId));
  expect(await documentList.json()).toMatchObject({ documents: [] });
  await expect(page.getByRole("heading", { name: "What are you curious about?", exact: true })).toBeVisible();
  await expect(modePicker(page)).toHaveAccessibleName("Intelligence mode: Auto");
  await expectTextContrast(page.getByRole("button", { name: "New chat", exact: true }).first());
  await expectTextContrast(modePicker(page));
  await screenshot(page, "ask-auto-empty");
  if (screenshotMode) {
    await page.setViewportSize({ width: 320, height: 720 });
    await modePicker(page).click();
    const sheet = page.getByRole("dialog", { name: "Intelligence mode" });
    await expect(sheet.getByRole("radio")).toHaveCount(3);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot(page, "ask-mode-menu-320");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  let conversationId: string | null = null;
  try {
    const initialUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    const firstStream = nextChatResponse(page);
    await submitQuestion(page, "Count to three using digits.");
    await expect(page).toHaveURL(/conversation=[0-9a-f-]+/);
    conversationId = new URL(page.url()).searchParams.get("conversation");
    if (!conversationId) throw new Error("Expected a conversation for the first question.");
    const activeId = conversationId;
    await expectAnswer(page, workspaceId, activeId, 1, "general");
    expect(streamRetrievalStages(await (await firstStream).text())).toEqual([]);
    expect((await getWorkspaceSettings(page, workspaceId)).usage).toMatchObject({
      embeddingsUsed: initialUsage.embeddingsUsed, messagesUsed: initialUsage.messagesUsed + 1,
    });
    expect((await getConversation(page, workspaceId, activeId)).conversation)
      .toMatchObject({ mode: "auto", documentIds: null });
    await screenshot(page, "chat-auto-general-answer");

    const selected = await importDocument(
      page, workspaceId, `${prefix}Kestrel maintenance.txt`,
      Buffer.from("KESTREL-81 antenna maintenance window begins at 03:15 UTC."), "text/plain",
    );
    const excluded = await importDocument(
      page, workspaceId, `${prefix}archived maintenance.txt`,
      Buffer.from("In the archived KESTREL-81 antenna maintenance plan the window begins at 09:40 UTC."), "text/plain",
    );
    await page.reload();
    await changeMode(page, "General");
    await expect(sourceScope(page)).toHaveCount(0);
    const indexedUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    await submitQuestion(page, "What did I ask before? Use my Library to explain the KESTREL-81 antenna maintenance window.");
    const general = await expectAnswer(page, workspaceId, activeId, 2, "general");
    await expect(general).toContainText("You mentioned: Count to three using digits.");
    await expect(general).not.toContainText(/03:15|09:40/);
    expect((await getWorkspaceSettings(page, workspaceId)).usage).toMatchObject({
      embeddingsUsed: indexedUsage.embeddingsUsed, messagesUsed: indexedUsage.messagesUsed + 1,
    });

    await changeMode(page, "Auto");
    await sourceScope(page).click();
    await page.getByRole("checkbox", { name: excluded.name, exact: true }).uncheck();
    await page.keyboard.press("Escape");
    await expect(sourceScope(page)).toHaveAccessibleName("Source scope: 1 source");
    await expect.poll(async () => (await getConversation(page, workspaceId, activeId)).conversation)
      .toMatchObject({ mode: "auto", documentIds: [selected.id] });
    await page.reload();
    await expect(sourceScope(page)).toHaveAccessibleName("Source scope: 1 source");
    const groundedStream = nextChatResponse(page);
    await submitQuestion(page, "What is the KESTREL-81 antenna maintenance window?");
    const grounded = await expectAnswer(page, workspaceId, activeId, 3, "grounded");
    await expect(grounded.getByRole("button", { name: /^Source 1: Cognelle fixture Kestrel maintenance\.txt$/i })).toBeVisible();
    await expect(grounded).not.toContainText(/09:40|archived maintenance/i);
    expect(streamRetrievalStages(await (await groundedStream).text())).toEqual(["searching", "reviewing", "generating"]);

    await sourceScope(page).click();
    await page.getByRole("checkbox", { name: "Use all ready documents" }).check();
    await page.keyboard.press("Escape");
    await expect(sourceScope(page)).toHaveAccessibleName(/Source scope: All sources/);

    const groundedUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    await submitQuestion(page, "What is the KESTREL-81 antenna maintenance window? [fixture:unsupported]");
    await expectAnswer(page, workspaceId, activeId, 4, "general");
    const fallbackUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    expect(fallbackUsage).toMatchObject({
      embeddingsUsed: groundedUsage.embeddingsUsed + 1, messagesUsed: groundedUsage.messagesUsed + 1,
    });
    const unrelatedStream = nextChatResponse(page);
    await submitQuestion(page, "How do I boil an egg?");
    await expectAnswer(page, workspaceId, activeId, 5, "general");
    expect(streamRetrievalStages(await (await unrelatedStream).text())).toEqual([]);
    expect((await getWorkspaceSettings(page, workspaceId)).usage.embeddingsUsed).toBe(fallbackUsage.embeddingsUsed);

    await submitQuestion(page, "According to the Kestrel operating notes, what is the KESTREL-81 maintenance window? [fixture:unsupported]");
    await expectAnswer(page, workspaceId, activeId, 6, "abstained");
    const explicitUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    expect(explicitUsage.embeddingsUsed).toBe(fallbackUsage.embeddingsUsed + 1);
    await screenshot(page, "chat-auto-document-abstention");

    await changeMode(page, "Knowledge");
    await sourceScope(page).click();
    await page.getByRole("checkbox", { name: "Use all ready documents" }).uncheck();
    await page.keyboard.press("Escape");
    await expect(sourceScope(page)).toHaveAccessibleName("Source scope: 0 sources");
    await submitQuestion(page, "What is the KESTREL-81 antenna maintenance window?");
    await expectAnswer(page, workspaceId, activeId, 7, "abstained");
    expect((await getWorkspaceSettings(page, workspaceId)).usage.embeddingsUsed).toBe(explicitUsage.embeddingsUsed);
    await page.reload();
    await expect(modePicker(page)).toHaveAccessibleName("Intelligence mode: Knowledge");
    await expect(sourceScope(page)).toHaveAccessibleName("Source scope: 0 sources");
    const { conversation, messages } = await getConversation(page, workspaceId, activeId);
    expect(conversation).toMatchObject({ mode: "knowledge", documentIds: [] });
    expect(recordedAnswers(messages).map(({ metadata }) => [metadata?.mode, metadata?.answerKind])).toEqual([
      ["auto", "general"], ["general", "general"], ["auto", "grounded"], ["auto", "general"],
      ["auto", "general"], ["auto", "abstained"], ["knowledge", "abstained"],
    ]);
    await screenshot(page, "chat-knowledge-abstention");
  } finally {
    if (conversationId) await page.request.delete(pathFor(`/api/conversations/${conversationId}`, workspaceId));
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("imports a two-page PDF, streams grounded chat and opens its exact citation page", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  await expect(page.getByRole("heading", { name: "What are you curious about?", exact: true })).toBeVisible();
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
    await changeMode(page, "Knowledge");
    const question = "COGNELLE-P2 glacier beacon interval";
    await submitQuestion(page, question);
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
      for (const [width, height] of [[1280, 800], [1024, 768], [768, 1024], [390, 844], [375, 812], [320, 720]]) {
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
    const deletion = page.waitForResponse((response) => response.request().method() === "DELETE"
      && new URL(response.url()).pathname === `/api/documents/${documentId}`);
    await page.getByRole("dialog").getByRole("button", { name: "Delete document", exact: true }).click();
    expect((await deletion).status()).toBe(204);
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
    await search.getByRole("combobox", { name: /search/i }).fill("harbor");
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
    await page.getByText("Assembled context", { exact: true }).first().click();
    await page.getByRole("button", { name: "Generate answer", exact: true }).first().click();
    const generated = page.getByRole("region", { name: "Generated answer" }).first();
    await expect(generated).toContainText("12 minutes");
    await expect(generated.getByRole("button", { name: `Source 1: ${doc.name}` })).toBeVisible();
    await screenshot(page, "lab-generated-answer");

    for (const strategy of ["semantic", "keyword", "hybrid"]) {
      const result = await page.request.post(pathFor("/api/retrieval", workspaceId), {
        data: { query: "HBR-204", documentIds: [doc.id], strategy },
      });
      expect(result.ok()).toBe(true);
      const body: RetrievalResult = await result.json();
      expect(body.chunks[0]?.documentId).toBe(doc.id);
    }

    await page.getByRole("link", { name: "Settings", exact: true }).first().click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Appearance" }).click();
    const appearance = page.getByRole("radiogroup", { name: "Appearance" });
    await appearance.getByRole("radio", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    for (const width of [1440, 320, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const glass = page.getByRole("radiogroup", { name: "Glass material" });
      await expect(glass.getByRole("radio")).toHaveCount(3);
      const overflowing = await glass.locator("label > span").evaluateAll((labels) => labels.flatMap((label) => {
        const segment = label.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        return Array.from(range.getClientRects()).some((line) =>
          line.left < segment.left - 0.5 || line.right > segment.right + 0.5) ? [label.textContent] : [];
      }));
      expect(overflowing).toEqual([]);
      if (width === 1440) await screenshot(page, "settings-dark");
      if (width === 390) await screenshot(page, "settings-mobile-dark");
    }
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    const navigationDrawer = page.getByRole("dialog", { name: "Workspace navigation" });
    await expect(navigationDrawer.getByRole("link", { name: "Library", exact: true })).toBeVisible();
    await screenshot(page, "mobile-navigation");
    await page.keyboard.press("Escape");
    await expect(navigationDrawer).toHaveCount(0);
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
    const foreignScope = await other.request.post(pathFor("/api/conversations", otherWorkspaceId), {
      data: { title: `${prefix}invalid scope`, mode: "knowledge", documentIds: [doc.id] },
    });
    expect(foreignScope.status()).toBe(404);
  } finally {
    await otherContext.close();
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("handles empty evidence, stopped activity, a provider failure and quota exhaustion", async ({ page }) => {
  test.skip(!quotaCredentials, "A separate disposable account is needed to exhaust the full daily quota.");
  const workspaceId = await signIn(page, quotaCredentials);
  await clearFixtureData(page, workspaceId, prefix);
  try {
    await importDocument(page, workspaceId, `${prefix}signal.txt`, Buffer.from("A luminous signal report observes seven luminous beacons."), "text/plain");
    const conversation = await createConversation(page, workspaceId, `${prefix}chat states`, { mode: "knowledge" });
    await page.goto(`/w/${workspaceId}/chat?conversation=${conversation.id}`);

    await submitQuestion(page, "luminous signal beacons");
    await expect(page.getByRole("article", { name: "Cognelle answer" })).toBeVisible();
    await page.getByRole("button", { name: "Stop generating" }).click();
    await expect(page.getByRole("button", { name: "Retry answer" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Retry answer" }).first().click();
    await expect(page.getByRole("button", { name: /^Source \d+:/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);

    const route = pathFor("/api/chat", workspaceId);
    const absent = await page.request.post(route, {
      data: { requestId: randomUUID(), conversationId: conversation.id, text: "Unsupported question", mode: "knowledge", documentIds: [] },
    });
    expect(absent.ok()).toBe(true);
    const evidenceStream = await absent.text();
    expect(evidenceStream).toContain("enough information");

    await page.request.patch(pathFor(`/api/conversations/${conversation.id}`, workspaceId), { data: { documentIds: null } });
    await page.reload();
    await submitQuestion(page, "luminous [fixture:provider-error]");
    await expect(page.getByRole("alert").filter({ hasText: /provider|intelligence|generate|answer/i }).first()).toBeVisible();
    await submitQuestion(page, "luminous [fixture:provider-rate-limit]");
    await expect(page.getByRole("alert").filter({ hasText: /rate limit/i }).first()).toBeVisible();
    await screenshot(page, "chat-provider-rate-limit");

    const settings = await getWorkspaceSettings(page, workspaceId);
    const remaining = settings.usage.dailyMessageLimit - settings.usage.messagesUsed;
    expect(remaining).toBeLessThanOrEqual(25);
    for (let attempt = 0; attempt < remaining; attempt++) {
      const accepted = await page.request.post(route, {
        data: { requestId: randomUUID(), conversationId: conversation.id, text: "Count to two.", mode: "general" },
      });
      expect(accepted.ok()).toBe(true);
      await accepted.body();
    }
    const capped = await page.request.post(route, {
      data: { requestId: randomUUID(), conversationId: conversation.id, text: "Count to three.", mode: "general" },
    });
    expect(capped.status()).toBe(429);
    expect((await capped.json()).error.code).toMatch(/quota|limit/i);
  } finally {
    await clearFixtureData(page, workspaceId, prefix);
  }
});
