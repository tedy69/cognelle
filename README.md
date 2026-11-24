# Cognelle

**Knowledge, thoughtfully connected.** Your personal intelligence workspace.

Cognelle is a self-hosted AI knowledge workspace for everyday conversations and questions about your documents. Chat with an empty Library, or import PDFs and text to search your material, inspect cited passages, and compare retrieval strategies in Cognelle Lab.

- **Cognelle Ask** saves conversation history, chat mode, and source selection. Use **Auto** to route each question, **General** for ordinary chat without searching the Library, or **Knowledge** to require cited evidence from your sources.
- **Library and Collections** manage PDF, UTF-8 TXT, and Markdown files, indexing status, and document groups.
- **Sources** opens the cited PDF page or text passage alongside the answer.
- **Cognelle Lab** surfaces exact vector and keyword rankings, reciprocal rank fusion, and context estimates.
- **Quick Search** searches conversation and document names. **Intelligence** shows model configuration and recorded usage.

## Run with Docker Compose

Requires Docker Engine with the Compose plugin. Generate independent values with `openssl rand -hex 32`.

1. Copy `.env.example` to `.env`. Set `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`, and `POSTGRES_ADMIN_PASSWORD`. For local use, set `BETTER_AUTH_URL` and `PUBLIC_APP_URL` to `http://127.0.0.1:3185`.
2. Set `GOOGLE_GENERATIVE_AI_API_KEY` for Gemini. For synthetic testing, set `RAG_PROVIDER=test` and `COGNELLE_ALLOW_TEST_PROVIDER=true` on a separate, disposable database.
3. Start the database, run the migration, and start both processes with `docker compose up -d --build --wait`.
4. Provision an account. Run `docker compose run --rm -e COGNELLE_ACCOUNT_EMAIL -e COGNELLE_ACCOUNT_NAME -e COGNELLE_ACCOUNT_PASSWORD worker node --import tsx scripts/provision.ts` with the three variables set in your shell. Provisioning requires a password of 12–128 characters.
5. Open the configured URL and sign in. Cognelle creates the personal workspace on first sign-in.

For a host installation, point `.env` at PostgreSQL 17 with pgvector, set the app URLs to the host dev origin, then run `pnpm install --frozen-lockfile`, `pnpm db:migrate` and `pnpm user:create`. Run `pnpm worker` and `pnpm dev` in separate terminals. For a standalone host build, run `pnpm build` then `pnpm start`, with `PORT` and the app URLs set to the same origin.

Production configuration, proxy setup, backup, restore, and model guidance are in [the operations runbook](docs/runbook.md). See [architecture](docs/architecture.md) for indexing, retrieval, persistence and privacy, and [design.md](design.md) for the UI contract.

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

Gemini receives questions and bounded conversation context for answer generation. Document indexing sends extracted passages for embedding. Knowledge and source-aware Auto turns can send retrieval queries and selected passages. Confirm the handling terms for your account before importing sensitive material. The deterministic test provider is intended for reproducible tests.

Cognelle is MIT-licensed. See [LICENSE](LICENSE).
