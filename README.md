# Cognelle

**Knowledge, thoughtfully connected.** Your personal intelligence workspace.

Cognelle is a self-hosted AI intelligence workspace that combines everyday chat with personal knowledge retrieval. Start chatting with an empty Library. Import sources when you want to search and cite your own material.

- **Cognelle Ask** supports Auto, General, and Knowledge modes. Auto uses a bounded search tool when a question needs Library evidence. General answers directly. Knowledge requires cited support. Conversation history, mode, and source choices persist. Archive a conversation to move it out of recents, and restore it when you want to continue.
- **Temporary attachments** let you share files with a question in Auto or General. Their extracted text expires after 24 hours. Use Library import to index a file.
- **Library and Collections** manage PDF, UTF-8 TXT, Markdown, DOCX, CSV, notes, and pasted text. Scope a question to individual sources, one or more collections, or all ready sources.
- **Sources** opens the cited PDF page or text passage alongside the answer.
- **Cognelle Lab** compares semantic, keyword, and hybrid retrieval, displays rankings and timings, and can generate an answer from a chosen context.
- **Quick Search** searches conversation and document names. **Intelligence** shows model configuration and recorded usage.

## Run with Docker Compose

Requires Docker Engine with the Compose plugin. Generate independent values with `openssl rand -hex 32`.

1. Copy `.env.example` to `.env`. Set `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`, and `POSTGRES_ADMIN_PASSWORD`. For local use, set `BETTER_AUTH_URL` and `PUBLIC_APP_URL` to `http://127.0.0.1:3185`.
2. Set `GOOGLE_GENERATIVE_AI_API_KEY` for Gemini. For synthetic testing, set `RAG_PROVIDER=test` and `COGNELLE_ALLOW_TEST_PROVIDER=true` on a separate, disposable database.
3. Start the database, run the migration, and start both processes with `docker compose up -d --build --wait`.
4. Provision an account. Run `docker compose run --rm -e COGNELLE_ACCOUNT_EMAIL -e COGNELLE_ACCOUNT_NAME -e COGNELLE_ACCOUNT_PASSWORD worker node --import tsx scripts/provision.ts` with the three variables set in your shell. Provisioning requires a password of 12–128 characters.
5. Open the configured URL and sign in. Cognelle creates the personal workspace on first sign-in.

For a host installation, point `.env` at PostgreSQL 17 with pgvector, set the app URLs to the host dev origin, then run `pnpm install --frozen-lockfile`, `pnpm db:migrate` and `pnpm user:create`. Run `pnpm worker` and `pnpm dev` in separate terminals. For a standalone host build, run `pnpm build` then `pnpm start`, with `PORT` and the app URLs set to the same origin.

See the [operations runbook](docs/runbook.md) for production configuration, backups, and model guidance. [Architecture](docs/architecture.md) covers ingestion, retrieval, and conversation memory. [Database](docs/database.md) describes migrations and retention. [Design](design.md) records the UI contract.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
docker compose --env-file .env.example config --quiet
```

Database integration, browser, evaluation, and optional Gemini checks need environment-specific fixtures. See [test setup](docs/testing.md), the [verification report](docs/verification.md), and the [retrieval evaluation](docs/evaluation.md).

Gemini receives questions and bounded conversation context for answer generation. Source-aware turns can also send retrieval queries and selected passages, and Auto or General can include excerpts of files attached to the current question. Indexing sends extracted document text to the embedding API. Confirm the handling terms for your account before using sensitive material.

Cognelle is MIT-licensed. See [LICENSE](LICENSE).
