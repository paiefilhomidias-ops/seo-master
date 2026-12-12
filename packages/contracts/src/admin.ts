import { z } from "zod";
import type { AdminRole, MktPermission } from "./marketing";

/* =====================================================================
 * Admin Panel (Bloco 26): centro de controle da plataforma.
 * Autorização sempre no backend (nível + permissão). Todos os números vêm do
 * banco ou das APIs oficiais; o que não existe aparece como indisponível.
 * ===================================================================== */

/** Níveis administrativos: permissões padrão e o que cada um pode fazer. */
export const ADMIN_LEVELS: Record<AdminRole, { label: string; rank: number; description: string; defaults: MktPermission[] }> = {
  owner: {
    label: "Proprietário",
    rank: 4,
    description: "Todas as permissões, inclusive gerenciar administradores e baixar cópias de segurança. Definido só na configuração do servidor.",
    defaults: ["financial", "campaigns", "competitors", "decisions", "billing", "users", "users_manage", "agents", "integrations", "security", "settings", "recovery"],
  },
  admin: {
    label: "Administrador",
    rank: 3,
    description: "Opera a plataforma inteira (usuários, planos, agentes, integrações, configurações), mas não gerencia administradores.",
    defaults: ["financial", "campaigns", "competitors", "decisions", "billing", "users", "users_manage", "agents", "integrations", "security", "settings", "recovery"],
  },
  operator: {
    label: "Operador (suporte)",
    rank: 2,
    description: "Suporte e operação: usuários (inclusive suspender), agentes, integrações, logs e recuperação. Sem finanças nem configurações.",
    defaults: ["users", "users_manage", "agents", "integrations", "security", "recovery"],
  },
  analyst: {
    label: "Analista",
    rank: 1,
    description: "Leitura dos indicadores e do Marketing AI; permissões extras só se o proprietário marcar.",
    defaults: [],
  },
};

/* ---------------- Configurações globais ---------------- */

/** Módulos que a administração pode desativar (slug da navegação → prefixos da API). */
export const TOGGLEABLE_MODULES: Record<string, { label: string; prefixes: string[] }> = {
  ideias: { label: "Idea Studio", prefixes: ["/ideas"] },
  canais: { label: "Channel Architect", prefixes: ["/channels", "/channel-sessions"] },
  shorts: { label: "Shorts Architect", prefixes: ["/shorts"] },
  visual: { label: "Visual Studio", prefixes: ["/visual"] },
  narracao: { label: "Voiceover Architect", prefixes: ["/voice"] },
  conhecimento: { label: "Knowledge Studio", prefixes: ["/knowledge"] },
  sigma: { label: "Sigma Agent", prefixes: ["/sigma"] },
  agentes: { label: "Agentes (Marketplace e Studio)", prefixes: ["/agents", "/studio", "/workflows", "/workflow-runs"] },
  equipes: { label: "Equipes", prefixes: ["/teams"] },
  canvas: { label: "Agent Canvas", prefixes: ["/canvas"] },
  metricas: { label: "YouTube Analytics", prefixes: ["/analytics"] },
  spyseo: { label: "SpySEO", prefixes: ["/spyseo"] },
  workspace: { label: "Workspace (tarefas e agenda)", prefixes: ["/workspace"] },
  automacao: { label: "Automação", prefixes: ["/automation"] },
  telegram: { label: "Telegram AI", prefixes: ["/telegram"] },
};

export const PlatformSettings = z.object({
  identity: z.object({ name: z.string().trim().min(2).max(40).default("SEO Master"), tagline: z.string().trim().max(120).default("") }).default({ name: "SEO Master", tagline: "" }),
  modules: z.object({ disabled: z.array(z.string()).default([]) }).default({ disabled: [] }),
  agents: z.object({ disabled: z.array(z.string().max(80)).default([]) }).default({ disabled: [] }),
  usage: z.object({ maxUploadMb: z.number().int().min(1).max(2_048).default(25) }).default({ maxUploadMb: 25 }),
  notifications: z
    .object({ notifyAdminsOnCritical: z.boolean().default(true), unauthorizedAlertThreshold: z.number().int().min(1).max(100).default(5) })
    .default({ notifyAdminsOnCritical: true, unauthorizedAlertThreshold: 5 }),
  security: z.object({ requireReason: z.boolean().default(true) }).default({ requireReason: true }),
  storage: z
    .object({ backupsEnabled: z.boolean().default(true), backupIntervalHours: z.number().int().min(1).max(168).default(24), keepBackups: z.number().int().min(1).max(60).default(7) })
    .default({ backupsEnabled: true, backupIntervalHours: 24, keepBackups: 7 }),
  maintenance: z.object({ enabled: z.boolean().default(false), message: z.string().trim().max(300).default("") }).default({ enabled: false, message: "" }),
  integrations: z
    .object({
      autoCheckMinutes: z.number().int().min(0).max(1_440).default(60),
      /** Integrações desativadas pelo administrador (aplicado no servidor: nenhuma chamada ao provedor). */
      disabled: z.array(z.string().max(40)).default([]),
    })
    .default({ autoCheckMinutes: 60, disabled: [] }),
});
export type PlatformSettings = z.infer<typeof PlatformSettings>;
export const UpdatePlatformSettings = z.object({ settings: PlatformSettings, reason: z.string().trim().max(300).default(""), confirm: z.boolean().default(false) });
export type UpdatePlatformSettings = z.infer<typeof UpdatePlatformSettings>;

/** Estado público (sem segredos) que toda sessão recebe: identidade, módulos desativados e manutenção. */
export type PlatformPublicDTO = { name: string; tagline: string; disabledModules: string[]; maintenance: { enabled: boolean; message: string } };

/* ---------------- Usuários ---------------- */

export const AdminUserQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["all", "active", "inactive", "suspended"]).default("all"),
  plan: z.string().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(25),
});
export type AdminUserQuery = z.infer<typeof AdminUserQuery>;

export type AdminUserRowDTO = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  lastSeenAt: string | null;
  status: "active" | "inactive" | "suspended";
  workspaceId: string | null;
  workspaceName: string | null;
  plan: string;
  subscriptionStatus: string | null;
  creditsConsumed30d: number;
  adminRole: AdminRole | null;
  exempt: boolean;
};

export type AdminUserDetailDTO = AdminUserRowDTO & {
  suspendedAt: string | null;
  suspendedReason: string | null;
  balance: number;
  /** Só contagens: nenhum título, conteúdo, arquivo ou conversa do usuário. */
  counts: { projects: number; tasks: number; agentsHired: number; customAgents: number; teams: number; files: number; storageMb: number; agentRuns30d: number };
  agentsUsed: { slug: string; name: string; runs: number }[];
  adminPermissions: Record<MktPermission, boolean> | null;
  history: AdminAuditDTO[];
};

export const SuspendUserInput = z.object({ reason: z.string().trim().max(500).default(""), confirm: z.literal(true) });
export const ReactivateUserInput = z.object({ reason: z.string().trim().max(500).default(""), confirm: z.literal(true) });
export const UpdateAdminAccessInput = z.object({
  role: z.enum(["admin", "operator", "analyst"]),
  permissions: z.record(z.string(), z.boolean()).default({}),
  reason: z.string().trim().max(300).default(""),
  confirm: z.literal(true),
});
export type UpdateAdminAccessInput = z.infer<typeof UpdateAdminAccessInput>;

/* ---------------- Auditoria, segurança e incidentes ---------------- */

export type AdminAuditDTO = {
  id: string;
  seq: number;
  source: "admin" | "billing" | "marketing";
  at: string;
  actor: string;
  actorRole: string | null;
  action: string;
  target: string | null;
  summary: string;
  before: unknown;
  after: unknown;
};
export type SecurityEventDTO = { id: string; at: string; kind: string; severity: "info" | "warning" | "critical"; user: string | null; method: string | null; path: string | null; status: number | null; detail: string };
export type IncidentDTO = {
  id: string; severity: "warning" | "error" | "critical"; source: string; code: string; message: string; occurrences: number;
  firstAt: string; lastAt: string; status: "open" | "resolved"; resolvedBy: string | null; resolvedAt: string | null; resolution: string | null;
};
export const ResolveIncidentInput = z.object({ resolution: z.string().trim().min(3).max(500) });

/* ---------------- Integrações ---------------- */

export const INTEGRATIONS = ["anthropic", "gemini", "elevenlabs", "manus", "youtube_data", "youtube_analytics", "telegram", "stripe", "storage", "notebooklm"] as const;
export type IntegrationId = (typeof INTEGRATIONS)[number];
/** Integrações de IA que o administrador pode ativar/desativar (aplicado no servidor a cada chamada). */
export const TOGGLEABLE_INTEGRATIONS = ["anthropic", "gemini", "elevenlabs", "manus"] as const;
export type IntegrationState = "ok" | "degraded" | "down" | "not_configured" | "not_integrated" | "disabled";
export type IntegrationModelDTO = { id: string; label: string; capabilities: string[]; available: boolean; inputPerM: number | null; outputPerM: number | null; unit: string };
export type IntegrationDTO = {
  id: IntegrationId;
  name: string;
  purpose: string;
  configured: boolean;
  state: IntegrationState;
  /** Variáveis necessárias (nomes) e credencial mascarada (só os 4 últimos caracteres). */
  requirements: string[];
  credential: string | null;
  lastCheck: { at: string; state: IntegrationState; latencyMs: number | null; detail: string; error: string | null } | null;
  lastUsedAt: string | null;
  usage30d: { operations: number; estimatedUsd: number | null } | null;
  recentErrors: { at: string; message: string }[];
  circuit: { state: string; consecutiveFailures: number; lastError: string | null; retryAt: string | null } | null;
  notes: string;
  /** Arquitetura de provedores (Bloco 29). */
  category: "ai" | "data" | "messaging" | "payments" | "infrastructure" | "knowledge";
  auth: string;
  api: string;
  models: IntegrationModelDTO[];
  limits: string;
  costs: string;
  /** Ativa (não desativada pelo administrador) e se pode ser ativada/desativada no painel. */
  enabled: boolean;
  toggleable: boolean;
  /** Consumo em unidade própria do provedor nos últimos 30 dias (ex.: créditos Manus). */
  providerUnits30d: { unit: string; amount: number } | null;
};

/* ---------------- Visão geral ---------------- */

export type AdminOverviewDTO = {
  generatedAt: string;
  users: { total: number; active30d: number; inactive: number; suspended: number; newInPeriod: number; signupsByDay: { date: string; count: number }[] };
  subscriptions: { active: number; pastDue: number; canceled: number; byPlan: { plan: string; workspaces: number }[] };
  /** null = o nível do administrador não inclui a permissão financeira. */
  revenue: { available: boolean; paidCents: number | null; currency: string; reason: string | null };
  credits: { consumed30d: number; byDay: { date: string; credits: number }[] };
  agents: { distinctUsed30d: number; runs30d: number; failedRuns30d: number };
  work: { projects: number; tasks: number; openTasks: number };
  costs: { estimatedUsd30d: number | null; confirmedEntries: number; note: string };
  integrations: { id: IntegrationId; name: string; state: IntegrationState }[];
  incidents: { open: number; critical: number; recent: IncidentDTO[] };
  availability: { api: "ok"; database: { ok: boolean; latencyMs: number }; uptimeSeconds: number; lastRecovery: { at: string; ok: boolean } | null; lastBackupAt: string | null };
};

/* ---------------- Financeiro ---------------- */

export type AdminFinanceDTO = {
  from: string;
  to: string;
  /** 1. Receita: só pagamentos confirmados pelo provedor de pagamento. */
  revenue: { paidCents: number; refundedCents: number; currency: string; payments: number; source: string };
  /** 2. Créditos internos (unidade da plataforma, não é dinheiro). */
  credits: { consumed: number; granted: number; byResource: { resource: string; credits: number }[] };
  /** 3. Custos de fornecedores: estimado pela tabela × confirmado por fatura (nunca somados). */
  providers: { provider: string; label: string; operations: number; estimatedUsd: number; ownerUsd: number; confirmed: { amount: number; currency: string }[] }[];
  /** 4. Infraestrutura: só lançamentos confirmados (hospedagem, armazenamento, etc.) + uso local medido. */
  infrastructure: { confirmed: { provider: string; service: string; amount: number; currency: string; period: string }[]; storageMb: number; localProcessing: { resource: string; operations: number }[] };
  estimates: {
    note: string;
    byUser: { label: string; estimatedUsd: number; credits: number }[];
    byProject: { label: string; estimatedUsd: number; credits: number }[];
    byAgent: { label: string; estimatedUsd: number; runs: number }[];
  };
  expenses: { id: string; provider: string; service: string; period: string; amount: number; currency: string; reference: string }[];
};

/* ---------------- Agentes ---------------- */

export type AdminAgentDTO = {
  slug: string;
  name: string;
  origin: "marketplace" | "system";
  module: string | null;
  role: string;
  enabled: boolean;
  model: string;
  tools: { name: string; status: string }[];
  integrations: string[];
  hires: number;
  runs30d: number;
  failed30d: number;
  lastRunAt: string | null;
  lastError: string | null;
  estimatedUsd30d: number;
  teamsUsing: number;
};
export type AdminAgentsDTO = {
  agents: AdminAgentDTO[];
  custom: { total: number; runs30d: number };
  teams: { total: number; members: number; workflows: number; workflowRuns30d: number };
  /** Agentes que aparecem juntos em equipes (contagem agregada, sem nomes de equipes). */
  dependencies: { a: string; b: string; teams: number }[];
};
export type AdminRunDTO = { id: string; at: string; agentSlug: string; module: string; status: string; model: string | null; durationMs: number | null; errorCode: string | null; error: string | null; costUsd: number };

/* ---------------- Recuperação ---------------- */

export type RecoveryStepDTO = { step: string; label: string; ok: boolean; affected: number; detail: string };
export type RecoveryRunDTO = { id: string; trigger: "boot" | "manual" | "scheduled"; ok: boolean; startedAt: string; finishedAt: string | null; by: string | null; results: RecoveryStepDTO[] };
export type BackupDTO = { id: string; fileName: string; sizeBytes: number; sha256: string; kind: "manual" | "scheduled"; createdAt: string; by: string | null };
export type RecoveryDTO = {
  runs: RecoveryRunDTO[];
  backups: { supported: boolean; reason: string | null; items: BackupDTO[]; restoreInstructions: string };
  pending: { staleRuns: number; expiredHolds: number; openCritical: number };
};
