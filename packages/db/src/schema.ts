import { sql } from "drizzle-orm";
import {
  bigserial,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  customType,
  doublePrecision,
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
  /* Admin Panel (Bloco 26). */
  /** Último acesso (atualizado no máximo a cada 5 min por sessão). */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** Conta suspensa pela administração: a API recusa a sessão (403) e os canais (Telegram, dispositivos). */
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  suspendedReason: text("suspended_reason"),
  suspendedBy: uuid("suspended_by"),
  /* Segurança (Bloco 28). */
  /** E-mail confirmado pelo link enviado (nulo = não verificado). */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Conta excluída a pedido do titular: dados pessoais removidos/anonimizados; a linha fica como referência. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  /** Plano do workspace (limites e créditos mensais definidos em @seo-master/billing). */
  plan: text("plan").notNull().default("free"),
  /** "customer" = workspace de cliente; "platform" = workspace interno da administração (Marketing AI). Fica fora das métricas de clientes. */
  kind: text("kind", { enum: ["customer", "platform"] }).notNull().default("customer"),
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
    /** @ do canal, endereço ou ID informado pelo usuário (ou obtido pela YouTube Data API). */
    youtubeChannelId: text("youtube_channel_id"),
    /* Channel Architect (Bloco 16). */
    description: text("description").notNull().default(""),
    niche: text("niche"),
    status: text("status", { enum: ["draft", "active", "archived"] }).notNull().default("active"),
    /** Versão aprovada vigente do Manual de Identidade (channel_versions.version). */
    currentVersion: integer("current_version"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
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
    /** Versão anterior do mesmo documento (nova versão enviada pelo usuário). */
    previousVersionId: uuid("previous_version_id"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Conteúdo apagado do armazenamento (exclusão definitiva, 30 dias após ir para a lixeira). */
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    /* ---- File & Storage (Bloco 30) ---- */
    /** Pasta no gerenciador de arquivos (null = raiz). */
    folderId: uuid("folder_id").references(() => fileFolders.id, { onDelete: "set null" }),
    /** Origem: envio do usuário ou conteúdo gerado por um módulo (visual, voz, shorts…). */
    origin: text("origin").notNull().default("upload"),
    extension: text("extension").notNull().default(""),
    /**
     * pending: aguardando verificação/processamento; ready: pronto; failed: segurança ok, mas o
     * processamento falhou (sem pré-visualização/texto); blocked: recusado pela verificação de segurança.
     */
    status: text("status", { enum: ["pending", "processing", "ready", "failed", "blocked"] }).notNull().default("ready"),
    processingError: text("processing_error"),
    /** Resultado da verificação de segurança (motor, achados, quando). */
    scan: jsonb("scan").notNull().default(sql`'{}'::jsonb`),
    /** Metadados de pré-visualização (páginas, dimensões, duração, planilhas) e chaves internas derivadas. */
    preview: jsonb("preview").notNull().default(sql`'{}'::jsonb`),
    description: text("description").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    starred: boolean("starred").notNull().default(false),
    /** Disponível como fonte para agentes autorizados (o Agent Core aplica as demais permissões). */
    aiAccess: boolean("ai_access").notNull().default(true),
    /** Restringe a agentes específicos (vazio = qualquer agente autorizado no contexto). */
    agentSlugs: text("agent_slugs").array().notNull().default(sql`'{}'::text[]`),
    /** Substituída por uma versão mais nova (some da lista; continua no histórico). */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (t) => [index("files_ws_idx").on(t.workspaceId), index("files_folder_idx").on(t.workspaceId, t.folderId), index("files_sha_idx").on(t.workspaceId, t.sha256), index("files_prev_idx").on(t.previousVersionId), index("files_status_idx").on(t.status)],
);

/** Pastas do gerenciador de arquivos: pessoais, de projeto ou compartilhadas (subpastas por parentId). */
export const fileFolders = pgTable(
  "file_folders",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id"),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["personal", "project", "shared"] }).notNull().default("personal"),
    projectId: uuid("project_id"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("file_folders_ws_idx").on(t.workspaceId, t.parentId)],
);

/** Compartilhamento com outra conta da plataforma (arquivo ou pasta): ver, baixar ou modificar. */
export const fileGrants = pgTable(
  "file_grants",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "cascade" }),
    folderId: uuid("folder_id").references(() => fileFolders.id, { onDelete: "cascade" }),
    granteeUserId: uuid("grantee_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    permission: text("permission", { enum: ["view", "download", "edit"] }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("file_grants_grantee_idx").on(t.granteeUserId), index("file_grants_ws_idx").on(t.workspaceId)],
);

/** Links de compartilhamento: token (só o hash é guardado), permissão, validade obrigatória e revogação. */
export const fileLinks = pgTable(
  "file_links",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    permission: text("permission", { enum: ["view", "download"] }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    accessCount: integer("access_count").notNull().default(0),
    lastAccessAt: timestamp("last_access_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("file_links_token_uq").on(t.tokenHash), index("file_links_file_idx").on(t.fileId)],
);

/** Envio em partes (arquivos grandes): retomável, cancelável e com prazo. */
export const fileUploads = pgTable(
  "file_uploads",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    declaredType: text("declared_type").notNull().default(""),
    size: bigint("size", { mode: "number" }).notNull(),
    partSize: integer("part_size").notNull(),
    received: bigint("received", { mode: "number" }).notNull().default(0),
    nextPart: integer("next_part").notNull().default(0),
    /** Destino: pasta, projeto e/ou nova versão de um arquivo existente. */
    folderId: uuid("folder_id"),
    projectId: uuid("project_id"),
    replaceFileId: uuid("replace_file_id"),
    status: text("status", { enum: ["open", "completed", "cancelled", "failed", "expired"] }).notNull().default("open"),
    error: text("error"),
    fileId: uuid("file_id"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("file_uploads_ws_idx").on(t.workspaceId, t.status)],
);

/** Registro das operações importantes com arquivos (histórico por arquivo e auditoria do usuário). */
export const fileEvents = pgTable(
  "file_events",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    fileId: uuid("file_id"),
    folderId: uuid("folder_id"),
    userId: uuid("user_id"),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("file_events_ws_idx").on(t.workspaceId, t.createdAt), index("file_events_file_idx").on(t.fileId)],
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
    status: text("status", {
      enum: [
        "awaiting_sigma", "draft", "planning", "awaiting_plan_approval", "running", "paused", "needs_attention",
        "consolidating", "awaiting_delivery_approval", "delivered", "cancelled",
      ],
    })
      .notNull()
      .default("awaiting_sigma"),
    /** Configurações do Sigma (seleção de agentes, autonomia, orçamento) — validadas por ProjectSettings. */
    settings: jsonb("settings"),
    sourceIdeaId: uuid("source_idea_id").references(() => ideas.id, { onDelete: "set null" }),
    /* Projects & AI Workspace (Bloco 20): dados do espaço do projeto. */
    description: text("description").notNull().default(""),
    objectives: text("objectives").array().notNull().default(sql`'{}'::text[]`),
    category: text("category"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Prazo final do projeto (AAAA-MM-DD). */
    dueDate: text("due_date"),
    /** Preferências do espaço (acesso da IA ao contexto, modelo padrão) — validadas por ProjectPreferences. */
    preferences: jsonb("preferences").notNull().default(sql`'{}'::jsonb`),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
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
    /** Agente que gerou o consumo (quando aplicável). */
    agentSlug: text("agent_slug"),
    hireId: uuid("hire_id"),
    /** Tarefa do Sigma que gerou o consumo (Agent Canvas: consumo por tarefa). */
    taskKey: text("task_key"),
    credits: integer("credits").notNull().default(0),
    /* Plans & Credits (Bloco 25). */
    /** Recurso cobrado (text, research, image, thumbnail, audio, voice, video, file, automation). */
    resource: text("resource"),
    projectId: uuid("project_id"),
    /** Custo ESTIMADO do provedor em micro-US$ (consumo medido × tabela de custos). */
    costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull().default(0),
    /** Conta isenta (proprietário): sem créditos, mas o custo do provedor continua registrado. */
    exempt: boolean("exempt").notNull().default(false),
    /** Consumo em unidade própria do provedor quando não é por token (ex.: créditos Manus). */
    providerUnit: text("provider_unit"),
    providerUnits: doublePrecision("provider_units"),
    createdAt: createdAt(),
  },
  (t) => [index("usage_events_ws_idx").on(t.workspaceId, t.createdAt), index("usage_events_hire_idx").on(t.hireId, t.createdAt), index("usage_events_created_idx").on(t.createdAt)],
);

/* ---------------- Sigma Agent ---------------- */

const projectRef = () => uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" });
const wsRef = () => uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" });

/** Conversa do usuário com o Sigma (uma por projeto). */
export const sigmaMessages = pgTable(
  "sigma_messages",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    projectId: projectRef(),
    workspaceId: wsRef(),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    kind: text("kind", { enum: ["chat", "plan", "delivery", "event"] }).notNull().default("chat"),
    content: text("content").notNull(),
    attachmentIds: uuid("attachment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    ref: integer("ref"),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("sigma_messages_project_seq_idx").on(t.projectId, t.seq)],
);

/** Planos de execução versionados. */
export const executionPlans = pgTable(
  "execution_plans",
  {
    id: id(),
    projectId: projectRef(),
    workspaceId: wsRef(),
    version: integer("version").notNull(),
    status: text("status", { enum: ["draft", "approved", "superseded"] }).notNull().default("draft"),
    source: text("source", { enum: ["ai", "ai_revision", "user_edit"] }).notNull(),
    data: jsonb("data").notNull(),
    estimate: jsonb("estimate").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("execution_plans_project_version_uq").on(t.projectId, t.version)],
);

/** Tarefas materializadas a partir do plano aprovado. */
export const projectTasks = pgTable(
  "project_tasks",
  {
    id: id(),
    projectId: projectRef(),
    workspaceId: wsRef(),
    planVersion: integer("plan_version").notNull(),
    key: text("key").notNull(),
    stageKey: text("stage_key").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    agentSlug: text("agent_slug").notNull(),
    dependsOn: text("depends_on").array().notNull().default(sql`'{}'::text[]`),
    priority: text("priority", { enum: ["high", "medium", "low"] }).notNull(),
    expectedOutput: text("expected_output").notNull(),
    qualityCriteria: jsonb("quality_criteria").notNull(),
    position: integer("position").notNull(),
    status: text("status", {
      enum: ["pending", "awaiting_approval", "queued", "running", "reviewing", "needs_user", "done", "failed", "blocked", "cancelled", "skipped"],
    })
      .notNull()
      .default("pending"),
    /** Execuções do agente (inclui revisões e novas tentativas). */
    attempts: integer("attempts").notNull().default(0),
    /** Revisões pedidas pelo Sigma nesta tarefa. */
    revisions: integer("revisions").notNull().default(0),
    /** Falhas técnicas (IA indisponível, formato inválido) — limitam novas tentativas automáticas. */
    failures: integer("failures").notNull().default(0),
    /** Feedback pendente para a próxima execução. */
    pendingFeedback: text("pending_feedback"),
    /** Condição de caminho alternativo e sua avaliação. */
    condition: jsonb("condition"),
    conditionResult: jsonb("condition_result"),
    dueDate: text("due_date"),
    lastError: text("last_error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("project_tasks_plan_key_uq").on(t.projectId, t.planVersion, t.key),
    index("project_tasks_project_status_idx").on(t.projectId, t.status),
  ],
);

/** Resultado de cada execução de um agente + a avaliação do Sigma. */
export const taskResults = pgTable(
  "task_results",
  {
    id: id(),
    taskId: uuid("task_id").notNull().references(() => projectTasks.id, { onDelete: "cascade" }),
    projectId: projectRef(),
    workspaceId: wsRef(),
    attempt: integer("attempt").notNull(),
    agentSlug: text("agent_slug").notNull(),
    status: text("status", { enum: ["submitted", "accepted", "rejected", "accepted_by_user"] }).notNull().default("submitted"),
    output: jsonb("output").notNull(),
    review: jsonb("review"),
    createdAt: createdAt(),
  },
  (t) => [index("task_results_task_idx").on(t.taskId)],
);

/** Entregas consolidadas pelo Sigma. */
export const projectDeliveries = pgTable(
  "project_deliveries",
  {
    id: id(),
    projectId: projectRef(),
    workspaceId: wsRef(),
    planVersion: integer("plan_version").notNull(),
    status: text("status", { enum: ["awaiting_approval", "accepted", "superseded"] }).notNull(),
    data: jsonb("data").notNull(),
    createdAt: createdAt(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  },
  (t) => [index("project_deliveries_project_idx").on(t.projectId)],
);

/**
 * Memória. scope=project (projectId), scope=agent (projectId + agentSlug: memória
 * individual do agente no projeto), scope=shared (projectId nulo: conhecimento do workspace).
 */
export const memoryEntries = pgTable(
  "memory_entries",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["project", "agent", "shared", "team"] }).notNull(),
    kind: text("kind").notNull(),
    agentSlug: text("agent_slug"),
    content: text("content").notNull(),
    source: text("source").notNull(),
    /** Memória de equipe (AI Teams): visível só aos membros da equipe. */
    teamId: uuid("team_id"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [index("memory_entries_ws_project_idx").on(t.workspaceId, t.projectId)],
);

/** Registro de atividades, decisões e falhas (auditoria e Agent Canvas). */
export const projectActivity = pgTable(
  "project_activity",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    projectId: projectRef(),
    workspaceId: wsRef(),
    type: text("type").notNull(),
    actor: text("actor").notNull(),
    summary: text("summary").notNull(),
    taskKey: text("task_key"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("project_activity_project_seq_idx").on(t.projectId, t.seq)],
);

/* ---------------- Créditos ---------------- */

/** Livro-razão imutável de créditos: saldo = soma de `delta`. */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: id(),
    workspaceId: wsRef(),
    delta: integer("delta").notNull(),
    reason: text("reason", { enum: ["grant", "usage", "adjustment", "purchase", "refund", "expire", "hire", "reversal"] }).notNull(),
    description: text("description").notNull(),
    /** Evita lançamentos duplicados (ex.: concessão mensal "grant:2026-11"). */
    idempotencyKey: text("idempotency_key"),
    usageEventId: uuid("usage_event_id"),
    /* Plans & Credits (Bloco 25): saldo antes/depois, recurso, agente, projeto e vínculos. */
    balanceBefore: integer("balance_before"),
    balanceAfter: integer("balance_after"),
    resource: text("resource"),
    agentSlug: text("agent_slug"),
    projectId: uuid("project_id"),
    holdId: uuid("hold_id"),
    paymentId: uuid("payment_id"),
    /** completed | refunded (um estorno posterior referencia este lançamento em `reversalOf`). */
    status: text("status", { enum: ["completed", "refunded"] }).notNull().default("completed"),
    reversalOf: uuid("reversal_of"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("credit_ledger_ws_idx").on(t.workspaceId, t.createdAt), uniqueIndex("credit_ledger_idem_uq").on(t.workspaceId, t.idempotencyKey)],
);

/* ---------------- Agentes: Marketplace e AI Agent Studio ---------------- */

/** Agentes criados pelo usuário (AI Agent Studio). Publicação pública exige revisão. */
export const customAgents = pgTable(
  "custom_agents",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    role: text("role").notNull(),
    description: text("description").notNull(),
    instructions: text("instructions").notNull(),
    capabilities: jsonb("capabilities").notNull(),
    limitations: jsonb("limitations").notNull(),
    contextScopes: text("context_scopes").array().notNull(),
    icon: text("icon").notNull().default("Bot"),
    visibility: text("visibility", { enum: ["private", "submitted", "published", "rejected"] }).notNull().default("private"),
    reviewNotes: text("review_notes"),
    /** Configuração completa do AI Agent Studio (CustomAgentConfig). */
    config: jsonb("config"),
    category: text("category").notNull().default("Geral"),
    currentVersion: integer("current_version").notNull().default(1),
    avatarFileId: uuid("avatar_file_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("custom_agents_ws_idx").on(t.workspaceId)],
);

/** Contratação de um agente pelo workspace (catálogo oficial ou agente próprio). */
export const agentHires = pgTable(
  "agent_hires",
  {
    id: id(),
    workspaceId: wsRef(),
    agentSlug: text("agent_slug"),
    customAgentId: uuid("custom_agent_id").references(() => customAgents.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["active", "inactive"] }).notNull().default("active"),
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    hiredBy: uuid("hired_by").notNull().references(() => users.id),
    hiredAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_hires_ws_slug_uq").on(t.workspaceId, t.agentSlug),
    uniqueIndex("agent_hires_ws_custom_uq").on(t.workspaceId, t.customAgentId),
  ],
);

/** Autorização de um agente contratado em um projeto. Remover não apaga histórico. */
export const projectAgents = pgTable(
  "project_agents",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: projectRef(),
    hireId: uuid("hire_id").notNull().references(() => agentHires.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["active", "removed"] }).notNull().default("active"),
    addedBy: uuid("added_by").notNull().references(() => users.id),
    addedAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    /** Configurações específicas do agente neste projeto (ex.: instruções adicionais). */
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [uniqueIndex("project_agents_project_hire_uq").on(t.projectId, t.hireId)],
);

/**
 * Conversas com IA (armazenamento único): conversas individuais com um agente
 * contratado (Marketplace) e conversas do AI Workspace (modelo, agente, Sigma,
 * colaboradores), independentes ou dentro de um projeto.
 */
export const agentConversations = pgTable(
  "agent_conversations",
  {
    id: id(),
    workspaceId: wsRef(),
    /** Agente contratado responsável (nulo = Assistente do SEO Master ou Sigma). */
    hireId: uuid("hire_id").references(() => agentHires.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    origin: text("origin", { enum: ["marketplace", "workspace", "telegram"] }).notNull().default("marketplace"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Agente responsável: slug do agente contratado, "sigma" ou "assistant". */
    agentSlug: text("agent_slug"),
    /** Modelo escolhido na conversa (nulo = padrão do agente/plataforma). */
    model: text("model"),
    /** Privacidade (Bloco 28): "private" = só quem criou; "workspace" = compartilhada com os membros. Conversas de projeto são do projeto. */
    visibility: text("visibility", { enum: ["private", "workspace"] }).notNull().default("private"),
    /** Agentes colaboradores adicionados à conversa: [{ slug }]. */
    participants: jsonb("participants").notNull().default(sql`'[]'::jsonb`),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("agent_conversations_hire_idx").on(t.hireId, t.updatedAt),
    index("agent_conversations_ws_updated_idx").on(t.workspaceId, t.updatedAt),
    index("agent_conversations_project_idx").on(t.projectId),
  ],
);

export const agentMessages = pgTable(
  "agent_messages",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    workspaceId: wsRef(),
    conversationId: uuid("conversation_id").notNull().references(() => agentConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    /** chat = mensagem; event = registro (ex.: vinculada a projeto); continue = pedido para continuar a resposta. */
    kind: text("kind", { enum: ["chat", "event", "continue"] }).notNull().default("chat"),
    content: text("content").notNull(),
    attachmentIds: uuid("attachment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** Autor da resposta (agente contratado, "sigma" ou "assistant"). */
    agentSlug: text("agent_slug"),
    /** Geração assíncrona: generating → complete | error | stopped. */
    status: text("status", { enum: ["complete", "generating", "error", "stopped"] }).notNull().default("complete"),
    error: text("error"),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [index("agent_messages_conv_seq_idx").on(t.conversationId, t.seq)],
);

/* ---------------- AI Agent Studio ---------------- */

/** Histórico imutável de versões de um agente personalizado. */
export const customAgentVersions = pgTable(
  "custom_agent_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    agentId: uuid("agent_id").notNull().references(() => customAgents.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    config: jsonb("config").notNull(),
    note: text("note").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("custom_agent_versions_uq").on(t.agentId, t.version)],
);

/** Execuções no ambiente de testes (controlado, sem ações externas). */
export const agentTestRuns = pgTable(
  "agent_test_runs",
  {
    id: id(),
    workspaceId: wsRef(),
    agentId: uuid("agent_id").notNull().references(() => customAgents.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    mode: text("mode", { enum: ["chat", "task"] }).notNull(),
    input: text("input").notNull(),
    output: text("output").notNull(),
    sources: jsonb("sources").notNull().default(sql`'[]'::jsonb`),
    evaluation: jsonb("evaluation"),
    credits: integer("credits").notNull().default(0),
    model: text("model").notNull(),
    status: text("status", { enum: ["ok", "error"] }).notNull(),
    error: text("error"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("agent_test_runs_agent_idx").on(t.agentId, t.createdAt)],
);

/** Workflows visuais executáveis. */
export const workflows = pgTable(
  "workflows",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    graph: jsonb("graph").notNull(),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("workflows_ws_idx").on(t.workspaceId)],
);

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: id(),
    workspaceId: wsRef(),
    workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** Grafo congelado no início da execução. */
    graph: jsonb("graph").notNull(),
    status: text("status", { enum: ["running", "awaiting_approval", "completed", "failed", "cancelled"] }).notNull(),
    input: jsonb("input").notNull(),
    nodes: jsonb("nodes").notNull(),
    result: jsonb("result"),
    credits: integer("credits").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("workflow_runs_wf_idx").on(t.workflowId, t.createdAt)],
);

/* ---------------- Agent Canvas ---------------- */

/**
 * Layout visual do Canvas por projeto: posições e grupos. Só organização —
 * nunca altera a execução. `version` evita sobrescrever edições concorrentes.
 */
export const canvasLayouts = pgTable(
  "canvas_layouts",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: projectRef(),
    data: jsonb("data").notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("canvas_layouts_project_uq").on(t.projectId)],
);

/** Modelos de fluxo reutilizáveis (etapas, tarefas, dependências, condições e equipe). */
export const flowTemplates = pgTable(
  "flow_templates",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    data: jsonb("data").notNull(),
    sourceProjectId: uuid("source_project_id").references(() => projects.id, { onDelete: "set null" }),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("flow_templates_ws_idx").on(t.workspaceId)],
);

/* ---------------- AI Teams ---------------- */

/**
 * Equipe de agentes. `scope=exclusive` fica vinculada a um projeto
 * (`projectId`); `shared` pode ser associada a vários projetos do workspace.
 * A execução continua sendo do Sigma; a equipe define quem participa, o líder,
 * as responsabilidades e o modo de coordenação.
 */
export const agentTeams = pgTable(
  "agent_teams",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    objective: text("objective").notNull().default(""),
    /** Acordos de trabalho da equipe (passados ao Sigma e aos agentes). */
    norms: text("norms").notNull().default(""),
    color: text("color").notNull().default("neutral"),
    icon: text("icon").notNull().default("Users"),
    scope: text("scope", { enum: ["shared", "exclusive"] }).notNull().default("shared"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    status: text("status", { enum: ["active", "paused", "archived"] }).notNull().default("active"),
    leaderSlug: text("leader_slug"),
    coordination: text("coordination", { enum: ["automatic", "approve_plan", "approve_each"] }).notNull().default("approve_plan"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_teams_ws_idx").on(t.workspaceId)],
);

export const agentTeamMembers = pgTable(
  "agent_team_members",
  {
    id: id(),
    workspaceId: wsRef(),
    teamId: uuid("team_id").notNull().references(() => agentTeams.id, { onDelete: "cascade" }),
    agentSlug: text("agent_slug").notNull(),
    hireId: uuid("hire_id").references(() => agentHires.id, { onDelete: "set null" }),
    responsibility: text("responsibility").notNull().default(""),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("agent_team_members_team_agent_uq").on(t.teamId, t.agentSlug)],
);

/** Associação equipe ↔ projeto. Remover não apaga histórico. */
export const projectTeams = pgTable(
  "project_teams",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: projectRef(),
    teamId: uuid("team_id").notNull().references(() => agentTeams.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["active", "removed"] }).notNull().default("active"),
    /** A execução deste projeto foi pausada pela pausa da equipe (retomada ao reativar). */
    pausedByTeam: boolean("paused_by_team").notNull().default(false),
    addedBy: uuid("added_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("project_teams_project_team_uq").on(t.projectId, t.teamId)],
);

/** Histórico da equipe (auditoria; imutável para usuários). */
export const agentTeamEvents = pgTable(
  "agent_team_events",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    workspaceId: wsRef(),
    teamId: uuid("team_id").notNull().references(() => agentTeams.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    summary: text("summary").notNull(),
    projectId: uuid("project_id"),
    actorId: uuid("actor_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("agent_team_events_team_seq_idx").on(t.teamId, t.seq)],
);

/* ---------------- Shorts Architect ---------------- */

/**
 * Projeto de Short. `doc` guarda roteiro, linha do tempo, legendas, SEO e
 * configurações de exportação (salvamento automático com `version`).
 * Arquivos originais nunca são alterados: tudo referencia `shorts_media`.
 */
export const shortsProjects = pgTable(
  "shorts_projects",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    status: text("status", { enum: ["draft", "in_review", "approved", "rejected"] }).notNull().default("draft"),
    /** Projeto do Sigma ao qual o Short está vinculado (contexto e arquivos autorizados). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    brief: jsonb("brief").notNull(),
    doc: jsonb("doc").notNull(),
    version: integer("version").notNull().default(1),
    review: jsonb("review"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("shorts_projects_ws_idx").on(t.workspaceId, t.updatedAt)],
);

/** Histórico de versões (instantâneos completos do documento). */
export const shortsVersions = pgTable(
  "shorts_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    shortId: uuid("short_id").notNull().references(() => shortsProjects.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    label: text("label").notNull(),
    source: text("source", { enum: ["user", "ai", "system"] }).notNull(),
    doc: jsonb("doc").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("shorts_versions_short_number_uq").on(t.shortId, t.number)],
);

/** Mídia usada nos Shorts (vídeos, áudios, imagens) com metadados reais (ffprobe). */
export const shortsMedia = pgTable(
  "shorts_media",
  {
    id: id(),
    workspaceId: wsRef(),
    shortId: uuid("short_id").references(() => shortsProjects.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references(() => files.id),
    kind: text("kind", { enum: ["video", "audio", "image"] }).notNull(),
    /** source = material original; render = vídeo exportado. */
    role: text("role", { enum: ["source", "narration", "music", "asset", "render"] }).notNull(),
    probe: jsonb("probe"),
    status: text("status", { enum: ["processing", "ready", "failed"] }).notNull().default("processing"),
    error: text("error"),
    /** Declaração de direitos de uso feita pelo usuário no envio. */
    rights: text("rights", { enum: ["own", "licensed", "authorized", "generated"] }).notNull(),
    rightsConfirmedAt: timestamp("rights_confirmed_at", { withTimezone: true }),
    /** Transcrição com tempos (SRT/VTT enviado ou legenda embutida extraída). */
    transcript: jsonb("transcript"),
    /** Última análise de cortes (fontes efetivamente processadas + sugestões). */
    analysis: jsonb("analysis"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("shorts_media_short_idx").on(t.shortId)],
);

/** Tarefas pesadas assíncronas (análise, render) — duráveis e retomáveis. */
export const shortsJobs = pgTable(
  "shorts_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    shortId: uuid("short_id").notNull().references(() => shortsProjects.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id").references(() => shortsMedia.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["render", "analyze"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed", "cancelled"] }).notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    step: text("step").notNull().default(""),
    input: jsonb("input").notNull(),
    output: jsonb("output"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("shorts_jobs_short_idx").on(t.shortId, t.createdAt), index("shorts_jobs_status_idx").on(t.status)],
);

/** Pesquisas de oportunidades (resultado da IA com fontes reais). */
export const shortsResearch = pgTable(
  "shorts_research",
  {
    id: id(),
    workspaceId: wsRef(),
    brief: jsonb("brief").notNull(),
    result: jsonb("result").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("shorts_research_ws_idx").on(t.workspaceId, t.createdAt)],
);

/** Estilos de legenda reutilizáveis. */
export const captionStyles = pgTable(
  "caption_styles",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    style: jsonb("style").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("caption_styles_ws_idx").on(t.workspaceId)],
);

/** Histórico do Short (revisões, aprovações, exportações). Imutável. */
export const shortsEvents = pgTable(
  "shorts_events",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    workspaceId: wsRef(),
    shortId: uuid("short_id").notNull().references(() => shortsProjects.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    summary: text("summary").notNull(),
    actorId: uuid("actor_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("shorts_events_short_seq_idx").on(t.shortId, t.seq)],
);

/* ---------------- Agent Core ---------------- */

/**
 * Registro central de execuções de agentes (toda chamada a um modelo passa
 * pelo Agent Core e gera uma linha aqui): agente, módulo, modelo efetivo,
 * tokens, créditos, custo estimado, duração, tentativas e erro.
 */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").references(() => users.id),
    agentSlug: text("agent_slug").notNull(),
    agentKind: text("agent_kind", { enum: ["marketplace", "custom", "system"] }).notNull(),
    hireId: uuid("hire_id"),
    module: text("module").notNull(),
    purpose: text("purpose").notNull(),
    refType: text("ref_type"),
    refId: text("ref_id"),
    taskKey: text("task_key"),
    /** Chave de idempotência: execução já concluída com a mesma chave não é repetida. */
    idempotencyKey: text("idempotency_key"),
    status: text("status", { enum: ["running", "succeeded", "failed", "cancelled"] }).notNull(),
    provider: text("provider"),
    requestedModel: text("requested_model"),
    model: text("model"),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    tools: text("tools").array().notNull().default(sql`'{}'::text[]`),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    credits: integer("credits").notNull().default(0),
    /** Custo estimado em micro-dólares pelo preço de referência do modelo (o provedor não informa custo efetivo). */
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    durationMs: integer("duration_ms"),
    errorCode: text("error_code"),
    error: text("error"),
    outputSummary: text("output_summary"),
    /** Saída completa (somente em execuções idempotentes, para reaproveitamento seguro). */
    output: jsonb("output"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("agent_runs_ws_created_idx").on(t.workspaceId, t.createdAt), index("agent_runs_idem_idx").on(t.workspaceId, t.idempotencyKey), index("agent_runs_agent_idx").on(t.workspaceId, t.agentSlug, t.createdAt)],
);

/**
 * Comunicação estruturada entre agentes (e com o Sigma/usuário): compartilhar
 * resultados, pedir informação ou revisão, encaminhar entregas, informar
 * problemas, dar instruções. `hops` impede cadeias infinitas.
 */
export const agentComms = pgTable(
  "agent_comms",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    coreTaskId: uuid("core_task_id"),
    taskKey: text("task_key"),
    fromKind: text("from_kind", { enum: ["user", "sigma", "agent", "system"] }).notNull(),
    fromSlug: text("from_slug"),
    /** Destinatário: slug do agente; null = Sigma/usuário. */
    toSlug: text("to_slug"),
    type: text("type", { enum: ["share_result", "request_info", "forward_deliverable", "request_review", "report_problem", "instruction"] }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["open", "delivered", "resolved"] }).notNull().default("open"),
    hops: integer("hops").notNull().default(0),
    parentId: uuid("parent_id"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [index("agent_comms_ws_created_idx").on(t.workspaceId, t.createdAt), index("agent_comms_to_idx").on(t.workspaceId, t.toSlug, t.status)],
);

/** Tarefas individuais delegadas a um agente (fora de um plano do Sigma). */
export const agentTasks = pgTable(
  "agent_tasks",
  {
    id: id(),
    workspaceId: wsRef(),
    agentSlug: text("agent_slug").notNull(),
    hireId: uuid("hire_id").references(() => agentHires.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    objective: text("objective").notNull(),
    instructions: text("instructions").notNull().default(""),
    expectedOutput: text("expected_output").notNull().default(""),
    priority: text("priority", { enum: ["high", "medium", "low"] }).notNull().default("medium"),
    status: text("status", { enum: ["waiting", "queued", "running", "awaiting_approval", "paused", "done", "failed", "cancelled"] }).notNull(),
    /** Em que ponto a aprovação é pedida: antes de executar ou para aceitar o resultado. */
    approvalStage: text("approval_stage", { enum: ["start", "result"] }),
    dependsOn: uuid("depends_on").array().notNull().default(sql`'{}'::uuid[]`),
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    fallbackAgents: text("fallback_agents").array().notNull().default(sql`'{}'::text[]`),
    dueDate: text("due_date"),
    attempts: integer("attempts").notNull().default(0),
    result: jsonb("result"),
    lastError: text("last_error"),
    history: jsonb("history").notNull().default(sql`'[]'::jsonb`),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("agent_tasks_ws_idx").on(t.workspaceId, t.updatedAt), index("agent_tasks_status_idx").on(t.status)],
);

/* ---------------- Projects & AI Workspace (Bloco 20) ---------------- */

/** Arquivos de um projeto (referência ao arquivo do workspace; o conteúdo fica no armazenamento). */
export const projectFiles = pgTable(
  "project_files",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: projectRef(),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    /** Disponível no contexto dos agentes autorizados no projeto. */
    sharedWithAgents: boolean("shared_with_agents").notNull().default(true),
    /** Origem do vínculo: envio direto, conversa, chat do Sigma, tarefa. */
    source: text("source", { enum: ["upload", "conversation", "sigma", "task"] }).notNull().default("upload"),
    conversationId: uuid("conversation_id").references(() => agentConversations.id, { onDelete: "set null" }),
    addedBy: uuid("added_by").notNull().references(() => users.id),
    addedAt: createdAt(),
  },
  (t) => [uniqueIndex("project_files_project_file_uq").on(t.projectId, t.fileId), index("project_files_ws_idx").on(t.workspaceId)],
);

/**
 * Tarefas do SEO Master Workspace: registro único de tarefas e prazos do
 * usuário. Ao delegar a um agente, a execução é a tarefa do Agent Core
 * vinculada (`coreTaskId`) — sem duplicar o registro.
 */
export const workTasks = pgTable(
  "work_tasks",
  {
    id: id(),
    workspaceId: wsRef(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["todo", "in_progress", "done", "cancelled"] }).notNull().default("todo"),
    priority: text("priority", { enum: ["high", "medium", "low"] }).notNull().default("medium"),
    /** Prazo (AAAA-MM-DD) e horário opcional (HH:MM) — compromissos da agenda. */
    dueDate: text("due_date"),
    dueTime: text("due_time"),
    /** Progresso informado pelo usuário (0–100); com agente, vem da tarefa do Core. */
    progress: integer("progress").notNull().default(0),
    agentSlug: text("agent_slug"),
    coreTaskId: uuid("core_task_id").references(() => agentTasks.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => agentConversations.id, { onDelete: "set null" }),
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /* ---- Bloco 21 (SEO Master Workspace) ---- */
    /** Status personalizado do workspace; `status` acima guarda a categoria (a fazer, em andamento, concluída, cancelada). */
    statusId: uuid("status_id"),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    /** Pessoa responsável (membro do workspace). */
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    teamId: uuid("team_id").references(() => agentTeams.id, { onDelete: "set null" }),
    /** Subtarefa de outra tarefa (um nível). */
    parentId: uuid("parent_id"),
    /** Conteúdo do calendário editorial ligado à tarefa. */
    contentId: uuid("content_id"),
    /** Tipo de atividade (roteiro, SEO, thumbnail, pesquisa, Shorts, análise, publicação, geral…). */
    kind: text("kind").notNull().default("general"),
    /** Início planejado (linha do tempo). */
    startDate: text("start_date"),
    /** Recorrência: { freq, interval, weekdays?, monthDay?, until? }. A série é identificada por `seriesId`. */
    recurrence: jsonb("recurrence"),
    seriesId: uuid("series_id"),
    /** Lembrete: minutos antes do prazo (no fuso do workspace). */
    reminderMinutes: integer("reminder_minutes"),
    /** Ordem dentro da coluna do Kanban. */
    position: integer("position").notNull().default(0),
    /** Resultado de execuções feitas por módulos (ex.: relatório do SpySEO). */
    execution: jsonb("execution"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("work_tasks_ws_due_idx").on(t.workspaceId, t.dueDate),
    index("work_tasks_project_idx").on(t.projectId),
    index("work_tasks_parent_idx").on(t.parentId),
    // Uma ocorrência por data em cada série: impede tarefas recorrentes duplicadas.
    uniqueIndex("work_tasks_series_uq").on(t.seriesId, t.dueDate),
  ],
);

/** Notificações por usuário (atualizações importantes de projetos, tarefas e agentes). */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** Evita notificar duas vezes o mesmo acontecimento. */
    dedupeKey: text("dedupe_key"),
    /** Objeto de origem (ex.: { type: "core_task", id }) — permite ações a partir de outros canais (Telegram). */
    ref: jsonb("ref"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), uniqueIndex("notifications_dedupe_uq").on(t.userId, t.dedupeKey)],
);

/* ---------------- Channel Architect (Bloco 16) ---------------- */

const channelRef = () => uuid("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" });

/** Sessão do Channel Architect (criação ou reformulação): entrevista, etapa atual e decisões. */
export const channelSessions = pgTable(
  "channel_sessions",
  {
    id: id(),
    workspaceId: wsRef(),
    channelId: channelRef(),
    mode: text("mode", { enum: ["create", "reformulate"] }).notNull(),
    /** Etapa atual do assistente (interview, positioning, visual, strategy, manual, review, done). */
    stage: text("stage").notNull().default("interview"),
    /** Respostas da entrevista, salvas a cada turno (ChannelFacts). */
    facts: jsonb("facts").notNull().default(sql`'{}'::jsonb`),
    /** Reformulação: dados atuais do canal (públicos pela API oficial ou informados pelo usuário). */
    snapshot: jsonb("snapshot"),
    /** Reformulação: análise e decisões por elemento (preservar, atualizar, substituir). */
    analysis: jsonb("analysis"),
    decisions: jsonb("decisions").notNull().default(sql`'{}'::jsonb`),
    status: text("status", { enum: ["active", "completed", "cancelled"] }).notNull().default("active"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("channel_sessions_channel_idx").on(t.channelId)],
);

export const channelMessages = pgTable(
  "channel_messages",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    workspaceId: wsRef(),
    sessionId: uuid("session_id").notNull().references(() => channelSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    content: text("content").notNull(),
    attachmentIds: uuid("attachment_ids").array().notNull().default(sql`'{}'::uuid[]`),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("channel_messages_session_seq_idx").on(t.sessionId, t.seq)],
);

/** Versões do Manual de Identidade do Canal (aprovadas são imutáveis; um rascunho por vez). */
export const channelVersions = pgTable(
  "channel_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    channelId: channelRef(),
    version: integer("version").notNull(),
    status: text("status", { enum: ["draft", "approved", "superseded", "discarded"] }).notNull().default("draft"),
    source: text("source", { enum: ["architect", "reformulation", "user_edit"] }).notNull(),
    /** Manual completo (ChannelManual) — seções preenchidas progressivamente. */
    manual: jsonb("manual").notNull().default(sql`'{}'::jsonb`),
    /** Elementos preservados por decisão do usuário (não podem ser alterados pela IA). */
    preserved: text("preserved").array().notNull().default(sql`'{}'::text[]`),
    changeSummary: text("change_summary").notNull().default(""),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id),
  },
  (t) => [uniqueIndex("channel_versions_channel_version_uq").on(t.channelId, t.version)],
);

/** Peças da identidade visual: propostas geradas (SVG) ou enviadas, comparáveis e aprováveis. */
export const channelAssets = pgTable(
  "channel_assets",
  {
    id: id(),
    workspaceId: wsRef(),
    channelId: channelRef(),
    kind: text("kind", { enum: ["logo", "profile", "banner", "element", "thumbnail_template", "reference"] }).notNull(),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["ai_svg", "upload", "user_edit"] }).notNull(),
    status: text("status", { enum: ["proposal", "approved", "discarded"] }).notNull().default("proposal"),
    label: text("label").notNull().default(""),
    /** Pedido que originou a proposta (para gerar variações). */
    prompt: text("prompt"),
    parentId: uuid("parent_id"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("channel_assets_channel_idx").on(t.channelId, t.kind)],
);

/** Agentes e equipes autorizados a consultar as diretrizes do canal. */
export const channelLinks = pgTable(
  "channel_links",
  {
    id: id(),
    workspaceId: wsRef(),
    channelId: channelRef(),
    kind: text("kind", { enum: ["agent", "team"] }).notNull(),
    hireId: uuid("hire_id").references(() => agentHires.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => agentTeams.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("channel_links_agent_uq").on(t.channelId, t.hireId), uniqueIndex("channel_links_team_uq").on(t.channelId, t.teamId)],
);

/** Histórico de alterações do canal. */
export const channelEvents = pgTable(
  "channel_events",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    workspaceId: wsRef(),
    channelId: channelRef(),
    type: text("type").notNull(),
    actor: text("actor").notNull(),
    summary: text("summary").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("channel_events_channel_seq_idx").on(t.channelId, t.seq)],
);

/* ---------------- Visual Production Studio (Bloco 11) ---------------- */

/** Recurso visual da biblioteca (cena, personagem, objeto, fundo, textura, efeito, referência, modelo). */
export const visualAssets = pgTable(
  "visual_assets",
  {
    id: id(),
    workspaceId: wsRef(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    /** Versão exibida (as anteriores ficam no histórico). */
    currentVersion: integer("current_version").notNull().default(1),
    /** Origem em um plano do Scene Architect (cena e elemento). */
    planId: uuid("plan_id"),
    planRef: text("plan_ref"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visual_assets_ws_idx").on(t.workspaceId, t.updatedAt)],
);

/** Versões de um recurso: o arquivo original de cada versão é preservado. */
export const visualAssetVersions = pgTable(
  "visual_asset_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    assetId: uuid("asset_id").notNull().references(() => visualAssets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    fileId: uuid("file_id").notNull().references(() => files.id),
    /** gemini | vector | upload | edit | render */
    source: text("source").notNull(),
    operation: text("operation"),
    prompt: text("prompt"),
    params: jsonb("params").notNull().default(sql`'{}'::jsonb`),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    hasAlpha: boolean("has_alpha").notNull().default(false),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("visual_asset_versions_uq").on(t.assetId, t.version)],
);

/** Trabalhos assíncronos (geração, edição, renderização) com retomada após reinício. */
export const visualJobs = pgTable(
  "visual_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    kind: text("kind", { enum: ["generate", "edit", "render", "parallax", "video"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed", "cancelled"] }).notNull().default("queued"),
    input: jsonb("input").notNull(),
    result: jsonb("result"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    assetId: uuid("asset_id").references(() => visualAssets.id, { onDelete: "set null" }),
    compositionId: uuid("composition_id"),
    videoId: uuid("video_id"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("visual_jobs_ws_idx").on(t.workspaceId, t.createdAt), index("visual_jobs_status_idx").on(t.status)],
);

/** Composição em camadas (editor) — estado atual + histórico de versões. */
export const visualCompositions = pgTable(
  "visual_compositions",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    planId: uuid("plan_id"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    background: text("background").notNull().default("#000000"),
    layers: jsonb("layers").notNull().default(sql`'[]'::jsonb`),
    camera: jsonb("camera").notNull().default(sql`'{}'::jsonb`),
    revision: integer("revision").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visual_compositions_ws_idx").on(t.workspaceId, t.updatedAt)],
);

export const visualCompositionVersions = pgTable(
  "visual_composition_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    compositionId: uuid("composition_id").notNull().references(() => visualCompositions.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("visual_composition_versions_idx").on(t.compositionId, t.revision)],
);

/** Saídas dos agentes visuais: planos do Scene Architect e revisões do Visual Director. */
export const visualReports = pgTable(
  "visual_reports",
  {
    id: id(),
    workspaceId: wsRef(),
    kind: text("kind", { enum: ["scene_plan", "direction"] }).notNull(),
    title: text("title").notNull(),
    source: text("source").notNull().default(""),
    data: jsonb("data").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visual_reports_ws_idx").on(t.workspaceId, t.kind, t.createdAt)],
);

/** Vídeo (Fase 2 do Visual Studio): sequência de cenas (composições) com animações, transições e áudio. */
export const visualVideos = pgTable(
  "visual_videos",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    planId: uuid("plan_id"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** { scenes: [...], audio: [...] } — validado pelos contratos. */
    timeline: jsonb("timeline").notNull().default(sql`'{"scenes":[],"audio":[]}'::jsonb`),
    revision: integer("revision").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visual_videos_ws_idx").on(t.workspaceId, t.updatedAt)],
);

export const visualVideoVersions = pgTable(
  "visual_video_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    videoId: uuid("video_id").notNull().references(() => visualVideos.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("visual_video_versions_idx").on(t.videoId, t.revision)],
);

/* ---------------- ElevenLabs Sentence Sync (Bloco 14) ---------------- */

/** Narração frase a frase: roteiro, configuração de voz padrão, divisão e montagem. */
export const voiceProjects = pgTable(
  "voice_projects",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    /** manual | script_agent | shorts | document */
    source: text("source").notNull().default("manual"),
    sourceRef: text("source_ref"),
    script: text("script").notNull().default(""),
    /** Voz, modelo, idioma, estilo e parâmetros padrão. */
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    /** Tamanho-alvo dos segmentos e opções de limpeza. */
    segmentation: jsonb("segmentation").notNull().default(sql`'{}'::jsonb`),
    /** Pausas, aparar silêncios e formato de exportação. */
    assembly: jsonb("assembly").notNull().default(sql`'{}'::jsonb`),
    /** Voiceover Architect: versão aprovada da narração inteira (uma geração). */
    currentFullTakeId: uuid("current_full_take_id"),
    /** Limite de créditos desta narração (nulo = só o saldo do workspace). */
    budgetCredits: integer("budget_credits"),
    /** Aprovação de exportação após a revisão: { fileId, kind, at, by, note, issues }. */
    exportApproval: jsonb("export_approval"),
    revision: integer("revision").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("voice_projects_ws_idx").on(t.workspaceId, t.updatedAt)],
);

/** Frase/segmento do roteiro. `currentTakeId` = áudio aprovado (as demais tomadas ficam no histórico). */
export const voiceSegments = pgTable(
  "voice_segments",
  {
    id: id(),
    workspaceId: wsRef(),
    voiceProjectId: uuid("voice_project_id").notNull().references(() => voiceProjects.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    originalText: text("original_text").notNull(),
    text: text("text").notNull(),
    /** Pausa após o segmento (ms); nula = padrão do projeto (frase ou parágrafo). */
    pauseAfterMs: integer("pause_after_ms"),
    paragraphEnd: boolean("paragraph_end").notNull().default(false),
    /** Configuração de voz própria do segmento (nula = padrão do projeto). */
    override: jsonb("override"),
    currentTakeId: uuid("current_take_id"),
    lastError: text("last_error"),
    /** Segmentos removidos ou unidos continuam guardados com suas tomadas. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("voice_segments_project_idx").on(t.voiceProjectId, t.position)],
);

/** Tomada (versão de áudio) de um segmento: texto e configuração exatos usados, arquivo, tempos e medições. */
export const voiceTakes = pgTable(
  "voice_takes",
  {
    id: id(),
    workspaceId: wsRef(),
    segmentId: uuid("segment_id").notNull().references(() => voiceSegments.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    text: text("text").notNull(),
    settings: jsonb("settings").notNull(),
    /** Impressão digital de texto + configuração: evita gerar de novo o que não mudou. */
    hash: text("hash").notNull(),
    fileId: uuid("file_id").notNull().references(() => files.id),
    durationMs: integer("duration_ms").notNull(),
    alignment: jsonb("alignment"),
    /** Medições reais do áudio (ffmpeg) e conferência por transcrição (STT), quando feita. */
    metrics: jsonb("metrics"),
    transcript: jsonb("transcript"),
    requestId: text("request_id"),
    characters: integer("characters").notNull().default(0),
    credits: integer("credits").notNull().default(0),
    status: text("status", { enum: ["candidate", "approved", "discarded"] }).notNull().default("candidate"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("voice_takes_version_uq").on(t.segmentId, t.version), index("voice_takes_hash_idx").on(t.segmentId, t.hash)],
);

/** Trabalhos assíncronos (gerar frase, montar narração, conferir pronúncia) com fila e retomada. */
export const voiceJobs = pgTable(
  "voice_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    voiceProjectId: uuid("voice_project_id").notNull().references(() => voiceProjects.id, { onDelete: "cascade" }),
    segmentId: uuid("segment_id"),
    kind: text("kind", { enum: ["generate", "assemble", "transcribe", "full"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed", "cancelled"] }).notNull().default("queued"),
    input: jsonb("input").notNull(),
    result: jsonb("result"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("voice_jobs_project_idx").on(t.voiceProjectId, t.createdAt), index("voice_jobs_status_idx").on(t.status)],
);

/* ---------------- Voiceover Architect (Bloco 13) ---------------- */

/** Narração inteira gerada de uma vez (versões, comparação e aprovação). */
export const voiceFullTakes = pgTable(
  "voice_full_takes",
  {
    id: id(),
    workspaceId: wsRef(),
    voiceProjectId: uuid("voice_project_id").notNull().references(() => voiceProjects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    text: text("text").notNull(),
    settings: jsonb("settings").notNull(),
    hash: text("hash").notNull(),
    fileId: uuid("file_id").notNull().references(() => files.id),
    durationMs: integer("duration_ms").notNull(),
    alignment: jsonb("alignment"),
    metrics: jsonb("metrics"),
    transcript: jsonb("transcript"),
    characters: integer("characters").notNull().default(0),
    credits: integer("credits").notNull().default(0),
    status: text("status", { enum: ["candidate", "approved", "discarded"] }).notNull().default("candidate"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("voice_full_takes_version_uq").on(t.voiceProjectId, t.version)],
);

/** Adaptação do roteiro para a fala (proposta do agente, revisada pelo usuário). */
export const voiceAdaptations = pgTable(
  "voice_adaptations",
  {
    id: id(),
    workspaceId: wsRef(),
    voiceProjectId: uuid("voice_project_id").notNull().references(() => voiceProjects.id, { onDelete: "cascade" }),
    style: text("style").notNull(),
    instructions: text("instructions").notNull().default(""),
    sourceText: text("source_text").notNull(),
    adaptedText: text("adapted_text").notNull(),
    /** Mudanças explicadas pelo agente e avisos da verificação automática. */
    changes: jsonb("changes").notNull().default(sql`'[]'::jsonb`),
    warnings: jsonb("warnings").notNull().default(sql`'[]'::jsonb`),
    status: text("status", { enum: ["proposed", "accepted", "rejected"] }).notNull().default("proposed"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("voice_adaptations_project_idx").on(t.voiceProjectId, t.createdAt)],
);

/** Predefinições de voz reutilizáveis (configurações favoritas) do workspace. */
export const voicePresets = pgTable(
  "voice_presets",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    notes: text("notes").notNull().default(""),
    config: jsonb("config").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("voice_presets_ws_idx").on(t.workspaceId, t.updatedAt)],
);

/* ---------------- VoiceScript Architect (Bloco 12) ---------------- */

/** Roteiro preparado para narração. O texto original nunca é sobrescrito (fica aqui e na versão 1). */
export const voiceScripts = pgTable(
  "voice_scripts",
  {
    id: id(),
    workspaceId: wsRef(),
    /** Nome do vídeo. */
    name: text("name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    ideaId: uuid("idea_id").references(() => ideas.id, { onDelete: "set null" }),
    language: text("language").notNull().default("pt"),
    style: text("style").notNull().default("documental"),
    /** Intensidade, expressividade, público, duração desejada, instruções e notas de revisão. */
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    /** manual | document | script_agent | shorts | workspace | sigma | idea | voiceover */
    source: text("source").notNull().default("manual"),
    sourceRef: text("source_ref"),
    originalText: text("original_text").notNull(),
    currentVersion: integer("current_version").notNull().default(1),
    /** Última narração (Voiceover Architect / Sentence Sync) criada a partir deste roteiro. */
    voiceProjectId: uuid("voice_project_id").references(() => voiceProjects.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("voice_scripts_ws_idx").on(t.workspaceId, t.updatedAt), index("voice_scripts_project_idx").on(t.projectId)],
);

/**
 * Voiceover Review (Bloco 15): análise de uma narração (arquivo original preservado),
 * com medições reais, apontamentos por trecho, relatório, comparação e ações realizadas.
 */
export const voiceReviews = pgTable(
  "voice_reviews",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** queued | processing | done | failed */
    status: text("status").notNull().default("queued"),
    stage: text("stage").notNull().default(""),
    error: text("error"),
    /** upload | file | voice_assembly | voice_full */
    sourceKind: text("source_kind").notNull(),
    sourceLabel: text("source_label").notNull().default(""),
    /** Arquivo analisado (nunca alterado) e cópia para o reprodutor. */
    fileId: uuid("file_id").notNull().references(() => files.id),
    playFileId: uuid("play_file_id").references(() => files.id),
    voiceProjectId: uuid("voice_project_id").references(() => voiceProjects.id, { onDelete: "set null" }),
    /** Frases do Sentence Sync com tempos na montagem: [{ segmentId, number, start, end, takeId, trimLead }]. */
    segmentMap: jsonb("segment_map"),
    script: jsonb("script"),
    style: text("style").notNull().default("nao_definido"),
    language: text("language").notNull().default("pt"),
    transcribe: boolean("transcribe").notNull().default(true),
    /** user | sigma */
    requestedBy: text("requested_by").notNull().default("user"),
    result: jsonb("result"),
    actions: jsonb("actions").notNull().default(sql`'[]'::jsonb`),
    previousId: uuid("previous_id"),
    reportFileId: uuid("report_file_id"),
    credits: integer("credits").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("voice_reviews_ws_idx").on(t.workspaceId, t.createdAt), index("voice_reviews_project_idx").on(t.projectId), index("voice_reviews_voice_idx").on(t.voiceProjectId), index("voice_reviews_status_idx").on(t.status)],
);

/** Versões imutáveis do roteiro (documento estruturado em parágrafos e frases, com pausas e ênfases). */
export const voiceScriptVersions = pgTable(
  "voice_script_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    scriptId: uuid("script_id").notNull().references(() => voiceScripts.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    /** original | adaptation | manual | restore | voiceover */
    kind: text("kind").notNull(),
    label: text("label").notNull().default(""),
    doc: jsonb("doc").notNull(),
    text: text("text").notNull(),
    style: text("style"),
    proposalId: uuid("proposal_id"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("voice_script_versions_uq").on(t.scriptId, t.number)],
);

/** Proposta de adaptação do agente: alterações e indicações aceitas ou rejeitadas uma a uma. */
export const voiceScriptProposals = pgTable(
  "voice_script_proposals",
  {
    id: id(),
    workspaceId: wsRef(),
    scriptId: uuid("script_id").notNull().references(() => voiceScripts.id, { onDelete: "cascade" }),
    baseVersion: integer("base_version").notNull(),
    /** { kind: "full" } | { kind: "paragraphs", indexes: number[] } */
    scope: jsonb("scope").notNull(),
    style: text("style").notNull(),
    /** Configurações e contexto usados nesta adaptação (registro). */
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    analysis: jsonb("analysis").notNull().default(sql`'[]'::jsonb`),
    edits: jsonb("edits").notNull().default(sql`'[]'::jsonb`),
    annotations: jsonb("annotations").notNull().default(sql`'{}'::jsonb`),
    warnings: jsonb("warnings").notNull().default(sql`'[]'::jsonb`),
    notes: text("notes").notNull().default(""),
    status: text("status", { enum: ["proposed", "applied", "discarded"] }).notNull().default("proposed"),
    resultVersion: integer("result_version"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("voice_script_proposals_script_idx").on(t.scriptId, t.createdAt)],
);

/* ---------------- SEO Knowledge Studio (Bloco 17) ---------------- */

/** Vetor de busca textual do Postgres (português com radicais + palavras exatas, sem acentos). */
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const kbLibraries = pgTable(
  "kb_libraries",
  {
    id: id(),
    workspaceId: wsRef(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    objective: text("objective").notNull().default(""),
    category: text("category").notNull().default(""),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("kb_libraries_ws_idx").on(t.workspaceId, t.updatedAt)],
);

/** Quem pode usar a biblioteca: agentes (com modo e fontes permitidas), projetos e canais. */
export const kbAccess = pgTable(
  "kb_access",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["agent", "project", "channel"] }).notNull(),
    ref: text("ref").notNull(),
    mode: text("mode", { enum: ["read", "write"] }).notNull().default("read"),
    /** Fontes visíveis ao agente (nulo = todas). */
    sourceIds: jsonb("source_ids"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("kb_access_uq").on(t.libraryId, t.kind, t.ref)],
);

export const kbSources = pgTable(
  "kb_sources",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    /** file | url | text | transcript | agent_output */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    category: text("category").notNull().default(""),
    fileId: uuid("file_id").references(() => files.id),
    url: text("url"),
    mimeType: text("mime_type"),
    status: text("status", { enum: ["pending", "processing", "ready", "failed"] }).notNull().default("pending"),
    error: text("error"),
    version: integer("version").notNull().default(1),
    chars: integer("chars").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    topics: text("topics").array().notNull().default(sql`'{}'::text[]`),
    /** Metadados da extração (páginas, planilhas, título da página, origem). */
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("kb_sources_library_idx").on(t.libraryId, t.createdAt)],
);

/** Versões de uma fonte (arquivo/link/texto e o texto extraído), preservadas ao substituir. */
export const kbSourceVersions = pgTable(
  "kb_source_versions",
  {
    id: id(),
    workspaceId: wsRef(),
    sourceId: uuid("source_id").notNull().references(() => kbSources.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    fileId: uuid("file_id").references(() => files.id),
    url: text("url"),
    /** Texto de entrada (fontes de texto) ou extraído (após o processamento). */
    text: text("text"),
    chars: integer("chars").notNull().default(0),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("kb_source_versions_uq").on(t.sourceId, t.version)],
);

/** Segmentos indexados da versão ATUAL de cada fonte (versões antigas saem do índice). */
export const kbChunks = pgTable(
  "kb_chunks",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").notNull().references(() => kbSources.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    page: integer("page"),
    section: text("section"),
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
    tsv: tsvector("tsv").notNull(),
  },
  (t) => [index("kb_chunks_source_idx").on(t.sourceId, t.ordinal), index("kb_chunks_tsv_idx").using("gin", t.tsv)],
);

export const kbJobs = pgTable(
  "kb_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").notNull().references(() => kbSources.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed", "cancelled"] }).notNull().default("queued"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("kb_jobs_status_idx").on(t.status)],
);

/** Histórico de atualizações da biblioteca (fontes, acesso, configurações). */
export const kbEvents = pgTable(
  "kb_events",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    detail: text("detail").notNull(),
    actorId: uuid("actor_id").references(() => users.id),
    agentSlug: text("agent_slug"),
    createdAt: createdAt(),
  },
  (t) => [index("kb_events_library_idx").on(t.libraryId, t.createdAt)],
);

/** Consultas à base (chat, ferramentas e agentes): pergunta e segmentos recuperados. */
export const kbQueries = pgTable(
  "kb_queries",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    origin: text("origin", { enum: ["chat", "studio", "agent"] }).notNull(),
    agentSlug: text("agent_slug"),
    projectId: uuid("project_id"),
    query: text("query").notNull(),
    chunkIds: jsonb("chunk_ids").notNull().default(sql`'[]'::jsonb`),
    userId: uuid("user_id").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("kb_queries_library_idx").on(t.libraryId, t.createdAt)],
);

export const kbConversations = pgTable(
  "kb_conversations",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("kb_conversations_library_idx").on(t.libraryId, t.updatedAt)],
);

export const kbMessages = pgTable(
  "kb_messages",
  {
    id: id(),
    workspaceId: wsRef(),
    conversationId: uuid("conversation_id").notNull().references(() => kbConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /** Citações: segmentos efetivamente recuperados (com cópia do trecho e versão da fonte). */
    citations: jsonb("citations").notNull().default(sql`'[]'::jsonb`),
    statements: jsonb("statements").notNull().default(sql`'[]'::jsonb`),
    insufficient: boolean("insufficient").notNull().default(false),
    sourceIds: jsonb("source_ids"),
    status: text("status", { enum: ["complete", "error"] }).notNull().default("complete"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("kb_messages_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Materiais gerados pelas ferramentas de estudo (resumos, guias, mapas mentais…). */
export const kbNotes = pgTable(
  "kb_notes",
  {
    id: id(),
    workspaceId: wsRef(),
    libraryId: uuid("library_id").notNull().references(() => kbLibraries.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    sourceIds: jsonb("source_ids").notNull(),
    content: jsonb("content").notNull(),
    citations: jsonb("citations").notNull().default(sql`'[]'::jsonb`),
    coverage: jsonb("coverage").notNull().default(sql`'{}'::jsonb`),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("kb_notes_library_idx").on(t.libraryId, t.createdAt)],
);

/* ---------------- SpySEO (Bloco 18) ---------------- */

/** Canais acompanhados (concorrentes e o canal protagonista do usuário). Só dados públicos. */
export const spyChannels = pgTable(
  "spy_channels",
  {
    id: id(),
    workspaceId: wsRef(),
    youtubeChannelId: text("youtube_channel_id").notNull(),
    title: text("title").notNull(),
    handle: text("handle"),
    description: text("description").notNull().default(""),
    country: text("country"),
    channelPublishedAt: timestamp("channel_published_at", { withTimezone: true }),
    thumbnailUrl: text("thumbnail_url"),
    uploadsPlaylistId: text("uploads_playlist_id"),
    /** protagonist = canal do próprio usuário (referência da comparação). */
    role: text("role", { enum: ["competitor", "protagonist"] }).notNull().default("competitor"),
    niche: text("niche").notNull().default(""),
    category: text("category").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    notes: text("notes").notNull().default(""),
    /** Canal da plataforma (Channel Architect) ligado ao protagonista. */
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    monitor: text("monitor", { enum: ["none", "daily", "weekly", "monthly"] }).notNull().default("weekly"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    /** Métricas privadas informadas pelo próprio usuário (só para o protagonista). */
    ownerMetrics: jsonb("owner_metrics"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("spy_channels_ws_yt_uq").on(t.workspaceId, t.youtubeChannelId), index("spy_channels_next_idx").on(t.nextSyncAt)],
);

/** Fotografia dos números públicos do canal a cada coleta (data e origem). */
export const spySnapshots = pgTable(
  "spy_snapshots",
  {
    id: id(),
    workspaceId: wsRef(),
    spyChannelId: uuid("spy_channel_id").notNull().references(() => spyChannels.id, { onDelete: "cascade" }),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    source: text("source").notNull().default("youtube_data_api"),
    /** Nulo quando o canal oculta o número de inscritos. */
    subscribers: bigint("subscribers", { mode: "number" }),
    views: bigint("views", { mode: "number" }),
    videoCount: integer("video_count"),
  },
  (t) => [index("spy_snapshots_channel_idx").on(t.spyChannelId, t.takenAt)],
);

export const spyVideos = pgTable(
  "spy_videos",
  {
    id: id(),
    workspaceId: wsRef(),
    spyChannelId: uuid("spy_channel_id").notNull().references(() => spyChannels.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    durationSec: integer("duration_sec"),
    thumbnailUrl: text("thumbnail_url"),
    liveBroadcast: text("live_broadcast"),
    views: bigint("views", { mode: "number" }),
    likes: bigint("likes", { mode: "number" }),
    comments: bigint("comments", { mode: "number" }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    statsAt: timestamp("stats_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("spy_videos_uq").on(t.spyChannelId, t.youtubeVideoId), index("spy_videos_pub_idx").on(t.spyChannelId, t.publishedAt)],
);

/** Histórico de números públicos de cada vídeo (evolução observável). */
export const spyVideoStats = pgTable(
  "spy_video_stats",
  {
    id: id(),
    workspaceId: wsRef(),
    spyVideoId: uuid("spy_video_id").notNull().references(() => spyVideos.id, { onDelete: "cascade" }),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    views: bigint("views", { mode: "number" }),
    likes: bigint("likes", { mode: "number" }),
    comments: bigint("comments", { mode: "number" }),
  },
  (t) => [index("spy_video_stats_idx").on(t.spyVideoId, t.takenAt)],
);

/** Histórico de monitoramento: novos vídeos, mudanças de números e de ritmo de publicação. */
export const spyEvents = pgTable(
  "spy_events",
  {
    id: id(),
    workspaceId: wsRef(),
    spyChannelId: uuid("spy_channel_id").notNull().references(() => spyChannels.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    detail: text("detail").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("spy_events_channel_idx").on(t.spyChannelId, t.createdAt)],
);

/** Relatórios: análises (títulos, thumbnails, estratégia), comparações, estratégicos e resumos do monitoramento. */
export const spyReports = pgTable(
  "spy_reports",
  {
    id: id(),
    workspaceId: wsRef(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    channelIds: jsonb("channel_ids").notNull(),
    /** { collected, interpretation, recommendations, limitations } */
    data: jsonb("data").notNull(),
    period: text("period"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("spy_reports_ws_idx").on(t.workspaceId, t.createdAt)],
);

export const spyJobs = pgTable(
  "spy_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    spyChannelId: uuid("spy_channel_id").notNull().references(() => spyChannels.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ["manual", "schedule", "added"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed", "cancelled"] }).notNull().default("queued"),
    error: text("error"),
    units: integer("units").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("spy_jobs_status_idx").on(t.status), index("spy_jobs_channel_idx").on(t.spyChannelId, t.createdAt)],
);

/** Consumo de cota da YouTube Data API (unidades oficiais) por dia e workspace. */
export const spyQuota = pgTable(
  "spy_quota",
  {
    id: id(),
    workspaceId: wsRef(),
    day: text("day").notNull(),
    units: integer("units").notNull().default(0),
  },
  (t) => [uniqueIndex("spy_quota_uq").on(t.workspaceId, t.day)],
);

/* ---------------- YouTube Analytics (Bloco 19) ---------------- */

/**
 * Canal do próprio usuário conectado por OAuth 2.0 (Google). Tokens ficam
 * CRIPTOGRAFADOS (AES-256-GCM) e nunca saem do servidor. `scopes` guarda o
 * que o dono do canal realmente concedeu (consentimento granular).
 */
export const ytaConnections = pgTable(
  "yta_connections",
  {
    id: id(),
    workspaceId: wsRef(),
    youtubeChannelId: text("youtube_channel_id").notNull(),
    title: text("title").notNull(),
    handle: text("handle"),
    thumbnailUrl: text("thumbnail_url"),
    description: text("description").notNull().default(""),
    country: text("country"),
    channelPublishedAt: timestamp("channel_published_at", { withTimezone: true }),
    uploadsPlaylistId: text("uploads_playlist_id"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    /** active | reauth_required (token revogado/expirado) | disconnected (tokens apagados; dados mantidos) */
    status: text("status", { enum: ["active", "reauth_required", "disconnected"] }).notNull().default("active"),
    refreshTokenEnc: text("refresh_token_enc"),
    accessTokenEnc: text("access_token_enc"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    /** Moeda pedida à API para as estimativas de receita. */
    currency: text("currency").notNull().default("BRL"),
    /** Receita: available | not_granted | unavailable (canal sem dados monetários) | unknown */
    revenueStatus: text("revenue_status").notNull().default("unknown"),
    /** Relatório de alcance (impressões/CTR) da YouTube Reporting API. */
    reachJobId: text("reach_job_id"),
    reachStatus: text("reach_status").notNull().default("not_started"),
    reachProcessedUntil: timestamp("reach_processed_until", { withTimezone: true }),
    /** Canal da plataforma (Channel Architect) ao qual estes dados pertencem. */
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    /** Permissões de compartilhamento com agentes: { sigma, seo, script, thumbnail, shorts, research, spyseo } */
    agentAccess: jsonb("agent_access").notNull().default(sql`'{}'::jsonb`),
    shareRevenue: boolean("share_revenue").notNull().default(false),
    /** Resumo pré-calculado (após cada sincronização) para o contexto dos agentes. */
    agentDigest: jsonb("agent_digest"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    dataThrough: text("data_through"),
    lastError: text("last_error"),
    connectedBy: uuid("connected_by").notNull().references(() => users.id),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("yta_connections_ws_yt_uq").on(t.workspaceId, t.youtubeChannelId), index("yta_connections_next_idx").on(t.nextSyncAt)],
);

/** Pedidos de autorização em andamento (estado anti-CSRF + PKCE), válidos por 10 minutos. */
export const ytaOauthStates = pgTable("yta_oauth_states", {
  id: id(),
  workspaceId: wsRef(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stateHash: text("state_hash").notNull().unique(),
  codeVerifierEnc: text("code_verifier_enc").notNull(),
  includeRevenue: boolean("include_revenue").notNull().default(false),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** Métricas diárias processadas (YouTube Analytics API). contentType ALL = total do canal. */
export const ytaDaily = pgTable(
  "yta_daily",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    contentType: text("content_type").notNull(),
    metrics: jsonb("metrics").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("yta_daily_uq").on(t.connectionId, t.day, t.contentType)],
);

/** Vídeos do canal (YouTube Data API) com o tipo de conteúdo informado pela Analytics API. */
export const ytaVideos = pgTable(
  "yta_videos",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    youtubeVideoId: text("youtube_video_id").notNull(),
    title: text("title").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    durationSec: integer("duration_sec"),
    thumbnailUrl: text("thumbnail_url"),
    privacyStatus: text("privacy_status"),
    liveBroadcast: text("live_broadcast"),
    /** SHORTS | VIDEO_ON_DEMAND | LIVE_STREAM | STORY | UNSPECIFIED (Analytics: creatorContentType); nulo = sem visualizações ainda. */
    contentType: text("content_type"),
    /** Contagens atuais (Data API, quase em tempo real). */
    views: bigint("views", { mode: "number" }),
    likes: bigint("likes", { mode: "number" }),
    comments: bigint("comments", { mode: "number" }),
    statsAt: timestamp("stats_at", { withTimezone: true }),
    /** status.publishAt (Data API): publicação agendada de vídeo privado. */
    publishAt: timestamp("publish_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("yta_videos_uq").on(t.connectionId, t.youtubeVideoId), index("yta_videos_pub_idx").on(t.connectionId, t.publishedAt)],
);

/** Impressões e CTR por vídeo e dia (YouTube Reporting API, relatório channel_reach_basic_a1). */
export const ytaReachDaily = pgTable(
  "yta_reach_daily",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    youtubeVideoId: text("youtube_video_id").notNull(),
    impressions: bigint("impressions", { mode: "number" }).notNull(),
    /** Fração 0–1 (clicks / impressões). */
    ctr: jsonb("ctr").notNull(),
    reportId: text("report_id").notNull(),
  },
  (t) => [uniqueIndex("yta_reach_uq").on(t.connectionId, t.day, t.youtubeVideoId), index("yta_reach_day_idx").on(t.connectionId, t.day)],
);

/** Relatórios de alcance já importados (para reprocessar dados retroativos — "backfill"). */
export const ytaReachReports = pgTable(
  "yta_reach_reports",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    reportId: text("report_id").notNull(),
    day: text("day").notNull(),
    reportCreatedAt: timestamp("report_created_at", { withTimezone: true }).notNull(),
    rows: integer("rows").notNull(),
  },
  (t) => [uniqueIndex("yta_reach_reports_uq").on(t.connectionId, t.reportId)],
);

/** Contagens atuais do canal a cada sincronização (YouTube Data API). */
export const ytaSnapshots = pgTable(
  "yta_snapshots",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    subscribers: bigint("subscribers", { mode: "number" }),
    views: bigint("views", { mode: "number" }),
    videoCount: integer("video_count"),
  },
  (t) => [index("yta_snapshots_idx").on(t.connectionId, t.takenAt)],
);

/** Cache de consultas sob demanda à Analytics API (vídeo, filtros, retenção). */
export const ytaCache = pgTable(
  "yta_cache",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    data: jsonb("data").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex("yta_cache_uq").on(t.connectionId, t.key)],
);

export const ytaJobs = pgTable(
  "yta_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    trigger: text("trigger", { enum: ["connected", "manual", "schedule"] }).notNull(),
    status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull().default("queued"),
    step: text("step"),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("yta_jobs_status_idx").on(t.status), index("yta_jobs_conn_idx").on(t.connectionId, t.createdAt)],
);

/** Histórico da integração: conexão, permissões, renovação, falhas e sincronizações. */
export const ytaEvents = pgTable(
  "yta_events",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionId: uuid("connection_id").notNull().references(() => ytaConnections.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    detail: text("detail").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("yta_events_conn_idx").on(t.connectionId, t.createdAt)],
);

/** Relatórios inteligentes: fatos calculados no servidor + análise da IA (fatos × hipóteses). */
export const ytaReports = pgTable(
  "yta_reports",
  {
    id: id(),
    workspaceId: wsRef(),
    connectionIds: jsonb("connection_ids").notNull(),
    title: text("title").notNull(),
    period: jsonb("period").notNull(),
    filters: jsonb("filters").notNull().default(sql`'{}'::jsonb`),
    data: jsonb("data").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("yta_reports_ws_idx").on(t.workspaceId, t.createdAt)],
);


/* ---------------- SEO Master Workspace (Bloco 21) ---------------- */

/** Ajustes do workspace: fuso horário usado para "hoje", prazos, agenda e lembretes. */
export const workSettings = pgTable("work_settings", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("America/Sao_Paulo"),
  weekStart: integer("week_start").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Status personalizáveis. `category` dá o significado (conclui, cancela, revisão…) para todas as visualizações. */
export const workStatuses = pgTable(
  "work_statuses",
  {
    id: id(),
    workspaceId: wsRef(),
    label: text("label").notNull(),
    category: text("category", { enum: ["todo", "planning", "in_progress", "review", "approval", "done", "cancelled"] }).notNull(),
    color: text("color").notNull().default("#8f8f8f"),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("work_statuses_ws_idx").on(t.workspaceId, t.position)],
);

export const workTaskComments = pgTable(
  "work_task_comments",
  {
    id: id(),
    workspaceId: wsRef(),
    taskId: uuid("task_id").notNull().references(() => workTasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    createdAt: createdAt(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (t) => [index("work_task_comments_task_idx").on(t.taskId, t.createdAt)],
);

/** Histórico de alterações de cada tarefa (mantido mesmo depois de concluída ou cancelada). */
export const workTaskHistory = pgTable(
  "work_task_history",
  {
    id: id(),
    workspaceId: wsRef(),
    taskId: uuid("task_id").notNull().references(() => workTasks.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id),
    kind: text("kind").notNull(),
    detail: text("detail").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("work_task_history_task_idx").on(t.taskId, t.createdAt)],
);

/** Eventos da agenda (compromissos, reuniões, sessões de produção, lembretes). Recorrência expandida na consulta. */
export const workEvents = pgTable(
  "work_events",
  {
    id: id(),
    workspaceId: wsRef(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    kind: text("kind", { enum: ["event", "meeting", "production", "reminder"] }).notNull().default("event"),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
    contentId: uuid("content_id"),
    recurrence: jsonb("recurrence"),
    /** Exceções da série: { "AAAA-MM-DD": { startAt, endAt } | "deleted" }. */
    exceptions: jsonb("exceptions").notNull().default(sql`'{}'::jsonb`),
    reminderMinutes: integer("reminder_minutes"),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("work_events_ws_idx").on(t.workspaceId, t.startAt)],
);

/**
 * Calendário editorial: planejamento de conteúdo por canal. A publicação no
 * YouTube só é marcada como agendada/realizada quando confirmada pela API
 * (vídeo vinculado na conexão do YouTube Analytics do mesmo canal).
 */
export const editorialItems = pgTable(
  "editorial_items",
  {
    id: id(),
    workspaceId: wsRef(),
    channelId: uuid("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    format: text("format", { enum: ["video", "short", "live"] }).notNull().default("video"),
    stage: text("stage", { enum: ["idea", "script", "production", "editing", "review", "ready"] }).notNull().default("idea"),
    plannedDate: text("planned_date"),
    plannedTime: text("planned_time"),
    youtubeVideoId: text("youtube_video_id"),
    /** planned | scheduled (confirmado no YouTube) | published (confirmado) | not_found */
    publishState: text("publish_state").notNull().default("planned"),
    publishCheckedAt: timestamp("publish_checked_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    position: integer("position").notNull().default(0),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("editorial_items_ws_idx").on(t.workspaceId, t.plannedDate), index("editorial_items_channel_idx").on(t.channelId)],
);

/* ---------------- Telegram AI (Bloco 22) ---------------- */

/** Conta do Telegram vinculada a um usuário (um vínculo ativo por usuário e por conta do Telegram). */
export const telegramLinks = pgTable(
  "telegram_links",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    telegramUserId: bigint("telegram_user_id", { mode: "number" }).notNull(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    username: text("username"),
    firstName: text("first_name").notNull().default(""),
    /** O que pode ser feito pelo Telegram (validado por contrato). */
    permissions: jsonb("permissions").notNull(),
    /** Notificações desejadas, limite por hora e horário de silêncio. */
    prefs: jsonb("prefs").notNull(),
    /** Só notificações criadas depois disto são enviadas (sem despejar o histórico). */
    notifySince: timestamp("notify_since", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("telegram_links_tg_active_uq").on(t.telegramUserId).where(sql`revoked_at is null`),
    uniqueIndex("telegram_links_user_active_uq").on(t.userId).where(sql`revoked_at is null`),
    index("telegram_links_user_idx").on(t.userId, t.createdAt),
  ],
);

/** Códigos temporários de vinculação (só o hash é guardado; uso único). */
export const telegramLinkCodes = pgTable(
  "telegram_link_codes",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("telegram_link_codes_hash_uq").on(t.codeHash), index("telegram_link_codes_user_idx").on(t.userId, t.createdAt)],
);

/** Tentativas de vinculação por conta do Telegram (proteção contra força bruta). Só o sistema acessa. */
export const telegramCodeAttempts = pgTable(
  "telegram_code_attempts",
  {
    id: id(),
    telegramUserId: bigint("telegram_user_id", { mode: "number" }).notNull(),
    success: boolean("success").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("telegram_code_attempts_tg_idx").on(t.telegramUserId, t.createdAt)],
);

/** Atualizações recebidas do Telegram: o update_id único impede processar a mesma atualização duas vezes. */
export const telegramUpdates = pgTable(
  "telegram_updates",
  {
    updateId: bigint("update_id", { mode: "number" }).primaryKey(),
    telegramUserId: bigint("telegram_user_id", { mode: "number" }),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status", { enum: ["received", "processing", "done", "failed", "ignored"] }).notNull().default("received"),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [index("telegram_updates_status_idx").on(t.status, t.receivedAt)],
);

/** Estado da conversa no bot: agente atual, projeto de contexto, conversas por agente e fluxo em andamento. */
export const telegramSessions = pgTable("telegram_sessions", {
  linkId: uuid("link_id").primaryKey().references(() => telegramLinks.id, { onDelete: "cascade" }),
  workspaceId: wsRef(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  state: jsonb("state").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Histórico das interações pelo Telegram (entrada e saída), sempre da conta vinculada. */
export const telegramMessages = pgTable(
  "telegram_messages",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    linkId: uuid("link_id").references(() => telegramLinks.id, { onDelete: "set null" }),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    kind: text("kind").notNull(),
    text: text("text").notNull().default(""),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("telegram_messages_user_idx").on(t.userId, t.createdAt)],
);

/** Pedidos de aprovação apresentados no Telegram (uso único, com validade). */
export const telegramApprovals = pgTable(
  "telegram_approvals",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    linkId: uuid("link_id").notNull().references(() => telegramLinks.id, { onDelete: "cascade" }),
    /** Código curto usado nos botões (callback_data tem no máximo 64 bytes). */
    token: text("token").notNull(),
    action: text("action").notNull(),
    payload: jsonb("payload").notNull(),
    summary: text("summary").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "expired", "failed"] }).notNull().default("pending"),
    result: text("result"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("telegram_approvals_token_uq").on(t.token), index("telegram_approvals_user_idx").on(t.userId, t.createdAt)],
);

/** Trabalhos demorados pedidos pelo Telegram (respostas de agentes, Sigma, relatórios, arquivos). */
export const telegramJobs = pgTable(
  "telegram_jobs",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    linkId: uuid("link_id").notNull().references(() => telegramLinks.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** Referência do trabalho (ex.: id da mensagem do agente que está sendo gerada). */
    ref: text("ref"),
    label: text("label").notNull(),
    input: jsonb("input").notNull().default(sql`'{}'::jsonb`),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull().default("running"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("telegram_jobs_link_idx").on(t.linkId, t.status), index("telegram_jobs_ref_idx").on(t.ref)],
);

/** Fila de saída: mensagens com novas tentativas controladas (limites da API, falhas temporárias). Só o sistema acessa. */
export const telegramOutbox = pgTable(
  "telegram_outbox",
  {
    id: id(),
    linkId: uuid("link_id").references(() => telegramLinks.id, { onDelete: "cascade" }),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    method: text("method").notNull(),
    payload: jsonb("payload").notNull(),
    /** Ex.: "notif:<id>" — impede enviar duas vezes a mesma notificação. */
    dedupeKey: text("dedupe_key"),
    status: text("status", { enum: ["pending", "sent", "failed", "skipped"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("telegram_outbox_dedupe_uq").on(t.dedupeKey), index("telegram_outbox_pending_idx").on(t.status, t.nextAt)],
);

/** Registro de ações importantes feitas pelo Telegram (vinculação, aprovações, exclusões, arquivos). */
export const telegramAudit = pgTable(
  "telegram_audit",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("telegram_audit_user_idx").on(t.userId, t.createdAt)],
);

/* ---------------- Marketing AI (Bloco 23) — administração da plataforma ----------------
 * Tabelas sem workspace de cliente: RLS ativado e nenhuma política para app_user, ou seja,
 * só o servidor (papel de sistema) lê e grava, depois de verificar o administrador no backend. */

const mktUser = (name: string) => uuid(name).references(() => users.id, { onDelete: "set null" });

/** Administradores da plataforma. Donos vêm de PLATFORM_ADMIN_EMAILS; analistas são concedidos por um dono. */
export const mktAdmins = pgTable("mkt_admins", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "admin", "operator", "analyst"] }).notNull(),
  permissions: jsonb("permissions").notNull().default(sql`'{}'::jsonb`),
  source: text("source", { enum: ["env", "granted"] }).notNull(),
  grantedBy: mktUser("granted_by"),
  createdAt: createdAt(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/** Configurações do módulo (perfil do negócio, preços de referência, relatórios automáticos, memória). */
export const mktSettings = pgTable("mkt_settings", {
  id: text("id").primaryKey(),
  data: jsonb("data").notNull(),
  updatedBy: mktUser("updated_by"),
  updatedAt: updatedAt(),
});

/** Custos operacionais informados pelo administrador (infraestrutura, ferramentas, marketing…). */
export const mktCosts = pgTable(
  "mkt_costs",
  {
    id: id(),
    category: text("category", { enum: ["infrastructure", "tools", "marketing", "staff", "ai_other", "other"] }).notNull(),
    description: text("description").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("mkt_costs_period_idx").on(t.periodStart)],
);

export const mktConversations = pgTable(
  "mkt_conversations",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [index("mkt_conversations_user_idx").on(t.userId, t.updatedAt)],
);

export const mktMessages = pgTable(
  "mkt_messages",
  {
    id: id(),
    conversationId: uuid("conversation_id").notNull().references(() => mktConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    status: text("status", { enum: ["pending", "done", "failed"] }).notNull().default("done"),
    meta: jsonb("meta").notNull().default(sql`'{}'::jsonb`),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("mkt_messages_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Análises do Marketing AI (comportamento, estratégia, melhorias, financeira). */
export const mktAnalyses = pgTable(
  "mkt_analyses",
  {
    id: id(),
    kind: text("kind", { enum: ["behavior", "strategy", "improvements", "financial"] }).notNull(),
    title: text("title").notNull(),
    input: jsonb("input").notNull(),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull(),
    data: jsonb("data"),
    error: text("error"),
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("mkt_analyses_created_idx").on(t.createdAt)],
);

export const mktCampaigns = pgTable("mkt_campaigns", {
  id: id(),
  name: text("name").notNull(),
  objective: text("objective").notNull(),
  status: text("status", { enum: ["draft", "ready", "active", "finished", "archived"] }).notNull().default("draft"),
  currentVersion: integer("current_version").notNull().default(0),
  generating: boolean("generating").notNull().default(false),
  error: text("error"),
  createdBy: mktUser("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mktCampaignVersions = pgTable(
  "mkt_campaign_versions",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => mktCampaigns.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: jsonb("content").notNull(),
    source: text("source", { enum: ["ai", "manual"] }).notNull(),
    note: text("note"),
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("mkt_campaign_versions_uq").on(t.campaignId, t.version)],
);

/** Resultados de campanha informados pelo administrador (sem integração de anúncios/e-mail). */
export const mktCampaignResults = pgTable(
  "mkt_campaign_results",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => mktCampaigns.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    source: text("source").notNull(),
    note: text("note"),
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("mkt_campaign_results_idx").on(t.campaignId, t.date)],
);

export const mktCompetitors = pgTable("mkt_competitors", {
  id: id(),
  name: text("name").notNull(),
  website: text("website").notNull(),
  urls: jsonb("urls").notNull().default(sql`'[]'::jsonb`),
  notes: text("notes").notNull().default(""),
  createdBy: mktUser("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const mktCompetitorAnalyses = pgTable(
  "mkt_competitor_analyses",
  {
    id: id(),
    competitorId: uuid("competitor_id").notNull().references(() => mktCompetitors.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull(),
    pages: jsonb("pages").notNull().default(sql`'[]'::jsonb`),
    data: jsonb("data"),
    error: text("error"),
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("mkt_competitor_analyses_idx").on(t.competitorId, t.createdAt)],
);

export const mktReports = pgTable(
  "mkt_reports",
  {
    id: id(),
    kind: text("kind", { enum: ["daily", "weekly", "monthly", "custom"] }).notNull(),
    title: text("title").notNull(),
    periodFrom: text("period_from").notNull(),
    periodTo: text("period_to").notNull(),
    status: text("status", { enum: ["running", "done", "failed"] }).notNull(),
    data: jsonb("data"),
    error: text("error"),
    /** null = gerado automaticamente pelo agendador. */
    createdBy: mktUser("created_by"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("mkt_reports_created_idx").on(t.createdAt), uniqueIndex("mkt_reports_auto_uq").on(t.kind, t.periodFrom, t.periodTo).where(sql`created_by IS NULL`)],
);

/** Recomendações (com justificativa, impacto esperado e prioridade) e a decisão do administrador. */
export const mktRecommendations = pgTable(
  "mkt_recommendations",
  {
    id: id(),
    sourceType: text("source_type", { enum: ["analysis", "report", "competitor"] }).notNull(),
    sourceId: uuid("source_id").notNull(),
    area: text("area").notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    expectedImpact: text("expected_impact").notNull(),
    priority: text("priority", { enum: ["high", "medium", "low"] }).notNull(),
    evidence: jsonb("evidence").notNull().default(sql`'[]'::jsonb`),
    status: text("status", { enum: ["open", "accepted", "dismissed", "done"] }).notNull().default("open"),
    decidedBy: mktUser("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [index("mkt_recommendations_status_idx").on(t.status, t.createdAt)],
);

/** Ações que exigem aprovação do administrador (preços, planos, promoções, envios, publicações, despesas). */
export const mktActions = pgTable(
  "mkt_actions",
  {
    id: id(),
    type: text("type", { enum: ["price_change", "plan_change", "promotion", "send_campaign", "publish_content", "commercial_setting", "expense"] }).notNull(),
    title: text("title").notNull(),
    rationale: text("rationale").notNull(),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    origin: text("origin").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
    requestedBy: mktUser("requested_by"),
    decidedBy: mktUser("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
  },
  (t) => [index("mkt_actions_status_idx").on(t.status, t.createdAt)],
);

/** Auditoria: consultas e ações administrativas relevantes. */
export const mktAudit = pgTable(
  "mkt_audit",
  {
    id: id(),
    userId: mktUser("user_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: text("detail").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("mkt_audit_created_idx").on(t.createdAt)],
);

/* ---------------- Desktop Automation (Bloco 24) ----------------
 * Aplicativo desktop e extensão de navegador pareados por código de uso único; o servidor guarda
 * só o hash do token do dispositivo. Execuções são pessoais (usuário + workspace), com etapas de um
 * catálogo fechado de operações, aprovações e registro completo. Nada roda sem dispositivo real.
 */
export const autoPairCodes = pgTable(
  "auto_pair_codes",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["desktop", "browser"] }).notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("auto_pair_codes_hash_uq").on(t.codeHash), index("auto_pair_codes_user_idx").on(t.userId, t.createdAt)],
);

export const autoDevices = pgTable(
  "auto_devices",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["desktop", "browser"] }).notNull(),
    name: text("name").notNull(),
    platform: text("platform").notNull().default(""),
    appVersion: text("app_version").notNull().default(""),
    /** SHA-256 do token (o token em si só existe no dispositivo). */
    tokenHash: text("token_hash").notNull(),
    tokenPrefix: text("token_prefix").notNull(),
    capabilities: jsonb("capabilities").notNull().default(sql`'[]'::jsonb`),
    /** Pastas escolhidas no próprio computador: [{ id, label, path, access }]. */
    roots: jsonb("roots").notNull().default(sql`'[]'::jsonb`),
    /** Pausa local informada pelo dispositivo (botão "Pausar tudo"). */
    paused: boolean("paused").notNull().default(false),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("auto_devices_token_uq").on(t.tokenHash), index("auto_devices_user_idx").on(t.userId)],
);

export const autoPolicies = pgTable(
  "auto_policies",
  {
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    autonomy: text("autonomy", { enum: ["manual", "supervised", "limited"] }).notNull().default("manual"),
    rules: jsonb("rules").notNull().default(sql`'{}'::jsonb`),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const autoAutomations = pgTable(
  "auto_automations",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    agentSlug: text("agent_slug").notNull(),
    steps: jsonb("steps").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("auto_automations_user_idx").on(t.userId)],
);

export const autoExecutions = pgTable(
  "auto_executions",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    agentSlug: text("agent_slug").notNull(),
    agentName: text("agent_name").notNull(),
    title: text("title").notNull(),
    request: text("request").notNull().default(""),
    /** Ambientes usados (desktop, browser, server). */
    apps: jsonb("apps").notNull().default(sql`'[]'::jsonb`),
    desktopDeviceId: uuid("desktop_device_id").references(() => autoDevices.id, { onDelete: "set null" }),
    browserDeviceId: uuid("browser_device_id").references(() => autoDevices.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    taskId: uuid("task_id").references(() => workTasks.id, { onDelete: "set null" }),
    automationId: uuid("automation_id").references(() => autoAutomations.id, { onDelete: "set null" }),
    completeTask: boolean("complete_task").notNull().default(false),
    status: text("status", { enum: ["planning", "queued", "awaiting_approval", "running", "paused", "completed", "failed", "cancelled"] }).notNull(),
    statusReason: text("status_reason"),
    permissions: jsonb("permissions").notNull().default(sql`'[]'::jsonb`),
    autonomy: text("autonomy").notNull(),
    summary: text("summary").notNull().default(""),
    result: jsonb("result"),
    error: text("error"),
    idempotencyKey: text("idempotency_key"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("auto_executions_user_idx").on(t.userId, t.createdAt),
    index("auto_executions_status_idx").on(t.status),
    uniqueIndex("auto_executions_idem_uq").on(t.userId, t.idempotencyKey),
  ],
);

export const autoSteps = pgTable(
  "auto_steps",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id").notNull().references(() => autoExecutions.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    op: text("op").notNull(),
    target: text("target", { enum: ["desktop", "browser", "server"] }).notNull(),
    category: text("category").notNull(),
    params: jsonb("params").notNull(),
    why: text("why").notNull().default(""),
    /** auto = pode rodar sem pedir; approval = precisa de aprovação antes. */
    gate: text("gate", { enum: ["auto", "approval"] }).notNull(),
    approved: boolean("approved").notNull().default(false),
    status: text("status", { enum: ["pending", "running", "done", "failed", "skipped", "cancelled"] }).notNull().default("pending"),
    claimId: text("claim_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    result: jsonb("result"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("auto_steps_exec_idx_uq").on(t.executionId, t.idx), index("auto_steps_status_idx").on(t.status)],
);

export const autoApprovals = pgTable(
  "auto_approvals",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id").notNull().references(() => autoExecutions.id, { onDelete: "cascade" }),
    stepIds: jsonb("step_ids").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "cancelled"] }).notNull().default("pending"),
    decidedVia: text("decided_via"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("auto_approvals_user_idx").on(t.userId, t.status)],
);

export const autoAudit = pgTable(
  "auto_audit",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    executionId: uuid("execution_id").references(() => autoExecutions.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => autoDevices.id, { onDelete: "set null" }),
    agentSlug: text("agent_slug"),
    actor: text("actor", { enum: ["user", "agent", "device", "system"] }).notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("auto_audit_user_idx").on(t.userId, t.createdAt), index("auto_audit_exec_idx").on(t.executionId)],
);

/* =====================================================================
 * Plans & Credits (Bloco 25)
 * Catálogo (planos, pacotes, regras) é configuração da plataforma: leitura
 * para app_user, escrita só pelo servidor (papel de sistema) em rotas de
 * administrador. Carteira, lotes e reservas só mudam por funções do banco
 * (débito/reserva/liberação do próprio workspace) ou pelo sistema.
 * ===================================================================== */

export const billingPlans = pgTable("billing_plans", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  priceCents: integer("price_cents"),
  currency: text("currency").notNull().default("BRL"),
  interval: text("interval", { enum: ["month", "year"] }).notNull().default("month"),
  intervalCount: integer("interval_count").notNull().default(1),
  credits: integer("credits").notNull().default(0),
  limits: jsonb("limits").notNull().default(sql`'{}'::jsonb`),
  features: text("features").array().notNull().default(sql`'{}'::text[]`),
  agents: text("agents").array().notNull().default(sql`'{*}'::text[]`),
  restrictions: text("restrictions").notNull().default(""),
  rollover: boolean("rollover").notNull().default(false),
  status: text("status", { enum: ["draft", "active", "inactive", "archived"] }).notNull().default("draft"),
  isDefault: boolean("is_default").notNull().default(false),
  sort: integer("sort").notNull().default(0),
  stripeProductId: text("stripe_product_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const billingPacks = pgTable("billing_packs", {
  id: id(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  credits: integer("credits").notNull(),
  priceCents: integer("price_cents"),
  currency: text("currency").notNull().default("BRL"),
  validityDays: integer("validity_days"),
  rules: jsonb("rules").notNull().default(sql`'{}'::jsonb`),
  status: text("status", { enum: ["active", "inactive", "archived"] }).notNull().default("inactive"),
  sort: integer("sort").notNull().default(0),
  stripeProductId: text("stripe_product_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Regras e tabelas (créditos por recurso, custos de provedores, contratação). Uma linha: id = "main". */
export const billingSettings = pgTable("billing_settings", {
  id: text("id").primaryKey(),
  data: jsonb("data").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
});

/** Saldo materializado (soma dos lotes − dívida). Travado com FOR UPDATE em cada movimento. */
export const creditWallets = pgTable("credit_wallets", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
  balance: integer("balance").notNull().default(0),
  /** Consumo que excedeu os lotes (operação já realizada no provedor); quitado pela próxima concessão. */
  debt: integer("debt").notNull().default(0),
  updatedAt: updatedAt(),
});

/** Lotes de créditos (plano, pacote, ajuste) com validade; o consumo usa primeiro os que vencem antes. */
export const creditLots = pgTable(
  "credit_lots",
  {
    id: id(),
    workspaceId: wsRef(),
    source: text("source", { enum: ["plan", "pack", "adjustment", "legacy", "refund"] }).notNull(),
    ref: text("ref"),
    granted: integer("granted").notNull(),
    remaining: integer("remaining").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    paymentId: uuid("payment_id"),
    createdAt: createdAt(),
  },
  (t) => [index("credit_lots_ws_idx").on(t.workspaceId, t.expiresAt)],
);

/** Reservas: o custo previsto fica separado antes da operação; é liquidado (consumo real) ou liberado (falha). */
export const creditHolds = pgTable(
  "credit_holds",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").references(() => users.id),
    amount: integer("amount").notNull(),
    resource: text("resource").notNull(),
    purpose: text("purpose").notNull(),
    agentSlug: text("agent_slug"),
    projectId: uuid("project_id"),
    status: text("status", { enum: ["held", "settled", "released", "expired"] }).notNull().default("held"),
    reason: text("reason"),
    settledAmount: integer("settled_amount"),
    key: text("key"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("credit_holds_ws_idx").on(t.workspaceId, t.status), uniqueIndex("credit_holds_key_uq").on(t.workspaceId, t.key)],
);

/** Assinatura atual do workspace (uma por conta). */
export const billingSubscriptions = pgTable("billing_subscriptions", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().unique().references(() => workspaces.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").notNull().references(() => billingPlans.id),
  status: text("status", { enum: ["active", "pending", "past_due", "canceled", "expired", "processing"] }).notNull(),
  periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
  periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  pendingPlanId: uuid("pending_plan_id").references(() => billingPlans.id),
  provider: text("provider", { enum: ["none", "stripe"] }).notNull().default("none"),
  providerCustomerId: text("provider_customer_id"),
  providerSubscriptionId: text("provider_subscription_id").unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  canceledAt: timestamp("canceled_at", { withTimezone: true }),
});

/** Pagamentos (assinatura e pacotes). Só o webhook assinado do provedor marca como pago. */
export const billingPayments = pgTable(
  "billing_payments",
  {
    id: id(),
    workspaceId: wsRef(),
    userId: uuid("user_id").references(() => users.id),
    kind: text("kind", { enum: ["subscription", "pack"] }).notNull(),
    status: text("status", { enum: ["pending", "processing", "paid", "failed", "canceled", "refunded"] }).notNull().default("pending"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    description: text("description").notNull(),
    planId: uuid("plan_id").references(() => billingPlans.id),
    packId: uuid("pack_id").references(() => billingPacks.id),
    provider: text("provider").notNull().default("stripe"),
    checkoutSessionId: text("checkout_session_id").unique(),
    checkoutUrl: text("checkout_url"),
    paymentIntentId: text("payment_intent_id"),
    invoiceId: text("invoice_id").unique(),
    invoiceNumber: text("invoice_number"),
    invoiceUrl: text("invoice_url"),
    invoicePdf: text("invoice_pdf"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    creditsGranted: integer("credits_granted").notNull().default(0),
    failureReason: text("failure_reason"),
    idempotencyKey: text("idempotency_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (t) => [index("billing_payments_ws_idx").on(t.workspaceId, t.createdAt), uniqueIndex("billing_payments_idem_uq").on(t.workspaceId, t.idempotencyKey)],
);

/** Eventos de webhook já processados (idempotência: o mesmo evento nunca é aplicado duas vezes). */
export const billingWebhookEvents = pgTable("billing_webhook_events", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  type: text("type").notNull(),
  status: text("status", { enum: ["processed", "ignored", "failed"] }).notNull(),
  error: text("error"),
  receivedAt: createdAt(),
});

/** Auditoria administrativa (planos, pacotes, regras, ajustes de saldo, custos confirmados). */
export const billingAudit = pgTable(
  "billing_audit",
  {
    id: id(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    target: text("target").notNull(),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("billing_audit_created_idx").on(t.createdAt)],
);

/** Custos CONFIRMADOS pelos provedores (faturas informadas pelo administrador). */
export const providerCostEntries = pgTable(
  "provider_cost_entries",
  {
    id: id(),
    provider: text("provider").notNull(),
    service: text("service").notNull(),
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    /** Valor em micro-unidades da moeda. */
    amountMicro: bigint("amount_micro", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    reference: text("reference").notNull().default(""),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("provider_cost_entries_period_idx").on(t.periodStart)],
);

/* ---------------- Admin Panel (Bloco 26) ----------------
 * Somente o servidor (sistema) lê e grava estas tabelas; app_user não tem acesso.
 * Auditoria, eventos de segurança e versões de configuração são SOMENTE INCLUSÃO
 * (gatilho recusa UPDATE/DELETE) e a auditoria é encadeada por hash.
 */

/** Auditoria administrativa imutável, encadeada (hash = sha256(hash anterior + conteúdo)). */
export const adminAudit = pgTable(
  "admin_audit",
  {
    id: id(),
    seq: bigserial("seq", { mode: "number" }).notNull(),
    actorUserId: uuid("actor_user_id"),
    /** Quem agiu, como texto (nome/e-mail no momento, "servidor (CLI)" ou "sistema"). */
    actorLabel: text("actor_label").notNull(),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    summary: text("summary").notNull(),
    /** Estado anterior e posterior (sem segredos: higienizados antes de gravar). */
    before: jsonb("before"),
    after: jsonb("after"),
    ipHash: text("ip_hash"),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("admin_audit_seq_idx").on(t.seq), index("admin_audit_target_idx").on(t.targetType, t.targetId), index("admin_audit_created_idx").on(t.createdAt)],
);

/** Eventos de segurança (tentativas não autorizadas, contas suspensas, alterações de permissão). */
export const securityEvents = pgTable(
  "security_events",
  {
    id: id(),
    kind: text("kind").notNull(),
    severity: text("severity", { enum: ["info", "warning", "critical"] }).notNull(),
    userId: uuid("user_id"),
    method: text("method"),
    path: text("path"),
    status: integer("status"),
    ipHash: text("ip_hash"),
    detail: text("detail").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("security_events_created_idx").on(t.createdAt), index("security_events_user_idx").on(t.userId, t.createdAt)],
);

/** Erros e falhas do sistema, agrupados por assinatura enquanto abertos. */
export const platformIncidents = pgTable(
  "platform_incidents",
  {
    id: id(),
    fingerprint: text("fingerprint").notNull(),
    severity: text("severity", { enum: ["warning", "error", "critical"] }).notNull(),
    source: text("source").notNull(),
    code: text("code").notNull(),
    message: text("message").notNull(),
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
    occurrences: integer("occurrences").notNull().default(1),
    firstAt: timestamp("first_at", { withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolution: text("resolution"),
  },
  (t) => [uniqueIndex("platform_incidents_open_idx").on(t.fingerprint).where(sql`status = 'open'`), index("platform_incidents_last_idx").on(t.lastAt)],
);

/** Verificações reais das integrações (chamadas leves às APIs oficiais). */
export const integrationChecks = pgTable(
  "integration_checks",
  {
    id: id(),
    provider: text("provider").notNull(),
    state: text("state", { enum: ["ok", "degraded", "down", "not_configured", "not_integrated", "disabled"] }).notNull(),
    latencyMs: integer("latency_ms"),
    detail: text("detail").notNull().default(""),
    error: text("error"),
    checkedBy: uuid("checked_by"),
    createdAt: createdAt(),
  },
  (t) => [index("integration_checks_provider_idx").on(t.provider, t.createdAt)],
);

/** Configurações globais da plataforma (versão atual). */
export const platformSettings = pgTable("platform_settings", {
  id: text("id").primaryKey(),
  data: jsonb("data").notNull(),
  version: integer("version").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

/** Histórico imutável das configurações (auditoria e reversão). */
export const platformSettingsVersions = pgTable("platform_settings_versions", {
  version: integer("version").primaryKey(),
  data: jsonb("data").notNull(),
  changedBy: uuid("changed_by"),
  reason: text("reason").notNull().default(""),
  restoredFrom: integer("restored_from"),
  createdAt: createdAt(),
});

/** Execuções da recuperação automática/manual após falhas. */
export const recoveryRuns = pgTable(
  "recovery_runs",
  {
    id: id(),
    trigger: text("trigger", { enum: ["boot", "manual", "scheduled"] }).notNull(),
    triggeredBy: uuid("triggered_by"),
    ok: boolean("ok").notNull(),
    results: jsonb("results").notNull().default(sql`'[]'::jsonb`),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("recovery_runs_started_idx").on(t.startedAt)],
);

/** Cópias de segurança do banco embarcado (arquivos em DATA_DIR/backups). */
export const platformBackups = pgTable(
  "platform_backups",
  {
    id: id(),
    fileName: text("file_name").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    kind: text("kind", { enum: ["manual", "scheduled"] }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("platform_backups_created_idx").on(t.createdAt)],
);

/* ---------------- Segurança, privacidade e permissões (Bloco 28) ---------------- */

/** Senha do usuário (hash scrypt com sal e parâmetros; nunca o texto). Sem acesso para app_user. */
export const authCredentials = pgTable("auth_credentials", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

/** Sessões no servidor: o cookie guarda só um segredo aleatório; aqui fica o hash. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** Token anti-CSRF ligado à sessão (enviado em cabeçalho nas requisições que alteram dados). */
    csrfToken: text("csrf_token").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    ipHash: text("ip_hash"),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    /** Expiração absoluta (30 dias) e por inatividade (calculada a partir de lastUsedAt). */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Última confirmação de senha (operações sensíveis pedem uma recente). */
    reauthAt: timestamp("reauth_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
  },
  (t) => [index("auth_sessions_user_idx").on(t.userId, t.revokedAt)],
);

/** Tokens de uso único (verificação de e-mail, redefinição de senha): só o hash. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose", { enum: ["verify_email", "reset_password"] }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId, t.purpose)],
);

/** Janelas de limite de tentativas (login, recuperação, cadastro): chave = hash de e-mail/IP. */
export const authRateLimits = pgTable("auth_rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
  count: integer("count").notNull().default(0),
  /** Bloqueio TEMPORÁRIO (nunca permanente automaticamente). */
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: updatedAt(),
});

/** Atividade de segurança visível ao próprio titular (logins, senha, sessões, integrações, exclusões). Só inclusão. */
export const accountActivity = pgTable(
  "account_activity",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id").notNull(),
    kind: text("kind").notNull(),
    detail: text("detail").notNull().default(""),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("account_activity_user_idx").on(t.userId, t.createdAt)],
);

/** Aprovação de operação sensível: o servidor descreve a ação, o titular confirma, o resultado fica registrado. */
export const securityApprovals = pgTable(
  "security_approvals",
  {
    id: id(),
    userId: uuid("user_id").notNull(),
    workspaceId: uuid("workspace_id"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    /** Texto mostrado antes da confirmação (o que vai acontecer). */
    summary: text("summary").notNull(),
    details: jsonb("details").notNull().default(sql`'[]'::jsonb`),
    status: text("status", { enum: ["pending", "approved", "executed", "failed", "rejected", "expired"] }).notNull().default("pending"),
    requiresPassword: boolean("requires_password").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    result: text("result"),
    createdAt: createdAt(),
  },
  (t) => [index("security_approvals_user_idx").on(t.userId, t.createdAt)],
);

/** Exportação dos dados do titular (arquivo temporário com link de prazo curto). */
export const dataExports = pgTable(
  "data_exports",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "ready", "failed", "expired"] }).notNull().default("pending"),
    storageKey: text("storage_key"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    error: text("error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("data_exports_user_idx").on(t.userId, t.createdAt)],
);

/** Registros mantidos após a exclusão da conta por obrigação legal (fiscal), sem conteúdo do usuário. */
export const retainedRecords = pgTable(
  "retained_records",
  {
    id: id(),
    formerUserId: uuid("former_user_id").notNull(),
    kind: text("kind").notNull(),
    data: jsonb("data").notNull(),
    reason: text("reason").notNull(),
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("retained_records_until_idx").on(t.retainUntil)],
);

/** Acessos a conversas compartilhadas por quem não as criou (histórico de acesso). */
export const conversationAccessLog = pgTable(
  "conversation_access_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").notNull(),
    userId: uuid("user_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("conversation_access_conv_idx").on(t.conversationId, t.createdAt)],
);

/* ---------------- Navegação global (Bloco 31) ---------------- */

/** Preferências de interface por usuário (barra lateral, favoritos, recentes, notificações, visualização). */
export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: wsRef(),
  data: jsonb("data").notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
