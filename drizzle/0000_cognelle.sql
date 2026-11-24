CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "user" (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "session" (
  id uuid PRIMARY KEY,
  token text NOT NULL UNIQUE,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);
CREATE INDEX session_user_idx ON "session"("userId");
CREATE TABLE "account" (
  id uuid PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX account_user_idx ON "account"("userId");
CREATE TABLE "verification" (
  id uuid PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier_idx ON "verification"(identifier);
CREATE TABLE "rateLimit" (
  id uuid PRIMARY KEY,
  key text NOT NULL UNIQUE,
  count integer NOT NULL,
  "lastRequest" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  owner_id uuid NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members(user_id);
--> statement-breakpoint
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('application/pdf', 'text/plain', 'text/markdown')),
  bytes integer NOT NULL CHECK (bytes > 0),
  sha256 text NOT NULL,
  storage_key uuid NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  pages integer,
  active_version integer,
  parser_version integer NOT NULL DEFAULT 1,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, sha256),
  UNIQUE (workspace_id, id),
  CHECK (status <> 'ready' OR (active_version IS NOT NULL AND pages > 0))
);
CREATE INDEX documents_recent_idx ON documents(workspace_id, updated_at DESC);
CREATE TABLE ingestion_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  stage text NOT NULL CHECK (stage IN ('queued', 'extracting', 'splitting', 'embedding', 'ready', 'failed')),
  progress integer CHECK (progress BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version),
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX ingestion_stage_idx ON ingestion_runs(stage, updated_at);
CREATE TABLE embedding_profile (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  profile text NOT NULL
);
CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  page integer CHECK (page > 0),
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  end_offset integer NOT NULL CHECK (end_offset > start_offset),
  text text NOT NULL CHECK (length(text) > 0),
  token_estimate integer NOT NULL CHECK (token_estimate > 0),
  embedding vector(768) NOT NULL,
  profile text NOT NULL,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, text)) STORED,
  metadata jsonb NOT NULL DEFAULT '{}',
  UNIQUE (workspace_id, id),
  UNIQUE (document_id, version, ordinal),
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX doc_chunks_workspace_idx ON document_chunks(workspace_id, document_id, version);
CREATE INDEX doc_chunks_search_idx ON document_chunks USING GIN(search_vector);
--> statement-breakpoint
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX conversations_recent_idx ON conversations(workspace_id, owner_id, updated_at DESC);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  sequence bigint NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  request_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('generating', 'complete', 'stopped', 'failed')),
  parts jsonb NOT NULL CHECK (jsonb_typeof(parts) = 'array'),
  usage jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (conversation_id, request_id, role),
  UNIQUE (conversation_id, sequence),
  FOREIGN KEY (workspace_id, conversation_id) REFERENCES conversations(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE message_sources (
  workspace_id uuid NOT NULL,
  message_id uuid NOT NULL,
  citation integer NOT NULL CHECK (citation > 0),
  document_id uuid,
  chunk_id uuid,
  metadata jsonb NOT NULL,
  PRIMARY KEY (message_id, citation),
  FOREIGN KEY (workspace_id, message_id) REFERENCES messages(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE SET NULL (document_id),
  FOREIGN KEY (workspace_id, chunk_id) REFERENCES document_chunks(workspace_id, id) ON DELETE SET NULL (chunk_id)
);
CREATE INDEX message_sources_document_idx ON message_sources(workspace_id, document_id);
CREATE TABLE retrieval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  strategy text NOT NULL CHECK (strategy IN ('semantic', 'keyword', 'hybrid')),
  info jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  user_id uuid REFERENCES "user"(id) ON DELETE SET NULL,
  conversation_id uuid,
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('chat', 'embedding')),
  units integer NOT NULL CHECK (units > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (kind, request_id)
);
CREATE INDEX usage_day_idx ON usage_events(kind, created_at);
CREATE INDEX usage_user_idx ON usage_events(user_id, created_at) WHERE kind = 'chat';
CREATE INDEX usage_active_idx ON usage_events(created_at) WHERE kind = 'chat' AND finished_at IS NULL;
