# Cognelle verification report

Verified locally on November 24, 2026, using Docker Desktop, real PostgreSQL 17 and pgvector, and Cognelle's explicit deterministic provider. The bulk of app testing used Chromium.

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed |
| `pnpm lint` and `pnpm typecheck` | Passed |
| `pnpm test` | 23 unit tests passed |
| `TEST_DATABASE_URL=… pnpm test:integration` | 7 real database integration tests passed |
| `COGNELLE_SCREENSHOTS=1 pnpm test:e2e` | 5 Chromium workflows passed and captured 15 screenshots |
| WebKit mobile smoke | Dark-mode sign-in and Library passed at 390 × 844 |
| `pnpm build` and `pnpm start` | Built the standalone app and verified local readiness |
| `pnpm audit --prod --audit-level moderate` | Reported no known production vulnerabilities |
| `pnpm db:migrate` | Applied migrations and initialized pg-boss in empty test databases |
| `docker compose --env-file .env.example --profile caddy config --quiet` | Passed |
| `docker compose --env-file .env.compose-test up -d --build --wait` | Database, migration, worker, and web app started locally |
| `scripts/backup.sh` and `scripts/restore.sh` | Backed up the running Compose stack and restored it into an isolated project |

The Chromium run covered widths of 1440, 1280, 1024, 768, 390, and 320 pixels. It verified the PDF canvas and exact citation page, light and dark appearance, selected text contrast, Quick Search keyboard activation, and stop, retry, and error states. A separate Chromium smoke exercised Collection management and conversation rename and deletion. Screenshots are in `artifacts/screenshots/`.

The standalone Compose image also passed the full two-page PDF import, indexing, streamed answer, citation preview, history reload, and source deletion journey. The web and worker ran as UID 1000.

The restored instance accepted sign-in and opened the original synthetic Markdown document. Its historical citation and hybrid retrieval result matched the restored document. The Compose smoke also verified Collection assignment and authenticated byte-range reads.

See [test setup](testing.md) for repeatable commands and the [retrieval evaluation](evaluation.md) for 26 labeled English and Indonesian queries. The benchmark uses real database retrieval and deterministic embeddings and generation.

A live Gemini check resolved both configured model IDs. The first synthetic embedding call returned HTTP 402 because the Gemini project had depleted its prepaid credits. Cognelle reports the billing failure, and a successful live embedding and generation run remains pending. A remote VPS rollout, publicly trusted TLS, assistive-technology sessions, and physical mobile keyboard behavior were outside the local verification.
