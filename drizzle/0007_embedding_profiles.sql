ALTER TABLE document_chunks ALTER COLUMN embedding DROP NOT NULL;
--> statement-breakpoint
CREATE TABLE embedding_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  connection_id uuid,
  model_id uuid,
  provider text NOT NULL,
  external_model_id text NOT NULL,
  dimensions integer NOT NULL CHECK (dimensions BETWEEN 1 AND 2000),
  model_version text NOT NULL,
  distance_metric text NOT NULL DEFAULT 'cosine' CHECK (distance_metric = 'cosine'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT embedding_profile_model_link CHECK ((connection_id IS NULL) = (model_id IS NULL)),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, dimensions)
);
CREATE TABLE workspace_embedding_state (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  active_profile_id uuid NOT NULL,
  FOREIGN KEY (workspace_id, active_profile_id) REFERENCES embedding_profiles(workspace_id, id) ON DELETE CASCADE
);
CREATE TABLE document_chunk_embeddings (
  workspace_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  chunk_id uuid NOT NULL,
  dimensions integer NOT NULL,
  embedding vector NOT NULL,
  PRIMARY KEY (workspace_id, profile_id, chunk_id),
  CHECK (vector_dims(embedding) = dimensions),
  FOREIGN KEY (workspace_id, profile_id, dimensions) REFERENCES embedding_profiles(workspace_id, id, dimensions) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, chunk_id) REFERENCES document_chunks(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX document_chunk_embeddings_chunk_idx ON document_chunk_embeddings(workspace_id, chunk_id);
--> statement-breakpoint
CREATE TABLE embedding_migrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  job_id uuid NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'failed', 'complete')),
  embedded_chunks integer NOT NULL DEFAULT 0 CHECK (embedded_chunks >= 0),
  total_chunks integer NOT NULL DEFAULT 0 CHECK (total_chunks >= embedded_chunks),
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, profile_id) REFERENCES embedding_profiles(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, profile_id)
);
CREATE UNIQUE INDEX embedding_migration_inflight_idx ON embedding_migrations(workspace_id)
  WHERE status IN ('queued', 'running');
CREATE INDEX embedding_migrations_recent_idx ON embedding_migrations(workspace_id, created_at DESC, id);
