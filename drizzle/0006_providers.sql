CREATE TABLE ai_provider_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  provider_type text NOT NULL CHECK (provider_type IN ('google','openai','anthropic','groq','openrouter','deepseek','mistral','xai','ollama','openai-compatible')),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  base_url text,
  encrypted_api_key bytea,
  encryption_nonce bytea,
  authentication_tag bytea,
  encryption_key_version integer CHECK (encryption_key_version > 0),
  credential_last_four text CHECK (char_length(credential_last_four) <= 4),
  enabled boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','connected','invalid','unreachable','disconnected')),
  timeout_ms integer NOT NULL DEFAULT 30000 CHECK (timeout_ms BETWEEN 3000 AND 75000),
  last_validated_at timestamptz,
  last_discovered_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  CHECK (
    (encrypted_api_key IS NULL AND encryption_nonce IS NULL AND authentication_tag IS NULL AND encryption_key_version IS NULL AND credential_last_four IS NULL)
    OR (encrypted_api_key IS NOT NULL AND encryption_nonce IS NOT NULL AND octet_length(encryption_nonce) = 12 AND
        authentication_tag IS NOT NULL AND octet_length(authentication_tag) = 16 AND encryption_key_version IS NOT NULL AND credential_last_four IS NOT NULL)
  ),
  CHECK (provider_type IN ('ollama','openai-compatible') OR base_url IS NULL)
);
CREATE INDEX ai_provider_connections_owner_idx ON ai_provider_connections(user_id, created_at);
--> statement-breakpoint
CREATE TABLE ai_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider_connection_id uuid NOT NULL,
  external_model_id text NOT NULL CHECK (char_length(external_model_id) BETWEEN 1 AND 250),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 200),
  display_name_override text CHECK (char_length(display_name_override) BETWEEN 1 AND 200),
  model_type text NOT NULL CHECK (model_type IN ('chat','embedding')),
  capabilities jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(capabilities) = 'object'),
  capability_overrides jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(capability_overrides) = 'object'),
  embedding_dimensions integer CHECK (embedding_dimensions BETWEEN 1 AND 2000),
  enabled boolean NOT NULL DEFAULT true,
  favorite boolean NOT NULL DEFAULT false,
  available boolean NOT NULL DEFAULT true,
  source text NOT NULL CHECK (source IN ('discovered','manual')),
  discovered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  UNIQUE (provider_connection_id, external_model_id, model_type),
  FOREIGN KEY (user_id, provider_connection_id) REFERENCES ai_provider_connections(user_id, id) ON DELETE CASCADE
);
CREATE INDEX ai_models_owner_idx ON ai_models(user_id, provider_connection_id);
--> statement-breakpoint
CREATE TABLE user_ai_preferences (
  user_id uuid PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  default_chat_model_id uuid,
  use_installation_default boolean NOT NULL DEFAULT true,
  default_intelligence_mode text NOT NULL DEFAULT 'auto' CHECK (default_intelligence_mode IN ('auto','general','knowledge')),
  max_output_tokens integer CHECK (max_output_tokens BETWEEN 16 AND 6000),
  daily_token_budget integer CHECK (daily_token_budget BETWEEN 100 AND 1000000000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, default_chat_model_id) REFERENCES ai_models(user_id, id) ON DELETE SET NULL (default_chat_model_id)
);
