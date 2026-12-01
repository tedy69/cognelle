# Cognelle operations

## Deployment

- Start with a CPU-only host around 2 vCPU and 4 GB RAM. Measure available memory, disk, concurrent workloads, and response latency before choosing limits. OCR and a local generation server are outside the default stack.
- Set `BETTER_AUTH_URL`, `PUBLIC_APP_URL`, and `NEXT_PUBLIC_APP_URL` to the canonical HTTPS origin. Configure independent high-entropy database and auth secrets. Use hex database passwords so Compose can interpolate the internal DSN safely. Keep `.env` readable by administrators only. Back up the auth secret separately.
- The public product pages use the hosted Cognelle search origin. Preview and self-hosted domains receive `X-Robots-Tag: noindex, nofollow`, a disallow-all robots file, and an empty sitemap. Preserve the original request `Host` header when forwarding to Next.js. If the official public domain changes, rebuild with `NEXT_PUBLIC_COGNELLE_SITE_ORIGIN` set to the new HTTPS origin and redirect the previous domain at the proxy. Keep sign-in and workspace access at `/workspace`.
- Update the affected route’s `lastModified` in `src/lib/public-site.ts` after meaningful public content changes. The sitemap uses this date instead of the deployment time.
- The app listens on a loopback port, the worker has no published port, and PostgreSQL is isolated to the private Compose network. The database initialization script creates a non-superuser application role. It runs when the database volume is empty. Changing passwords on an existing volume requires a corresponding PostgreSQL role change.
- Use the existing TLS proxy when present and preserve the public Host and forwarded scheme. Disable response buffering for `/api/chat` and allow a 5 MB request body at the default 4 MiB upload limit. Increase the proxy limit alongside any higher file limit, accounting for multipart overhead.
- Accounts are provisioned by the operator by default. Set `COGNELLE_PUBLIC_SIGNUP=true` and restart the app to allow visitors to create an account at `/signup`. Cognelle limits sign-up attempts per client address. Configure the only public proxy to replace `X-Forwarded-For` with the actual client address, and keep the backend port private. For a bring-your-own-key installation, leave installation-wide provider keys empty.
- Email is the account identifier. Cognelle currently has no outbound email integration for address verification or self-service password reset.
- If ports 80 and 443 are available and DNS points to the VPS, use `docker compose --profile caddy up -d --build --wait`. The bundled Caddyfile acquires certificates for `COGNELLE_DOMAIN`. Renewals need inbound reachability and a persistent Caddy data volume.
- The migration service runs to completion before the web and worker services start. Stop app and worker before a schema upgrade that changes their contracts. Retain prior image tags and take a consistent backup. Roll back by bringing up the previous images against a compatible database or restoring the backup into an isolated Compose project.
- Migrations `0004_sources` and `0005_chat_intelligence` extend existing records. The latter builds an HNSW index during the upgrade. For a large index, plan disk headroom and a maintenance window. [Database upgrade notes](database.md)
- Check `/api/health` for process liveness and `/api/ready` for application database readiness. Provider status in Settings reflects key configuration. Send a small synthetic smoke question to check actual provider availability and account limits.
- Upgrades through `0008_generation_metadata` can use the existing database and private-upload volume. Back up both before applying the upgrade. Retain the current embedding configuration until any desired replacement profile completes.

## Provider credentials

Set a stable `AI_CREDENTIAL_ENCRYPTION_KEY` and its version for the web process and worker. Use independent generation and embedding defaults only if the installation should provide them to signed-in users. For BYOK-only chat, leave the installation values empty on a fresh deployment or set `DEFAULT_AI_PROVIDER=disabled` to override an existing legacy Gemini configuration. [Provider configuration](providers.md) · [Key storage and rotation](security.md)

## Models and data handling

Existing Gemini deployments can continue to use `gemini-3.1-flash-lite` and the 768-dimensional `gemini-embedding-001` profile. Provider model availability, billing, quotas, and data handling depend on the selected provider and account. [Provider configuration](providers.md) · [Google Gemini pricing](https://aistudio.google.com/docs/pricing)

Cognelle tracks local usage in PostgreSQL and reports provider rate or billing errors with an actionable message. The deterministic adapter requires a local opt-in and a separate test index. Models chosen for answer generation can change independently. Use **Settings → Knowledge & Embeddings** to migrate a populated index and keep its current provider available until cutover.

General chat sends the current question and bounded conversation context to the selected generation provider. It bypasses the document index and the embedding API. Past turns and their summary can contain quotations from documents discussed earlier. Knowledge and source-aware Auto turns can send a retrieval query for embedding and selected passages for generation. With a tool-capable model, Auto can offer one search call. Indexing sends extracted passages to the workspace’s embedding provider independently of the conversation mode.

Auto and General can send up to 4,000 extracted characters per temporary attachment. The attachment record expires after 24 hours and the worker removes it during housekeeping. Its original is discarded after parsing. To keep a file in the searchable Library, import it separately. A saved answer can retain quotations from a temporary file.

Deleting a document removes the original and index. Its earlier citations become unavailable, and saved answers can retain quotations. An explicit source selection stays explicit if all its sources disappear. Backups may retain deleted data until their retention window expires.

## Retrieval and usage configuration

| Variable | Default | Purpose |
|---|---:|---|
| `CHAT_HISTORY_TOKENS` | 3200 | Estimated budget for recent completed turns and the local rolling summary |
| `CHAT_OUTPUT_TOKENS` | 1400 | Maximum output tokens per model step |
| `AI_PROVIDER_CONCURRENCY_LIMIT` | 2 | Concurrent generations per provider family within the existing global limit |
| `RAG_VECTOR_SEARCH` | `exact` | Exact cosine retrieval or optional HNSW with exact fallback when short of candidates |
| `RAG_CHUNK_TOKENS` | 512 | Target estimated tokens per new passage |
| `RAG_CHUNK_OVERLAP_TOKENS` | 64 | Target overlap between new passages |
| `RAG_CANDIDATES` | 20 | Candidate limit per retrieval branch |
| `RAG_CONTEXT_CHUNKS` | 5 | Default passages for answer context |
| `DAILY_MESSAGE_LIMIT` | 20 | UTC-day generation allowance per account. Lab answer generation also uses this allowance |
| `DAILY_EMBEDDING_LIMIT` | 1000 | UTC-day limit for embedding inputs across the installation |
| `MAX_UPLOAD_BYTES` | 4194304 | Maximum bytes for a permanent source or temporary file |
| `MAX_PDF_PAGES` | 50 | Maximum pages for a PDF |
| `MAX_DOCUMENTS_PER_WORKSPACE` | 10 | Maximum Library documents per workspace |
| `WORKER_CONCURRENCY` | 1 | Ingestion jobs processed concurrently by each worker |

Chunk settings apply to subsequent indexing runs. Compare HNSW and exact rankings against a representative corpus before changing the vector strategy. Application quotas and Gemini quotas are independent. One tool-enabled Auto answer can use multiple model steps.

## Backups and recovery

Use `scripts/backup.sh [destination]` with the intended Compose environment selected. Set `COGNELLE_ENV_FILE` to use another environment file. The script stops the running web and worker, captures a PostgreSQL custom dump and a private-upload archive, records SHA-256 checksums, and resumes previously running services. Keep the credential key ring and Better Auth secret in separate protected backups. Test recovery with the matching versions. Schedule backups during a low-traffic window and encrypt them at rest.

To verify a restore, use an empty Compose project, unique image tags derived from its project name, fresh volumes, and a separate host port. Build the operations image with `docker compose --env-file <restore-env> build worker`, then run `COGNELLE_ENV_FILE=<restore-env> scripts/restore.sh <backup>`. Start web and worker, sign in with a restored test account, open an original file, and repeat a retrieval query. Restore only archives created by a trusted deployment. Keep the original environment and active embedding profile available during recovery.

## Routine monitoring

Check free space for Postgres, original files, and container logs. Compose rotates JSON logs. Review worker errors, recent ingestion latency, quota exhaustion, provider 429s, DB connection use, and web readiness. Use the reported request ID when matching application errors to logs. Logs omit prompts, source text, key material, and session tokens.
