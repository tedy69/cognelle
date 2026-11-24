import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readdir, stat, unlink } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import { getConfig } from "./config";
import { AppError } from "./errors";

const signature = Buffer.from("%PDF-");
const mimeByExtension = new Map([
  [".pdf", "application/pdf"],
  [".txt", "text/plain"],
  [".md", "text/markdown"],
  [".markdown", "text/markdown"],
] as const);

export type DocumentMime = "application/pdf" | "text/plain" | "text/markdown";
export type DocumentUpload = { name: string; stream: ReadableStream<Uint8Array> };

function storageRoot() {
  return resolve(getConfig().UPLOAD_ROOT);
}

export function storagePath(key: string) {
  if (!z.uuid().safeParse(key).success) throw new TypeError("Invalid private storage key");
  return join(storageRoot(), key);
}

export function validateFilename(fileName: string): { name: string; mime: DocumentMime } {
  const name = fileName.normalize("NFC").trim();
  const unsafeCharacters = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069/\\]/u;
  if (!name || [...name].length > 200 || /^[. ]+$/u.test(name) || unsafeCharacters.test(name)) {
    throw new AppError("INVALID_FILENAME", "Choose a file with a valid name of up to 200 characters.", 400);
  }
  const extension = extname(name).toLowerCase();
  const entry = [...mimeByExtension.entries()].find(([key]) => key === extension);
  if (!entry) throw new AppError("UNSUPPORTED_TYPE", "Import a PDF, TXT, or Markdown file.", 415);
  return { name, mime: entry[1] };
}

export async function writeDocument(upload: DocumentUpload) {
  const { name, mime } = validateFilename(upload.name);
  await mkdir(storageRoot(), { recursive: true, mode: 0o700 });
  const storageKey = randomUUID();
  const path = storagePath(storageKey);
  const file = await open(path, "wx", 0o600);
  const reader = upload.stream.getReader();
  const hash = createHash("sha256");
  const decoder = mime === "application/pdf" ? null : new TextDecoder("utf-8", { fatal: true });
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
      if (signatureBytes.length < signature.length) {
        signatureBytes = Buffer.concat([signatureBytes, value.subarray(0, signature.length - signatureBytes.length)]);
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
    if ((mime === "application/pdf") !== signatureBytes.equals(signature)) {
      throw new AppError("TYPE_MISMATCH", "The file contents do not match its extension.", 415);
    }
    await file.sync();
    return { name, mime, storageKey, bytes: written, sha256: hash.digest("hex") };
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
