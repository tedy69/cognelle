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

Use a separate local app and worker with `RAG_PROVIDER=test` and `COGNELLE_ALLOW_TEST_PROVIDER=true`. Set `DAILY_MESSAGE_LIMIT=7` for the test instance. Provision two fresh disposable accounts via `pnpm user:create` and pass their credentials through these environment variables.

- `COGNELLE_E2E_URL` points to the running app.
- `COGNELLE_E2E_EMAIL` and `COGNELLE_E2E_PASSWORD` identify the first account. The mode journey starts with an empty Library and uses six messages, and the PDF journey uses one.
- `COGNELLE_E2E_QUOTA_EMAIL` and `COGNELLE_E2E_QUOTA_PASSWORD` identify the second account. The quota journey uses its full daily allowance.

Provision fresh accounts before each full run. The suite removes its fixture conversations and documents and retains usage accounting.

```sh
pnpm exec playwright install chromium
COGNELLE_SCREENSHOTS=1 pnpm test:e2e
```

The screenshot switch captures browser evidence under `artifacts/screenshots/`. Chromium exercises the source inspector with a synthetic PDF at 1440, 1280, 1024, 768, 390, and 320 CSS pixels, along with light and dark mode and selected control contrast.

The mode journey starts in Auto with an empty Library and verifies a streamed general answer. It then checks General with indexed documents and conversational history, grounded and fallback answers in scoped Auto, an unrelated Auto question, and a Knowledge abstention. It checks exact source selection, persistent mode and scope, answer labels after reload, and unchanged embedding usage on the general and no-source paths. Physical mobile keyboard and screen reader testing remain open.
