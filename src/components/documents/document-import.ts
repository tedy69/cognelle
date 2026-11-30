import { request } from "@/components/workspace/client-api";
import type { DocumentItem } from "@/lib/contracts";

export function uploadDocument(endpoint: string, file: File) {
  const body = new FormData();
  body.append("file", file);
  return request<{ document: DocumentItem; duplicate?: boolean }>(endpoint, { method: "POST", body });
}
