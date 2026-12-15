import { z } from "zod";

/* =====================================================================
 * Navegação global (Bloco 31): pesquisa unificada, preferências por
 * usuário, atividades em andamento e categorias de notificação.
 * ===================================================================== */

export const GLOBAL_SEARCH_CATEGORIES = ["projects", "conversations", "agents", "teams", "tasks", "files", "knowledge", "channels", "videos", "settings"] as const;
export type GlobalSearchCategory = (typeof GLOBAL_SEARCH_CATEGORIES)[number];
export const GLOBAL_SEARCH_LABELS: Record<GlobalSearchCategory, string> = {
  projects: "Projetos",
  conversations: "Conversas",
  agents: "Agentes",
  teams: "Equipes",
  tasks: "Tarefas",
  files: "Arquivos",
  knowledge: "Conhecimento",
  channels: "Canais",
  videos: "Vídeos",
  settings: "Configurações",
};

export const GlobalSearchQuery = z.object({
  q: z.string().trim().min(2, "Digite ao menos 2 caracteres.").max(200),
  category: z.enum(["all", ...GLOBAL_SEARCH_CATEGORIES]).default("all"),
  sort: z.enum(["relevance", "date"]).default("relevance"),
  limit: z.coerce.number().int().min(1).max(50).default(8),
});
export type GlobalSearchQuery = z.infer<typeof GlobalSearchQuery>;

export const GlobalSearchHitDTO = z.object({
  category: z.enum(GLOBAL_SEARCH_CATEGORIES),
  id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  snippet: z.string().nullable(),
  href: z.string(),
  updatedAt: z.string().nullable(),
  score: z.number(),
});
export type GlobalSearchHitDTO = z.infer<typeof GlobalSearchHitDTO>;

export const GlobalSearchDTO = z.object({
  q: z.string(),
  items: z.array(GlobalSearchHitDTO),
  /** Total encontrado por categoria (antes do limite). */
  counts: z.record(z.string(), z.number()),
  /** Categorias que não puderam ser consultadas (falha isolada não derruba a pesquisa). */
  unavailable: z.array(z.object({ category: z.enum(GLOBAL_SEARCH_CATEGORIES), reason: z.string() })),
});
export type GlobalSearchDTO = z.infer<typeof GlobalSearchDTO>;

/* ---------------- Notificações: categorias ---------------- */

export const NOTIFICATION_CATEGORIES = ["approvals", "agents", "tasks", "projects", "files", "integrations", "reports", "system"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, { label: string; description: string; mutable: boolean }> = {
  approvals: { label: "Aprovações", description: "Agentes, Sigma e automações aguardando sua decisão.", mutable: false },
  agents: { label: "Execuções de agentes", description: "Tarefas de agentes concluídas ou com erro.", mutable: true },
  tasks: { label: "Tarefas e prazos", description: "Atribuições, comentários, conclusões, lembretes e prazos próximos.", mutable: true },
  projects: { label: "Projetos", description: "Atualizações de projetos coordenados pelo Sigma.", mutable: true },
  files: { label: "Arquivos", description: "Falhas no processamento ou bloqueio de arquivos enviados.", mutable: true },
  integrations: { label: "Integrações", description: "Conexões que foram desconectadas ou precisam ser refeitas.", mutable: true },
  reports: { label: "Relatórios", description: "Relatórios e resumos periódicos disponíveis.", mutable: true },
  system: { label: "Segurança e sistema", description: "Alertas de segurança da conta e avisos da plataforma.", mutable: false },
};

/** Categoria de um tipo de notificação (os tipos são gravados pelos módulos). */
export function notificationCategory(kind: string): NotificationCategory {
  if (kind === "system") return "system";
  if (kind === "automation" || /awaiting|approval/.test(kind)) return "approvals";
  if (kind.startsWith("agent_task")) return "agents";
  if (kind.startsWith("sigma_")) return "projects";
  if (kind.startsWith("file_")) return "files";
  if (kind.startsWith("integration_")) return "integrations";
  if (kind.startsWith("report_") || kind === "spy_report") return "reports";
  if (kind.startsWith("task_") || kind === "reminder" || kind === "project_due") return "tasks";
  return "system";
}

/* ---------------- Preferências por usuário ---------------- */

export const NAV_SIDEBAR_GROUPS = ["inicio", "criar", "agentes", "crescer", "negocio", "sistema"] as const;

export const UserPreferencesDTO = z.object({
  sidebar: z
    .object({
      /** Grupos recolhidos da barra lateral. */
      collapsedGroups: z.array(z.string().max(40)).max(20).default([]),
    })
    .default({ collapsedGroups: [] }),
  /** Módulos favoritos (slugs de rotas da plataforma). */
  favorites: z.array(z.string().max(60).regex(/^[a-z0-9-]*$/)).max(20).default([]),
  /** Módulos visitados recentemente (mais recente primeiro). */
  recentModules: z.array(z.string().max(60).regex(/^[a-z0-9-]*$/)).max(8).default([]),
  notifications: z
    .object({
      /** Categorias silenciadas dentro da plataforma (aprovações e segurança não podem ser silenciadas). */
      muted: z.array(z.enum(NOTIFICATION_CATEGORIES)).max(NOTIFICATION_CATEGORIES.length).default([]),
    })
    .default({ muted: [] }),
  view: z
    .object({
      density: z.enum(["comfortable", "compact"]).default("comfortable"),
      reduceMotion: z.boolean().default(false),
    })
    .default({ density: "comfortable", reduceMotion: false }),
});
export type UserPreferencesDTO = z.infer<typeof UserPreferencesDTO>;
/** Atualização parcial: cada grupo enviado substitui o grupo salvo (sem valores padrão, para não apagar o resto). */
const Slug = z.string().max(60).regex(/^[a-z0-9-]*$/, "Módulo inválido.");
export const UserPreferencesPatch = z.object({
  sidebar: z.object({ collapsedGroups: z.array(z.string().max(40)).max(20) }).optional(),
  favorites: z.array(Slug).max(20).optional(),
  recentModules: z.array(Slug).max(8).optional(),
  notifications: z.object({ muted: z.array(z.enum(NOTIFICATION_CATEGORIES)).max(NOTIFICATION_CATEGORIES.length) }).optional(),
  view: z.object({ density: z.enum(["comfortable", "compact"]), reduceMotion: z.boolean() }).partial().optional(),
});
export type UserPreferencesPatch = z.infer<typeof UserPreferencesPatch>;
/** Registro de visita a um módulo (alimenta "Módulos recentes"). */
export const VisitModuleInput = z.object({ slug: z.string().max(60).regex(/^[a-z0-9-]*$/) });

/* ---------------- Atividades em andamento ---------------- */

export const RunningActivityDTO = z.object({
  id: z.string(),
  kind: z.enum(["agent", "file", "knowledge", "visual", "voice", "shorts", "spyseo", "analytics", "automation"]),
  title: z.string(),
  detail: z.string(),
  status: z.enum(["queued", "running", "awaiting_approval"]),
  href: z.string(),
  startedAt: z.string(),
});
export type RunningActivityDTO = z.infer<typeof RunningActivityDTO>;
export const RunningActivitiesDTO = z.object({ items: z.array(RunningActivityDTO), total: z.number(), awaitingApproval: z.number() });
export type RunningActivitiesDTO = z.infer<typeof RunningActivitiesDTO>;

/* ---------------- Painel inicial (Dashboard) ---------------- */

export const HomeDashboardDTO = z.object({
  greeting: z.string(),
  counts: z.object({ projects: z.number(), openTasks: z.number(), overdueTasks: z.number(), agents: z.number(), teams: z.number(), files: z.number(), unreadNotifications: z.number() }),
  recentProjects: z.array(z.object({ id: z.string(), name: z.string(), updatedAt: z.string(), openTasks: z.number() })),
  recentConversations: z.array(z.object({ id: z.string(), title: z.string(), agentName: z.string(), project: z.object({ id: z.string(), name: z.string() }).nullable(), updatedAt: z.string() })),
  dueSoon: z.array(z.object({ id: z.string(), title: z.string(), dueDate: z.string(), project: z.object({ id: z.string(), name: z.string() }).nullable(), overdue: z.boolean() })),
  credits: z.object({ balance: z.number(), unlimited: z.boolean() }).nullable(),
});
export type HomeDashboardDTO = z.infer<typeof HomeDashboardDTO>;

/* ---------------- Primeiros passos (Bloco 34) ---------------- */

/**
 * Lista de primeiros passos calculada a partir dos dados reais da conta (nada é marcado à mão).
 * `available: false` = a função depende de uma integração que o servidor ainda não tem configurada.
 */
export const OnboardingStepId = z.enum(["channel", "project", "agent", "conversation", "analytics", "knowledge", "telegram"]);
export type OnboardingStepId = z.infer<typeof OnboardingStepId>;
export const OnboardingDTO = z.object({
  steps: z.array(z.object({ id: OnboardingStepId, done: z.boolean(), optional: z.boolean(), available: z.boolean() })),
  completed: z.number(),
  required: z.number(),
});
export type OnboardingDTO = z.infer<typeof OnboardingDTO>;
