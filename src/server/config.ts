import { z } from "zod";

const integer = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:3000"),
  PUBLIC_APP_URL: z.string().url().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  RAG_PROVIDER: z.enum(["gemini", "test"]).default("gemini"),
  RAG_CHAT_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
  RAG_EMBEDDING_MODEL: z.string().min(1).default("gemini-embedding-001"),
  RAG_EMBEDDING_DIMENSIONS: integer(768, 768, 768),
  UPLOAD_ROOT: z.string().min(1).default("./data/uploads"),
  MAX_UPLOAD_BYTES: integer(4 * 1024 * 1024, 1024, 32 * 1024 * 1024),
  MAX_PDF_PAGES: integer(50, 1, 200),
  MAX_DOCUMENTS_PER_WORKSPACE: integer(10, 1, 250),
  DAILY_MESSAGE_LIMIT: integer(20, 1, 1000),
  DAILY_EMBEDDING_LIMIT: integer(1000, 1, 100000),
  WORKER_CONCURRENCY: integer(1, 1, 4),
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
