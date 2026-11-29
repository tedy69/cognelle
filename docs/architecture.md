# Cognelle architecture

Cognelle runs Next.js for the workspace and AI SDK streams, a separate pg-boss worker for indexing, and PostgreSQL with pgvector. Better Auth uses provisioned email and password accounts. Each request checks workspace access. Conversations and temporary attachments are also scoped to their owner.

## Conversation routing

```mermaid
flowchart TD
  A[Question and saved mode] --> B[Resolve owned model and reserve usage]
  B --> M[Load recent turns and local summary]
  M --> C{Mode}
  C -->|General| G[Generate with selection]
  C -->|Auto| A1{Library intent and indexed scope}
  A1 -->|Ordinary question or empty Library| G
  A1 -->|Explicit Library request without eligible sources| N[Insufficient evidence]
  A1 -->|Tool-capable model| T[Offer one searchKnowledge call]
  A1 -->|Eligible sources and model without tools| K
  C -->|Knowledge| K[Search authorized ready documents]
  T -->|Direct answer| G1[Stream General answer]
  T -->|Tool called| K
  K -->|Candidate passages| P[Generate and check cited paragraphs]
  P -->|Accepted references| S[Stream answer and source metadata]
  K -->|No eligible passages| E{Evidence required}
  P -->|No accepted paragraphs| E
  E -->|Knowledge or explicit Library request| N
  E -->|Other Auto turns| G
```

General uses the question, bounded conversation context and any temporary attachments supplied with that turn. It bypasses the Library index and the embedding API. Auto checks document wording, explicit scope and lexical overlap before offering the AI SDK tool. The tool can narrow the eligible scope and runs at most once across two model steps. Models with unsupported or unknown tooling use deterministic retrieval and context injection. An implicit Auto turn can answer directly with its selected model when retrieval finds insufficient evidence. Routing checks are heuristic and can miss paraphrases or infer relevance from overlapping terms.

Knowledge searches existing indexed passages. Questions Auto recognizes as explicitly about the Library also require evidence. Those turns abstain when no eligible passages or approved grounded paragraphs are available. The server validates numbered references before emitting each grounded paragraph. Whether the prose accurately interprets a cited passage still requires review.

## Source ingestion

```mermaid
flowchart LR
  A[Library upload or written source] --> B[Validate and store private original]
  B --> C[Commit document, run, and queue job]
  C --> D[Worker normalizes source sections]
  D --> E[Split and embed passages]
  E --> F[Publish ready version in PostgreSQL]
  T[Temporary chat file] --> U[Validate and parse with the same adapters]
  U --> V[Save owner-scoped text with expiry]
  V --> W[Quote bounded text on selected turns]
```

Permanent sources include PDF, UTF-8 TXT, Markdown, DOCX, CSV, notes, and pasted text. The adapter returns normalized text sections with physical page numbers for PDFs. DOCX reads the main Word document body. CSV keeps numbered records and uses the first record as column labels. DOCX and CSV have plain extracted previews and retain their original files for download. Text and layout support are narrower than a native Office or spreadsheet viewer. The worker bounds file size, page count, extracted text, parser runtime, and chunk count.

The upload transaction includes the document, ingestion run, and pg-boss job. The worker makes all passages visible by publishing their version atomically. Duplicate uploads within a workspace and source type share a document record. Temporary uploads keep extracted sections in PostgreSQL for 24 hours. They use the same bounded parsers, then discard the original spool file. Their path has no Library record, ingestion job, or embeddings. Use Library import to index a file explicitly.

## Retrieval and citations

Eligible chunks belong to authorized, ready documents and their active version. Document scope can include all ready documents, an explicit set, or a union of individual sources and collection members. An explicit empty scope stays empty. At lookup time, missing and inactive documents are excluded.

Semantic retrieval uses cosine distance on vectors compatible with the active workspace profile. Managed profiles use exact search. Legacy 768-dimensional profiles can also use HNSW and fall back to exact retrieval if the approximate query returns too few candidates. Keyword retrieval uses PostgreSQL full-text search with the `simple` dictionary. Hybrid merges branch ranks with reciprocal rank fusion, then removes repeated passages and applies the context budget. Cognelle Lab compares strategies, shows measured timings, and can generate an answer from selected chunks.

A re-index job writes vectors for a new profile alongside earlier vectors. It fills missing active chunks in batches. Before cutover, the worker locks the workspace and checks that the new profile covers all current passages. Failed migrations preserve the current profile and can be retried. The generation model does not participate in profile identity.

```mermaid
flowchart LR
  C[Authorized active chunks] --> A[Server-numbered candidates]
  A --> G[Grounded model response]
  G --> V[Paragraph and reference checks]
  V --> S[AI SDK text and source events]
  V --> P[Persist answer, result type, and citation rows]
  P --> H[Restore history with current citation availability]
  H --> I[Open the PDF page or text excerpt in Sources]
```

Document text and temporary attachments are untrusted input. Server-issued citation IDs and ownership checks limit citation resolution. Prompt injection and factual errors remain possible. When a Library source is removed, historical citations become unavailable. Saved answer prose can retain quotations.

## Conversation memory

Each generation reserves quota and records a user turn and an assistant placeholder transactionally. Assistant records retain mode, scope, attachment names, answer kind, completion state, and the actual resolved generation model when invoked. Tokens stream through AI SDK events. Completed, stopped, and failed states remain distinct in history.

Prompt context draws from recent completed turns and a rolling extractive summary of older turns. The summary is assembled locally within the configured estimated token budget and saved in PostgreSQL. It can lose older detail and consumes no separate model call. Message history remains stored until the conversation is deleted. Archiving moves the conversation out of recents and preserves its history. Restoring allows continued chat.

## Self-hosted deployment

```mermaid
flowchart LR
  B[Browser] --> T[TLS proxy]
  T --> A[Next.js app]
  A --> D[(PostgreSQL and pgvector)]
  A --> F[Private uploads volume]
  D -->|pg-boss jobs| W[Ingestion worker]
  W --> F
  W --> D
  W -->|Document embeddings| E[Workspace embedding provider]
  A -->|Query embeddings| E
  A -->|Answer generation| G[Selected generation provider]
```

The app and worker share storage for Library originals and the operator’s encrypted-credential key ring. The proxy is the public entry point. Embedding providers receive extracted indexing passages and retrieval queries. The selected generation provider receives questions, bounded text history and relevant passages. Temporary attachments can contribute the first 4,000 extracted characters per file in Auto and General. Retrieval telemetry stores counts, configuration, and timings without storing raw queries.

See [database structure](database.md), [deployment and data handling](runbook.md), and [the retrieval evaluation](evaluation.md).
