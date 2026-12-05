import { z } from "zod";

/* =====================================================================
 * Marketing AI (Bloco 23): agente exclusivo do ADMINISTRADOR da plataforma.
 * Trabalha com o crescimento do próprio SEO Master usando dados agregados.
 * Cada indicador declara FONTE e DISPONIBILIDADE; sem dados suficientes, o
 * indicador aparece como indisponível com o motivo — nada é estimado em
 * silêncio nem inventado.
 * ===================================================================== */

/* ---------------- Administradores e permissões ---------------- */

/**
 * Permissões administrativas (Marketing AI + Admin Panel, Bloco 26). O nível do administrador
 * (ADMIN_LEVELS em admin.ts) define as permissões padrão; o dono pode ajustá-las.
 */
export const MKT_PERMISSIONS = ["financial", "campaigns", "competitors", "decisions", "billing", "users", "users_manage", "agents", "integrations", "security", "settings", "recovery"] as const;
export type MktPermission = (typeof MKT_PERMISSIONS)[number];
export const MKT_PERMISSION_LABEL: Record<MktPermission, { label: string; description: string }> = {
  financial: { label: "Dados financeiros", description: "Custos, consumo de créditos, margens estimadas e relatórios financeiros." },
  campaigns: { label: "Campanhas", description: "Criar, editar e registrar resultados de campanhas." },
  competitors: { label: "Concorrentes", description: "Cadastrar concorrentes e pedir pesquisas em páginas públicas." },
  decisions: { label: "Decisões e aprovações", description: "Aprovar ou recusar ações propostas e decidir recomendações." },
  billing: { label: "Planos e cobrança", description: "Criar e editar planos, pacotes, tabelas de créditos e custos, e ajustar saldos." },
  users: { label: "Ver usuários", description: "Lista de contas, último acesso, plano, consumo e contagens (sem conteúdo privado)." },
  users_manage: { label: "Suspender e reativar contas", description: "Suspender ou reativar contas de usuários (com motivo e auditoria)." },
  agents: { label: "Agentes e equipes", description: "Ativar ou desativar agentes oficiais na plataforma e acompanhar execuções e falhas." },
  integrations: { label: "Integrações", description: "Estado das integrações e verificações reais das conexões." },
  security: { label: "Logs e segurança", description: "Auditoria, tentativas não autorizadas, erros e incidentes." },
  settings: { label: "Configurações gerais", description: "Configurações globais da plataforma (com histórico e reversão)." },
  recovery: { label: "Recuperação e backups", description: "Executar a recuperação após falhas e gerar cópias de segurança." },
};
/** Níveis administrativos (do maior para o menor). */
export const ADMIN_ROLES = ["owner", "admin", "operator", "analyst"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export const MktAdminDTO = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(ADMIN_ROLES),
  permissions: z.record(z.enum(MKT_PERMISSIONS), z.boolean()),
  /** Proprietário principal (PLATFORM_OWNER_USER_ID): isenção de planos e créditos. */
  principal: z.boolean().default(false),
  source: z.enum(["env", "granted"]),
  createdAt: z.string(),
});
export type MktAdminDTO = z.infer<typeof MktAdminDTO>;
export const GrantAdminInput = z.object({
  email: z.string().email(),
  permissions: z.partialRecord(z.enum(MKT_PERMISSIONS), z.boolean()).default({}),
});
export type GrantAdminInput = z.infer<typeof GrantAdminInput>;
/** Administrador da sessão (null = não é administrador da plataforma). */
export type PlatformAdminDTO = { role: AdminRole; permissions: Record<MktPermission, boolean>; principal?: boolean } | null;

/* ---------------- Períodos e indicadores ---------------- */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD.");
export const MktPeriodInput = z
  .object({ preset: z.enum(["7d", "30d", "90d", "month", "prev_month", "custom"]).default("30d"), from: day.optional(), to: day.optional() })
  .refine((p) => p.preset !== "custom" || (p.from && p.to && p.from <= p.to), "Informe início e fim do período personalizado.");
export type MktPeriodInput = z.infer<typeof MktPeriodInput>;
export type MktRange = { from: string; to: string };

export type MktAvailability = { status: "available" | "partial" | "unavailable"; reason: string | null };
export type MktUnit = "count" | "percent" | "usd" | "money";
export type MktKpiDTO = {
  key: string;
  label: string;
  unit: MktUnit;
  value: number | null;
  previous: number | null;
  deltaPct: number | null;
  availability: MktAvailability;
  source: string;
  note: string | null;
  /** Evolução (quando o indicador tem série diária). */
  series: { date: string; value: number }[] | null;
};
export type MktOverviewDTO = {
  period: MktRange;
  previousPeriod: MktRange;
  currency: string;
  kpis: MktKpiDTO[];
  dependencies: { name: string; status: "missing" | "partial"; affects: string[]; detail: string }[];
};

export type MktFeatureUsage = { module: string; label: string; events: number; previousEvents: number; workspaces: number; users: number; deltaPct: number | null; smallGroup: boolean };
export type MktFunnel = { key: string; label: string; steps: { label: string; count: number }[]; note: string };
export type MktFailure = { module: string; label: string; failed: number; total: number; rate: number | null; topErrors: { code: string; count: number }[] };
export type MktBehaviorDTO = {
  period: MktRange;
  features: MktFeatureUsage[];
  funnels: MktFunnel[];
  failures: MktFailure[];
  retention: { cohorts: { cohort: string; users: number; weeks: (number | null)[] }[]; note: string };
  privacy: string;
};

export type MktMoney = { usd: number; converted: number | null };
export type MktFinancialDTO = {
  period: MktRange;
  currency: string;
  usdRate: number | null;
  revenue: { availability: MktAvailability; byPlan: { plan: string; value: number | null }[] };
  aiCosts: { total: MktMoney; byCategory: { category: "text" | "image" | "audio"; label: string; usd: number; calls: number }[]; byProvider: { provider: string; usd: number }[]; internalUsd: number; note: string };
  credits: { total: number; byPlan: { plan: string; label: string; credits: number; workspaces: number }[] };
  videoProcessing: { availability: MktAvailability };
  operationalCosts: { availability: MktAvailability; byCategory: { category: string; label: string; amount: number }[]; total: number | null };
  plans: { plan: string; label: string; workspaces: number; listPrice: number | null; revenueEstimate: number | null; aiCost: MktMoney; marginEstimate: number | null; note: string }[];
  evolution: { month: string; aiUsd: number; operational: number | null }[];
  imbalances: { severity: "high" | "medium" | "low"; text: string }[];
  disclaimer: string;
};

/* ---------------- Configurações ---------------- */

export const MktSettings = z.object({
  business: z
    .object({
      description: z.string().max(2000).default(""),
      audience: z.string().max(2000).default(""),
      resources: z.string().max(2000).default(""),
      differentiators: z.string().max(2000).default(""),
    })
    .prefault({}),
  currency: z.enum(["BRL", "USD"]).default("BRL"),
  /** Valor de 1 US$ na moeda de relatório (informado pelo administrador). */
  usdRate: z.number().positive().max(100).nullable().default(null),
  /** Preço de tabela mensal por plano (informado), em centavos da moeda de relatório. */
  planPrices: z.record(z.string(), z.number().int().min(0)).default({}),
  autoReports: z.object({ daily: z.boolean().default(false), weekly: z.boolean().default(false), monthly: z.boolean().default(false) }).prefault({}),
  /** Memória do agente: máximo de notas guardadas. */
  memoryLimit: z.number().int().min(0).max(100).default(30),
});
export type MktSettings = z.infer<typeof MktSettings>;
export const UpdateMktSettings = z.object({
  business: z.object({ description: z.string().max(2000), audience: z.string().max(2000), resources: z.string().max(2000), differentiators: z.string().max(2000) }).partial().optional(),
  currency: z.enum(["BRL", "USD"]).optional(),
  usdRate: z.number().positive().max(100).nullable().optional(),
  planPrices: z.record(z.string(), z.number().int().min(0)).optional(),
  autoReports: z.object({ daily: z.boolean(), weekly: z.boolean(), monthly: z.boolean() }).partial().optional(),
  memoryLimit: z.number().int().min(0).max(100).optional(),
});
export type UpdateMktSettings = z.infer<typeof UpdateMktSettings>;

export const MKT_COST_CATEGORIES = ["infrastructure", "tools", "marketing", "staff", "ai_other", "other"] as const;
export const MKT_COST_LABEL: Record<(typeof MKT_COST_CATEGORIES)[number], string> = {
  infrastructure: "Infraestrutura (servidores, banco, armazenamento)",
  tools: "Ferramentas e assinaturas",
  marketing: "Marketing e anúncios",
  staff: "Equipe e serviços",
  ai_other: "IA fora da plataforma (faturas não medidas)",
  other: "Outros",
};
export const CreateMktCost = z
  .object({ category: z.enum(MKT_COST_CATEGORIES), description: z.string().trim().min(2).max(200), amountCents: z.number().int().min(1).max(1e12), periodStart: day, periodEnd: day })
  .refine((c) => c.periodStart <= c.periodEnd, "O fim do período deve ser depois do início.");
export type CreateMktCost = z.infer<typeof CreateMktCost>;
export type MktCostDTO = CreateMktCost & { id: string; createdAt: string; createdBy: string | null };

/* ---------------- Chat ---------------- */

export type MktConversationDTO = { id: string; title: string; createdAt: string; updatedAt: string; generating: boolean };
export type MktMessageDTO = {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "pending" | "done" | "failed";
  error: string | null;
  createdAt: string;
  facts: { id: string; text: string }[];
  actions: { id: string; title: string; status: string }[];
};
export const SendMktMessage = z.object({ content: z.string().trim().min(1).max(8000) });

export const MKT_ACTION_TYPES = ["price_change", "plan_change", "promotion", "send_campaign", "publish_content", "commercial_setting", "expense"] as const;
export type MktActionType = (typeof MKT_ACTION_TYPES)[number];
export const MKT_ACTION_LABEL: Record<MktActionType, string> = {
  price_change: "Alterar preços",
  plan_change: "Modificar planos",
  promotion: "Criar promoção",
  send_campaign: "Enviar campanha",
  publish_content: "Publicar conteúdo",
  commercial_setting: "Alterar configuração comercial",
  expense: "Executar despesa ou operação externa",
};

const ProposedAction = z.object({
  type: z.enum(MKT_ACTION_TYPES),
  title: z.string().max(200),
  rationale: z.string().max(1500),
  details: z.string().max(2000).describe("O que exatamente seria feito (valores, público, datas)"),
});
export const MktChatAI = z.object({
  reply: z.string().describe("Resposta ao administrador, em Markdown"),
  factsUsed: z.array(z.string()).max(30).describe("Ids dos fatos usados (F1, F2…)"),
  remember: z.array(z.string().max(300)).max(3).describe("Até 3 notas duráveis do contexto administrativo (decisões, preferências, metas); vazio se nada novo"),
  proposedActions: z.array(ProposedAction).max(3).describe("Ações que EXIGEM aprovação do administrador; nunca executadas pelo agente"),
});

/* ---------------- Análises e recomendações ---------------- */

export const MKT_ANALYSIS_KINDS = ["behavior", "strategy", "improvements", "financial"] as const;
export type MktAnalysisKind = (typeof MKT_ANALYSIS_KINDS)[number];
export const MKT_ANALYSIS_LABEL: Record<MktAnalysisKind, string> = {
  behavior: "Comportamento dos usuários",
  strategy: "Estratégia de marketing",
  improvements: "Melhorias do SEO Master",
  financial: "Financeira e operacional",
};
export const MKT_STRATEGY_FOCUS = ["acquisition", "awareness", "positioning", "differentiation", "retention", "conversion", "launch", "promotion", "expansion"] as const;
export const MKT_STRATEGY_LABEL: Record<(typeof MKT_STRATEGY_FOCUS)[number], string> = {
  acquisition: "Aquisição de novos usuários",
  awareness: "Divulgação do SEO Master",
  positioning: "Posicionamento da marca",
  differentiation: "Diferenciação perante concorrentes",
  retention: "Retenção de clientes",
  conversion: "Conversão de gratuitos em assinantes",
  launch: "Lançamento de funcionalidades",
  promotion: "Campanhas promocionais",
  expansion: "Expansão da plataforma",
};
export const CreateMktAnalysis = z.object({
  kind: z.enum(MKT_ANALYSIS_KINDS),
  period: MktPeriodInput.prefault({}),
  focus: z.array(z.enum(MKT_STRATEGY_FOCUS)).max(9).default([]),
  question: z.string().max(2000).default(""),
});
export type CreateMktAnalysis = z.infer<typeof CreateMktAnalysis>;

const Finding = z.object({ text: z.string(), kind: z.enum(["fato", "hipótese"]), evidence: z.array(z.string()).max(8) });
const Recommendation = z.object({
  area: z.enum(["product", "ux", "pricing", "costs", "acquisition", "retention", "conversion", "communication", "expansion"]),
  title: z.string().max(200),
  rationale: z.string().describe("Justificativa ligada aos fatos"),
  expectedImpact: z.string().describe("Impacto esperado, como hipótese (sem prometer números)"),
  priority: z.enum(["high", "medium", "low"]),
  evidence: z.array(z.string()).max(8),
});
export const MktAnalysisAI = z.object({
  summary: z.string(),
  findings: z.array(Finding).max(12),
  recommendations: z.array(Recommendation).max(8),
  dataGaps: z.array(z.string()).max(6).describe("Dados que faltam para conclusões mais firmes"),
});
export type MktAnalysisAI = z.infer<typeof MktAnalysisAI>;
export type MktFact = { id: string; text: string; source: string };
export type MktAnalysisDTO = {
  id: string; kind: MktAnalysisKind; title: string; status: "running" | "done" | "failed"; error: string | null; createdAt: string;
  input: { period: MktRange; focus: string[]; question: string };
  data: { facts: MktFact[]; analysis: MktAnalysisAI; limitations: string[] } | null;
};

export const MKT_REC_AREA_LABEL: Record<string, string> = {
  product: "Produto", ux: "Experiência", pricing: "Planos e preços", costs: "Custos", acquisition: "Aquisição", retention: "Retenção", conversion: "Conversão", communication: "Comunicação", expansion: "Expansão",
};
export type MktRecommendationDTO = {
  id: string; sourceType: "analysis" | "report" | "competitor"; sourceId: string; area: string; title: string; rationale: string; expectedImpact: string;
  priority: "high" | "medium" | "low"; evidence: string[]; status: "open" | "accepted" | "dismissed" | "done"; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string;
};
export const DecideRecommendation = z.object({ status: z.enum(["accepted", "dismissed", "done", "open"]), note: z.string().max(1000).default("") });

/* ---------------- Ações com aprovação ---------------- */

export type MktActionDTO = {
  id: string; type: MktActionType; typeLabel: string; title: string; rationale: string; details: string; origin: string;
  status: "pending" | "approved" | "rejected" | "cancelled"; requestedBy: string | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string;
  /** Situação da execução: nenhuma integração executa estas ações automaticamente. */
  execution: string;
};
export const DecideAction = z.object({ decision: z.enum(["approved", "rejected"]), note: z.string().max(1000).default("") });

/* ---------------- Campanhas ---------------- */

export const MktCampaignContent = z.object({
  objective: z.string().max(2000),
  audience: z.string().max(2000),
  communicationStrategy: z.string().max(4000),
  valueProposition: z.string().max(2000),
  adCopies: z.array(z.object({ headline: z.string().max(200), body: z.string().max(1500), cta: z.string().max(100) })).max(10),
  videoIdeas: z.array(z.object({ title: z.string().max(200), description: z.string().max(1500) })).max(10),
  scripts: z.array(z.object({ title: z.string().max(200), script: z.string().max(8000) })).max(5),
  socialPosts: z.array(z.object({ network: z.string().max(60), text: z.string().max(3000) })).max(15),
  emails: z.array(z.object({ subject: z.string().max(200), body: z.string().max(6000) })).max(6),
  calendar: z.array(z.object({ when: z.string().max(60), channel: z.string().max(60), action: z.string().max(500) })).max(40),
  kpis: z.array(z.object({ name: z.string().max(120), target: z.string().max(200), measurement: z.string().max(500) })).max(12),
});
export type MktCampaignContent = z.infer<typeof MktCampaignContent>;
export const CreateMktCampaign = z.object({
  name: z.string().trim().min(2).max(160),
  objective: z.string().trim().min(5).max(2000),
  audience: z.string().max(2000).default(""),
  channels: z.string().max(500).default(""),
  generate: z.boolean().default(true),
});
export const UpdateMktCampaign = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  status: z.enum(["draft", "ready", "active", "finished", "archived"]).optional(),
});
export const SaveCampaignVersion = z.object({ content: MktCampaignContent, note: z.string().max(500).default("") });
export const ReviseCampaign = z.object({ instructions: z.string().trim().min(3).max(3000) });
export const AddCampaignResult = z.object({ date: day, metric: z.string().trim().min(2).max(120), value: z.number().finite(), source: z.string().trim().min(2).max(200), note: z.string().max(500).default("") });
export type MktCampaignVersionDTO = { version: number; source: "ai" | "manual"; note: string | null; createdAt: string; createdBy: string | null };
export type MktCampaignDTO = {
  id: string; name: string; objective: string; status: "draft" | "ready" | "active" | "finished" | "archived"; currentVersion: number; generating: boolean; error: string | null;
  createdAt: string; updatedAt: string;
  content: MktCampaignContent | null;
  versions: MktCampaignVersionDTO[];
  results: { id: string; date: string; metric: string; value: number; source: string; note: string | null }[];
  pendingActions: number;
};

/* ---------------- Concorrentes ---------------- */

export const CreateMktCompetitor = z.object({
  name: z.string().trim().min(2).max(120),
  website: z.string().url().max(500),
  urls: z.array(z.string().url().max(500)).max(8).default([]),
  notes: z.string().max(2000).default(""),
});
export const UpdateMktCompetitor = CreateMktCompetitor.partial();
export const MKT_COMPETITOR_CATEGORIES = ["features", "pricing", "positioning", "differentials", "communication", "updates", "opportunities"] as const;
export const MKT_COMPETITOR_CATEGORY_LABEL: Record<(typeof MKT_COMPETITOR_CATEGORIES)[number], string> = {
  features: "Funcionalidades", pricing: "Planos e preços", positioning: "Posicionamento", differentials: "Diferenciais", communication: "Comunicação", updates: "Atualizações", opportunities: "Oportunidades de diferenciação",
};
export const MktCompetitorAI = z.object({
  summary: z.string(),
  items: z
    .array(
      z.object({
        category: z.enum(MKT_COMPETITOR_CATEGORIES),
        statement: z.string().max(800),
        kind: z.enum(["verificado", "hipótese"]).describe("verificado = está escrito em uma das páginas; hipótese = interpretação"),
        quote: z.string().max(400).describe("Trecho LITERAL da página que comprova (vazio para hipóteses)"),
        page: z.string().describe("Id da página (P1, P2…) de onde veio o trecho; vazio para hipóteses"),
      }),
    )
    .max(40),
});
export type MktCompetitorItem = z.infer<typeof MktCompetitorAI>["items"][number] & { sourceUrl: string | null; downgraded: boolean };
export type MktCompetitorAnalysisDTO = {
  id: string; status: "running" | "done" | "failed"; error: string | null; createdAt: string; finishedAt: string | null;
  pages: { id: string; url: string; title: string | null; ok: boolean; error: string | null; fetchedAt: string }[];
  data: { summary: string; items: MktCompetitorItem[]; downgraded: number } | null;
};
export type MktCompetitorDTO = { id: string; name: string; website: string; urls: string[]; notes: string; createdAt: string; latest: MktCompetitorAnalysisDTO | null };

/* ---------------- Relatórios ---------------- */

export const CreateMktReport = z.object({ kind: z.enum(["daily", "weekly", "monthly", "custom"]), from: day.optional(), to: day.optional() }).refine((r) => r.kind !== "custom" || (r.from && r.to && r.from <= r.to), "Informe o período do relatório personalizado.");
export const MktReportAI = z.object({
  summary: z.string().describe("Resumo do desempenho"),
  highlights: z.array(Finding).max(8).describe("Indicadores importantes"),
  changes: z.array(Finding).max(8).describe("Mudanças relevantes em relação ao período anterior"),
  opportunities: z.array(Finding).max(6),
  problems: z.array(Finding).max(6),
  recommendations: z.array(Recommendation).max(6),
  priorities: z.array(z.string()).max(6).describe("Prioridades para o próximo período"),
});
export type MktReportAI = z.infer<typeof MktReportAI>;
export type MktReportDTO = {
  id: string; kind: "daily" | "weekly" | "monthly" | "custom"; title: string; period: MktRange; status: "running" | "done" | "failed"; error: string | null; automatic: boolean; createdAt: string;
  data: { kpis: MktKpiDTO[]; facts: MktFact[]; analysis: MktReportAI; limitations: string[]; currency: string } | null;
};

/* ---------------- Admin Panel ---------------- */

export type MktAuditDTO = { id: string; user: string | null; action: string; detail: string; createdAt: string };
export type AdminSummaryDTO = {
  admin: NonNullable<PlatformAdminDTO>;
  kpis: MktKpiDTO[];
  counts: { reports: number; campaigns: number; competitors: number; openRecommendations: number; pendingActions: number };
  latestReport: { id: string; title: string; createdAt: string } | null;
  decisions: { id: string; kind: "action" | "recommendation"; title: string; status: string; decidedBy: string | null; decidedAt: string }[];
  aiConfigured: boolean;
};
