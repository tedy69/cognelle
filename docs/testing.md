# Cognelle verification

Run type checks, lint, and the unit suite after installing from the lockfile.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm build` followed by `pnpm check:discoverability` checks the production HTML, metadata, canonical host rules and search exclusion. It needs no database by default. To also verify anonymous workspace authorization, set `COGNELLE_DISCOVERABILITY_DATABASE_URL` to a migrated disposable database.

## Database integration

Point `DATABASE_URL` at a disposable PostgreSQL 17 or newer database with pgvector called `cognelle_integration` and configure the migration environment. Run the migration before the integration suite.

```sh
pnpm db:migrate
TEST_DATABASE_URL="$DATABASE_URL" pnpm test:integration
```

The integration tests use the deterministic provider and a temporary private upload directory. They cover sources, attachment ownership, legacy records, quota accounting, user-scoped provider catalogs and ciphertext, key rotation, and embedding migration. Managed embedding cases use two separate profiles and verify that the earlier profile remains searchable until the migration is complete.

## Public sign-up

On a disposable instance, set `COGNELLE_PUBLIC_SIGNUP=true`. Run the sign-up browser spec with the matching expectation.

```sh
COGNELLE_E2E_PUBLIC_SIGNUP=true pnpm test:e2e signup
```

Set both variables to `false` and repeat to verify private installations. Use `COGNELLE_E2E_URL` to point Playwright at the instance.

For the guided provider setup test, use an isolated instance with public sign-up enabled, no installation model, and credential encryption configured. Allow the exact fixture origin `http://127.0.0.1:3212` in `AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS` for that instance. Run `COGNELLE_E2E_PROVIDER_SETUP=1 pnpm test:e2e provider-setup`. The test checks an invalid key, resumes model selection after closing the dialog, and streams the first answer through the fixture.

With that same configuration, start the worker and leave installation embeddings unconfigured. Run `COGNELLE_E2E_KNOWLEDGE_WALKTHROUGH=1 pnpm test:e2e knowledge-walkthrough`. The walkthrough checks in-place embedding setup, the bundled PDF and a personal upload, and a grounded chat scoped to the chosen source.

## Browser journeys

Use a separate local app and worker with `RAG_PROVIDER=test` and `COGNELLE_ALLOW_TEST_PROVIDER=true`. Set `DAILY_MESSAGE_LIMIT=12` for the test instance. Provision two fresh disposable accounts via `pnpm user:create` and pass their credentials through these environment variables.

- `COGNELLE_E2E_URL` points to the running app.
- `COGNELLE_E2E_EMAIL` and `COGNELLE_E2E_PASSWORD` identify the first account. Start with an empty Library. The conversation journeys and the Retrieval Lab use eleven messages per run.
- `COGNELLE_E2E_QUOTA_EMAIL` and `COGNELLE_E2E_QUOTA_PASSWORD` identify the second account. The quota journey uses its full daily allowance.

Provision fresh accounts before each full run. The suite requires the deterministic provider and cleans up its fixture conversations, sources, collections, and temporary attachments. Usage records remain in the test database.

To include the BYOK journey, set `COGNELLE_E2E_BYOK=1`, `COGNELLE_E2E_BYOK_EMAIL`, and `COGNELLE_E2E_BYOK_PASSWORD` for a third disposable account. Configure a persistent test encryption key and allow the exact fixture origin `http://127.0.0.1:3212` in the test app’s `AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS` value. The journey starts its own loopback fixture, verifies masking and provider changes, streams through both compatible adapters, and checks Knowledge against the independent test index. Use the allowlist exception only for this isolated environment.

```sh
pnpm exec playwright install chromium
COGNELLE_SCREENSHOTS=1 COGNELLE_SCREENSHOT_DIR=artifacts/screenshots/workspace-v3 pnpm test:e2e
```

The screenshot switch captures the workspace, generated answers, source inspector, Library, Retrieval Lab, Settings, mobile navigation, and selected loading and error states. The PDF inspector is exercised at 1440 × 900, 1280 × 800, 1024 × 768, 768 × 1024, 390 × 844, and 375 × 812, with an additional 320-pixel pass.

The mode journey starts in Auto with an empty Library. It verifies general conversation history, retrieval and citations with a scoped source, fallback for implicit Auto questions, abstention for explicit document questions without evidence, and strict Knowledge abstention. It checks real retrieval events and embedding usage. Other journeys cover collection scopes, archiving and restoring history, temporary attachment isolation, DOCX and CSV imports, notes and pasted text, ingestion retry, provider rate limits, and account isolation.

See [verification](verification.md) for executed results and device coverage and [evaluation](evaluation.md) for the retrieval corpus and metric definitions.

## Safari software keyboard

Use the deterministic app and a separate test account on an iPhone 14 simulator running iOS 18.4. Open the app in Safari, sign in, focus the empty composer, and type a short general question. While the software keyboard is open, verify that the composer and enabled **Send question** control remain above it. Tap **Send question** and confirm a completed General answer. The verified run used Maestro against the simulator's Safari app.
