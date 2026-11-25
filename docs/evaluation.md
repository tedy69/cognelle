# Cognelle retrieval evaluation

The checked-in corpus contains 10 short synthetic English and Indonesian documents and 26 manually labeled questions. It covers exact identifiers, paraphrases, questions requiring two documents, questions with insufficient evidence, and quoted instructions embedded inside source documents. Labels name relevant documents and give an answer criterion for each question.

## Run the deterministic benchmark

Use a migrated, disposable PostgreSQL database with pgvector named `cognelle_eval`. Keep the live benchmark in a separate database so the immutable embedding profiles remain independent.

```sh
pnpm db:migrate
TEST_DATABASE_URL="$DATABASE_URL" pnpm eval
```

The runner uses Cognelle's import, indexing and SQL retrieval code and removes its workspace after the run. It uses deterministic hash-of-words embeddings and an extractive test generator. Both run locally. The semantic branch defaults to exact cosine distance over pgvector, the keyword branch uses PostgreSQL's simple full-text dictionary, and the hybrid branch combines their ranks using reciprocal rank fusion. Recall and reciprocal rank cover the 22 answerable questions. Latency covers all 26 questions after one warm-up per strategy. Grounding scores use the default hybrid chat retrieval depth and the test adapter's similarity floor. Citation precision measures expected document matches among unique cited documents per query. Abstention accuracy uses phrase matching and requires no cited passage. Model output needs human review against the answer criteria.

## Baseline

Measured on November 24, 2026, with local Docker PostgreSQL 17 and the deterministic provider.

| Strategy | Recall@5 | Recall@10 | MRR@10 | p50 retrieval | p95 retrieval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Semantic, exact cosine | 100.0% | 100.0% | 0.920 | 1.87 ms | 3.70 ms |
| Keyword | 36.4% | 36.4% | 0.364 | 0.77 ms | 2.04 ms |
| Hybrid, reciprocal rank fusion | 100.0% | 100.0% | 0.920 | 2.00 ms | 3.13 ms |

The deterministic generator cited 26 documents, of which 19 matched the labels (73.1% citation precision). It produced a citation on every question, so it abstained on none of the four unsupported questions. Its overall abstention classification accuracy was 22 of 26 (84.6%). The exact and hybrid paths produced the same ranking scores on this corpus. The dataset is small, each document fits in one chunk, and most labels are identifiable by a shared subject name. These results characterize the fixture setup.

## Context-aware workspace rerun

The November 25 rerun on local PostgreSQL 18.6 and pgvector 0.8.2 preserved the baseline rankings and fixture grounding scores. With `RAG_VECTOR_SEARCH=hnsw`, p50 and p95 were 0.93 and 1.34 ms for semantic, 0.24 and 0.38 ms for keyword, and 0.97 and 1.77 ms for hybrid. The configured branch limit was 20 and the corpus had 10 passages, so the semantic and hybrid strategies used the exact fallback. These timings measure the configured path on the small fixture. HNSW performance on larger scoped libraries remains open.

## PostgreSQL query plans

With a separately generated set of 1,800 passages across two workspaces and 900 passages in scope, the exact cosine query took 3.25 ms of database execution time. PostgreSQL filtered the chunks by workspace and profile, hash-joined the active document versions, and used a 33 kB top-N heapsort. The keyword query took 0.73 ms. PostgreSQL chose a sequential scan for this sample despite the available GIN index. These are individual local database timings and exclude embedding or provider calls.

```sh
TEST_DATABASE_URL="$DATABASE_URL" pnpm exec tsx tests/evaluation/explain.ts
```

## Optional live Gemini smoke test

Migrate a separate disposable database named `cognelle_live`, set the supported Gemini model IDs and a key for an eligible Google account, and explicitly enable the smoke test.

```sh
pnpm db:migrate
COGNELLE_LIVE_SMOKE=true TEST_DATABASE_URL="$DATABASE_URL" pnpm test:live
```

Only the synthetic corpus and queries are used. The default smoke set contains three queries and reports actual generation duration for each answer that called Gemini. Set `COGNELLE_LIVE_FULL=true` to run the full set. Check current model availability, quota and data handling before running. The [verification report](verification.md) records the separate live app smoke. The full live corpus remains unrun.
