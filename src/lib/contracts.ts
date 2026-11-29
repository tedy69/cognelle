import type { UIMessage } from "ai";
import type { SourceType } from "./source-types";

export type { SourceType, TemporaryAttachment } from "./source-types";

export type DocumentStatus = "queued" | "processing" | "extracting" | "splitting" | "embedding" | "ready" | "failed" | "deleting";
export type DocumentItem = {
  id: string;
  name: string;
  mimeType: string;
  sourceType: SourceType;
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

export type ModelIdentity = {
  provider: string;
  id: string;
  name: string;
  connectionId?: string;
  modelId?: string;
};

export type ConversationPreferences = {
  mode: IntelligenceMode;
  documentIds: string[] | null;
  collectionIds?: string[];
  modelId?: string | null;
};

export type RetrievalStage = "searching" | "reviewing" | "generating";
export type TurnSelection = { documentIds: string[] | null; collectionIds: string[]; attachmentNames: string[] };

export type ConversationItem = ConversationPreferences & {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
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
  selection?: TurnSelection;
  model?: ModelIdentity;
}, { sources: { sources: Citation[] }; retrieval: { stage: RetrievalStage } }>;

export type GenerationUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
};

export type UsageSummary = {
  today: GenerationUsage & { requests: number; dailyTokenBudget: number | null };
  recent: {
    id: string;
    model: ModelIdentity | null;
    usage: GenerationUsage | null;
    latencyMs: number | null;
    status: "complete" | "stopped" | "failed" | "running";
    at: string;
    estimatedCost: null;
  }[];
};

export type Strategy = "semantic" | "keyword" | "hybrid";
export type RetrievalRequest = {
  query: string;
  strategy: Strategy;
  documentIds?: string[];
  collectionIds?: string[];
  sourceTypes?: SourceType[];
  rewrite?: boolean;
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
  queryUsed?: string;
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
