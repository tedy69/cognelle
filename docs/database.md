# Cognelle database

Cognelle uses PostgreSQL 17 with pgvector. The SQL migrations in `drizzle/` are the schema authority. The application acquires a PostgreSQL advisory lock before running them, and Compose starts the app and worker after the migration service succeeds.

| Tables | Purpose |
|---|---|
| `user`, `session`, `account`, `verification`, `rateLimit` | Better Auth accounts, sessions, and request limits |
| `workspaces`, `workspace_members` | Workspace ownership and membership |
| `documents`, `ingestion_runs`, `document_chunks`, `embedding_profile` | Source type, original-file identity, ingestion state, active version, and searchable 768-dimensional passages |
| `collections`, `collection_documents` | Named groups and workspace-scoped document membership |
| `temporary_attachments` | Owner-scoped extracted sections and expiry |
| `conversations`, `messages`, `conversation_summaries` | Archive state, saved scope, ordered turns and generation state, and bounded older context |
| `message_sources` | Citation index, source references, and display metadata |
| `ai_provider_connections`, `ai_models`, `user_ai_preferences` | Personal encrypted credentials, connection catalogs and capability overrides, preferred model and budgets |
| `embedding_profiles`, `workspace_embedding_state`, `document_chunk_embeddings`, `embedding_migrations` | Compatible vector groups, active profile, sidecar vectors, and durable cutover progress |
| `retrieval_runs`, `usage_events` | Retrieval timings, request quotas, and reported generation usage |

The queue uses the separate pg-boss schema. Composite keys protect workspace alignment for document chunks, collection links, messages, summaries, and citations. The application checks ownership and authorizes each source selection before database writes and use. Document and collection arrays represent a scope rather than foreign-key links. Missing IDs are excluded from active retrieval. With no collection selected, a null document scope means all ready sources, and an empty array means no documents.

## Upgrade migrations

- `0004_sources` preserves existing documents and backfills their source types from MIME. It adds DOCX and CSV MIME types, extracted previews, per-type deduplication, and the expiring attachment table. Existing PDF, TXT, and Markdown storage keys and citations retain their IDs.
- `0005_chat_intelligence` adds collections and archive status to conversations, per-turn source selections to messages, rolling conversation summaries, and a cosine HNSW index. Existing conversations remain active. New fields do not require rewriting earlier message text.
- `0006_providers` creates account-owned provider connections, model catalogs, and preferences. Composite ownership keys tie models to their connection.
- `0007_embedding_profiles` keeps legacy vectors and chunk IDs, allows chunks without a legacy vector, and adds dimension-checked sidecar vectors scoped to a workspace and profile. Pending jobs build a new profile before activation.
- `0008_generation_metadata` adds conversation model choice, immutable assistant model metadata, and generation status, timing, and reported tokens. Provider deletion keeps historical answers and their model snapshots.

HNSW is built during migration even when runtime search is set to exact. A large existing index can extend upgrade time and require additional disk. Back up the database and uploads before applying the migration.

Legacy 768-dimensional search retains its existing HNSW option. Managed profiles use exact cosine distance over vectors in the active profile, limited to 2,000 dimensions. Workspace, profile, dimension, and chunk constraints keep vectors aligned. A completed managed profile does not rewrite earlier citation IDs.

## Retention

The worker removes expired attachment records. All reads enforce expiry independently of cleanup. Keep the backup retention policy in mind when removing temporary attachments, Library files, or conversation data. Deleting a conversation cascades to its messages and summary. Deleting a collection removes its links. Deleting a Library document removes the index and marks historical citation references unavailable. Conversation prose remains until its conversation is deleted.

See the [operations runbook](runbook.md) for upgrade, backup, and restore commands.
