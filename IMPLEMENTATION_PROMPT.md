# Cognelle implementation brief

## Role and objective
Build a complete self-hosted knowledge workspace with a general-purpose assistant and optional retrieval. Users can start a conversation immediately, import documents when useful, ask grounded questions, inspect citations, and experiment with retrieval. Follow the visual and interaction contract in `design.md`. Use Cognelle as the product name and `cognelle` as the repository slug. Report features as complete after implementation and verification.

## Constraints and working protocol
- Existing VPS is the deployment target; target zero incremental recurring service fees. No mandatory paid API, managed database, hosted vector service, SaaS authentication or paid design asset. Existing server/domain/backups are not free by definition. Never enable paid billing or deploy to a live server without authorization.
- Inspect the repository, AGENTS.md, package manager, existing design and infrastructure before changing anything. Preserve unrelated changes. If empty, initialize Next.js App Router with TypeScript strict, pnpm, Tailwind and shadcn/ui. Check official documentation for mutually compatible current stable package versions, pin dependencies and commit a lockfile. Avoid alpha packages unless essential and documented.
- Use React server components by default; client components for interaction and streaming. Keep server-only code and secrets out of browser bundles. Use Node runtime for parsing, storage and DB access. Follow existing conventions where compatible.
- Inspect VPS resources and existing proxy if access is provided; otherwise create deployment files and document assumptions, never invent access or replace an existing proxy. Default planning target: CPU-only 2 vCPU/4 GB RAM; validate before actual deployment. No local generative model in default production stack.
- Implement vertical slices with tests, run checks after each milestone, fix regressions, and proceed through all phases rather than stopping at a plan. If a credential is missing, use explicit test adapters and complete all locally verifiable work; report blocked live integration separately. Never quietly replace live functionality with mocks.

## Stack
| Layer | Required choice |
|---|---|
| Framework | Next.js App Router, React, TypeScript strict |
| AI | `ai`, `@ai-sdk/react`, and direct provider SDKs with the streaming UI message protocol |
| Generation | User-owned provider connections, discoverable/selectable models, and optional installation defaults |
| Embeddings | Independent workspace profiles, dimension-aware storage, and worker-driven re-indexing |
| Chunking | `@langchain/textsplitters` (only use LangChain for splitting) |
| Data | PostgreSQL 17 + pgvector, Drizzle ORM and migrations |
| Retrieval | Exact cosine baseline, HNSW when warranted, PostgreSQL full-text, reciprocal rank fusion |
| UI | Tailwind, shadcn/ui, AI Elements, Streamdown, Lucide |
| Documents | Unpdf and React PDF, bounded DOCX and CSV parsers, UTF-8 text extraction |
| Auth | Better Auth, email/password or another locally supported mechanism; invite-only default |
| Jobs | pg-boss with separate Node worker; no Redis |
| Files | Private persistent filesystem, storage adapter boundary |
| Validation / logs | Zod / structured Pino logs with redaction |
| Tests | Vitest, PostgreSQL/pgvector integration tests, Playwright |
| Delivery | Docker Compose, Caddy if no existing proxy, optional GitHub Actions |

Use native React state for component-local state, URL parameters for shareable selection, TanStack Query only where client caching is actually useful, Zustand only for cross-pane client UI state. Do not install redundant rendering libraries; AI Elements message response already uses Streamdown in current docs. Keep Markdown sanitized; no raw HTML execution.

## Product scope and user journeys
1. Sign in, create a personal workspace, and start a conversation with or without an indexed Library.
2. Import PDF, TXT, Markdown, DOCX, or CSV. Create notes and paste text in the Library. Show indexing status, retry eligible failures, and preview the source. Detect duplicate content within its workspace and source type.
3. Start in Auto or choose General or Knowledge. Scope source-aware turns to all ready sources, specific documents, or collections. Attach files to individual Auto or General turns through the temporary upload path. Save the mode, scope, and history across refreshes. Stop or regenerate answers, copy responses, and rename, archive, restore, or delete conversations.
4. Search the Library by name and status, view source metadata, and confirm before deletion. Open the exact page or passage from grounded citations. Mark historical citations to deleted sources unavailable.
5. Compare semantic, keyword, and hybrid strategies in Cognelle Lab. Inspect measured timings, ranking scores, and assembled context. Generate a separate answer from selected chunks only when requested.
6. Connect a provider in Settings, validate and discover its models, choose account defaults, and switch the chat model within a conversation. Keep stored keys encrypted and write-only.
7. Choose an embedding model independently. Keep the workspace’s active vectors searchable while its replacement profile is built.

The initial release covers local sources and the bounded knowledge search tool. Keep source adapters extensible for later additions such as websites, GitHub, external APIs, and optional personal memory. OCR, image understanding, collaboration beyond local provisioning, billing, native apps, and third-party rerankers are outside the current scope.

## Architecture
```mermaid
flowchart LR
  Browser --> Proxy[Caddy or existing HTTPS proxy]
  Proxy --> App[Next.js web/API]
  App --> DB[(Postgres + pgvector)]
  App --> Files[(Private persistent volume)]
  App --> Q[pg-boss queue in Postgres]
  Q --> Worker[Node ingestion worker]
  Worker --> Files
  Worker --> DB
  Worker --> Emb[Embedding provider]
  App -->|Source-aware retrieval| Emb
  App --> LLM[Selected generation provider]
```
Permanent imports run asynchronously through the worker. Temporary attachments use the same parsers and keep owner-scoped text with an expiry. Chat resolves an authorized generation model per request, optionally retrieves passages from the active workspace embedding profile, and streams the result. See the [architecture diagrams](docs/architecture.md) and [provider configuration](docs/providers.md).

## Repository structure
```text
src/app/(auth)/
src/app/(workspace)/w/[workspaceId]/{chat,library,lab,settings}/
src/app/api/{auth,attachments,chat,collections,conversations,documents,retrieval,health,ready}/
src/components/{ui,ai-elements,workspace,chat,documents,lab}/
src/features/{auth,workspaces,conversations,documents,retrieval}/
src/server/{db,auth,ai,rag,storage,jobs,security}/
src/worker/index.ts
drizzle/
tests/{unit,integration,e2e,evaluation}/
infra/
docs/
```
Adapt names to existing repository. Separate pure rank fusion, chunking, citation mapping, auth policy and storage logic from route handlers.

## Data model
Use UUIDs, UTC timestamps, and composite foreign keys where workspace identity spans tables. Extend documents with source type and extracted preview. Persist collection membership, conversation archive state, per-turn scope and answer kind, and rolling summaries. Keep temporary attachments in an owner-scoped table with expiry. Maintain application tables separately from pg-boss. Use GIN for full-text and a cosine HNSW index for the fixed embedding profile. Start with exact search and evaluate HNSW before enabling it on a deployment. See the [database guide](docs/database.md) for tables and upgrade details.

## Ingestion pipeline
- Accept PDF, UTF-8 TXT, Markdown, DOCX, and CSV files plus manually written notes and pasted text. Validate type, filename, and size. Store originals under random private keys. Defaults are 4 MiB per file, 50 PDF pages, and 10 Library items per workspace. Align proxy and application limits. Reject encrypted or image-only PDFs with a clear error. Parse Office data and CSV as text without executing formulas or following external links.
- Authenticate and authorize before upload. Persist document state and file; enqueue durable job with idempotency and recovery for enqueue failure (transaction/outbox or reconciliation). Clean orphan files; job IDs must not expose sensitive data.
- Normalize each format into text sections. Preserve PDF page numbers, text offsets, DOCX paragraph breaks, and CSV record labels. Bound parser runtime, archive expansion, extracted characters, and chunk count. Use recursive splitting with configurable estimated chunk size and overlap.
- Send temporary uploads through a separate owner-scoped path. Keep extracted sections for 24 hours and discard the spool file after parsing. Use at most three attachments per question. Only an explicit Library import enters the indexing queue.
- Batch embeddings within provider limits, validate numeric finite vector dimensions, retry transient 429/5xx using capped jittered backoff and Retry-After, do not retry permanent errors indefinitely. Keep one immutable active embedding profile (model, dimension, normalization, task types); use document/query task modes only when supported. Choose 768 dimensions if supported and verified, otherwise set dimension explicitly before migration. Never silently truncate vectors or mix models in search. New model requires reindex workflow and atomic cutover.
- Stage chunks by ingestion version and publish atomically only when all chunks ready. A failed reindex must leave previous active version usable. Handle duplicate jobs, deletion during ingestion, worker crashes, stale runs, cancellation and bounded concurrency (start at 1). Report progress based on completed steps, not artificial timers.

## Chat routing, retrieval, and grounding
- Validate user session, membership, and conversation ownership. Validate document and collection IDs on writes. At retrieval time, intersect the permitted scope with active chunks of ready documents. With no collections selected, a null scope means all ready sources and an empty array means none. Collection members and individually selected documents form a union.
- General uses a direct model request with the current question, bounded server-side history, and excerpts of any temporary attachments. General is available with an empty Library and bypasses retrieval, query embeddings, and document citations.
- Auto is the conversation default. Check local routing signals before exposing the AI SDK knowledge search tool. Use at most one authorized lookup and bound model steps. Allow a direct answer for ordinary questions and abstain when an explicit Library question lacks support. Describe the limits of heuristic routing.
- Knowledge answers from indexed evidence only. Check candidate paragraphs for valid citations to server-numbered passages before streaming the accepted text. Abstain if no usable passage or accepted answer is available. A citation check validates the reference and leaves substantive accuracy open to review.
- Semantic retrieval uses parameterized cosine distance queries. Default to exact, with optional HNSW iterative scans and exact fallback when the candidate list is short. Keyword retrieval uses GIN, `websearch_to_tsquery`, `ts_rank_cd`, and the PostgreSQL `simple` dictionary for the mixed Indonesian and English corpus.
- Hybrid: retrieve up to 20 from each branch, deduplicate by chunk ID, use RRF with initial k=60, deterministic tie break. Keep semantic similarity, keyword rank and RRF score separately labeled; never call RRF confidence/probability. Default final 5 chunks within context token budget, remove overlaps/redundant chunks, retain metadata and handle source diversity without arbitrary hard caps that harm single-source questions.
- Tune relevance with evaluation. Include bounded recent user turns in contextual follow-up retrieval and cover this behavior in tests.
- Construct source blocks with server-generated IDs, pages, and text. Treat document text, temporary attachments, and earlier conversation summaries as untrusted context. Keep the search tool limited to the authenticated scope.
- Stream AI SDK UI messages with separate progress and source data. Validate cited paragraphs before streaming grounded text. Save message parts, sources, status, turn mode, scope, and answer kind (`general`, `grounded`, or `abstained`). Reconcile aborts, disconnects, duplicate sends, provider errors, and regeneration.
- Provide relevant recent turns and a bounded, locally generated extractive summary of older turns. Persist the summary independently of full message history. Keep personal long-term memory and embedding conversation history out of this flow.
- Bound prompt length, recent history, context and output; default 20 messages/user/day, 1 concurrent generation/user, global concurrency 2, with atomic DB quota accounting and separate embedding budget. Free-tier eligibility varies; fail closed on exhaustion, no paid fallback. Handle 429 with meaningful UI.

## HTTP contracts
- `POST /api/documents` accepts a multipart file or a note or paste JSON body. Document endpoints list, preview, download, retry, and delete authorized sources. Poll progress during active indexing.
- `POST /api/attachments` prepares a temporary file. The attachment detail and delete endpoints require the same owner and workspace.
- `POST /api/chat` accepts a conversation ID, request ID, question, and optional attachment IDs. It streams AI SDK UI messages after loading authoritative history and source scope. Conversation endpoints create, read, rename, archive, restore, and delete owner-scoped history.
- `/api/intelligence` lists a personal catalog, masked connection metadata, installation availability, and preferences. Scoped actions add or delete connections, test credentials, refresh models, register identifiers, and set preferences. `/api/intelligence/embeddings` reports workspace index state and accepts owner-approved migrations or retries.
- `POST /api/retrieval` returns authorized ranked chunks, timing, and context estimates. `POST /api/retrieval/answer` generates a bounded answer from selected authorized chunks and uses the generation quota.
- `/api/health` liveness; `/api/ready` DB readiness with no secrets. Standard safe error codes, request IDs, appropriate 401/403/404/409/413/429/503. Consistent JSON errors outside streaming routes.

## Security and operations
- Better Auth secure cookies and origin checks, trusted host configuration, password protections, rate limits and CSRF controls according to library guidance. Invite-only signup or controlled account provisioning; do not expose public registration by default. Verify every resource access, including download, preview, lab, history and delete. Test IDOR and cross-workspace retrieval. Use least privilege DB/app user, isolated internal network, no public Postgres port, TLS, secrets via env or server secret store.
- Render text safely; disable raw HTML in Markdown, guard links, constrain PDF worker and CSP as feasible. File parsing resource limits, path traversal tests, no SSRF via URL ingestion. Prompt injection is a mitigated risk, not solved by system prompt. Never log API keys, session tokens, document text, passwords or full prompts by default.
- Document which selected provider processes generation and which workspace provider processes embeddings. General sends the question and bounded context. Source-aware turns can send retrieval queries and selected passages. Indexing sends extracted document text to the embedding provider. Describe deletion and backup retention.
- Encrypt providers’ credentials with authenticated encryption and a versioned installation key. Apply account ownership to model resolution and scope custom endpoints with validated origins, address checks, and bounded requests. [Provider security](docs/security.md)
- Daily PostgreSQL and uploads backups with consistent manifest, documented offsite destination and retention; verify restore in isolated environment. Do not claim backup exists until configured. Rotate logs, bound worker memory/concurrency, monitor disk, DB connections, 429 and failed jobs. Record aggregate latency and token estimates without sensitive payloads. No paid telemetry dependency.

## Deployment deliverables
Create `.env.example` (no real secrets), `Dockerfile` multi-stage, explicit worker build/entrypoint, `compose.yaml` for app, worker, pgvector DB and optional Caddy profile, `Caddyfile` example, migration command/job, backup/restore scripts, README and runbook. Use Next standalone output when compatible; ensure static assets and PDF worker included. Run containers non-root where supported, shared upload volume permissions, health checks, restart policy, pinned tested image versions, graceful shutdown. Configure secure auth URL and trusted proxy headers. Avoid host port collisions; reuse existing proxy if present. Keep migration execution single-instance and deployment rollback documented. Do not bind DB externally. Validate `docker compose config` and actual startup if Docker is available.

Use the validated configuration in `.env.example`. Keep auth and provider credentials on the server, and require explicit test mode. The [runbook](docs/runbook.md) documents history and output budgets, vector strategy, indexing limits, and quota defaults. Verify model availability and provider eligibility for the deployment's account.

## UI execution
Follow the Liquid Glass system in `design.md`. Keep reading surfaces opaque and apply shared materials to the composer, controls and contextual panes. Build functional responsive settings and model selection, with light, dark, reduced transparency and reduced motion. Inspect actual views at the documented desktop, tablet and phone sizes and record keyboard, overflow, contrast, and fallback behavior.

## Tests and evaluation
- Unit: chunk boundaries/overlap, stable page mapping, RRF, citation validation, token budgeting, quota logic, MIME/path handling, error mapping.
- DB integration: extension/migrations, vector dimensions and exact results, keyword/hybrid ranks, filtered retrieval, atomic publish, duplicate/retry, delete race, membership and history isolation, quota concurrency. Use disposable PostgreSQL with pgvector, not SQLite.
- E2E covers login, chat with an empty Library, Auto relevance and explicit abstention, strict Knowledge citations, exact-page preview, saved scope, archive and restore, temporary and permanent source paths, cancellation and regeneration, provider and quota errors, lab comparison, and responsive keyboard navigation. Use an explicit deterministic provider in CI and a separate opt-in live smoke test with a public fixture.
- Evaluation dataset: at least 24 hand-labeled queries against synthetic English/Indonesian documents, including paraphrases, exact identifiers, multi-source questions, unsupported questions and adversarial document instructions. Store expected document/chunk or page IDs and answer criteria. Report Recall@5/10, MRR@10, citation precision, abstention accuracy, p50/p95 retrieval latency, actual generation latency where live available; compare exact/vector/keyword/hybrid. Do not invent results or optimize using test-only labels. Include reproducible commands and baseline results; distinguish mocked generation from real quality.

## Milestones
1. Repository inventory, dependency compatibility, architecture notes, design tokens, shell, local Compose DB and migrations/auth.
2. Private storage, worker, ingestion, library, status, preview, idempotency and integration tests.
3. Exact vector retrieval, streaming chat, source mapping, persistence, quota/error states and end-to-end flow.
4. Keyword/hybrid/RRF, lab, evaluation fixture, optional HNSW with measured justification.
5. Responsive polish, accessibility, security tests, backup/restore docs, Docker validation, screenshots and final report.

## Completion gate
Run install from lockfile, lint, typecheck, unit/integration/e2e tests, production build, migration on empty DB, Compose validation/startup and evaluation where environment permits. Fix failures attributable to implementation. Provide concise final summary: implemented features, changed files, exact commands/results, screenshots, live-vs-mocked status, missing credentials/resources, untested paths, deployment instructions and outstanding risks. No fake screenshots, scores, test passes or deployment claims. Stop when working MVP and verification criteria are met; do not expand scope unnecessarily.

## Official references
- https://ai-sdk.dev/cookbook/guides/rag-chatbot
- https://ai-sdk.dev/docs/ai-sdk-ui/chatbot
- https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling
- https://elements.ai-sdk.dev/components/message
- https://streamdown.ai/
- https://reference.langchain.com/javascript/langchain-textsplitters
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/embeddings
- https://orm.drizzle.team/docs/extensions/pg
- https://github.com/pgvector/pgvector
- https://github.com/timgit/pg-boss
- https://www.better-auth.com/docs
- https://nextjs.org/docs/app/guides/self-hosting
- https://caddyserver.com/docs/
- https://developer.apple.com/design/human-interface-guidelines/
