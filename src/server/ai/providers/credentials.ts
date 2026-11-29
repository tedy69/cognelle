import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ProviderType } from "@/lib/ai-providers";
import { AppError } from "../../errors";

export type CredentialContext = { userId: string; connectionId: string; provider: ProviderType };
export type EncryptedCredential = { encryptedApiKey: Buffer; encryptionNonce: Buffer; authenticationTag: Buffer; encryptionKeyVersion: number; credentialLastFour: string };
type KeyRing = { currentVersion: number; keys: Map<number, Buffer> };

function keyUnavailable() {
  return new AppError("CREDENTIAL_STORAGE_UNAVAILABLE", "The server’s credential encryption key is missing or invalid. Contact your Cognelle administrator.", 503);
}

function parseKey(value: unknown) {
  if (typeof value !== "string") throw keyUnavailable();
  const trimmed = value.trim();
  if (/^[0-9a-f]{64}$/iu.test(trimmed)) return Buffer.from(trimmed, "hex");
  const bytes = Buffer.from(trimmed, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== trimmed) throw keyUnavailable();
  return bytes;
}

function parseVersion(value: string) {
  if (!/^[1-9]\d{0,8}$/u.test(value)) throw keyUnavailable();
  return Number(value);
}

export function getCredentialKeyRing(env: Readonly<Record<string, string | undefined>> = process.env): KeyRing {
  const currentVersion = parseVersion(env.AI_CREDENTIAL_ENCRYPTION_KEY_VERSION || "1");
  const active = parseKey(env.AI_CREDENTIAL_ENCRYPTION_KEY);
  let previous: unknown;
  try {
    previous = JSON.parse(env.AI_CREDENTIAL_ENCRYPTION_PREVIOUS_KEYS || "{}");
  } catch {
    throw keyUnavailable();
  }
  if (!previous || typeof previous !== "object" || Array.isArray(previous)) throw keyUnavailable();
  const keys = new Map<number, Buffer>();
  for (const [version, key] of Object.entries(previous)) {
    const number = parseVersion(version);
    if (number === currentVersion) throw keyUnavailable();
    keys.set(number, parseKey(key));
  }
  keys.set(currentVersion, active);
  return { currentVersion, keys };
}

export function credentialStorageConfigured() {
  try {
    getCredentialKeyRing();
    return true;
  } catch {
    return false;
  }
}

function authenticationData(context: CredentialContext, version: number) {
  return Buffer.from(JSON.stringify(["cognelle-provider-credential", version, context.userId, context.connectionId, context.provider]));
}

export function encryptCredential(key: string, context: CredentialContext, ring = getCredentialKeyRing()): EncryptedCredential {
  const nonce = randomBytes(12);
  const version = ring.currentVersion;
  const master = ring.keys.get(version);
  if (!master) throw keyUnavailable();
  const cipher = createCipheriv("aes-256-gcm", master, nonce);
  cipher.setAAD(authenticationData(context, version));
  return {
    encryptedApiKey: Buffer.concat([cipher.update(key, "utf8"), cipher.final()]),
    encryptionNonce: nonce,
    authenticationTag: cipher.getAuthTag(),
    encryptionKeyVersion: version,
    credentialLastFour: key.length > 4 ? key.slice(-4) : "",
  };
}

export function decryptCredential(record: EncryptedCredential, context: CredentialContext, ring = getCredentialKeyRing()) {
  const master = ring.keys.get(record.encryptionKeyVersion);
  if (!master) throw keyUnavailable();
  try {
    const decipher = createDecipheriv("aes-256-gcm", master, record.encryptionNonce);
    decipher.setAAD(authenticationData(context, record.encryptionKeyVersion));
    decipher.setAuthTag(record.authenticationTag);
    return Buffer.concat([decipher.update(record.encryptedApiKey), decipher.final()]).toString("utf8");
  } catch {
    throw new AppError("CREDENTIAL_DECRYPTION_FAILED", "Cognelle could not unlock this credential. Check the server key or enter the provider key again.", 503);
  }
}

export function rewrapCredential(record: EncryptedCredential, context: CredentialContext, ring = getCredentialKeyRing()) {
  const key = decryptCredential(record, context, ring);
  const replacement = ring.currentVersion === record.encryptionKeyVersion ? null : encryptCredential(key, context, ring);
  return { key, replacement };
}
