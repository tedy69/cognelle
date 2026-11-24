import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import type { CognelleMessage, ConversationItem, DocumentItem, WorkspaceSettings } from "@/lib/contracts";

export const screenshotMode = process.env.COGNELLE_SCREENSHOTS === "1";
const screenshots = join(process.cwd(), "artifacts", "screenshots");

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
  await page.goto("/");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]+\/chat/);
  const workspaceId = new URL(page.url()).pathname.split("/")[2];
  if (!workspaceId) throw new Error("Expected the personal workspace in the signed-in URL.");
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
  await expect.poll(async () => {
    const result = await page.request.get(pathFor("/api/documents", workspaceId));
    expect(result.ok()).toBe(true);
    const { documents }: { documents: DocumentItem[] } = await result.json();
    return documents.find(({ id }) => id === document.id)?.status;
  }, { timeout: 45_000 }).toBe("ready");
  return document;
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
