import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/*
 * Convenções (docs/ARQUITETURA.md §4):
 * - Toda tabela de negócio tem `workspace_id` e política RLS por membro do workspace.
 * - Exclusão lógica via `deleted_at` onde o histórico importa.
 * - JSON apenas para estruturas validadas por contratos Zod (fatos, briefing, payloads).
 */

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/* ---------------- Identidade e tenancy ---------------- */

/** Em produção espelha `auth.users` do Supabase (mesmo id). */
export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "admin", "editor", "viewer"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index("workspace_members_user_idx").on(t.userId)],
);

export const channels = pgTable(
  "channels",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    youtubeChannelId: text("youtube_channel_id"),
    createdAt: createdAt(),
  },
  (t) => [index("channels_ws_idx").on(t.workspaceId)],
);

/* ---------------- Arquivos ---------------- */

export const files = pgTable(
  "files",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
    name: text("name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    storageKey: text("storage_key").notNull(),
    sha256: text("sha256").notNull(),
    /** Texto extraído (arquivos de texto) para dar contexto à IA. */
    textExcerpt: text("text_excerpt"),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("files_ws_idx").on(t.workspaceId)],
);

/* ---------------- Idea Studio ---------------- */

export const ideas = pgTable(
  "ideas",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    title: text("title").notNull(),
    status: text("status", { enum: ["interviewing", "briefing_review", "confirmed", "sent_to_sigma"] })
      .notNull()
      .default("interviewing"),
    facts: jsonb("facts").notNull(),
    duplicatedFrom: uuid("duplicated_from"),
    /** Último projeto criado a partir desta ideia. */
    projectId: uuid("project_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("ideas_ws_updated_idx").on(t.workspaceId, t.updatedAt)],
);

export const ideaMessages = pgTable(
  "idea_messages",
  {
    id: id(),
    /** Ordem estável dentro da conversa. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    ideaId: uuid("idea_id").notNull().references(() => ideas.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    kind: text("kind", { enum: ["chat", "briefing", "event"] }).notNull().default("chat"),
    content: text("content").notNull(),
    attachmentIds: uuid("attachment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    briefingVersion: integer("briefing_version"),
    /** Modelo, uso de tokens, etc. */
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("idea_messages_idea_seq_idx").on(t.ideaId, t.seq)],
);

export const ideaBriefings = pgTable(
  "idea_briefings",
  {
    id: id(),
    ideaId: uuid("idea_id").notNull().references(() => ideas.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status", { enum: ["draft", "confirmed", "superseded"] }).notNull().default("draft"),
    source: text("source", { enum: ["ai", "ai_revision", "user_edit"] }).notNull(),
    data: jsonb("data").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("idea_briefings_idea_version_uq").on(t.ideaId, t.version)],
);

/* ---------------- Projetos e contexto do Sigma ---------------- */

export const projects = pgTable(
  "projects",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    status: text("status", { enum: ["awaiting_sigma", "planning", "in_progress", "done", "cancelled"] })
      .notNull()
      .default("awaiting_sigma"),
    sourceIdeaId: uuid("source_idea_id").references(() => ideas.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("projects_ws_idx").on(t.workspaceId)],
);

/** Pacotes de contexto entregues a agentes (ex.: handoff para o Sigma). Imutáveis. */
export const projectContexts = pgTable(
  "project_contexts",
  {
    id: id(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    payload: jsonb("payload").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("project_contexts_project_idx").on(t.projectId)],
);

/* ---------------- Plataforma ---------------- */

/** Outbox de eventos de domínio (gravado na mesma transação da mudança). */
export const domainEvents = pgTable(
  "domain_events",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: createdAt(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [index("domain_events_unpublished_idx").on(t.publishedAt, t.createdAt)],
);

/** Consumo de IA por workspace (base para créditos). */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    purpose: text("purpose").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    refType: text("ref_type"),
    refId: uuid("ref_id"),
    createdAt: createdAt(),
  },
  (t) => [index("usage_events_ws_idx").on(t.workspaceId, t.createdAt)],
);
