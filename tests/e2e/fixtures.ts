import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import type { CognelleMessage, ConversationItem, DocumentItem, WorkspaceSettings } from "@/lib/contracts";

export const screenshotMode = process.env.COGNELLE_SCREENSHOTS === "1";
const screenshots = process.env.COGNELLE_SCREENSHOT_DIR ?? join(process.cwd(), "artifacts", "screenshots");

export async function screenshot(page: Page, name: string) {
  if (!screenshotMode) return;
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, `${name}.png`), animations: "disabled" });
}

export async function signIn(page: Page, credentials?: { email: string; password: string }) {
  const email = credentials?.email ?? process.env.COGNELLE_E2E_EMAIL;
  const password = credentials?.password ?? process.env.COGNELLE_E2E_PASSWORD;
  if (!email || !password) {
    throw new Error("Configure COGNELLE_E2E_EMAIL and COGNELLE_E2E_PASSWORD for a disposable account.");
  }
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]+\/chat/);
  const workspaceId = new URL(page.url()).pathname.split("/")[2];
  if (!workspaceId) throw new Error("Expected the personal workspace in the signed-in URL.");
  expect((await getWorkspaceSettings(page, workspaceId)).intelligence.provider).toBe("test");
  return workspaceId;
}

export function pathFor(path: string, workspaceId: string) {
  return `${path}?workspaceId=${encodeURIComponent(workspaceId)}`;
}

export async function getConversation(page: Page, workspaceId: string, conversationId: string) {
  const response = await page.request.get(pathFor(`/api/conversations/${conversationId}`, workspaceId));
  expect(response.ok()).toBe(true);
  return response.json() as Promise<{ conversation: ConversationItem; messages: CognelleMessage[] }>;
}

export async function getWorkspaceSettings(page: Page, workspaceId: string) {
  const response = await page.request.get(pathFor("/api/workspace", workspaceId));
  expect(response.ok()).toBe(true);
  return response.json() as Promise<WorkspaceSettings>;
}

export async function createConversation(
  page: Page, workspaceId: string, title: string,
  options?: Partial<Pick<ConversationItem, "mode" | "documentIds">>,
) {
  const response = await page.request.post(pathFor("/api/conversations", workspaceId), { data: { title, ...options } });
  expect(response.ok()).toBe(true);
  const { conversation }: { conversation: ConversationItem } = await response.json();
  return conversation;
}

export async function importDocument(page: Page, workspaceId: string, name: string, contents: Buffer, mimeType: string) {
  const response = await page.request.post(pathFor("/api/documents", workspaceId), {
    multipart: { file: { name, mimeType, buffer: contents } },
  });
  expect(response.status()).toBe(202);
  const { document }: { document: DocumentItem } = await response.json();
  return waitForDocument(page, workspaceId, document.id, "ready");
}

export async function waitForDocument(page: Page, workspaceId: string, documentId: string, status: DocumentItem["status"]) {
  let record: DocumentItem | undefined;
  await expect.poll(async () => {
    const result = await page.request.get(pathFor("/api/documents", workspaceId));
    expect(result.ok()).toBe(true);
    const { documents }: { documents: DocumentItem[] } = await result.json();
    record = documents.find(({ id }) => id === documentId);
    return record?.status;
  }, { timeout: 45_000 }).toBe(status);
  if (!record) throw new Error("Expected the fixture document in the Library.");
  return record;
}

export async function clearFixtureData(page: Page, workspaceId: string, prefix: string) {
  const [documentsResponse, chatsResponse] = await Promise.all([
    page.request.get(pathFor("/api/documents", workspaceId)),
    page.request.get(pathFor("/api/conversations", workspaceId)),
  ]);
  if (documentsResponse.ok()) {
    const { documents }: { documents: DocumentItem[] } = await documentsResponse.json();
    for (const document of documents.filter(({ name }) => name.startsWith(prefix))) {
      await page.request.delete(pathFor(`/api/documents/${document.id}`, workspaceId));
    }
  }
  if (chatsResponse.ok()) {
    const { conversations }: { conversations: ConversationItem[] } = await chatsResponse.json();
    for (const conversation of conversations.filter(({ title }) => title.startsWith(prefix))) {
      await page.request.delete(pathFor(`/api/conversations/${conversation.id}`, workspaceId));
    }
  }
}

export async function expectTextContrast(control: Locator) {
  await expect(control).toBeVisible();
  const measure = () => control.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas color conversion is unavailable");
    const pixel = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data;
    };
    const layers: string[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const blend = (background: number[], foreground: Uint8ClampedArray) => {
      const alpha = foreground[3] / 255;
      return background.map((channel, index) => channel * (1 - alpha) + foreground[index] * alpha);
    };
    const background = layers.reduce((color, layer) => blend(color, pixel(layer)), [255, 255, 255]);
    const foreground = blend(background, pixel(getComputedStyle(element).color));
    const luminance = (color: number[]) => color
      .map((channel) => channel / 255)
      .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const foregroundLuminance = luminance(foreground);
    const backgroundLuminance = luminance(background);
    return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
      / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
  });
  await expect.poll(measure).toBeGreaterThanOrEqual(4.5);
}


export const modePicker = (page: Page) => page.getByRole("button", { name: /^Intelligence mode:/i });
export const sourceScope = (page: Page) => page.getByRole("button", { name: /^Source scope:/i });
export const assistantAnswers = (page: Page) => page.getByRole("article", { name: "Cognelle answer" });

export async function changeMode(page: Page, label: "Auto" | "General" | "Knowledge") {
  await modePicker(page).click();
  await page.getByRole("menuitemradio", { name: label, exact: true }).click();
  await expect(modePicker(page)).toHaveAccessibleName(`Intelligence mode: ${label}`);
}

export function recordedAnswers(messages: CognelleMessage[]) {
  return messages.filter(({ role }) => role === "assistant");
}

export async function expectAnswer(
  page: Page, workspaceId: string, conversationId: string,
  number: number, answerKind: "general" | "grounded" | "abstained",
) {
  await expect.poll(async () => {
    const { messages } = await getConversation(page, workspaceId, conversationId);
    return recordedAnswers(messages)[number - 1]?.metadata;
  }).toMatchObject({ status: "complete", answerKind });
  const label = { general: "General answer", grounded: "Knowledge answer", abstained: "Insufficient evidence" }[answerKind];
  const article = assistantAnswers(page).nth(number - 1);
  await expect(article.getByText(label, { exact: true })).toBeVisible();
  if (answerKind !== "grounded") {
    await expect(article.getByRole("button", { name: /^Source \d+:/ })).toHaveCount(0);
    const { messages } = await getConversation(page, workspaceId, conversationId);
    const sources = recordedAnswers(messages)[number - 1]?.parts.flatMap((part) =>
      part.type === "data-sources" ? part.data.sources : []);
    expect(sources).toEqual([]);
  }
  return article;
}

export async function submitQuestion(page: Page, question: string) {
  await page.getByRole("textbox", { name: "Ask Cognelle" }).fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
}

export function nextChatResponse(page: Page) {
  return page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/chat");
}

export function streamRetrievalStages(body: string) {
  return body.split("\n").flatMap((line): string[] => {
    if (!line.startsWith("data: {")) return [];
    const event = JSON.parse(line.slice(6)) as { type?: string; data?: { stage?: string } };
    return event.type === "data-retrieval" && event.data?.stage ? [event.data.stage] : [];
  });
}
