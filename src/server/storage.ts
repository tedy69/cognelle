import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, stat, unlink } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import type { FileSourceType, WrittenSourceType } from "../lib/source-types";
import { getConfig } from "./config";
import { AppError } from "./errors";

const pdfSignature = Buffer.from("%PDF-");
const zipSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
export const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export type DocumentMime = "application/pdf" | "text/plain" | "text/markdown" | "text/csv" | typeof docxMime;
const formats = new Map<string, { mime: DocumentMime; sourceType: FileSourceType }>([
  [".pdf", { mime: "application/pdf", sourceType: "pdf" }],
  [".txt", { mime: "text/plain", sourceType: "text" }],
  [".md", { mime: "text/markdown", sourceType: "markdown" }],
  [".markdown", { mime: "text/markdown", sourceType: "markdown" }],
  [".docx", { mime: docxMime, sourceType: "docx" }],
  [".csv", { mime: "text/csv", sourceType: "csv" }],
]);

export type DocumentUpload = { name: string; stream: ReadableStream<Uint8Array> };

function storageRoot() {
  return resolve(getConfig().UPLOAD_ROOT);
}

export function storagePath(key: string) {
  if (!z.uuid().safeParse(key).success) throw new TypeError("Invalid private storage key");
  return join(storageRoot(), key);
}

function validateSourceName(fileName: string) {
  const name = fileName.normalize("NFC").trim();
  const unsafeCharacters = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069/\\]/u;
  if (!name || [...name].length > 200 || /^[. ]+$/u.test(name) || unsafeCharacters.test(name)) {
    throw new AppError("INVALID_FILENAME", "Enter a valid name of up to 200 characters.", 400);
  }
  return name;
}

export function validateFilename(fileName: string) {
  const name = validateSourceName(fileName);
  const format = formats.get(extname(name).toLowerCase());
  if (!format) throw new AppError("UNSUPPORTED_TYPE", "Choose a PDF, TXT, Markdown, DOCX, or CSV file.", 415);
  return { name, ...format };
}

export async function writeDocument<T extends WrittenSourceType = never>(upload: DocumentUpload, kind?: T) {
  const { name, mime, sourceType } = kind
    ? { name: validateSourceName(upload.name), mime: "text/plain" as const, sourceType: kind }
    : validateFilename(upload.name);
  await mkdir(storageRoot(), { recursive: true, mode: 0o700 });
  const storageKey = randomUUID();
  const path = storagePath(storageKey);
  const file = await open(path, "wx", 0o600);
  const reader = upload.stream.getReader();
  const hash = createHash("sha256");
  const binarySignature = mime === "application/pdf" ? pdfSignature : mime === docxMime ? zipSignature : null;
  const decoder = binarySignature ? null : new TextDecoder("utf-8", { fatal: true });
  let written = 0;
  let signatureBytes = Buffer.alloc(0);
  let hasText = false;
  function verifyText(bytes?: Uint8Array) {
    try {
      const text = decoder?.decode(bytes, { stream: bytes !== undefined }) ?? "";
      if (/[\u0000-\u0008\u000B\u000E-\u001F\u007F]/u.test(text)) throw new TypeError();
      if (text.trim()) hasText = true;
    } catch {
      throw new AppError("INVALID_TEXT", "This file must contain valid UTF-8 text.", 415);
    }
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      written += value.byteLength;
      if (written > getConfig().MAX_UPLOAD_BYTES) {
        throw new AppError("FILE_TOO_LARGE", "This file exceeds the configured upload limit.", 413);
      }
      if (signatureBytes.length < pdfSignature.length) {
        signatureBytes = Buffer.concat([signatureBytes, value.subarray(0, pdfSignature.length - signatureBytes.length)]);
      }
      if (decoder) verifyText(value);
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) {
        const { bytesWritten } = await file.write(value, offset, value.byteLength - offset);
        if (bytesWritten === 0) throw new Error("Upload write did not make progress.");
        offset += bytesWritten;
      }
    }
    if (decoder) verifyText();
    if (!written || (decoder && !hasText)) throw new AppError("EMPTY_FILE", "This file contains no text.", 415);
    const matches = binarySignature
      ? signatureBytes.subarray(0, binarySignature.length).equals(binarySignature)
      : !signatureBytes.equals(pdfSignature);
    if (!matches) {
      throw new AppError("TYPE_MISMATCH", "The file contents do not match its extension.", 415);
    }
    await file.sync();
    return { name, mime, sourceType, storageKey, bytes: written, sha256: hash.digest("hex") };
  } catch (error) {
    await reader.cancel().catch(() => {});
    await file.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
    await file.close();
  }
}

export async function removeDocumentFile(key: string) {
  try {
    await unlink(storagePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function readDocumentFile(key: string, range?: { start: number; end: number }) {
  const path = storagePath(key);
  try {
    const file = await open(path, "r");
    return Readable.toWeb(file.createReadStream(range)) as ReadableStream<Uint8Array>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AppError("FILE_UNAVAILABLE", "This document’s original file is unavailable.", 404);
    }
    throw error;
  }
}

export async function removeOrphanFiles(hasStorageKey: (key: string) => Promise<boolean>) {
  await mkdir(storageRoot(), { recursive: true, mode: 0o700 });
  const names = await readdir(storageRoot());
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const key of names) {
    if (!z.uuid().safeParse(key).success) continue;
    const info = await stat(storagePath(key)).catch(() => null);
    if (info?.isFile() && info.mtimeMs < cutoff && !await hasStorageKey(key)) await removeDocumentFile(key);
  }
}
