import {
  bigint, boolean, foreignKey, integer, jsonb, pgTable, primaryKey,
  text, timestamp, unique, uuid, vector,
} from "drizzle-orm/pg-core";
import type { UIMessage } from "ai";
import { intelligenceModes } from "../../lib/contracts";

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const users = pgTable("user", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  createdAt: time("createdAt").notNull().defaultNow(),
  updatedAt: time("updatedAt").notNull().defaultNow(),
});

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id").notNull().references(() => users.id).unique(),
  createdAt: time("created_at").notNull().defaultNow(),
});

export const workspaceMembers = pgTable("workspace_members", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "member"] }).notNull(),
}, (table) => [primaryKey({ columns: [table.workspaceId, table.userId] })]);

export const documents = pgTable("documents", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mime: text("mime", { enum: ["application/pdf", "text/plain", "text/markdown"] }).notNull(),
  bytes: integer("bytes").notNull(),
  sha256: text("sha256").notNull(),
  storageKey: uuid("storage_key").notNull().unique(),
  status: text("status", { enum: ["queued", "processing", "ready", "failed"] }).notNull(),
  pages: integer("pages"),
  activeVersion: integer("active_version"),
  parserVersion: integer("parser_version").notNull().default(1),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [unique().on(table.workspaceId, table.sha256), unique().on(table.workspaceId, table.id)]);

export const ingestionRuns = pgTable("ingestion_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  documentId: uuid("document_id").notNull(),
  version: integer("version").notNull(),
  stage: text("stage", { enum: ["queued", "extracting", "splitting", "embedding", "ready", "failed"] }).notNull(),
  progress: integer("progress"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  unique().on(table.documentId, table.version),
  foreignKey({
    columns: [table.workspaceId, table.documentId],
    foreignColumns: [documents.workspaceId, documents.id],
  }).onDelete("cascade"),
]);

export const documentChunks = pgTable("document_chunks", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  documentId: uuid("document_id").notNull(),
  version: integer("version").notNull(),
  ordinal: integer("ordinal").notNull(),
  page: integer("page"),
  startOffset: integer("start_offset").notNull(),
  endOffset: integer("end_offset").notNull(),
  text: text("text").notNull(),
  tokenEstimate: integer("token_estimate").notNull(),
  embedding: vector("embedding", { dimensions: 768 }).notNull(),
  profile: text("profile").notNull(),
}, (table) => [
  unique().on(table.documentId, table.version, table.ordinal),
  foreignKey({
    columns: [table.workspaceId, table.documentId],
    foreignColumns: [documents.workspaceId, documents.id],
  }).onDelete("cascade"),
]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  ownerId: uuid("owner_id").notNull(),
  title: text("title").notNull(),
  mode: text("mode", { enum: intelligenceModes }).notNull().default("auto"),
  documentIds: uuid("document_ids").array(),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (table) => [
  unique().on(table.workspaceId, table.id),
  foreignKey({
    columns: [table.workspaceId, table.ownerId],
    foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
  }).onDelete("cascade"),
]);

export const messages = pgTable("messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  workspaceId: uuid("workspace_id").notNull(),
  sequence: bigint("sequence", { mode: "number" }).notNull(),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  requestId: uuid("request_id").notNull(),
  status: text("status", { enum: ["generating", "complete", "stopped", "failed"] }).notNull(),
  parts: jsonb("parts").$type<UIMessage["parts"]>().notNull(),
  mode: text("intelligence_mode", { enum: intelligenceModes }),
  answerKind: text("answer_kind", { enum: ["general", "grounded", "abstained"] }),
  usage: jsonb("usage"),
  createdAt: time("created_at").notNull().defaultNow(),
}, (table) => [
  unique().on(table.conversationId, table.sequence),
  unique().on(table.conversationId, table.requestId, table.role),
  unique().on(table.workspaceId, table.id),
  foreignKey({
    columns: [table.workspaceId, table.conversationId],
    foreignColumns: [conversations.workspaceId, conversations.id],
  }).onDelete("cascade"),
]);
