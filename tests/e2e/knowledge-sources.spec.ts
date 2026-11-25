import { expect, test } from "@playwright/test";
import type { CollectionItem, DocumentItem, RetrievalResult } from "@/lib/contracts";
import { csvFixture, noteFixture, pastedFixture, wordFixture } from "../fixtures/sources";
import {
  clearFixtureData, createConversation, expectAnswer, getConversation, getWorkspaceSettings,
  importDocument, nextChatResponse, pathFor, screenshot, signIn, sourceScope,
  screenshotMode, streamRetrievalStages, submitQuestion, waitForDocument,
} from "./fixtures";

const prefix = "Cognelle fixture ";
const documentMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

test("indexes DOCX, CSV, notes, and pasted text and retrieves their distinct evidence", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  try {
    await page.getByRole("link", { name: "Library", exact: true }).first().click();
    await page.getByRole("button", { name: "Import", exact: true }).first().click();
    const upload = page.getByRole("dialog", { name: "Import documents" });
    const wordName = `${prefix}maintenance.docx`;
    const csvName = `${prefix}register.csv`;
    await upload.getByLabel("Choose documents").setInputFiles([
      { name: wordName, mimeType: documentMime, buffer: await wordFixture() },
      { name: csvName, mimeType: "text/csv", buffer: Buffer.from(csvFixture) },
    ]);
    await upload.getByRole("button", { name: "Import", exact: true }).click();
    await upload.getByRole("button", { name: "Done", exact: true }).click();

    const noteName = `${prefix}manual note`;
    const pastedName = `${prefix}pasted reference`;
    for (const [label, name, text] of [
      ["New note", noteName, noteFixture],
      ["Paste text", pastedName, pastedFixture],
    ]) {
      await page.getByRole("button", { name: "Add text", exact: true }).click();
      await page.getByRole("menuitem", { name: label, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: label, exact: true });
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await dialog.getByLabel("Text", { exact: true }).fill(text);
      const saving = page.waitForResponse((res) => res.request().method() === "POST"
        && new URL(res.url()).pathname === "/api/documents");
      await dialog.getByRole("button", { name: "Save to Library", exact: true }).click();
      const response = await saving;
      expect(response.status()).toBe(202);
      const { document }: { document: DocumentItem } = await response.json();
      await waitForDocument(page, workspaceId, document.id, "ready");
      const closeSource = page.getByRole("button", { name: "Close sources", exact: true });
      if (await closeSource.isVisible()) await closeSource.click();
    }
    await page.reload();
    for (const [name, query, excerpt] of [
      [wordName, "LANTERN-47", "14:25 UTC"],
      [csvName, "BIRCH-69", "Inspect valve 7, then sign the register."],
      [noteName, "NIGHTJAR-38", "every seventeen minutes"],
      [pastedName, "WILLOW-28", "three approved spare filters"],
    ]) {
      const row = page.getByRole("row").filter({ hasText: name });
      await expect(row.getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
      const result = await page.request.post(pathFor("/api/retrieval", workspaceId), {
        data: { query, strategy: "keyword" },
      });
      expect(result.ok()).toBe(true);
      const body: RetrievalResult = await result.json();
      expect(body.chunks[0]).toMatchObject({ name, text: expect.stringContaining(excerpt) });
    }
    await screenshot(page, "library-source-types");

    const failedName = `${prefix}invalid format.pdf`;
    const invalid = await page.request.post(pathFor("/api/documents", workspaceId), {
      multipart: { file: {
        name: failedName, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nThis fixture has no page tree.\n%%EOF\n"),
      } },
    });
    expect(invalid.status()).toBe(202);
    const { document: invalidDocument }: { document: DocumentItem } = await invalid.json();
    await waitForDocument(page, workspaceId, invalidDocument.id, "failed");
    await page.reload();
    await expect(page.getByRole("row").filter({ hasText: failedName }).getByText("Failed", { exact: true })).toBeVisible();
    await screenshot(page, "library-failed-import");
    await page.getByRole("button", { name: `Actions for ${failedName}` }).click();
    const retrying = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/documents/${invalidDocument.id}/retry`);
    await page.getByRole("menuitem", { name: "Retry ingestion" }).click();
    expect((await retrying).ok()).toBe(true);
    await waitForDocument(page, workspaceId, invalidDocument.id, "failed");
  } finally {
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("grounds a conversation in a saved collection and restores its archived history", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  let collectionId: string | undefined;
  let conversationId: string | undefined;
  try {
    const own = await importDocument(page, workspaceId, `${prefix}official notes.txt`,
      Buffer.from("PAVILION-31 official window begins at 03:15 UTC."), "text/plain");
    const other = await importDocument(page, workspaceId, `${prefix}outdated notes.txt`,
      Buffer.from("PAVILION-31 official window begins at 08:20 UTC."), "text/plain");
    const collectionName = `${prefix}operations`;
    const created = await page.request.post(pathFor("/api/collections", workspaceId), { data: { name: collectionName } });
    expect(created.status()).toBe(201);
    const { collection }: { collection: CollectionItem } = await created.json();
    collectionId = collection.id;
    const membership = await page.request.patch(pathFor(`/api/collections/${collectionId}`, workspaceId), {
      data: { documentIds: [own.id] },
    });
    expect(membership.ok()).toBe(true);

    const searched = await page.request.post(pathFor("/api/retrieval", workspaceId), { data: {
      query: "PAVILION-31", strategy: "hybrid", collectionIds: [collectionId],
    } });
    expect(searched.ok()).toBe(true);
    const labs: RetrievalResult = await searched.json();
    expect(labs.chunks.map(({ documentId }) => documentId)).toEqual([own.id]);

    const title = `${prefix}scoped conversation`;
    const conversation = await createConversation(page, workspaceId, title, { mode: "knowledge" });
    conversationId = conversation.id;
    await page.goto(`/w/${workspaceId}/chat?conversation=${conversationId}`);
    await sourceScope(page).click();
    await page.getByRole("checkbox", { name: collectionName, exact: true }).check();
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await getConversation(page, workspaceId, conversation.id)).conversation)
      .toMatchObject({ collectionIds: [collectionId] });

    const stream = nextChatResponse(page);
    await submitQuestion(page, "According to my uploaded documents, what is the PAVILION-31 official window?");
    if (screenshotMode) {
      await expect(page.getByRole("status").filter({ hasText: "Generating answer…" })).toBeVisible();
      await screenshot(page, "chat-retrieval-progress");
    }
    const answer = await expectAnswer(page, workspaceId, conversationId, 1, "grounded");
    await expect(answer).toContainText("03:15 UTC");
    await expect(answer).not.toContainText("08:20 UTC");
    await expect(answer.getByRole("button", { name: `Source 1: ${own.name}` })).toBeVisible();
    await expect(answer.getByRole("button", { name: new RegExp(`^Source [0-9]+: ${other.name}`) })).toHaveCount(0);
    expect(streamRetrievalStages(await (await stream).text())).toContain("searching");
    await screenshot(page, "chat-collection-grounded");

    const sidebar = page.getByRole("complementary", { name: "Workspace sidebar" });
    await sidebar.getByRole("button", { name: `Actions for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Archive conversation" }).click();
    await expect(sidebar.getByRole("link", { name: title, exact: true })).toHaveCount(0);
    expect((await getConversation(page, workspaceId, conversationId)).conversation).toMatchObject({
      archivedAt: expect.any(String),
    });
    await sidebar.getByRole("link", { name: "Archived", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: title, exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Ask Cognelle" })).toHaveCount(0);
    await page.getByRole("button", { name: "Restore conversation", exact: true }).click();
    await expect.poll(async () => (await getConversation(page, workspaceId, conversation.id)).conversation)
      .toMatchObject({ archivedAt: null, collectionIds: [collectionId] });
    await page.goto(`/w/${workspaceId}/chat?conversation=${conversationId}`);
    await expectAnswer(page, workspaceId, conversationId, 1, "grounded");
  } finally {
    if (conversationId) await page.request.delete(pathFor(`/api/conversations/${conversationId}`, workspaceId));
    if (collectionId) await page.request.delete(pathFor(`/api/collections/${collectionId}`, workspaceId));
    await clearFixtureData(page, workspaceId, prefix);
  }
});

test("uses a conversation attachment without permanently indexing it", async ({ page }) => {
  const workspaceId = await signIn(page);
  await clearFixtureData(page, workspaceId, prefix);
  let conversationId: string | undefined;
  let attachmentId: string | undefined;
  try {
    const title = `${prefix}temporary attachment chat`;
    const conversation = await createConversation(page, workspaceId, title, { mode: "general", documentIds: [] });
    conversationId = conversation.id;
    await page.goto(`/w/${workspaceId}/chat?conversation=${conversationId}`);
    const initialUsage = (await getWorkspaceSettings(page, workspaceId)).usage;
    const temporaryName = `${prefix}temporary note.txt`;
    await page.getByRole("button", { name: "Attach documents" }).click();
    const uploadResponse = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/attachments");
    await page.getByRole("menuitem", { name: "Attach to conversation", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Attach to conversation" });
    await picker.getByLabel("Choose attachments").setInputFiles({
      name: temporaryName,
      mimeType: "text/plain",
      buffer: Buffer.from("MARTEN-72 keeps twelve titanium washers in the lower drawer."),
    });
    await picker.getByRole("button", { name: "Attach", exact: true }).click();
    const upload = await uploadResponse;
    expect(upload.ok()).toBe(true);
    const { attachment }: { attachment: { id: string; name: string } } = await upload.json();
    attachmentId = attachment.id;
    await expect(page.getByRole("button", { name: `Remove ${temporaryName}` })).toBeVisible();
    await screenshot(page, "chat-temporary-attachment");

    const stream = nextChatResponse(page);
    await submitQuestion(page, "According to this attachment, where are the MARTEN-72 titanium washers?");
    const answer = await expectAnswer(page, workspaceId, conversationId, 1, "general");
    await expect(answer).toContainText("lower drawer");
    expect(streamRetrievalStages(await (await stream).text())).toEqual([]);
    await page.reload();
    await expect(page.getByRole("article", { name: "Cognelle answer" }).getByText(temporaryName)).toBeVisible();
    const { documents }: { documents: DocumentItem[] } = await (await page.request.get(pathFor("/api/documents", workspaceId))).json();
    expect(documents.some(({ name }) => name === temporaryName)).toBe(false);
    expect((await getWorkspaceSettings(page, workspaceId)).usage).toMatchObject({
      embeddingsUsed: initialUsage.embeddingsUsed, messagesUsed: initialUsage.messagesUsed + 1,
    });
    await page.getByRole("link", { name: "Library", exact: true }).first().click();
    await expect(page.getByRole("row").filter({ hasText: temporaryName })).toHaveCount(0);
  } finally {
    if (conversationId) await page.request.delete(pathFor(`/api/conversations/${conversationId}`, workspaceId));
    if (attachmentId) await page.request.delete(pathFor(`/api/attachments/${attachmentId}`, workspaceId));
    await clearFixtureData(page, workspaceId, prefix);
  }
});
