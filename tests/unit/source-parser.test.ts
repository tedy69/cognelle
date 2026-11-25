import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseStoredSource } from "@/server/source-parser";
import { writeDocument } from "@/server/storage";
import { byteStream } from "../fixtures/database";
import { makeFixturePdf } from "../fixtures/pdf";
import { csvFixture, wordFixture } from "../fixtures/sources";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cognelle-parser-unit-"));
  vi.stubEnv("UPLOAD_ROOT", root);
  vi.stubEnv("DATABASE_URL", "postgres://unit:unit@localhost:5432/unit");
  vi.stubEnv("BETTER_AUTH_SECRET", "cognelle-parser-unit-placeholder-secret");
  vi.stubEnv("MAX_PDF_PAGES", "2");
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("normalized source adapters", () => {
  it("reads Word text without inventing a rendered page number", async () => {
    const document = await writeDocument({ name: "fixture.docx", stream: byteStream(await wordFixture()) });
    expect(document.sourceType).toBe("docx");
    const sections = await parseStoredSource(document);
    expect(sections).toHaveLength(1);
    expect(sections[0].page).toBeNull();
    expect(sections[0].text).toMatch(/\S/u);
    await expect(parseStoredSource(document, { maxCharacters: 8 })).rejects.toMatchObject({ code: "TEXT_LIMIT" });
  });

  it("keeps CSV row provenance and handles quoted commas", async () => {
    const document = await writeDocument({ name: "fixture.csv", stream: byteStream(csvFixture) });
    const [section] = await parseStoredSource(document);
    expect(section).toEqual({
      page: null,
      text: "Row 1: reference | shift | remark\nRow 2: reference: BIRCH-69 | shift: second | remark: Inspect valve 7, then sign the register.",
    });
  });

  it("rejects malformed Office and CSV inputs with safe errors", async () => {
    const zipHeader = Uint8Array.of(0x50, 0x4b, 0x03, 0x04);
    const office = await writeDocument({ name: "broken.docx", stream: byteStream(zipHeader) });
    const csv = await writeDocument({ name: "broken.csv", stream: byteStream('a,b\n"unclosed,c') });
    await expect(parseStoredSource(office)).rejects.toMatchObject({ code: "INVALID_DOCX" });
    await expect(parseStoredSource(csv)).rejects.toMatchObject({ code: "INVALID_CSV" });
  });

  it("preserves PDF page numbers and enforces the page limit", async () => {
    const accepted = await writeDocument({ name: "pages.pdf", stream: byteStream(makeFixturePdf(["Page one body", "Page two body"])) });
    expect(await parseStoredSource(accepted)).toEqual([
      { page: 1, text: "Page one body" },
      { page: 2, text: "Page two body" },
    ]);
    const oversized = await writeDocument({ name: "large.pdf", stream: byteStream(makeFixturePdf(["One", "Two", "Three"])) });
    await expect(parseStoredSource(oversized)).rejects.toMatchObject({ code: "PAGE_LIMIT" });
  });
});
