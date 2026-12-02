import { z } from "zod";

/* =====================================================================
 * SpySEO (Bloco 18): inteligência competitiva com DADOS PÚBLICOS do
 * YouTube (YouTube Data API v3). Métricas privadas (CTR, retenção,
 * receita, impressões) nunca são inferidas: só aparecem quando o próprio
 * usuário as informa, e sempre identificadas como tal.
 * ===================================================================== */

/** Custo oficial em unidades de cota da YouTube Data API v3. */
export const YT_UNITS = { channels: 1, playlistItems: 1, videos: 1, search: 100 } as const;
export const SPY_LIMITS = { dailyUnits: 2_000, videosPerSync: 100, titlesPerReport: 150, thumbnailsPerReport: 8, channelsPerReport: 6 } as const;
export const MONITOR = ["none", "daily", "weekly", "monthly"] as const;
export const MONITOR_LABEL: Record<(typeof MONITOR)[number], string> = { none: "Sem monitoramento", daily: "Diário", weekly: "Semanal", monthly: "Mensal" };

export const AddChannelInput = z.object({
  ref: z.string().trim().min(2).max(300).describe("@handle, ID do canal (UC…) ou endereço"),
  role: z.enum(["competitor", "protagonist"]).default("competitor"),
  niche: z.string().trim().max(120).default(""),
  category: z.string().trim().max(80).default(""),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  monitor: z.enum(MONITOR).default("weekly"),
  channelId: z.uuid().nullable().default(null),
  projectId: z.uuid().nullable().default(null),
});
export const UpdateChannelInput = z.object({
  niche: z.string().trim().max(120).optional(), category: z.string().trim().max(80).optional(), tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  notes: z.string().trim().max(4_000).optional(), monitor: z.enum(MONITOR).optional(), role: z.enum(["competitor", "protagonist"]).optional(),
  channelId: z.uuid().nullable().optional(), projectId: z.uuid().nullable().optional(), archived: z.boolean().optional(),
});
/** Métricas privadas do PRÓPRIO canal, informadas pelo usuário (nunca de concorrentes). */
export const OwnerMetricsInput = z.object({
  period: z.string().trim().min(1).max(60),
  ctrPct: z.number().min(0).max(100).nullable().default(null),
  avgViewDurationSec: z.number().min(0).max(86_400).nullable().default(null),
  avgViewPct: z.number().min(0).max(100).nullable().default(null),
  impressions: z.number().int().min(0).nullable().default(null),
  notes: z.string().trim().max(1_000).default(""),
});
/** source: "manual" = informado pelo usuário; "youtube_analytics" = importado da conexão autorizada (Bloco 19). */
export type OwnerMetrics = z.infer<typeof OwnerMetricsInput> & { informedAt: string; source?: "manual" | "youtube_analytics" };

export const SuggestCompetitorsInput = z.object({
  niche: z.string().trim().max(80).default(""),
  subniche: z.string().trim().max(80).default(""),
  audience: z.string().trim().max(80).default(""),
  topics: z.string().trim().max(120).default(""),
  formats: z.string().trim().max(80).default(""),
}).refine((v) => Object.values(v).some((x) => x.length >= 2), { message: "Informe ao menos um critério." });

export const SpyVideoDTO = z.object({
  id: z.string(), youtubeVideoId: z.string(), title: z.string(), publishedAt: z.string().nullable(), durationSec: z.number().nullable(),
  format: z.enum(["curto", "médio", "longo", "ao vivo", "desconhecido"]), thumbnailUrl: z.string().nullable(),
  views: z.number().nullable(), likes: z.number().nullable(), comments: z.number().nullable(), viewsPerDay: z.number().nullable(), statsAt: z.string().nullable(), isNew: z.boolean(),
});
export type SpyVideoDTO = z.infer<typeof SpyVideoDTO>;
export const SnapshotDTO = z.object({ takenAt: z.string(), source: z.string(), subscribers: z.number().nullable(), views: z.number().nullable(), videoCount: z.number().nullable() });
export type SnapshotDTO = z.infer<typeof SnapshotDTO>;

/** Indicadores calculados SÓ com dados públicos coletados (sem estimativas). */
export const ChannelMetrics = z.object({
  subscribers: z.number().nullable(), views: z.number().nullable(), videoCount: z.number().nullable(), collectedVideos: z.number(),
  uploadsPerWeek90d: z.number().nullable(), medianDaysBetweenUploads: z.number().nullable(), lastUploadAt: z.string().nullable(),
  medianViewsRecent: z.number().nullable(), medianViewsPerDayRecent: z.number().nullable(),
  formats: z.record(z.string(), z.number()), avgTitleChars: z.number().nullable(), topWords: z.array(z.object({ term: z.string(), count: z.number() })),
  weekdays: z.array(z.number()),
});
export type ChannelMetrics = z.infer<typeof ChannelMetrics>;

export const SpyChannelDTO = z.object({
  id: z.string(), youtubeChannelId: z.string(), title: z.string(), handle: z.string().nullable(), url: z.string(), description: z.string(), country: z.string().nullable(),
  channelPublishedAt: z.string().nullable(), thumbnailUrl: z.string().nullable(), role: z.enum(["competitor", "protagonist"]), niche: z.string(), category: z.string(), tags: z.array(z.string()),
  notes: z.string(), monitor: z.enum(MONITOR), lastSyncedAt: z.string().nullable(), nextSyncAt: z.string().nullable(), lastError: z.string().nullable(), syncing: z.boolean(),
  ownerMetrics: z.array(z.custom<OwnerMetrics>()), channel: z.object({ id: z.string(), name: z.string() }).nullable(), project: z.object({ id: z.string(), name: z.string() }).nullable(),
  archived: z.boolean(), createdAt: z.string(), metrics: ChannelMetrics.nullable(),
});
export type SpyChannelDTO = z.infer<typeof SpyChannelDTO>;

/* ---------------- Relatórios (dados coletados × interpretação × recomendações) ---------------- */

export const REPORT_KINDS = ["titles", "thumbnails", "strategy", "strategic", "comparison", "digest"] as const;
export const REPORT_LABEL: Record<(typeof REPORT_KINDS)[number], string> = { titles: "Análise de títulos", thumbnails: "Análise de thumbnails", strategy: "Estratégia de conteúdo", strategic: "Relatório estratégico", comparison: "Comparação de canais", digest: "Resumo do monitoramento" };
export const ReportInput = z.object({
  kind: z.enum(["titles", "thumbnails", "strategy", "strategic", "comparison"]),
  channelIds: z.array(z.uuid()).min(1).max(SPY_LIMITS.channelsPerReport),
  instructions: z.string().trim().max(1_000).default(""),
  projectId: z.uuid().nullable().default(null),
});

const Insight = z.object({ text: z.string(), basedOn: z.string().describe("Quais dados coletados sustentam (ex.: 'títulos mais vistos do canal X')") });
export const TitlesAI = z.object({
  interpretation: z.object({
    structures: z.array(Insight).max(10).describe("Estruturas recorrentes (ex.: número + benefício)"),
    recurringThemes: z.array(Insight).max(10),
    keywordUse: z.array(Insight).max(8),
    clarity: z.string(), curiosity: z.string(), valuePropositions: z.array(Insight).max(8),
    communicationPatterns: z.array(Insight).max(8),
    popularTraits: z.array(Insight).max(8).describe("Características dos títulos dos vídeos mais vistos"),
  }),
  recommendations: z.object({
    opportunities: z.array(z.string()).max(8),
    originalTitles: z.array(z.object({ title: z.string().describe("Título ORIGINAL, claro e curto (até 60 caracteres)"), rationale: z.string() })).max(12),
  }),
});
export const ThumbnailsAI = z.object({
  interpretation: z.object({
    composition: z.string(), colors: z.string(), typography: z.string(), contrast: z.string(), elements: z.string(),
    informationDensity: z.string(), visualIdentity: z.string(), recurringPatterns: z.array(z.string()).max(10),
    perChannel: z.array(z.object({ channel: z.string(), coherence: z.string() })).max(6),
  }),
  recommendations: z.object({ originalIdeas: z.array(z.object({ idea: z.string(), how: z.string() })).max(8), avoid: z.array(z.string()).max(6) }),
});
export const StrategyAI = z.object({
  interpretation: z.object({
    topics: z.array(Insight).max(12), series: z.array(Insight).max(8), formats: z.array(Insight).max(8), approaches: z.array(Insight).max(8),
    highInterestThemes: z.array(Insight).max(8).describe("Temas com mais visualizações públicas observadas"), cadence: z.string(), strategyChanges: z.array(Insight).max(6),
  }),
  recommendations: z.object({ gaps: z.array(z.object({ topic: z.string(), why: z.string() })).max(10), videoIdeas: z.array(z.object({ title: z.string(), angle: z.string() })).max(10) }),
});
export const StrategicAI = z.object({
  interpretation: z.object({ summary: z.string(), patterns: z.array(Insight).max(10), strategies: z.array(z.object({ channel: z.string(), observation: z.string() })).max(12), evolution: z.array(Insight).max(8) }),
  recommendations: z.object({
    opportunities: z.array(z.string()).max(10), originalTitles: z.array(z.object({ title: z.string(), rationale: z.string() })).max(10),
    thumbnailRecommendations: z.array(z.string()).max(8), videoIdeas: z.array(z.object({ title: z.string(), angle: z.string() })).max(10), differentials: z.array(z.string()).max(8),
  }),
});

export const SpyReportDTO = z.object({
  id: z.string(), kind: z.enum(REPORT_KINDS), title: z.string(), channelIds: z.array(z.string()), period: z.string().nullable(),
  /** collected = calculado pelo servidor a partir dos dados públicos; interpretation/recommendations = IA. */
  data: z.object({ collected: z.unknown(), interpretation: z.unknown().nullable(), recommendations: z.unknown().nullable(), limitations: z.array(z.string()), discarded: z.array(z.string()).default([]) }),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), createdAt: z.string(),
});
export type SpyReportDTO = z.infer<typeof SpyReportDTO>;

/** Limitações sempre declaradas nos relatórios. */
export const PUBLIC_DATA_LIMITS = [
  "Somente dados públicos da YouTube Data API v3: inscritos (quando não ocultos), visualizações, número de vídeos e dados dos vídeos coletados.",
  "CTR, retenção, impressões e receita de outros canais não são públicos e não foram estimados.",
  "Os vídeos analisados são os mais recentes coletados de cada canal (não o histórico completo), salvo indicação.",
  "Visualizações públicas variam com o tempo; os números valem para a data da coleta.",
];
