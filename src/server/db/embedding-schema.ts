import { sql } from "drizzle-orm";
import { check, customType, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { documentChunks, workspaceMembers, workspaces } from "./schema";

const time = (column: string) => timestamp(column, { withTimezone: true, mode: "date" });
const variableVector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as number[],
});

export const embeddingProfiles = pgTable("embedding_profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull(),
  connectionId: uuid("connection_id"),
  modelId: uuid("model_id"),
  provider: text("provider").notNull(),
  externalModelId: text("external_model_id").notNull(),
  dimensions: integer("dimensions").notNull(),
  modelVersion: text("model_version").notNull(),
  distanceMetric: text("distance_metric").notNull().default("cosine"),
  createdAt: time("created_at").notNull().defaultNow(),
}, (table) => [
  unique().on(table.workspaceId, table.id),
  unique().on(table.workspaceId, table.id, table.dimensions),
  foreignKey({
    columns: [table.workspaceId, table.ownerId],
    foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
  }).onDelete("cascade"),
  check("embedding_profile_dimensions", sql`${table.dimensions} BETWEEN 1 AND 2000`),
  check("embedding_profile_distance", sql`${table.distanceMetric} = 'cosine'`),
  check("embedding_profile_model_link", sql`(${table.connectionId} IS NULL) = (${table.modelId} IS NULL)`),
]);

export const workspaceEmbeddingState = pgTable("workspace_embedding_state", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  activeProfileId: uuid("active_profile_id").notNull(),
}, (table) => [
  foreignKey({
    columns: [table.workspaceId, table.activeProfileId],
    foreignColumns: [embeddingProfiles.workspaceId, embeddingProfiles.id],
  }).onDelete("cascade"),
]);

export const documentChunkEmbeddings = pgTable("document_chunk_embeddings", {
  workspaceId: uuid("workspace_id").notNull(),
  profileId: uuid("profile_id").notNull(),
  chunkId: uuid("chunk_id").notNull(),
  dimensions: integer("dimensions").notNull(),
  embedding: variableVector("embedding").notNull(),
}, (table) => [
  primaryKey({ columns: [table.workspaceId, table.profileId, table.chunkId] }),
  foreignKey({
    columns: [table.workspaceId, table.profileId, table.dimensions],
    foreignColumns: [embeddingProfiles.workspaceId, embeddingProfiles.id, embeddingProfiles.dimensions],
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.workspaceId, table.chunkId],
    foreignColumns: [documentChunks.workspaceId, documentChunks.id],
  }).onDelete("cascade"),
  check("document_chunk_embedding_dimensions", sql`vector_dims(${table.embedding}) = ${table.dimensions}`),
  index("document_chunk_embeddings_chunk_idx").on(table.workspaceId, table.chunkId),
]);

export const embeddingMigrations = pgTable("embedding_migrations", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  profileId: uuid("profile_id").notNull(),
  jobId: uuid("job_id").notNull().unique(),
  status: text("status", { enum: ["queued", "running", "failed", "complete"] }).notNull().default("queued"),
  embeddedChunks: integer("embedded_chunks").notNull().default(0),
  totalChunks: integer("total_chunks").notNull().default(0),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  foreignKey({
    columns: [table.workspaceId, table.profileId],
    foreignColumns: [embeddingProfiles.workspaceId, embeddingProfiles.id],
  }).onDelete("cascade"),
  unique().on(table.workspaceId, table.profileId),
  uniqueIndex("embedding_migration_inflight_idx").on(table.workspaceId).where(sql`${table.status} IN ('queued', 'running')`),
  index("embedding_migrations_recent_idx").on(table.workspaceId, table.createdAt.desc(), table.id),
  check("embedding_migration_progress", sql`${table.embeddedChunks} >= 0 AND ${table.totalChunks} >= ${table.embeddedChunks}`),
]);
