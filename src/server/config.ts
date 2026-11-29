import { z } from "zod";

const integer = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:3000"),
  COGNELLE_PUBLIC_SIGNUP: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  PUBLIC_APP_URL: z.string().url().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  RAG_PROVIDER: z.enum(["gemini", "test"]).default("gemini"),
  RAG_CHAT_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
  RAG_EMBEDDING_MODEL: z.string().min(1).default("gemini-embedding-001"),
  RAG_EMBEDDING_DIMENSIONS: integer(768, 768, 768),
  DEFAULT_EMBEDDING_PROVIDER: z.string().min(1).optional(),
  DEFAULT_EMBEDDING_MODEL: z.string().min(1).optional(),
  DEFAULT_EMBEDDING_API_KEY: z.string().min(1).optional(),
  DEFAULT_EMBEDDING_BASE_URL: z.url().optional(),
  DEFAULT_EMBEDDING_DIMENSIONS: integer(768, 1, 2000),
  UPLOAD_ROOT: z.string().min(1).default("./data/uploads"),
  MAX_UPLOAD_BYTES: integer(4 * 1024 * 1024, 1024, 32 * 1024 * 1024),
  MAX_PDF_PAGES: integer(50, 1, 200),
  MAX_DOCUMENTS_PER_WORKSPACE: integer(10, 1, 250),
  DAILY_MESSAGE_LIMIT: integer(20, 1, 1000),
  DAILY_EMBEDDING_LIMIT: integer(1000, 1, 100000),
  CHAT_HISTORY_TOKENS: integer(3200, 256, 12000),
  CHAT_OUTPUT_TOKENS: integer(1400, 256, 6000),
  AI_PROVIDER_CONCURRENCY_LIMIT: integer(2, 1, 24),
  RAG_VECTOR_SEARCH: z.enum(["exact", "hnsw"]).default("exact"),
  RAG_CHUNK_TOKENS: integer(512, 128, 2048),
  RAG_CHUNK_OVERLAP_TOKENS: integer(64, 0, 256),
  RAG_CANDIDATES: integer(20, 5, 50),
  RAG_CONTEXT_CHUNKS: integer(5, 1, 8),
  WORKER_CONCURRENCY: integer(1, 1, 4),
}).refine((values) => values.RAG_CHUNK_OVERLAP_TOKENS < values.RAG_CHUNK_TOKENS, {
  path: ["RAG_CHUNK_OVERLAP_TOKENS"],
});

type Config = z.infer<typeof schema>;
let config: Config | undefined;

export function getConfig(): Config {
  if (config) return config;
  const parsed = schema.safeParse({
    ...process.env,
    GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY || undefined,
    PUBLIC_APP_URL: process.env.PUBLIC_APP_URL || undefined,
    RAG_PROVIDER: process.env.RAG_PROVIDER || undefined,
    DEFAULT_EMBEDDING_PROVIDER: process.env.DEFAULT_EMBEDDING_PROVIDER || undefined,
    DEFAULT_EMBEDDING_MODEL: process.env.DEFAULT_EMBEDDING_MODEL || undefined,
    DEFAULT_EMBEDDING_API_KEY: process.env.DEFAULT_EMBEDDING_API_KEY || undefined,
    DEFAULT_EMBEDDING_BASE_URL: process.env.DEFAULT_EMBEDDING_BASE_URL || undefined,
  });
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid Cognelle environment fields: ${fields}`);
  }
  if (parsed.data.RAG_PROVIDER === "test" && process.env.NODE_ENV !== "test" &&
      process.env.COGNELLE_ALLOW_TEST_PROVIDER !== "true") {
    throw new Error("The deterministic test provider requires an explicit local opt-in.");
  }
  config = parsed.data;
  return config;
}
