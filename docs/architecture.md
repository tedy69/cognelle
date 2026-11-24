# Cognelle architecture

Next.js serves the workspace and AI SDK UI message streams. Better Auth uses local email/password sessions. Accounts are provisioned from the command line. Workspace membership is checked before serving document reads, writes, and retrieval. Conversations are scoped to their owner within the workspace. Composite foreign keys enforce workspace alignment for documents, chunks, citations, and Collections.

The upload API bounds multipart bytes and writes validated originals to private storage under random identifiers. PostgreSQL commits the document, ingestion run, and pg-boss job together. A separate worker extracts PDF pages, splits passages with a bounded token estimator, embeds them in batches, and publishes an indexed version in a transaction. Lifecycle stages come from persisted job state. The source inspector uses authenticated file URLs and can request pages and byte ranges. Exact text excerpts are shown independently of PDF page coordinates.

Retrieval uses exact pgvector cosine distance and PostgreSQL full-text search with the simple dictionary. Hybrid retrieval combines deterministic branch ranks with reciprocal rank fusion. The context pass removes duplicate or substantially overlapping chunks and applies a token budget. This installation uses exact scans, keeping vector-index tuning and recall trade-offs measurable on a future larger corpus.

Chat reserves a database-backed usage slot before generation. The server loads the conversation and constructs an allowlist of evidence. The model sees the numbered passages as untrusted input and streams text through AI SDK events. Citation buttons resolve only to server-provided source metadata. A generation can complete, stop, or fail. An expired reservation becomes recoverable on the next request. Document prompt injection remains a risk, and generated statements can be wrong even when a citation is present.

Workspaces keep private originals and embeddings in PostgreSQL and filesystem volumes. Cloud embedding and chat calls receive the text necessary for those requests. Retrieval telemetry records counts, configuration, and stage durations without recording the raw search query.
