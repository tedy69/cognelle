ALTER TABLE documents DROP CONSTRAINT documents_mime_check;
ALTER TABLE documents ADD CONSTRAINT documents_mime_check CHECK (mime IN (
  'application/pdf', 'text/plain', 'text/markdown', 'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
));
ALTER TABLE documents
  ADD COLUMN source_type text NOT NULL DEFAULT 'text'
    CHECK (source_type IN ('pdf', 'text', 'markdown', 'docx', 'csv', 'note', 'pasted_text')),
  ADD COLUMN extracted_text text;
UPDATE documents SET source_type = CASE mime
  WHEN 'application/pdf' THEN 'pdf'
  WHEN 'text/markdown' THEN 'markdown'
  ELSE 'text'
END;
ALTER TABLE documents DROP CONSTRAINT documents_workspace_id_sha256_key;
ALTER TABLE documents ADD UNIQUE (workspace_id, sha256, source_type);
--> statement-breakpoint
CREATE TABLE temporary_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  name text NOT NULL,
  mime text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('pdf', 'text', 'markdown', 'docx', 'csv')),
  bytes integer NOT NULL CHECK (bytes > 0),
  sections jsonb NOT NULL CHECK (jsonb_typeof(sections) = 'array' AND jsonb_array_length(sections) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  FOREIGN KEY (workspace_id, owner_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX temporary_attachments_owner_idx ON temporary_attachments(workspace_id, owner_id, expires_at);
CREATE INDEX temporary_attachments_expiry_idx ON temporary_attachments(expires_at);
