import type { DocumentItem } from "@/lib/contracts";
import type { listDocuments } from "../documents";

type ServerDocument = Awaited<ReturnType<typeof listDocuments>>[number];

export function serializeDocument({ mime, createdAt, updatedAt, ...document }: ServerDocument): DocumentItem {
  return { ...document, mimeType: mime, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
