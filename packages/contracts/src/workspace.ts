import { z } from "zod";
import { AttachmentDTO } from "./ideas";
import { ActivityDTO, ProjectStatus } from "./sigma";
import { CoreTaskStatus } from "./core";

/*
 * Projects & AI Workspace (Bloco 20): projetos como espaço central (dados,
 * conversas, arquivos, agentes, equipes, tarefas, prazos) e o AI Workspace
 * (conversas com modelos e agentes, independentes ou dentro de projetos).
 */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD.");
const Tag = z.string().trim().min(1).max(40);

/* ---------------- Canais ---------------- */

export const ChannelDTO = z.object({ id: z.string(), name: z.string(), handle: z.string().nullable(), projects: z.number() });
export type ChannelDTO = z.infer<typeof ChannelDTO>;
export const ChannelInput = z.object({ name: z.string().trim().min(2).max(80), handle: z.string().trim().max(120).nullable().default(null) });

/* ---------------- Projetos ---------------- */

export const ProjectPreferences = z.object({
  /** Assistente e Sigma podem ler o contexto do projeto nas conversas do projeto. */
  aiContext: z.object({ assistant: z.boolean(), sigma: z.boolean() }).default({ assistant: true, sigma: true }),
  /** Modelo padrão das novas conversas do projeto (nulo = padrão da plataforma). */
  defaultModel: z.string().max(80).nullable().default(null),
});
export type ProjectPreferences = z.infer<typeof ProjectPreferences>;

export const ProjectInput = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(4_000).default(""),
  objectives: z.array(z.string().trim().min(1).max(300)).max(15).default([]),
  category: z.string().trim().max(60).nullable().default(null),
  tags: z.array(Tag).max(15).default([]),
  channelId: z.uuid().nullable().default(null),
  dueDate: Day.nullable().default(null),
});
export type ProjectInput = z.infer<typeof ProjectInput>;
export const UpdateProjectInput = ProjectInput.partial().extend({ preferences: ProjectPreferences.optional() });
export type UpdateProjectInput = z.infer<typeof UpdateProjectInput>;

export const ProjectSummaryDTO = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string().nullable(),
  tags: z.array(z.string()),
  channel: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** Situação da coordenação pelo Sigma. */
  sigmaStatus: ProjectStatus,
  archived: z.boolean(),
  dueDate: z.string().nullable(),
  counts: z.object({ conversations: z.number(), files: z.number(), openTasks: z.number(), agents: z.number(), teams: z.number() }),
  updatedAt: z.string(),
  lastOpenedAt: z.string().nullable(),
});
export type ProjectSummaryDTO = z.infer<typeof ProjectSummaryDTO>;

export const ProjectAgentDTO = z.object({ hireId: z.string(), slug: z.string(), name: z.string(), role: z.string(), kind: z.enum(["marketplace", "custom"]), icon: z.string(), available: z.boolean() });
export type ProjectAgentDTO = z.infer<typeof ProjectAgentDTO>;

export const ProjectDetailDTO = ProjectSummaryDTO.extend({
  objectives: z.array(z.string()),
  preferences: ProjectPreferences,
  agents: z.array(ProjectAgentDTO),
  teams: z.array(z.object({ id: z.string(), name: z.string(), status: z.enum(["active", "paused", "archived"]), members: z.array(z.string()) })),
  createdAt: z.string(),
  canWrite: z.boolean(),
});
export type ProjectDetailDTO = z.infer<typeof ProjectDetailDTO>;

export const ProjectListQuery = z.object({
  q: z.string().max(200).optional(),
  channelId: z.uuid().optional(),
  category: z.string().max(60).optional(),
  tag: z.string().max(40).optional(),
  agentSlug: z.string().max(80).optional(),
  archived: z.enum(["only", "include", "exclude"]).default("exclude"),
  sort: z.enum(["updated", "recent", "name", "due"]).default("updated"),
});

/** Análise do projeto pelo Sigma: tarefas e quem pode contribuir (só agentes/equipes reais). */
export const SigmaProjectAnalysisOutput = z.object({
  summary: z.string().describe("Situação do projeto em 2–4 frases"),
  suggestedTasks: z.array(z.object({ title: z.string(), description: z.string(), agentSlug: z.string().nullable().describe("Slug de um agente da lista, ou null para o usuário"), priority: z.enum(["high", "medium", "low"]) })).max(8),
  recommendedAgents: z.array(z.object({ agentSlug: z.string(), reason: z.string() })).max(6),
  recommendedTeams: z.array(z.object({ teamId: z.string(), reason: z.string() })).max(3),
  risks: z.array(z.string()).max(5),
});
export const SigmaProjectAnalysisDTO = z.object({
  summary: z.string(),
  suggestedTasks: z.array(z.object({ title: z.string(), description: z.string(), agentSlug: z.string().nullable(), agentName: z.string().nullable(), priority: z.enum(["high", "medium", "low"]) })),
  recommendedAgents: z.array(z.object({ agentSlug: z.string(), name: z.string(), reason: z.string(), hired: z.boolean(), authorized: z.boolean(), hireId: z.string().nullable() })),
  recommendedTeams: z.array(z.object({ teamId: z.string(), name: z.string(), reason: z.string(), attached: z.boolean() })),
  risks: z.array(z.string()),
  createdAt: z.string(),
});
export type SigmaProjectAnalysisDTO = z.infer<typeof SigmaProjectAnalysisDTO>;

/* ---------------- Conversas (AI Workspace) ---------------- */

export const ConversationAgentDTO = z.object({ slug: z.string(), name: z.string(), kind: z.enum(["assistant", "sigma", "marketplace", "custom"]), icon: z.string(), available: z.boolean() });
export type ConversationAgentDTO = z.infer<typeof ConversationAgentDTO>;

export const MessageDTO = z.object({
  id: z.string(),
  seq: z.number(),
  role: z.enum(["user", "assistant", "system"]),
  kind: z.enum(["chat", "event", "continue"]),
  content: z.string(),
  attachments: z.array(AttachmentDTO),
  agentSlug: z.string().nullable(),
  agentName: z.string().nullable(),
  status: z.enum(["complete", "generating", "error", "stopped"]),
  error: z.string().nullable(),
  model: z.string().nullable(),
  credits: z.number().nullable(),
  createdAt: z.string(),
});
export type MessageDTO = z.infer<typeof MessageDTO>;

export const ConversationSummaryDTO = z.object({
  id: z.string(),
  title: z.string(),
  origin: z.enum(["marketplace", "workspace"]),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  agent: ConversationAgentDTO,
  model: z.string().nullable(),
  archived: z.boolean(),
  generating: z.boolean(),
  preview: z.string(),
  updatedAt: z.string(),
});
export type ConversationSummaryDTO = z.infer<typeof ConversationSummaryDTO>;

export const ConversationDTO = ConversationSummaryDTO.extend({
  participants: z.array(ConversationAgentDTO),
  messages: z.array(MessageDTO),
  /** Há mensagens mais antigas (carregadas sob demanda). */
  hasMore: z.boolean(),
  /** Arquivos já anexados na conversa. */
  files: z.array(AttachmentDTO),
});
export type ConversationDTO = z.infer<typeof ConversationDTO>;

export const ConversationListQuery = z.object({
  q: z.string().max(200).optional(),
  projectId: z.uuid().optional(),
  /** "none" = só conversas sem projeto. */
  scope: z.enum(["all", "none", "project"]).default("all"),
  agentSlug: z.string().max(80).optional(),
  archived: z.enum(["only", "include", "exclude"]).default("exclude"),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});

export const NewConversationInput = z.object({
  text: z.string().max(40_000).default(""),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
  /** "assistant" (modelo), "sigma" ou slug de agente contratado. */
  agentSlug: z.string().max(80).default("assistant"),
  model: z.string().max(80).nullable().default(null),
  participants: z.array(z.string().max(80)).max(6).default([]),
  projectId: z.uuid().nullable().default(null),
});
export type NewConversationInput = z.infer<typeof NewConversationInput>;

export const ConversationMessageInput = z.object({
  text: z.string().max(40_000).default(""),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
  /** Quem responde (responsável ou colaborador). */
  respondAs: z.string().max(80).optional(),
});
export const UpdateConversationInput = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  archived: z.boolean().optional(),
  model: z.string().max(80).nullable().optional(),
  agentSlug: z.string().max(80).optional(),
});
export const AddParticipantInput = z.object({ agentSlug: z.string().max(80).optional(), teamId: z.uuid().optional() }).refine((v) => Boolean(v.agentSlug) !== Boolean(v.teamId), "Informe um agente ou uma equipe.");
export const MessagesPageQuery = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).default(60) });

/** Vincular a um projeto existente (mesma conversa, sem cópia). */
export const LinkConversationInput = z.object({
  projectId: z.uuid(),
  /** Autoriza no projeto os agentes contratados da conversa (para continuarem com o contexto). */
  authorizeAgents: z.boolean().default(true),
  /** Registra um resumo (decisões, resultados, pendências) na memória do projeto — usa IA e créditos. */
  summarize: z.boolean().default(false),
});
export const ConvertConversationInput = ProjectInput.extend({ summarize: z.boolean().default(false) });

/** Rascunho de projeto a partir da conversa (sugerido pela IA; o usuário revisa). */
export const ProjectDraftOutput = z.object({
  name: z.string().max(120),
  description: z.string().max(2_000),
  objectives: z.array(z.string().max(300)).max(8),
  category: z.string().max(60).nullable(),
  tags: z.array(z.string().max(40)).max(8),
});
export type ProjectDraftOutput = z.infer<typeof ProjectDraftOutput>;
export const ConversationSummaryOutput = z.object({
  summary: z.string().describe("O que foi tratado na conversa, em 2–5 frases"),
  decisions: z.array(z.string()).max(10),
  results: z.array(z.string()).max(10).describe("Resultados produzidos (textos, listas, roteiros) — descritos, não copiados"),
  pending: z.array(z.string()).max(10),
});

/* ---------------- Arquivos ---------------- */

export const FILE_CATEGORIES = ["Documentos", "Roteiros", "Imagens", "Vídeos", "Áudios", "Planilhas", "Referências", "Outros"] as const;
/** Categoria inicial de um arquivo pelo tipo (o usuário pode mudar). */
export function categoryOfMime(mime: string): string {
  if (mime.startsWith("image/")) return "Imagens";
  if (mime.startsWith("video/")) return "Vídeos";
  if (mime.startsWith("audio/")) return "Áudios";
  if (mime === "text/csv" || mime.includes("spreadsheet") || mime.includes("excel")) return "Planilhas";
  return "Documentos";
}
export const ProjectFileDTO = z.object({
  id: z.string(),
  fileId: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
  category: z.string(),
  sharedWithAgents: z.boolean(),
  source: z.enum(["upload", "conversation", "sigma", "task"]),
  conversation: z.object({ id: z.string(), title: z.string() }).nullable(),
  version: z.number(),
  /** Como visualizar no navegador. */
  preview: z.enum(["image", "pdf", "video", "audio", "text", "none"]),
  hasText: z.boolean(),
  uploadedBy: z.string(),
  addedAt: z.string(),
});
export type ProjectFileDTO = z.infer<typeof ProjectFileDTO>;
export const FileVersionDTO = z.object({ fileId: z.string(), version: z.number(), name: z.string(), size: z.number(), createdAt: z.string(), current: z.boolean() });
export type FileVersionDTO = z.infer<typeof FileVersionDTO>;
export const UpdateProjectFileInput = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  sharedWithAgents: z.boolean().optional(),
});
export const AttachFilesInput = z.object({ fileIds: z.array(z.uuid()).min(1).max(20), category: z.string().trim().max(60).optional() });

/* ---------------- Tarefas e agenda (SEO Master Workspace) ---------------- */

export const WorkTaskStatus = z.enum(["todo", "in_progress", "done", "cancelled"]);
export const WorkTaskDTO = z.object({
  id: z.string(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  title: z.string(),
  description: z.string(),
  /** Situação efetiva (com agente, acompanha a tarefa do Agent Core). */
  status: WorkTaskStatus,
  priority: z.enum(["high", "medium", "low"]),
  dueDate: z.string().nullable(),
  dueTime: z.string().nullable(),
  overdue: z.boolean(),
  progress: z.number(),
  agent: z.object({ slug: z.string(), name: z.string() }).nullable(),
  coreTask: z.object({ id: z.string(), status: CoreTaskStatus, approvalStage: z.enum(["start", "result"]).nullable(), summary: z.string().nullable() }).nullable(),
  conversation: z.object({ id: z.string(), title: z.string() }).nullable(),
  files: z.array(z.object({ id: z.string(), name: z.string() })),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});
export type WorkTaskDTO = z.infer<typeof WorkTaskDTO>;
export const WorkTaskInput = z.object({
  projectId: z.uuid().nullable().default(null),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(4_000).default(""),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
  dueDate: Day.nullable().default(null),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
  agentSlug: z.string().max(80).nullable().default(null),
  conversationId: z.uuid().nullable().default(null),
  fileIds: z.array(z.uuid()).max(10).default([]),
});
export const UpdateWorkTaskInput = WorkTaskInput.omit({ projectId: true }).partial().extend({ status: WorkTaskStatus.optional(), progress: z.number().int().min(0).max(100).optional() });
export const WorkTaskQuery = z.object({ projectId: z.uuid().optional(), status: z.enum(["open", "done", "all"]).default("all"), from: Day.optional(), to: Day.optional() });

export const CalendarItemDTO = z.object({
  id: z.string(),
  date: z.string(),
  time: z.string().nullable(),
  kind: z.enum(["task", "agent_task", "sigma_task", "project_due"]),
  title: z.string(),
  status: z.string(),
  done: z.boolean(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(),
  href: z.string(),
});
export type CalendarItemDTO = z.infer<typeof CalendarItemDTO>;
export const CalendarQuery = z.object({ from: Day, to: Day, projectId: z.uuid().optional() });

/* ---------------- Notificações, atividade e busca ---------------- */

export const NotificationDTO = z.object({ id: z.string(), kind: z.string(), title: z.string(), body: z.string(), href: z.string().nullable(), project: z.object({ id: z.string(), name: z.string() }).nullable(), read: z.boolean(), createdAt: z.string() });
export type NotificationDTO = z.infer<typeof NotificationDTO>;

export const WorkspaceActivityDTO = ActivityDTO.extend({ actorName: z.string(), project: z.object({ id: z.string(), name: z.string() }).nullable() });
export type WorkspaceActivityDTO = z.infer<typeof WorkspaceActivityDTO>;

export const SearchQuery = z.object({
  q: z.string().trim().min(2).max(200),
  type: z.enum(["all", "projects", "conversations", "files"]).default("all"),
  projectId: z.uuid().optional(),
  channelId: z.uuid().optional(),
  agentSlug: z.string().max(80).optional(),
  category: z.string().max(60).optional(),
  from: Day.optional(),
  to: Day.optional(),
});
export const SearchResultsDTO = z.object({
  projects: z.array(ProjectSummaryDTO),
  conversations: z.array(z.object({ id: z.string(), title: z.string(), snippet: z.string(), project: z.object({ id: z.string(), name: z.string() }).nullable(), agentName: z.string(), updatedAt: z.string() })),
  files: z.array(z.object({ id: z.string(), fileId: z.string(), name: z.string(), mimeType: z.string(), category: z.string(), project: z.object({ id: z.string(), name: z.string() }), snippet: z.string().nullable(), addedAt: z.string() })),
});
export type SearchResultsDTO = z.infer<typeof SearchResultsDTO>;

/** Painel do workspace: recentes, chats em andamento, prazos e notificações. */
export const WorkspaceHomeDTO = z.object({
  recentProjects: z.array(ProjectSummaryDTO),
  activeConversations: z.array(ConversationSummaryDTO),
  upcoming: z.array(CalendarItemDTO),
  unreadNotifications: z.number(),
});
export type WorkspaceHomeDTO = z.infer<typeof WorkspaceHomeDTO>;
