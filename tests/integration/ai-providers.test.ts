import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prepareTestEnvironment } from "../fixtures/database";

const databaseUrl = process.env.TEST_DATABASE_URL;
const firstUser = randomUUID();
const secondUser = randomUUID();

describe.skipIf(!databaseUrl)("Cognelle BYOK PostgreSQL integration", () => {
  let pool: Pool;
  let cleanUploadRoot: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    cleanUploadRoot = await prepareTestEnvironment(databaseUrl!, "test");
    vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY", "10".repeat(32));
    vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY_VERSION", "1");
    vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS", "{}");
    const { getPool } = await import("@/server/db");
    pool = getPool();
    await pool.query(`
      INSERT INTO "user"(id,name,email) VALUES($1,'First provider tester',$2),($3,'Second provider tester',$4)
    `, [firstUser, `${firstUser}@example.invalid`, secondUser, `${secondUser}@example.invalid`]);
  });

  afterAll(async () => {
    try {
      if (pool) await pool.query('DELETE FROM "user" WHERE id=ANY($1::uuid[])', [[firstUser, secondUser]]);
    } finally {
      await pool?.end();
      await cleanUploadRoot?.();
      vi.unstubAllEnvs();
    }
  });

  it("isolates same-provider credentials and omits secrets from catalog and mutations", async () => {
    const { createConnection, getConnectionRecord, getIntelligenceSettings } = await import("@/server/ai/providers/repository");
    const firstSecret = "first-integration-fixture-8421";
    const secondSecret = "second-integration-fixture-1973";
    const first = await createConnection(firstUser, "openai", { displayName: "First remote", apiKey: firstSecret });
    const second = await createConnection(secondUser, "openai", { displayName: "Second remote", apiKey: secondSecret });
    expect(first.credentialMask).toBe("••••••••8421");
    expect(second.credentialMask).toBe("••••••••1973");
    const { rows: [saved] } = await pool.query<{ encrypted_api_key: Buffer; encryption_nonce: Buffer; authentication_tag: Buffer }>(
      "SELECT encrypted_api_key,encryption_nonce,authentication_tag FROM ai_provider_connections WHERE id=$1", [first.id],
    );
    expect(saved.encrypted_api_key.includes(Buffer.from(firstSecret))).toBe(false);
    expect(saved.encryption_nonce).toHaveLength(12);
    expect(saved.authentication_tag).toHaveLength(16);
    await expect(getConnectionRecord(secondUser, first.id)).rejects.toMatchObject({ status: 404 });
    const catalog = await getIntelligenceSettings(firstUser);
    const publicPayload = JSON.stringify(catalog);
    expect(catalog.connections.map(({ id }) => id)).toContain(first.id);
    expect(catalog.connections.map(({ id }) => id)).not.toContain(second.id);
    for (const secret of [firstSecret, secondSecret, "encryptedApiKey", "encryptionNonce", "authenticationTag"]) {
      expect(publicPayload).not.toContain(secret);
    }
  });

  it("refreshes a provider’s authenticated model catalog and preserves manual models", async () => {
    const { createConnection, registerModel, listModels } = await import("@/server/ai/providers/repository");
    const { checkProvider } = await import("@/server/ai/providers/requests");
    const apiKey = "discovery-integration-fixture-1961";
    const connection = await createConnection(firstUser, "openai", { displayName: "Discovery provider", apiKey });
    await registerModel(firstUser, connection.id, { externalModelId: "manual-fixture", modelType: "chat" });
    const signal = new AbortController().signal;
    const result = await checkProvider(firstUser, connection.id, { discover: true, signal, testFetch: async (input) => {
      const request = new Request(input);
      expect(request.headers.get("authorization")).toBe(`Bearer ${apiKey}`);
      return Response.json({ data: [{ id: "gpt-4o-fixture" }, { id: "text-embedding-3-fixture" }] });
    } });
    expect(result.connection.status).toBe("connected");
    expect(result.connection.lastDiscoveredAt).toBeTruthy();
    expect(result.models.map(({ externalModelId }) => externalModelId).sort())
      .toEqual(["gpt-4o-fixture", "manual-fixture", "text-embedding-3-fixture"]);
    expect(await listModels(secondUser, connection.id)).toEqual([]);
  });

  it("keeps an unavailable personal default from switching providers and supports explicit reset", async () => {
    const { createConnection, registerModel, deleteConnection, getPreferences, updatePreferences } = await import("@/server/ai/providers/repository");
    const { resolveUserChatModel } = await import("@/server/ai/providers/resolver");
    const connection = await createConnection(firstUser, "openai", { displayName: "Default provider", apiKey: "secret-fixture-2917" });
    const model = await registerModel(firstUser, connection.id, {
      externalModelId: "gpt-4o-fixture", modelType: "chat", capabilities: { maxOutputTokens: 150 },
    });
    const prefs = await updatePreferences(firstUser, { defaultChatModelId: model.id, maxOutputTokens: 100, dailyTokenBudget: 2000 });
    expect(prefs).toMatchObject({ useInstallationDefault: false, defaultChatModelId: model.id, dailyTokenBudget: 2000 });
    const resolved = await resolveUserChatModel(firstUser);
    expect(resolved?.identity).toMatchObject({ modelId: model.id, connectionId: connection.id, provider: "openai" });
    expect(resolved?.maxOutputTokens).toBe(100);
    await expect(resolveUserChatModel(secondUser, model.id)).rejects.toMatchObject({ status: 404 });
    await deleteConnection(firstUser, connection.id);
    expect(await getPreferences(firstUser)).toMatchObject({ defaultChatModelId: null, useInstallationDefault: false });
    await expect(resolveUserChatModel(firstUser)).rejects.toMatchObject({ code: "PROVIDER_DEFAULT_REMOVED" });
    expect(await updatePreferences(firstUser, { defaultChatModelId: null })).toMatchObject({ useInstallationDefault: true });
  });

  it("rotates a provider API key and rewraps older encryption versions", async () => {
    const { createConnection, getConnectionRecord, updateConnection, connectionConfig } = await import("@/server/ai/providers/repository");
    const connection = await createConnection(firstUser, "anthropic", { displayName: "Rotating provider", apiKey: "old-fixture-2097" });
    const first = await getConnectionRecord(firstUser, connection.id);
    await updateConnection(firstUser, connection.id, { apiKey: "new-fixture-6724" });
    const second = await getConnectionRecord(firstUser, connection.id);
    expect(first.encryptionNonce).not.toEqual(second.encryptionNonce);
    try {
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY", "a7".repeat(32));
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY_VERSION", "2");
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS", JSON.stringify({ 1: "10".repeat(32) }));
      expect((await connectionConfig(second)).apiKey).toBe("new-fixture-6724");
      const rewrapped = await getConnectionRecord(firstUser, connection.id);
      expect(rewrapped.encryptionKeyVersion).toBe(2);
      expect(rewrapped.encryptionNonce).not.toEqual(second.encryptionNonce);
    } finally {
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY", "10".repeat(32));
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_KEY_VERSION", "1");
      vi.stubEnv("AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS", "{}");
    }
    await updateConnection(firstUser, connection.id, { apiKey: null });
    expect(await getConnectionRecord(firstUser, connection.id)).toMatchObject({
      encryptedApiKey: null, status: "disconnected", enabled: false,
    });
  });
});
