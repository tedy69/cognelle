# AI providers and models

Cognelle stores connections per account. Each connection holds a provider type, name, optional custom endpoint, and encrypted credentials. An account can keep multiple connections to the same provider. The server resolves an authorized connection separately for each request into an AI SDK client.

In an empty chat without an available model, choose **Connect an AI provider**. Cognelle checks the key by requesting the provider’s model list. Choose a default chat model to return to the composer with a sample question ready. The connection step sends no chat prompt. If your provider does not expose model discovery, use **AI Providers** and **Models** in Settings to configure it manually.

## Connect a provider

Open **Settings → AI Providers → Add Provider**. Name the connection, supply the provider key or approved local endpoint, and test or refresh the connection. In **Models**, use discovered identifiers or register a model manually when the provider supplies no useful catalog. Favorites and enabled states are personal. The model picker in Ask changes the generation model independently of Auto, General, and Knowledge.

| Provider | Connection and catalog |
| --- | --- |
| Google Gemini | Google AI Studio API key. Catalog comes from the Gemini models API and its declared generation and embedding methods |
| OpenAI | OpenAI Platform API key. Model catalog can contain IDs with different endpoints and capabilities |
| Anthropic | Anthropic Console API key. Capability details can be incomplete |
| Groq | Groq Console API key. Cognelle lists supported text models and filters known nonchat models |
| OpenRouter | OpenRouter API key. Routing and model pricing follow the user’s OpenRouter account |
| DeepSeek | DeepSeek Platform API key. Availability follows the account and endpoint |
| Mistral | Mistral AI Studio API key. Models can support generation or embeddings |
| xAI | xAI Console API key. Use account-authorized identifiers |
| Ollama | Administrator-approved local address or public HTTPS endpoint. Uses native tag discovery and Ollama’s OpenAI-compatible generation and embedding API |
| OpenAI-compatible | HTTPS base URL, or an exact administrator-approved private origin. Supply an API key if the server requires it. Support for discovery varies |

Provider discovery and catalog metadata vary. Cognelle exposes unknown capability states and accepts manual capability settings. Only a model marked as supporting tools receives the Auto search tool. Auto can also retrieve and inject authorized evidence server-side. Knowledge can use a streaming text model regardless of tool support. Current attachments use bounded extracted text from supported formats.

## Installation defaults

An administrator can expose an installation-wide chat model to authenticated accounts using `DEFAULT_AI_PROVIDER`, `DEFAULT_AI_MODEL`, `DEFAULT_AI_API_KEY`, and optionally `DEFAULT_AI_BASE_URL`. Leave the values empty for BYOK with a clean environment. An existing `GOOGLE_GENERATIVE_AI_API_KEY` continues the legacy Gemini setup unless installation generation is explicitly disabled. Set `DEFAULT_AI_PROVIDER=disabled` to prevent installation generation. A personal model default takes precedence. A conversation pinned to a removed or disabled model requires a new choice.

The composer can use the account default or pin an explicitly selected model. Changing that selection preserves chat history and workspace indexing. Old answers retain model identifiers even after a connection is deleted. Only text from earlier turns and the bounded summary are passed to the next provider.

## Embeddings

Embedding selection belongs to the workspace. The owner can choose one of their embedding-capable registered models in **Knowledge & Embeddings**. Members with workspace access can query the resulting index using the workspace owner’s configured embedding connection. General chat can run with a generation provider alone.

Changing the embedding model creates a profile and queues a background migration. The worker re-embeds indexed passages in batches and activates the new profile once every eligible current passage has a compatible vector. Retrieval continues with the previous profile while its credentials are available. A failed migration keeps the old profile active and can be retried from Settings. An installation-wide embedder is configured separately with `DEFAULT_EMBEDDING_*`.

## Usage and privacy

Provider invoices, rate limits, and free tiers follow the provider account. Cognelle records generation requests and adds provider-reported tokens when available. Usage shows unknown price when Cognelle has no reliable billing data. A local token budget governs subsequent requests using reported totals and can differ from actual billing. Cognelle has no automatic cross-provider fallback. A single Auto answer can include a tool step and a subsequent generation step on the same model.

The generation provider receives the current question, bounded textual history, and any source or temporary attachment excerpts included for that turn. The embedding provider receives extracted passages and search queries as needed. Review both providers’ data policies before indexing or discussing sensitive material. [AI SDK model management](https://ai-sdk.dev/docs/ai-sdk-core/provider-management) · [Direct integrations](https://ai-sdk.dev/providers/ai-sdk-providers) · [Compatible integrations](https://ai-sdk.dev/providers/openai-compatible-providers)
