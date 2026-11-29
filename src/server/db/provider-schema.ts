import { customType, boolean, foreignKey, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { providerTypes, type ModelCapabilities } from "../../lib/ai-providers";
import { users } from "./schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const aiProviderConnections = pgTable("ai_provider_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider_type", { enum: providerTypes }).notNull(),
  displayName: text("display_name").notNull(),
  baseUrl: text("base_url"),
  encryptedApiKey: bytea("encrypted_api_key"),
  encryptionNonce: bytea("encryption_nonce"),
  authenticationTag: bytea("authentication_tag"),
  encryptionKeyVersion: integer("encryption_key_version"),
  credentialLastFour: text("credential_last_four"),
  enabled: boolean("enabled").default(true).notNull(),
  status: text("status", { enum: ["unverified", "connected", "invalid", "unreachable", "disconnected"] }).default("unverified").notNull(),
  timeoutMs: integer("timeout_ms").default(30000).notNull(),
  lastValidatedAt: time("last_validated_at"),
  lastDiscoveredAt: time("last_discovered_at"),
  lastError: text("last_error"),
  createdAt: time("created_at").defaultNow().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull(),
}, (table) => [unique().on(table.userId, table.id)]);

export const aiModels = pgTable("ai_models", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull(),
  connectionId: uuid("provider_connection_id").notNull(),
  externalModelId: text("external_model_id").notNull(),
  displayName: text("display_name").notNull(),
  displayNameOverride: text("display_name_override"),
  modelType: text("model_type", { enum: ["chat", "embedding"] }).notNull(),
  capabilities: jsonb("capabilities").$type<Partial<ModelCapabilities>>().notNull().default({}),
  capabilityOverrides: jsonb("capability_overrides").$type<Partial<ModelCapabilities>>().notNull().default({}),
  embeddingDimensions: integer("embedding_dimensions"),
  enabled: boolean("enabled").notNull().default(true),
  favorite: boolean("favorite").notNull().default(false),
  available: boolean("available").notNull().default(true),
  source: text("source", { enum: ["discovered", "manual"] }).notNull(),
  discoveredAt: time("discovered_at"),
  createdAt: time("created_at").defaultNow().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull(),
}, (table) => [
  unique().on(table.userId, table.id),
  unique().on(table.connectionId, table.externalModelId, table.modelType),
  foreignKey({
    columns: [table.userId, table.connectionId],
    foreignColumns: [aiProviderConnections.userId, aiProviderConnections.id],
  }).onDelete("cascade"),
]);

export const userAiPreferences = pgTable("user_ai_preferences", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  defaultChatModelId: uuid("default_chat_model_id"),
  useInstallationDefault: boolean("use_installation_default").notNull().default(true),
  defaultIntelligenceMode: text("default_intelligence_mode", { enum: ["auto", "general", "knowledge"] }).notNull().default("auto"),
  maxOutputTokens: integer("max_output_tokens"),
  dailyTokenBudget: integer("daily_token_budget"),
  updatedAt: time("updated_at").notNull().defaultNow(),
});
