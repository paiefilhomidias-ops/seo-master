import { z } from "zod";

/* =====================================================================
 * Plans & Credits (Bloco 25).
 * - Planos, pacotes, tabelas de preço e regras ficam no banco e são
 *   administrados pelo dono da plataforma: nada de preço fixo no código.
 * - A conta de cobrança é o workspace (cada usuário tem o seu; membros
 *   convidados usam os créditos do workspace em que trabalham).
 * ===================================================================== */

/** Recursos que consomem créditos (e que podem ter limite por plano). */
export const BILLING_RESOURCES = ["text", "research", "image", "thumbnail", "audio", "voice", "video", "file", "automation"] as const;
export type BillingResource = (typeof BILLING_RESOURCES)[number];
export const BILLING_RESOURCE_LABEL: Record<BillingResource, string> = {
  text: "Textos e modelos de IA",
  research: "Pesquisas dos agentes",
  image: "Imagens",
  thumbnail: "Thumbnails",
  audio: "Áudio (transcrição e processamento)",
  voice: "Voz (narração)",
  video: "Vídeos (renderização)",
  file: "Processamento de arquivos",
  automation: "Automações",
};

/** Limites por período de cobrança. `null` = sem limite. */
export const PlanLimits = z.object({
  /** Créditos de IA de texto/pesquisa por período (além do saldo). */
  aiCredits: z.number().int().min(0).nullable().default(null),
  /** Quantidade de imagens/thumbnails geradas por período. */
  images: z.number().int().min(0).nullable().default(null),
  /** Quantidade de gerações de áudio e voz por período. */
  audios: z.number().int().min(0).nullable().default(null),
  /** Quantidade de vídeos renderizados por período. */
  videos: z.number().int().min(0).nullable().default(null),
  /** Armazenamento total de arquivos, em MB. */
  storageMb: z.number().int().min(0).nullable().default(null),
  /** Projetos ativos (não arquivados). */
  projects: z.number().int().min(0).nullable().default(null),
  /** Agentes ativos ao mesmo tempo. */
  activeAgents: z.number().int().min(0).nullable().default(null),
  /** Execuções de automação por período. */
  automations: z.number().int().min(0).nullable().default(null),
});
export type PlanLimits = z.infer<typeof PlanLimits>;
export const LIMIT_LABEL: Record<keyof PlanLimits, string> = {
  aiCredits: "Créditos de IA (texto e pesquisa) no período",
  images: "Imagens e thumbnails no período",
  audios: "Áudios e narrações no período",
  videos: "Vídeos renderizados no período",
  storageMb: "Armazenamento (MB)",
  projects: "Projetos",
  activeAgents: "Agentes ativos",
  automations: "Automações no período",
};

/** Módulos que um plano pode liberar (slugs da navegação). */
export const PLAN_FEATURES = ["ideias", "projetos", "canais", "shorts", "visual", "narracao", "conhecimento", "sigma", "agentes", "equipes", "canvas", "metricas", "spyseo", "workspace", "automacao", "telegram"] as const;

export const PLAN_STATUSES = ["draft", "active", "inactive", "archived"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { draft: "Rascunho", active: "Ativo", inactive: "Desativado", archived: "Arquivado" };
export const BILLING_INTERVALS = ["month", "year"] as const;
export const INTERVAL_LABEL: Record<(typeof BILLING_INTERVALS)[number], string> = { month: "mês", year: "ano" };

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "Use letras minúsculas, números e hífens.");
const money = z.number().int().min(0).max(100_000_000);
const currency = z.enum(["BRL", "USD"]);

export const PlanInput = z.object({
  slug,
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(600).default(""),
  /** Preço em centavos; null = ainda não definido (o plano não pode ser ativado se não for gratuito). */
  priceCents: money.nullable(),
  currency: currency.default("BRL"),
  interval: z.enum(BILLING_INTERVALS).default("month"),
  intervalCount: z.number().int().min(1).max(12).default(1),
  /** Créditos concedidos a cada período de cobrança. */
  credits: z.number().int().min(0).max(100_000_000),
  limits: PlanLimits.default(PlanLimits.parse({})),
  /** Módulos liberados (vazio = todos). */
  features: z.array(z.string().max(40)).max(40).default([]),
  /** Agentes que podem ser contratados e usados ("*" = todos). */
  agents: z.array(z.string().max(60)).max(200).default(["*"]),
  restrictions: z.string().trim().max(1_000).default(""),
  /** Créditos do plano que sobram passam para o próximo período? */
  rollover: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  sort: z.number().int().min(0).max(1_000).default(0),
});
export type PlanInput = z.infer<typeof PlanInput>;

export type PlanDTO = PlanInput & {
  id: string;
  status: PlanStatus;
  subscribers: number;
  /** Pode ser contratado agora (ativo e com preço definido ou gratuito). */
  purchasable: boolean;
  createdAt: string;
  updatedAt: string;
};

export const PackInput = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(400).default(""),
  credits: z.number().int().min(1).max(100_000_000),
  priceCents: money.nullable(),
  currency: currency.default("BRL"),
  /** Validade dos créditos em dias (null = não expiram). */
  validityDays: z.number().int().min(1).max(3_650).nullable().default(null),
  rules: z
    .object({
      /** Compras por conta por mês (null = sem limite). */
      maxPerMonth: z.number().int().min(1).max(100).nullable().default(null),
      /** Planos que podem comprar (vazio = todos). */
      plans: z.array(z.string()).max(50).default([]),
    })
    .default({ maxPerMonth: null, plans: [] }),
  sort: z.number().int().min(0).max(1_000).default(0),
});
export type PackInput = z.infer<typeof PackInput>;
export type PackDTO = PackInput & { id: string; status: "active" | "inactive" | "archived"; purchasable: boolean; sold: number };

/** Como os créditos de um recurso são calculados. */
export const CreditRate = z.object({
  /** cost = créditos proporcionais ao custo medido do provedor; fixed = créditos fixos por operação. */
  mode: z.enum(["cost", "fixed"]),
  /** Créditos por US$ 1 de custo do provedor (modo cost). */
  creditsPerUsd: z.number().min(0).max(1_000_000).default(100),
  /** Créditos por operação (modo fixed). */
  fixed: z.number().int().min(0).max(1_000_000).default(0),
  /** Mínimo por operação quando houver custo (modo cost). */
  minimum: z.number().int().min(0).max(1_000).default(1),
});
export type CreditRate = z.infer<typeof CreditRate>;

/** Custo de referência de um modelo/serviço de um provedor (US$). */
export const ProviderRate = z.object({
  provider: z.string().min(1).max(40),
  model: z.string().min(1).max(80),
  label: z.string().max(80).default(""),
  unit: z.enum(["tokens", "characters", "seconds", "images", "requests", "credits"]),
  /** US$ por milhão de unidades de entrada (ou por milhão de unidades, se só houver uma). */
  inputPerM: z.number().min(0).max(1_000_000),
  outputPerM: z.number().min(0).max(1_000_000).default(0),
  /** reference = tabela pública copiada no código (confirmar); admin = informado pelo administrador. */
  source: z.enum(["reference", "admin"]).default("admin"),
  updatedAt: z.string().optional(),
});
export type ProviderRate = z.infer<typeof ProviderRate>;

export const BillingRules = z.object({
  rates: z.record(z.enum(BILLING_RESOURCES), CreditRate),
  providerRates: z.array(ProviderRate).max(200),
  hire: z.object({
    /** Agentes contratados sem taxa (a utilização continua consumindo créditos). */
    freeAgents: z.array(z.string()).max(100),
    /** Taxa única de contratação em créditos para os demais agentes (0 = sem taxa). */
    feeCredits: z.record(z.string(), z.number().int().min(0).max(1_000_000)),
  }),
  /** Reserva prévia (máxima) para uma chamada de IA, em tokens de saída considerados. */
  reserveOutputTokens: z.number().int().min(256).max(64_000).default(4_000),
});
export type BillingRules = z.infer<typeof BillingRules>;
export const UpdateBillingRules = z.object({
  rates: z.record(z.string(), CreditRate).optional(),
  providerRates: z.array(ProviderRate).max(200).optional(),
  hire: z.object({ freeAgents: z.array(z.string()).max(100).optional(), feeCredits: z.record(z.string(), z.number().int().min(0).max(1_000_000)).optional() }).optional(),
  reserveOutputTokens: z.number().int().min(256).max(64_000).optional(),
});
export type UpdateBillingRules = z.infer<typeof UpdateBillingRules>;

export const SUB_STATUSES = ["active", "pending", "past_due", "canceled", "expired", "processing"] as const;
export type SubStatus = (typeof SUB_STATUSES)[number];
export const SUB_STATUS_LABEL: Record<SubStatus, string> = {
  active: "Ativa",
  pending: "Pendente",
  past_due: "Em atraso",
  canceled: "Cancelada",
  expired: "Expirada",
  processing: "Em processamento",
};

export const PAYMENT_STATUSES = ["pending", "processing", "paid", "failed", "canceled", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: "Aguardando pagamento",
  processing: "Em processamento",
  paid: "Pago",
  failed: "Falhou",
  canceled: "Cancelado",
  refunded: "Reembolsado",
};

export type SubscriptionDTO = {
  status: SubStatus;
  plan: PlanDTO;
  pendingPlan: { id: string; name: string } | null;
  periodStart: string;
  periodEnd: string;
  cancelAtPeriodEnd: boolean;
  provider: "none" | "stripe";
  /** Assinatura paga gerenciável no provedor (portal de pagamento). */
  manageable: boolean;
};

export type PaymentDTO = {
  id: string;
  kind: "subscription" | "pack";
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  description: string;
  createdAt: string;
  paidAt: string | null;
  invoiceNumber: string | null;
  invoiceUrl: string | null;
  invoicePdf: string | null;
  creditsGranted: number;
  failureReason: string | null;
};

export type LimitUsageDTO = { key: keyof PlanLimits; label: string; used: number; max: number | null };

export type WalletDTO = {
  balance: number;
  /** Créditos já reservados por operações em andamento. */
  held: number;
  available: number;
  /** Conta do proprietário: sem cobrança de créditos internos nem limites de plano. */
  exempt: boolean;
  period: { start: string; end: string; renewsAt: string | null };
  received: number;
  consumed: number;
  /** Créditos do plano ainda disponíveis neste período. */
  planRemaining: number;
  lots: { source: string; remaining: number; granted: number; expiresAt: string | null }[];
  byResource: { resource: BillingResource; credits: number; operations: number }[];
  byAgent: { agent: string; credits: number }[];
  daily: { date: string; credits: number }[];
  /** Estimativa até a renovação (só com dados suficientes: ≥ 3 dias com consumo). */
  forecast: { projected: number; daysOfData: number; runsOutAt: string | null } | null;
  limits: LimitUsageDTO[];
  plan: { id: string; slug: string; name: string };
  subscriptionStatus: SubStatus;
};

export const HISTORY_STATUSES = ["completed", "refunded", "held", "released"] as const;
export const HISTORY_STATUS_LABEL: Record<(typeof HISTORY_STATUSES)[number], string> = {
  completed: "Concluída",
  refunded: "Estornada",
  held: "Em andamento (reservado)",
  released: "Sem cobrança (falhou ou interrompida)",
};
export type HistoryItemDTO = {
  id: string;
  at: string;
  kind: "usage" | "grant" | "purchase" | "refund" | "expire" | "hire" | "adjustment" | "hold";
  service: string;
  resource: BillingResource | null;
  agent: string | null;
  projectId: string | null;
  projectName: string | null;
  operation: string;
  amount: number;
  balanceBefore: number | null;
  balanceAfter: number | null;
  status: (typeof HISTORY_STATUSES)[number];
};

export const HistoryQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  agent: z.string().optional(),
  projectId: z.string().uuid().optional(),
  resource: z.enum(BILLING_RESOURCES).optional(),
  kind: z.string().optional(),
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const CheckoutInput = z.object({ planId: z.string().uuid().optional(), packId: z.string().uuid().optional(), idempotencyKey: z.string().min(8).max(100) });
export type CheckoutInput = z.infer<typeof CheckoutInput>;

/** Bloqueio estruturado (limite, créditos, agente, assinatura). */
export type BillingBlockDTO = {
  kind: "credits" | "limit" | "agent" | "feature" | "subscription";
  message: string;
  limit: string | null;
  used: number | null;
  max: number | null;
  renewsAt: string | null;
  alternatives: string[];
};

/* ---------------- Administração ---------------- */

export const COST_PROVIDERS = ["anthropic", "google", "elevenlabs", "manus", "youtube", "stripe", "storage", "hosting", "other"] as const;
export const COST_PROVIDER_LABEL: Record<(typeof COST_PROVIDERS)[number], string> = {
  anthropic: "Anthropic (Claude)",
  google: "Google (Gemini)",
  elevenlabs: "ElevenLabs",
  manus: "Manus AI",
  youtube: "YouTube APIs",
  stripe: "Stripe (taxas)",
  storage: "Armazenamento",
  hosting: "Hospedagem e infraestrutura",
  other: "Outros",
};
export const ConfirmedCostInput = z.object({
  provider: z.enum(COST_PROVIDERS),
  service: z.string().trim().min(1).max(80),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().min(0).max(10_000_000),
  currency: currency,
  reference: z.string().trim().max(120).default(""),
  note: z.string().trim().max(500).default(""),
});
export type ConfirmedCostInput = z.infer<typeof ConfirmedCostInput>;

export type ProviderCostRowDTO = {
  provider: string;
  label: string;
  /** Estimado a partir do consumo medido × tabela de custos (US$). */
  estimatedUsd: number;
  /** Confirmado pelo administrador a partir de faturas do provedor. */
  confirmed: { amount: number; currency: string }[];
  operations: number;
  ownerUsd: number;
};

export type CostEventDTO = {
  id: string;
  at: string;
  provider: string;
  model: string;
  resource: string | null;
  purpose: string;
  quantity: string;
  estimatedUsd: number;
  credits: number;
  exempt: boolean;
  userEmail: string | null;
  workspaceName: string | null;
  projectName: string | null;
};

export type RevenueDTO = {
  currency: string;
  paidCents: number;
  refundedCents: number;
  subscriptionsCents: number;
  packsCents: number;
  activeSubscriptions: number;
  pastDue: number;
  canceled: number;
  byMonth: { month: string; cents: number }[];
  byPlan: { plan: string; subscribers: number }[];
};

export type UserConsumptionDTO = { workspaceId: string; workspaceName: string; ownerEmail: string | null; plan: string; credits: number; estimatedUsd: number; operations: number; balance: number; exempt: boolean };
