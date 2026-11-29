ALTER TABLE conversations ADD COLUMN chat_model text
  CHECK (chat_model IS NULL OR chat_model = 'installation' OR chat_model ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$');
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN generation_model jsonb;
--> statement-breakpoint
ALTER TABLE usage_events
  ADD COLUMN generation_model jsonb,
  ADD COLUMN message_id uuid,
  ADD COLUMN token_usage jsonb,
  ADD COLUMN latency_ms integer CHECK (latency_ms >= 0),
  ADD COLUMN generation_status text CHECK (generation_status IN ('complete', 'stopped', 'failed'));
--> statement-breakpoint
CREATE INDEX usage_provider_active_idx ON usage_events((generation_model->>'provider'), created_at)
  WHERE kind='chat' AND finished_at IS NULL;
