import {
  bigint, boolean, foreignKey, integer, jsonb, pgTable, primaryKey,
  text, timestamp, unique, uuid, vector,
} from "drizzle-orm/pg-core";
import type { UIMessage } from "ai";
import { intelligenceModes, type ModelIdentity, type TurnSelection } from "../../lib/contracts";
import type { FileSourceType } from "../../lib/source-types";
import type { ExtractedPage } from "../chunking";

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
  mime: text("mime", {
    enum: ["application/pdf", "text/plain", "text/markdown", "text/csv", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  }).notNull(),
  sourceType: text("source_type", { enum: ["pdf", "text", "markdown", "docx", "csv", "note", "pasted_text"] }).notNull().default("text"),
  extractedText: text("extracted_text"),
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
}, (table) => [unique().on(table.workspaceId, table.sha256, table.sourceType), unique().on(table.workspaceId, table.id)]);

export const temporaryAttachments = pgTable("temporary_attachments", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  ownerId: uuid("owner_id").notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  sourceType: text("source_type").$type<FileSourceType>().notNull(),
  bytes: integer("bytes").notNull(),
  sections: jsonb("sections").$type<ExtractedPage[]>().notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  expiresAt: time("expires_at").notNull(),
}, (table) => [
  foreignKey({
    columns: [table.workspaceId, table.ownerId],
    foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
  }).onDelete("cascade"),
]);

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
  embedding: vector("embedding", { dimensions: 768 }),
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
  collectionIds: uuid("collection_ids").array().notNull().default([]),
  chatModel: text("chat_model"),
  archivedAt: time("archived_at"),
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
  knowledgeSelection: jsonb("knowledge_selection").$type<TurnSelection>(),
  generationModel: jsonb("generation_model").$type<ModelIdentity>(),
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

export const conversationSummaries = pgTable("conversation_summaries", {
  conversationId: uuid("conversation_id").primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  throughSequence: bigint("through_sequence", { mode: "bigint" }).notNull(),
  summary: text("summary").notNull(),
}, (table) => [
  foreignKey({
    columns: [table.workspaceId, table.conversationId],
    foreignColumns: [conversations.workspaceId, conversations.id],
  }).onDelete("cascade"),
]);
