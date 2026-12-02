import { z } from "zod";

/* =====================================================================
 * YouTube Analytics (Bloco 19): canais do PRÓPRIO usuário conectados por
 * OAuth 2.0. Cada métrica declara a FONTE (qual API oficial), a
 * ATUALIDADE do dado e a PERMISSÃO necessária; quando não está disponível,
 * a interface diz o motivo — nada é estimado ou inventado.
 * ===================================================================== */

/** Escopos OAuth (mínimos). Receita é opcional e pedida só se o usuário quiser. */
export const YT_SCOPES = {
  analytics: "https://www.googleapis.com/auth/yt-analytics.readonly",
  monetary: "https://www.googleapis.com/auth/yt-analytics-monetary.readonly",
  youtube: "https://www.googleapis.com/auth/youtube.readonly",
} as const;
export const SCOPE_LABEL: Record<string, string> = {
  [YT_SCOPES.analytics]: "Relatórios do YouTube Analytics (somente leitura)",
  [YT_SCOPES.monetary]: "Relatórios de receita estimada (somente leitura)",
  [YT_SCOPES.youtube]: "Dados do canal e dos vídeos (somente leitura)",
};

/** Fontes oficiais e atualidade dos dados. */
export const SOURCES = {
  analytics: { label: "YouTube Analytics API", freshness: "Processado: atraso típico de 48 a 72 horas" },
  reporting: { label: "YouTube Reporting API (relatório de alcance)", freshness: "Relatórios diários: disponíveis cerca de 48 horas depois; histórico só a partir de 30 dias antes da conexão" },
  data_api: { label: "YouTube Data API", freshness: "Contagem atual (pode ser arredondada pelo YouTube)" },
  derived: { label: "Calculado pelo SEO Master", freshness: "Derivado das métricas acima" },
  stored: { label: "Histórico salvo no SEO Master", freshness: "Registrado a cada sincronização" },
} as const;
export type MetricSource = keyof typeof SOURCES;

/** Tipos de conteúdo da Analytics API (dimensão creatorContentType). */
export const CONTENT_TYPES = ["VIDEO_ON_DEMAND", "SHORTS", "LIVE_STREAM", "STORY", "UNSPECIFIED"] as const;
export const CONTENT_LABEL: Record<string, string> = { VIDEO_ON_DEMAND: "Vídeos", SHORTS: "Shorts", LIVE_STREAM: "Ao vivo", STORY: "Stories", UNSPECIFIED: "Não especificado", ALL: "Canal inteiro" };
/** Filtro de conteúdo da interface. "all" = total do canal como o YouTube informa. */
export const CONTENT_FILTERS = ["all", "long", "shorts", "live"] as const;
export type ContentFilter = (typeof CONTENT_FILTERS)[number];
export const FILTER_TYPE: Record<ContentFilter, string> = { all: "ALL", long: "VIDEO_ON_DEMAND", shorts: "SHORTS", live: "LIVE_STREAM" };
export const FILTER_LABEL: Record<ContentFilter, string> = { all: "Canal inteiro", long: "Vídeos longos", shorts: "Shorts", live: "Ao vivo" };

/** Métricas diárias guardadas (nomes da Analytics API). */
export type DailyMetrics = {
  views: number; engagedViews: number; estimatedMinutesWatched: number; averageViewDuration: number; averageViewPercentage: number;
  subscribersGained: number; subscribersLost: number; likes: number; comments: number; shares: number; estimatedRevenue?: number | null;
};
export const DAILY_METRICS = ["views", "engagedViews", "estimatedMinutesWatched", "averageViewDuration", "averageViewPercentage", "subscribersGained", "subscribersLost", "likes", "comments", "shares"] as const;

export type MetricUnit = "count" | "minutes" | "seconds" | "percent" | "currency";
export type MetricDef = { key: string; label: string; description: string; unit: MetricUnit; source: MetricSource; scope: "analytics" | "monetary" | "youtube"; higherIsBetter: boolean; note?: string };

/** Indicadores do painel: fonte, permissão e explicação de cada um. */
export const KPIS: MetricDef[] = [
  { key: "views", label: "Visualizações", description: "Quantas vezes os vídeos foram assistidos no período.", unit: "count", source: "analytics", scope: "analytics", higherIsBetter: true, note: "Desde 31/03/2025, nos Shorts conta cada início ou repetição; veja também “Visualizações engajadas”." },
  { key: "engagedViews", label: "Visualizações engajadas", description: "Visualizações pelo critério anterior dos Shorts (assistidas por um tempo mínimo).", unit: "count", source: "analytics", scope: "analytics", higherIsBetter: true },
  { key: "subscribers", label: "Inscritos atuais", description: "Total de inscritos agora, segundo a YouTube Data API.", unit: "count", source: "data_api", scope: "youtube", higherIsBetter: true, note: "O YouTube pode arredondar este número." },
  { key: "netSubscribers", label: "Ganho líquido de inscritos", description: "Inscrições menos cancelamentos no período.", unit: "count", source: "analytics", scope: "analytics", higherIsBetter: true },
  { key: "estimatedMinutesWatched", label: "Tempo de exibição", description: "Minutos assistidos no período (em horas na tela).", unit: "minutes", source: "analytics", scope: "analytics", higherIsBetter: true },
  { key: "impressions", label: "Impressões", description: "Vezes em que as miniaturas foram exibidas (mais de 1 s e ao menos 50% visíveis).", unit: "count", source: "reporting", scope: "analytics", higherIsBetter: true },
  { key: "impressionsCtr", label: "CTR das impressões", description: "Porcentagem das impressões que viraram clique para assistir.", unit: "percent", source: "reporting", scope: "analytics", higherIsBetter: true, note: "Não indica, sozinho, a causa (miniatura, título ou público)." },
  { key: "averageViewDuration", label: "Duração média da visualização", description: "Tempo médio assistido por visualização.", unit: "seconds", source: "analytics", scope: "analytics", higherIsBetter: true },
  { key: "averageViewPercentage", label: "Retenção (porcentagem média assistida)", description: "Em média, quanto de cada vídeo foi assistido. A curva por vídeo fica na página do vídeo.", unit: "percent", source: "analytics", scope: "analytics", higherIsBetter: true },
  { key: "estimatedRevenue", label: "Receita estimada", description: "Receita líquida estimada (anúncios e outras fontes). Sujeita a ajustes no fim do mês.", unit: "currency", source: "analytics", scope: "monetary", higherIsBetter: true },
];
export const KPI_KEYS = KPIS.map((k) => k.key);

export const PERIOD_PRESETS = ["7", "28", "90", "365", "custom"] as const;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PeriodInput = z.object({ preset: z.enum(PERIOD_PRESETS).default("28"), from: Day.optional(), to: Day.optional() }).refine((p) => p.preset !== "custom" || (p.from && p.to && p.from <= p.to), { message: "Informe o início e o fim do período personalizado." });
export type PeriodInput = z.infer<typeof PeriodInput>;
export const DashboardQuery = z.object({
  period: PeriodInput,
  content: z.enum(CONTENT_FILTERS).default("all"),
  videoId: z.string().max(30).optional(),
  publishedFrom: Day.optional(),
  publishedTo: Day.optional(),
});
export type DashboardQuery = z.infer<typeof DashboardQuery>;

export type Availability = { status: "available" | "partial" | "no_permission" | "not_monetized" | "pending" | "not_covered" | "not_applicable" | "no_data"; reason: string | null };
export type KpiDTO = {
  key: string; label: string; description: string; unit: MetricUnit; source: MetricSource; sourceLabel: string; freshness: string; note: string | null;
  value: number | null; previous: number | null; deltaAbs: number | null; deltaPct: number | null; higherIsBetter: boolean;
  availability: Availability; series: { day: string; value: number | null }[];
};
export type Range = { from: string; to: string };
export type DashboardDTO = {
  connectionId: string; period: Range; previousPeriod: Range; dataThrough: string | null; content: ContentFilter; filtered: boolean; currency: string;
  kpis: KpiDTO[]; byType: { type: string; label: string; views: number; minutes: number }[]; notes: string[];
};

export const ConnectionSettingsInput = z.object({
  channelId: z.uuid().nullable().optional(),
  currency: z.enum(["BRL", "USD", "EUR", "GBP", "MXN", "ARS", "CLP", "COP", "PEN"]).optional(),
  agentAccess: z.object({ sigma: z.boolean(), seo: z.boolean(), script: z.boolean(), thumbnail: z.boolean(), shorts: z.boolean(), research: z.boolean(), spyseo: z.boolean() }).partial().optional(),
  shareRevenue: z.boolean().optional(),
});
export const AGENT_ACCESS_LABEL: Record<string, { name: string; uses: string }> = {
  sigma: { name: "Sigma Agent", uses: "Resumo de desempenho para coordenar e priorizar" },
  seo: { name: "SEO Agent", uses: "Vídeos com melhor e pior desempenho, CTR por vídeo" },
  script: { name: "Script Agent", uses: "Aprendizados de retenção e duração dos conteúdos anteriores" },
  thumbnail: { name: "Thumbnail Architect", uses: "Impressões e CTR por vídeo (sem presumir causalidade)" },
  shorts: { name: "Shorts Architect", uses: "Resultados dos Shorts para orientar novas produções" },
  research: { name: "Research Agent", uses: "Temas e formatos com melhor resultado" },
  spyseo: { name: "SpySEO", uses: "Importar métricas do seu canal para comparar com concorrentes (separadas dos dados públicos)" },
};
/** Mapeia o agente (slug) para a permissão correspondente. */
export const AGENT_ACCESS_SLUG: Record<string, string> = { sigma: "sigma", "seo-agent": "seo", "script-agent": "script", "thumbnail-architect": "thumbnail", "shorts-architect": "shorts", "research-agent": "research" };

export type ConnectionDTO = {
  id: string; youtubeChannelId: string; title: string; handle: string | null; thumbnailUrl: string | null; url: string; description: string; country: string | null; channelPublishedAt: string | null;
  status: "active" | "reauth_required" | "disconnected"; scopes: { scope: string; label: string }[];
  capabilities: { analytics: boolean; revenue: Availability; reach: Availability; channelData: boolean };
  currency: string; channel: { id: string; name: string } | null; agentAccess: Record<string, boolean>; shareRevenue: boolean;
  subscribers: number | null; views: number | null; videoCount: number | null; statsAt: string | null;
  lastSyncedAt: string | null; nextSyncAt: string | null; dataThrough: string | null; lastError: string | null; syncing: boolean; syncStep: string | null; connectedAt: string;
};

export type IntegrationStatus = {
  configured: boolean; missing: { key: string; description: string }[]; redirectUri: string | null; scopes: { scope: string; label: string; required: boolean }[];
  apis: string[]; steps: string[];
};

/* ---------------- Relatórios inteligentes ---------------- */
export const AnalyticsReportInput = z.object({
  connectionIds: z.array(z.uuid()).min(1).max(5),
  period: PeriodInput,
  content: z.enum(CONTENT_FILTERS).default("all"),
  focus: z.string().trim().max(1_000).default(""),
});
const Finding = z.object({ text: z.string(), kind: z.enum(["fato", "hipótese"]), evidence: z.array(z.string()).max(6).describe("Ids dos fatos usados (F1, F2…)") });
export const AnalyticsReportAI = z.object({
  summary: z.string().describe("Resumo do período, só com o que os fatos mostram"),
  bestContent: z.array(Finding).max(6).describe("Quais vídeos tiveram melhor desempenho"),
  underperformers: z.array(Finding).max(6).describe("Conteúdos abaixo do esperado (em relação à mediana do canal)"),
  formats: z.array(Finding).max(6).describe("Quais formatos parecem funcionar melhor"),
  evolution: z.array(Finding).max(6).describe("Como o canal evoluiu no período"),
  attention: z.array(Finding).max(6).describe("Mudanças que merecem atenção"),
  opportunities: z.array(z.object({ hypothesis: z.string(), howToInvestigate: z.string(), evidence: z.array(z.string()).max(6) })).max(6).describe("Oportunidades a investigar (hipóteses, nunca promessas)"),
});
export type AnalyticsReportDTO = {
  id: string; title: string; connectionIds: string[]; period: Range & { previous: Range }; content: ContentFilter; createdAt: string;
  data: { facts: { id: string; text: string; source: string }[]; tables: { title: string; columns: string[]; rows: (string | number | null)[][] }[]; analysis: z.infer<typeof AnalyticsReportAI> | null; limitations: string[]; removedEvidence: number };
};
