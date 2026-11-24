# Cognelle verification

Run type checks, lint, and the unit suite after installing from the lockfile.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
```

## Database integration

Point `DATABASE_URL` at a disposable PostgreSQL 17/pgvector database called `cognelle_integration` and configure the migration environment. Run the migration before the integration suite.

```sh
pnpm db:migrate
TEST_DATABASE_URL="$DATABASE_URL" pnpm test:integration
```

The integration tests use the deterministic provider and a temporary private upload directory. They create and clean up fixture workspaces. The provider profile stays pinned in the disposable database by design.

## Browser journeys

Use a separate local app and worker with `RAG_PROVIDER=test` and `COGNELLE_ALLOW_TEST_PROVIDER=true`. Set `DAILY_MESSAGE_LIMIT=6` for the test instance. Provision two fresh disposable accounts via `pnpm user:create` and pass their credentials through these environment variables.

- `COGNELLE_E2E_URL` points to the running app.
- `COGNELLE_E2E_EMAIL` and `COGNELLE_E2E_PASSWORD` identify the first account.
- `COGNELLE_E2E_QUOTA_EMAIL` and `COGNELLE_E2E_QUOTA_PASSWORD` identify the second account. The quota journey uses its full daily allowance. Use a fresh quota account on subsequent runs.

```sh
pnpm exec playwright install chromium
COGNELLE_SCREENSHOTS=1 pnpm test:e2e
```

The screenshot switch captures browser evidence under `artifacts/screenshots/`. The suite uses synthetic PDF and text content and cleans up its fixture documents and conversations.

The November 24, 2026 local run passed 22 unit tests, seven PostgreSQL integration tests, and five Chromium browser journeys. The browser run captured the source inspector with an actual PDF at 1440, 1280, 1024, 768, 390, and 320 CSS pixels, exercised light and dark mode, and measured text contrast in the new chat and source scope controls. Physical mobile keyboard and screen reader testing remain open.
