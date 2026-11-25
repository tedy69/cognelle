import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readDocumentFile, removeDocumentFile, storagePath, validateFilename, writeDocument } from "@/server/storage";
import { byteStream } from "../fixtures/database";
import { makeFixturePdf } from "../fixtures/pdf";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "cognelle-storage-unit-"));
  vi.stubEnv("UPLOAD_ROOT", root);
  vi.stubEnv("DATABASE_URL", "postgres://unit:unit@localhost:5432/unit");
  vi.stubEnv("BETTER_AUTH_SECRET", "cognelle-storage-unit-placeholder-secret");
  vi.stubEnv("MAX_UPLOAD_BYTES", "1024");
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("private document storage", () => {
  it("normalizes names, accepts supported extensions and rejects path components", () => {
    expect(validateFilename(" Re\u0301fe\u0301rence.MD ")).toEqual({ name: "Référence.MD", mime: "text/markdown", sourceType: "markdown" });
    expect(() => validateFilename("nested/fixture.pdf")).toThrow(/valid name/);
    expect(validateFilename("fixture.CSV")).toMatchObject({ mime: "text/csv", sourceType: "csv" });
    expect(validateFilename("fixture.docx").sourceType).toBe("docx");
    expect(() => validateFilename("fixture.xls")).toThrow(/DOCX, or CSV/);
    expect(() => storagePath("report.txt")).toThrow(/storage key/);
    const key = randomUUID();
    expect(storagePath(key)).toBe(join(root, key));
  });

  it("writes supported UTF-8 and validates contents independently of file extension", async () => {
    const contents = "Batas unggahan dan dokumen referensi.";
    const upload = await writeDocument({ name: "report.txt", stream: byteStream(contents) });
    expect(upload.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(upload.bytes).toBe(Buffer.byteLength(contents));
    expect(basename(storagePath(upload.storageKey))).not.toContain(upload.name);
    expect(await new Response(await readDocumentFile(upload.storageKey)).text()).toBe(contents);
    await removeDocumentFile(upload.storageKey);
    await expect(readDocumentFile(upload.storageKey)).rejects.toMatchObject({ code: "FILE_UNAVAILABLE" });
  });

  it("stores genuine PDFs and removes incomplete or invalid uploads", async () => {
    const pdf = makeFixturePdf(["Source excerpt"]);
    const accepted = await writeDocument({ name: "fixture.pdf", stream: byteStream(pdf) });
    expect(accepted.mime).toBe("application/pdf");
    for (const [name, stream, code] of [
      ["text.pdf", byteStream("Plain text"), "TYPE_MISMATCH"],
      ["broken.txt", byteStream(new Uint8Array([0xc3, 0x28])), "INVALID_TEXT"],
      ["spaces.md", byteStream(" \n  "), "EMPTY_FILE"],
      ["large.txt", byteStream("a".repeat(1025)), "FILE_TOO_LARGE"],
    ] as const) {
      await expect(writeDocument({ name, stream })).rejects.toMatchObject({ code });
    }
    expect(await readdir(root)).toEqual([accepted.storageKey]);
    await removeDocumentFile(accepted.storageKey);
  });
});
