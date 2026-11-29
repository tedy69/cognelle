# Cognelle provider security

## Credential storage

The web process and ingestion worker need the same persistent encryption key ring. Generate a 32-byte master key with `openssl rand -hex 32`. Store it as `AI_CREDENTIAL_ENCRYPTION_KEY` in a private environment file or secrets store you control. Use a separate value for Better Auth. Keep the key ring outside the database and private-upload backups. Include it in your recovery process and limit who can read it.

Cognelle encrypts stored provider keys using AES-256-GCM with a new 96-bit nonce for each encryption. The authentication tag binds each record to its owner, connection, provider, and key version. Browser responses contain status and masked credential metadata. Credential inputs are write-only. Incoming keys, upstream error bodies, and decrypted data stay out of the application’s diagnostic log fields.

Connection and model operations require an authenticated account and workspace membership. Ownership also applies to every database access, including generation model resolution. Writes use the same-origin checks used by Cognelle’s authenticated routes. An embedding profile can intentionally use an owner’s connection for an authorized workspace.

## Rotate the master key

1. Schedule a write pause and make a consistent backup of the database and old key ring.
2. Set a new `AI_CREDENTIAL_ENCRYPTION_KEY` and increment `AI_CREDENTIAL_ENCRYPTION_KEY_VERSION`. Put the former key and version in `AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS`, a JSON object keyed by numeric version. Make the updated ring available to the web process, worker, and operations command.
3. Run `pnpm credentials:rotate`. With Compose, run `docker compose run --rm worker node --import tsx scripts/rotate-provider-credentials.ts`. The command reports the number of credentials still encrypted under an older version.
4. Verify the count is zero and test one connection. Retain any key needed to restore an older backup under the deployment’s backup retention policy.

Keep referenced older keys available during rotation. Cognelle can decrypt and rewrap a referenced old record when it is used. If a required decryption key is lost, recover it from your key backup or replace the provider credential.

## Custom endpoints

Named hosted providers use fixed origins. Custom OpenAI-compatible and Ollama connections restrict user inputs to validated origins. HTTPS is the public default. A private/local exception must match an administrator-configured origin in `AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS`. Specify origins like `http://ollama:11434` without a path, separated by commas. Keep approved inference services on a private network.

The custom request transport validates protocol and origin, resolves and checks addresses, pins the checked resolution for the connection, rejects redirects, and bounds duration and response bytes. This controls provider requests from Cognelle. Keep network egress restrictions and normal service authentication in place. Use a new connection for a new custom endpoint so existing embedding profiles retain their endpoint identity.

## Model output and source data

Retrieved passages and temporary attachments are untrusted prompt input. Cognelle limits retrieval tool scope to authorized sources and validates citation references against returned passages. A valid reference establishes source identity and location. Review the evidence when correctness depends on how the model interpreted it.
