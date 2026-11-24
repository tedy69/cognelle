CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX collections_name_idx ON collections (workspace_id, lower(name));
--> statement-breakpoint
CREATE TABLE collection_documents (
  workspace_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  document_id uuid NOT NULL,
  PRIMARY KEY (collection_id, document_id),
  FOREIGN KEY (workspace_id, collection_id) REFERENCES collections(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX collection_documents_document_idx ON collection_documents(workspace_id, document_id);
