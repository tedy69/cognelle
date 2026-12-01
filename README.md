<img src="src/app/icon.svg" width="64" height="64" alt="">

# Cognelle

Cognelle is an open-source AI knowledge workspace for multi-model chat and document questions with citations you can open and inspect. Start with an empty Library using your own AI provider key. Import sources when you want to search and cite your own material.

![Cognelle Ask shows a cited answer alongside the referenced PDF page in Sources.](public/images/cognelle-workspace.webp)

## Try Cognelle

Open [hosted Cognelle](https://cognelle.169-58-68-189.sslip.io/) or [run Cognelle locally](#run-with-docker-compose). Cognelle was built by [Mochammad Tedy Fazrin](https://tedyfazrin.com/en-US/projects/cognelle/).

1. Create an account to open your personal workspace.
2. Choose **Connect an AI provider** in Cognelle Ask. Check your key and choose a default chat model.
3. Ask a question in **Cognelle Ask**. To try citations, open the empty **Library** and choose **Get started**. Use your own document or the sample PDF, then open and send the suggested question.

## Features

- **Cognelle Ask** switches between your connected chat models while preserving history, intelligence mode, and source selection. General answers directly. Auto retrieves when relevant. Knowledge requires cited support.
- **AI Providers** manages personal provider connections and write-only credentials. Discover models, register missing identifiers, and choose your defaults in Settings. The app can run with no installation-wide model key.
- **Temporary attachments** let you share files with a question in Auto or General. Their extracted text expires after 24 hours. Use Library import to index a file.
- **Library and Collections** manage PDF, UTF-8 TXT, Markdown, DOCX, CSV, notes, and pasted text. Scope a question to individual sources, one or more collections, or all ready sources.
- **Sources** opens the cited PDF page or text passage alongside the answer.
- **Cognelle Lab** compares semantic, keyword, and hybrid retrieval, displays rankings and timings, and can generate an answer from a chosen context.
- **Quick Search** helps you jump between conversations, documents, collections, models, and settings. **Knowledge & Embeddings** manages the workspace’s independent index. **Usage** shows reported tokens and local limits.

## Run with Docker Compose

Requires Docker Engine with the Compose plugin. Generate independent values with `openssl rand -hex 32`.

1. Copy `.env.example` to `.env`. Set `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`, and `POSTGRES_ADMIN_PASSWORD`. For local use, set `BETTER_AUTH_URL` and `PUBLIC_APP_URL` to `http://127.0.0.1:3185`.
2. Set a persistent `AI_CREDENTIAL_ENCRYPTION_KEY` to allow users to store keys in Settings. Installation-wide generation and embedding credentials are optional. See [provider configuration](docs/providers.md).
3. Start the database, run the migration, and start both processes with `docker compose up -d --build --wait`.
4. Provision an account. Run `docker compose run --rm -e COGNELLE_ACCOUNT_EMAIL -e COGNELLE_ACCOUNT_NAME -e COGNELLE_ACCOUNT_PASSWORD worker node --import tsx scripts/provision.ts` with the three variables set in your shell. Alternatively, set `COGNELLE_PUBLIC_SIGNUP=true` in `.env`, start or recreate the app with `docker compose up -d app`, and create an account at `/signup`. Passwords require 12–128 characters.
5. Open the configured URL and sign in. Cognelle creates the personal workspace on first sign-in. Open **Settings → AI Providers** to add a connection, or use the installation model made available by your administrator.

For a host installation, point `.env` at PostgreSQL 17 with pgvector, set the app URLs to the host dev origin, then run `pnpm install --frozen-lockfile`, `pnpm db:migrate` and `pnpm user:create`. Run `pnpm worker` and `pnpm dev` in separate terminals. For a standalone host build, run `pnpm build` then `pnpm start`, with `PORT` and the app URLs set to the same origin.

See the [operations runbook](docs/runbook.md) for production configuration, backups, and model guidance. [Architecture](docs/architecture.md) covers ingestion, retrieval, and conversation memory. [Database](docs/database.md) describes migrations and retention. [Design](design.md) records the UI contract.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm check:discoverability
docker compose --env-file .env.example config --quiet
```

Database integration, browser, evaluation, and optional Gemini checks need environment-specific fixtures. See [test setup](docs/testing.md), the [verification report](docs/verification.md), and the [retrieval evaluation](docs/evaluation.md).

The selected generation provider receives questions, bounded conversation context, and any passages or attachments used for that answer. The workspace’s embedding provider receives indexing text and retrieval queries. Providers set their own billing and data-handling terms. [Provider configuration](docs/providers.md) · [Credential and network security](docs/security.md)

## Contribute

Fork Cognelle, open an issue, or submit a pull request. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and checks and [SECURITY.md](SECURITY.md) for private vulnerability reporting.

Cognelle is MIT-licensed. See [LICENSE](LICENSE).
