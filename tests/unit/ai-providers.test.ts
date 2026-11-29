import { createServer } from "node:http";
import { once } from "node:events";
import { APICallError, generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { providerTypes } from "@/lib/ai-providers";
import { discoverProviderModels } from "@/server/ai/providers/catalog";
import { decryptCredential, encryptCredential, getCredentialKeyRing, rewrapCredential } from "@/server/ai/providers/credentials";
import { normalizeProviderError } from "@/server/ai/providers/errors";
import { createLanguageModel, providerDefinitions, type ProviderConfig } from "@/server/ai/providers/registry";
import { parseProviderEndpoint, providerFetch, resolveProviderAddresses } from "@/server/ai/providers/transport";

const context = { userId: "owner-one", connectionId: "connection-one", provider: "openai" } as const;
const keyOne = "01".repeat(32);
const keyTwo = "ab".repeat(32);

afterEach(() => vi.unstubAllEnvs());

describe("BYOK credential protection", () => {
  it("authenticates the owner and connection and uses fresh nonces", () => {
    const ring = getCredentialKeyRing({ AI_CREDENTIAL_ENCRYPTION_KEY: keyOne });
    const plaintext = "fixture-only-secret";
    const first = encryptCredential(plaintext, context, ring);
    const second = encryptCredential(plaintext, context, ring);
    expect(first.encryptionNonce).not.toEqual(second.encryptionNonce);
    expect(first.encryptedApiKey.includes(Buffer.from(plaintext))).toBe(false);
    expect(decryptCredential(first, context, ring)).toBe(plaintext);
    expect(() => decryptCredential(first, { ...context, userId: "owner-two" }, ring)).toThrow(/unlock/);
    expect(() => decryptCredential({ ...first, authenticationTag: Buffer.alloc(16) }, context, ring)).toThrow(/unlock/);
  });

  it("re-encrypts historical versions and fails closed without the master key", () => {
    const previous = getCredentialKeyRing({ AI_CREDENTIAL_ENCRYPTION_KEY: keyOne });
    const active = getCredentialKeyRing({
      AI_CREDENTIAL_ENCRYPTION_KEY: keyTwo, AI_CREDENTIAL_ENCRYPTION_KEY_VERSION: "2",
      AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ 1: keyOne }),
    });
    const original = encryptCredential("fixture-only-secret", context, previous);
    const { key, replacement } = rewrapCredential(original, context, active);
    expect(replacement?.encryptionKeyVersion).toBe(2);
    expect(replacement?.encryptedApiKey).not.toEqual(original.encryptedApiKey);
    if (!replacement) throw new Error("Expected credential to be re-encrypted");
    expect(decryptCredential(replacement, context, active)).toBe(key);
    expect(() => decryptCredential(replacement, context, previous)).toThrow(/encryption/);
    expect(() => getCredentialKeyRing({})).toThrow(/encryption/);
  });
});

describe("provider registry and discovery", () => {
  it("instantiates all provider SDKs without issuing upstream requests", () => {
    const upstream = vi.fn<typeof fetch>();
    for (const provider of providerTypes) {
      const custom = provider === "ollama" || provider === "openai-compatible";
      const model = createLanguageModel({
        provider, apiKey: custom ? undefined : "fixture-only-api-key",
        baseUrl: custom ? "https://models.example.test/v1" : null, timeoutMs: 5000,
      }, "fixture-model", undefined, upstream);
      expect(model).toMatchObject({ modelId: "fixture-model", specificationVersion: "v4" });
    }
    expect(providerDefinitions).toHaveLength(10);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("normalizes Gemini modes, capability metadata and pagination", async () => {
    const config = { provider: "google", apiKey: "fixture-api-key", baseUrl: null, timeoutMs: 5000 } as const;
    const mocked: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      expect(request.headers.get("x-goog-api-key")).toBe(config.apiKey);
      expect(request.url).not.toContain(config.apiKey);
      const next = new URL(request.url).searchParams.get("pageToken");
      return Response.json(next ? { models: [
        { name: "models/gemini-embedding-fixture", displayName: "Embedding Fixture", supportedGenerationMethods: ["embedContent"] },
      ] } : { nextPageToken: "page-two", models: [
        { name: "models/gemini-3-flash-fixture", displayName: "Gemini Fixture", inputTokenLimit: 10000, supportedGenerationMethods: ["generateContent"] },
        { name: "models/imagen-fixture", supportedGenerationMethods: ["predict"] },
      ] });
    };
    const result = await discoverProviderModels(config, { testFetch: mocked });
    expect(result).toMatchObject({ complete: true, models: [
      { externalModelId: "gemini-3-flash-fixture", modelType: "chat", capabilities: { toolCalling: true, contextWindow: 10000 } },
      { externalModelId: "gemini-embedding-fixture", modelType: "embedding", capabilities: { embeddings: true } },
    ] });
  });

  it("validates OpenRouter credentials separately from its public catalogs", async () => {
    const config = { provider: "openrouter", apiKey: "fixture-router-key", baseUrl: null, timeoutMs: 5000 } as const;
    const mocked = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const request = new Request(input);
      expect(new URL(request.url).pathname).toBe("/api/v1/key");
      return Response.json({ error: { message: config.apiKey } }, { status: 401 });
    });
    await expect(discoverProviderModels(config, { testFetch: mocked })).rejects.toMatchObject({ code: "PROVIDER_CREDENTIAL_INVALID" });
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it("normalizes provider status without returning upstream secrets", () => {
    const error = new APICallError({
      message: "fixture secret", url: "https://example.test/?key=fixture", statusCode: 429,
      requestBodyValues: { key: "fixture" }, responseBody: '{"error":{"code":"insufficient_quota","message":"fixture secret"}}',
    });
    const safe = normalizeProviderError(error, "openai");
    expect(safe).toMatchObject({ code: "PROVIDER_RATE_LIMIT", status: 429 });
    expect(safe.message).not.toContain("fixture");
    expect(safe.message).toMatch(/rate limit/iu);
  });
});

describe("custom provider transport", () => {
  it("rejects disallowed URL schemes, credentials, and private DNS destinations", async () => {
    for (const url of ["file:///fixture", "http://models.example.test", "https://user:pass@models.example.test", "https://127.0.0.1"]) {
      expect(() => parseProviderEndpoint(url)).toThrow();
    }
    await expect(resolveProviderAddresses("https://models.example.test", new AbortController().signal, async () => [
      { address: "8.8.8.8", family: 4 }, { address: "10.1.2.3", family: 4 },
    ])).rejects.toMatchObject({ code: "PROVIDER_ENDPOINT_INVALID" });
    vi.stubEnv("AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS", "http://127.0.0.1:11434");
    expect(parseProviderEndpoint("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434/v1");
    expect(() => parseProviderEndpoint("http://127.0.0.1:11435")).toThrow();
  });

  it("stops reading provider responses above the byte limit", async () => {
    const base = "https://models.example.test/v1";
    const mockFetch: typeof fetch = async () => new Response(new Uint8Array(9 * 1024 * 1024));
    const response = await providerFetch(base, 5000, true, mockFetch)(`${base}/models`);
    await expect(response.arrayBuffer()).rejects.toMatchObject({ code: "PROVIDER_RESPONSE_LIMIT" });
  });

  it("uses an approved local provider for Ollama discovery and SDK generation", async () => {
    const server = createServer((request, response) => {
      if (request.url === "/api/tags") {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ models: [{ name: "fixture-chat:latest" }, { name: "fixture-embed:latest" }] }));
      } else if (request.url === "/v1/chat/completions" && request.method === "POST") {
        request.resume();
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({
          id: "fixture-completion", object: "chat.completion", model: "fixture-chat:latest", created: 1,
          choices: [{ index: 0, message: { role: "assistant", content: "Local fixture OK" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 6, completion_tokens: 3, total_tokens: 9 },
        }));
      } else {
        response.statusCode = 302;
        response.setHeader("Location", "https://example.test/");
        response.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP fixture server");
    const baseUrl = `http://localhost:${address.port}`;
    vi.stubEnv("AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS", baseUrl);
    const config: ProviderConfig = { provider: "ollama", baseUrl, timeoutMs: 5000 };
    try {
      const result = await discoverProviderModels(config);
      expect(result.models.map(({ modelType }) => modelType)).toEqual(["chat", "embedding"]);
      const answer = await generateText({
        model: createLanguageModel(config, "fixture-chat:latest"), prompt: "Fixture prompt", maxRetries: 0, maxOutputTokens: 16,
      });
      expect(answer.text).toBe("Local fixture OK");
      await expect(providerFetch(baseUrl, 5000, true)(`${baseUrl}/redirect`)).rejects.toMatchObject({ code: "PROVIDER_ENDPOINT_INVALID" });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
