ALTER TABLE conversations
  ADD COLUMN mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'general', 'knowledge')),
  ADD COLUMN document_ids uuid[] CHECK (cardinality(document_ids) <= 250);
--> statement-breakpoint
ALTER TABLE messages
  ADD COLUMN intelligence_mode text CHECK (intelligence_mode IN ('auto', 'general', 'knowledge')),
  ADD COLUMN answer_kind text CHECK (answer_kind IN ('general', 'grounded', 'abstained'));
--> statement-breakpoint
UPDATE messages m
SET intelligence_mode = 'knowledge', answer_kind = 'grounded'
WHERE m.role = 'assistant' AND EXISTS (
  SELECT 1 FROM message_sources s WHERE s.workspace_id = m.workspace_id AND s.message_id = m.id
);
