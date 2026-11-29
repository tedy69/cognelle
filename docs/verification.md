# Cognelle verification report

## Multi-provider intelligence and Liquid Glass, November 29, 2026

| Check | Result |
| --- | --- |
| Lint, TypeScript, and standalone build | Passed |
| Unit suite | 47 passed |
| PostgreSQL and pgvector integration suite | 18 passed |
| Chromium browser journeys | 10 passed in 58.0 seconds |
| Desktop engines and narrow model sheet | Chrome 157, Edge 158, and Playwright WebKit 27.2 passed the focused appearance, focus, and mobile model-picker checks |
| Safari on iPhone 14 Simulator | iOS 18.4 showed the composer above its software keyboard and completed a General answer in a pre-authenticated fixture session |
| Fresh and existing database migrations | All nine migrations applied on a fresh database. An upgrade from the previous schema preserved the existing legacy vector, chunk ID, profile, and conversation count |
| Credential rotation | Rewrapped three stored fixture credentials with a new master-key version |
| BYOK-only startup | A compatible fixture streamed a General answer with installation generation disabled, an empty Library, zero embedding usage, and no Gemini key |
| Dependency check and Compose configuration | Production audit reported no known vulnerabilities. Compose configuration validation passed |

The browser suite switched between two approved loopback provider adapters within the same conversation. It verified preserved history, the saved provider and model identity, citations with an independent embedding profile, key masking, and explicit failure after the active provider was removed. The same flow verified the model and Send controls at 320 and 375 pixels. The unit and integration suites exercised cross-account key isolation, master-key authentication, pinned endpoint transport, and a failed embedding migration followed by successful cutover.

The Liquid Glass capture run covered both color schemes at all eight specified widths and inspected provider states, populated chat, citations, Library, Lab, settings, and mobile overlays. The local empty-chat navigation sample consisted of 16 measured navigations with a 28 ms median and a 24–96 ms range. These values describe the warmed local fixture, including its browser and load variance.

The live local preview accepted the existing login and reported the installed Gemini model and encrypted credential storage ready. Generation tests used deterministic and loopback fixtures. Firefox’s runner could not launch on this host. Desktop Safari required remote automation permission, so WebKit coverage comes from Playwright. Docker configuration passed, and container startup remains unverified because Docker Desktop’s engine was unavailable.

See [before-and-after captures](../artifacts/screenshots/workspace-v3), [provider configuration](providers.md), and [credential operations](security.md).

## Context-aware workspace update, November 25, 2026

The standalone app and background worker ran locally against isolated PostgreSQL 18.6 with pgvector 0.8.2. Docker Desktop did not expose its engine socket during this run, so startup with Compose remains unverified for this revision.

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck` | Passed |
| `pnpm test` | 35 unit tests passed |
| `pnpm db:migrate` | All six migrations applied successfully to an empty database |
| `TEST_DATABASE_URL=… pnpm test:integration` | 12 PostgreSQL tests passed |
| `pnpm build` and standalone readiness | Passed on both deterministic and Gemini instances |
| `COGNELLE_SCREENSHOTS=1 pnpm test:e2e` | 9 Chromium workflows passed in 47.6 seconds on the final standalone build |
| Safari software keyboard | iPhone 14 simulator, iOS 18.4. Typed and sent a question while the software keyboard was open and verified the General answer |
| WebKit login smoke | Dark mode sign-in rendered without horizontal overflow at 390 × 844 and 375 × 812 |
| Standalone rendering and parsing | Chromium rendered KaTeX math and a TypeScript block at 375 × 812 in dark mode. The web runtime extracted a temporary DOCX attachment |
| Live Gemini | Auto with an empty Library streamed and saved a General answer without embeddings. A question about synthetic field notes invoked `searchKnowledge`, streamed the expected answer, and saved an inspectable citation |
| `pnpm audit --prod` | Reported no known production dependency vulnerabilities |
| `docker compose --env-file .env.example --profile caddy config --quiet` | Passed configuration validation |

The database run checked the HNSW index and scoped retrieval option, bounded rolling summaries, format ingestion, no duplicate embedding charge, and attachment ownership and expiration. The browser run verified empty-Library chat, mode and scope history, retrieval events, explicit Auto abstention, collection scope, exact citation pages, archive and restore, DOCX and CSV imports, notes and pasted text, temporary attachment isolation, failed-import retry, Lab answer generation, cancellation, provider rate limiting, and account isolation.

Chromium captured app states at 1440 × 900, 1280 × 800, 1024 × 768, 768 × 1024, 390 × 844, 375 × 812, and an additional 320-pixel pass. Evidence is in [the screenshots directory](../artifacts/screenshots/workspace-v2), including the [Safari software keyboard](../artifacts/screenshots/workspace-v2/safari-ios18-keyboard.png), [collection-grounded answer](../artifacts/screenshots/workspace-v2/chat-collection-grounded.png), and [source types](../artifacts/screenshots/workspace-v2/library-source-types.png).

The browser and database suites use the deterministic provider. The live tool-call smoke ran with Gemini on a separate database, and the test document and chat were removed afterward. Physical iPhone testing and the full live Gemini corpus remain open. See [evaluation](evaluation.md) for measured retrieval metrics and their limits.

## Intelligence modes, November 25, 2026

| Check | Result |
| --- | --- |
| `pnpm lint` and `pnpm typecheck` | Passed |
| `pnpm test` | 28 unit tests passed |
| `pnpm db:migrate` | Applied the intelligence modes migration to the disposable database and both local Compose databases |
| `TEST_DATABASE_URL=… pnpm test:integration` | 9 PostgreSQL tests passed, including migration of legacy rows and mode, scope, and quota persistence |
| `COGNELLE_SCREENSHOTS=1 pnpm test:e2e` | 6 Chromium workflows passed in 57.7 seconds using the deterministic provider |

The browser checks cover Auto with an empty Library, General with indexed documents and conversation history, Auto with exact source scope, Auto fallback after insufficient evidence, unrelated Auto questions, and Knowledge abstention. General and ungrounded paths with no retrieval kept embedding usage unchanged. An Auto turn that attempted retrieval before falling back used one message allowance. The run also verified exact PDF citation pages at all six viewport widths, cross-account isolation, and shared quota enforcement.

The November 25 screenshots include the [mode picker at 320 pixels](../artifacts/screenshots/ask-mode-menu-320.png), [Auto general answer](../artifacts/screenshots/chat-auto-general-answer.png), and [Knowledge abstention](../artifacts/screenshots/chat-knowledge-abstention.png). A live Gemini smoke on the updated standalone build verified Auto in an empty Library, General using conversation history with a source selected, Knowledge with a real persisted citation, and Knowledge abstention on an empty selection. The Auto and General smoke turns spent zero embedding units. The full live evaluation corpus remains unrun.

## Initial workspace, November 24, 2026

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

The first live Gemini smoke reached both configured model IDs and confirmed Cognelle reports the provider's HTTP 402 billing error. The follow-up smoke successfully indexed the synthetic Harbor field notes with 768-dimensional `gemini-embedding-001` vectors. `gemini-3.1-flash-lite` streamed the expected twelve-minute acknowledgement deadline, and Cognelle persisted the completed answer and its source citation. The full live evaluation corpus remains unrun. A remote VPS rollout, publicly trusted TLS, assistive-technology sessions, and physical mobile keyboard behavior were outside the local verification.
