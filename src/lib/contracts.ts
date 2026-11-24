import type { UIMessage } from "ai";

export type DocumentStatus = "queued" | "processing" | "extracting" | "splitting" | "embedding" | "ready" | "failed" | "deleting";
export type DocumentItem = {
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  status: DocumentStatus;
  pages: number | null;
  updatedAt: string;
  createdAt: string;
  errorCode: string | null;
  errorMessage: string | null;
  stage?: string | null;
  progress?: number | null;
};

export const intelligenceModes = ["auto", "general", "knowledge"] as const;
export type IntelligenceMode = (typeof intelligenceModes)[number];
export type AnswerKind = "general" | "grounded" | "abstained";

export type ConversationPreferences = { mode: IntelligenceMode; documentIds: string[] | null };

export type ConversationItem = ConversationPreferences & {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type Citation = {
  number: number;
  documentId: string;
  chunkId: string;
  name: string;
  page: number | null;
  excerpt: string;
  startOffset: number;
  endOffset: number;
  tokenEstimate: number;
  semanticSimilarity: number | null;
  keywordRank: number | null;
  rrfScore: number | null;
  available: boolean;
};

export type MessageStatus = "streaming" | "complete" | "stopped" | "failed";
export type CognelleMessage = UIMessage<{
  status?: MessageStatus;
  mode?: IntelligenceMode;
  answerKind?: AnswerKind;
}, { sources: { sources: Citation[] } }>;

export type Strategy = "semantic" | "keyword" | "hybrid";
export type RetrievalRequest = {
  query: string;
  strategy: Strategy;
  documentIds?: string[];
  topK?: number;
  candidateCount?: number;
  rrfK?: number;
  contextBudget?: number;
  minSimilarity?: number;
};

export type RetrievalChunk = Omit<Citation, "number" | "excerpt" | "available"> & {
  text: string;
  rank: number;
};

export type RetrievalResult = {
  strategy: Strategy;
  chunks: RetrievalChunk[];
  semantic: RetrievalChunk[];
  keyword: RetrievalChunk[];
  durationMs: number;
  timings: { embeddingMs: number; semanticMs: number; keywordMs: number; fusionMs: number };
  tokenEstimate: number;
};

export type WorkspaceSettings = {
  workspace: { id: string; name: string };
  role: "owner" | "member";
  user: { name: string; email: string };
  usage: { messagesUsed: number; dailyMessageLimit: number; embeddingsUsed: number; dailyEmbeddingLimit: number };
  intelligence: { provider: "gemini" | "test"; configured: boolean; chatModel: string; embeddingModel: string; dimensions: number };
  limits: { maxUploadBytes: number; maxPdfPages: number; maxDocuments: number };
};

export type CollectionItem = { id: string; name: string; documentIds: string[] };

export type ApiError = { code: string; message: string };
