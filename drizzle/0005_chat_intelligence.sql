ALTER TABLE conversations
  ADD COLUMN collection_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(collection_ids) <= 100),
  ADD COLUMN archived_at timestamptz;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN knowledge_selection jsonb CHECK (knowledge_selection IS NULL OR jsonb_typeof(knowledge_selection) = 'object');
--> statement-breakpoint
CREATE TABLE conversation_summaries (
  conversation_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  through_sequence bigint NOT NULL CHECK (through_sequence >= 1),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 12000),
  FOREIGN KEY (workspace_id, conversation_id) REFERENCES conversations(workspace_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX document_chunks_embedding_hnsw_idx ON document_chunks USING hnsw (embedding vector_cosine_ops);
