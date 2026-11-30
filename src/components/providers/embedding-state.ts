type EmbeddingProfile = {
  model: string;
  provider: string;
  dimensions: number;
  available: boolean;
};

export type EmbeddingState = {
  active: EmbeddingProfile | null;
  pending: EmbeddingProfile | null;
  migration: {
    status: "queued" | "running" | "failed" | "complete";
    embeddedChunks: number;
    totalChunks: number;
    errorMessage: string | null;
  } | null;
};
