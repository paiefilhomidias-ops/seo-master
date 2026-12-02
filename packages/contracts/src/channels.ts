import { z } from "zod";
import { patchOf } from "./patch";
import { AttachmentDTO } from "./ideas";

/*
 * Channel Architect (Bloco 16): entrevista adaptativa, Manual de Identidade
 * do Canal (identidade, posicionamento, identidade visual, estratégia e
 * comunicação), versões, reformulação e diretrizes para os agentes.
 */

/* ---------------- Entrevista ---------------- */

export const ChannelTopic = z.enum(["name", "niche", "theme", "audience", "ageInterests", "goals", "differentiators", "personality", "communication", "visual", "contentTypes", "formats", "frequency", "growth"]);
export type ChannelTopic = z.infer<typeof ChannelTopic>;
export const CHANNEL_TOPIC_LABEL: Record<ChannelTopic, string> = {
  name: "Nome do canal", niche: "Nicho e subnicho", theme: "Tema principal", audience: "Público-alvo", ageInterests: "Faixa etária e interesses",
  goals: "Objetivos do canal", differentiators: "Diferenciais", personality: "Personalidade e posicionamento", communication: "Estilo de comunicação",
  visual: "Identidade visual desejada", contentTypes: "Tipos de conteúdo", formats: "Formatos de vídeo", frequency: "Frequência de publicação", growth: "Objetivos de crescimento",
};

const opt = z.string().max(2_000).nullable().default(null);
const list = z.array(z.string().max(400)).max(30).default([]);
export const ChannelFacts = z.object({
  desiredName: opt, nameIdeas: list, niche: opt, subniche: opt, mainTheme: opt, audience: opt, ageRange: opt, audienceInterests: list,
  goals: opt, differentiators: list, competitors: list, personality: opt, positioning: opt, communicationStyle: opt, visualIdentity: opt,
  contentTypes: list, videoFormats: list, frequency: opt, growthGoals: opt, preferences: list, constraints: list, notes: list,
  skipped: z.array(ChannelTopic).default([]),
});
export type ChannelFacts = z.infer<typeof ChannelFacts>;
export const emptyChannelFacts = (): ChannelFacts => ChannelFacts.parse({});

/** Quais fatos respondem a cada tópico (para saber o que ainda falta). */
export const TOPIC_FIELDS: Record<ChannelTopic, (keyof ChannelFacts)[]> = {
  name: ["desiredName", "nameIdeas"], niche: ["niche", "subniche"], theme: ["mainTheme"], audience: ["audience"], ageInterests: ["ageRange", "audienceInterests"],
  goals: ["goals"], differentiators: ["differentiators", "competitors"], personality: ["personality", "positioning"], communication: ["communicationStyle"],
  visual: ["visualIdentity"], contentTypes: ["contentTypes"], formats: ["videoFormats"], frequency: ["frequency"], growth: ["growthGoals"],
};
/** Mínimo para construir a identidade (o resto a IA propõe e marca como sugestão). */
export const CHANNEL_REQUIRED: ChannelTopic[] = ["niche", "audience", "goals", "contentTypes"];

export function topicAnswered(f: ChannelFacts, t: ChannelTopic) {
  return TOPIC_FIELDS[t].some((k) => {
    const v = f[k];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  });
}
export const openTopics = (f: ChannelFacts) => ChannelTopic.options.filter((t) => !topicAnswered(f, t) && !f.skipped.includes(t));
export const canBuild = (f: ChannelFacts) => CHANNEL_REQUIRED.every((t) => topicAnswered(f, t) || f.skipped.includes(t)) && CHANNEL_REQUIRED.some((t) => topicAnswered(f, t));

const n = (d: string) => z.string().nullable().describe(d);
export const ChannelInterviewTurnOutput = z.object({
  reply: z.string().describe("Mensagem ao usuário em português do Brasil: no máximo UMA pergunta, conectada ao que ele disse"),
  updates: z
    .object({
      desiredName: n("Nome desejado (novo ou corrigido)"), nameIdeas: z.array(z.string()).describe("Ideias de nome citadas"),
      niche: n("Nicho"), subniche: n("Subnicho"), mainTheme: n("Tema principal"), audience: n("Público-alvo"), ageRange: n("Faixa etária"),
      audienceInterests: z.array(z.string()), goals: n("Objetivos do canal"), differentiators: z.array(z.string()), competitors: z.array(z.string()).describe("Canais concorrentes ou de referência"),
      personality: n("Personalidade da marca"), positioning: n("Posicionamento desejado"), communicationStyle: n("Estilo de comunicação"), visualIdentity: n("Identidade visual desejada"),
      contentTypes: z.array(z.string()), videoFormats: z.array(z.string()), frequency: n("Frequência de publicação"), growthGoals: n("Objetivos de crescimento"),
      preferences: z.array(z.string()), constraints: z.array(z.string()).describe("O que evitar"), notes: z.array(z.string()),
      skippedTopics: z.array(ChannelTopic).describe("Tópicos que o usuário pulou ou deixou a critério da IA"),
    })
    .describe("SOMENTE informação nova ou corrigida neste turno; null/[] quando não houver. Correções substituem o valor anterior."),
  readyToBuild: z.boolean().describe("true quando há informação suficiente para construir a identidade do canal"),
});
export type ChannelInterviewTurnOutput = z.infer<typeof ChannelInterviewTurnOutput>;

/* ---------------- Manual de Identidade ---------------- */

export const ChannelIdentity = z.object({
  name: z.string(), alternatives: z.array(z.string()).max(8), description: z.string().describe("Descrição do canal (até ~1000 caracteres, pronta para o 'Sobre')"),
  valueProposition: z.string(), positioning: z.string(),
  audience: z.object({ primary: z.string(), ageRange: z.string(), interests: z.array(z.string()) }),
  personality: z.array(z.string()).max(8), tone: z.string(), differentiators: z.array(z.string()).max(8),
});
export const ContentPillar = z.object({ name: z.string(), description: z.string(), examples: z.array(z.string()).max(5) });
export const ChannelNarrative = z.object({
  guidelines: z.array(z.string()).max(12),
  titleStyle: z.object({ rules: z.array(z.string()).max(10), examples: z.array(z.string()).max(8) }),
  thumbnailStyle: z.object({ rules: z.array(z.string()).max(10), composition: z.string(), textUsage: z.string() }),
});
export const ChannelVisual = z.object({
  palette: z.array(z.object({ name: z.string(), hex: z.string().regex(/^#[0-9a-fA-F]{6}$/), usage: z.string() })).min(2).max(8),
  typography: z.object({ headings: z.string(), body: z.string(), notes: z.string() }),
  graphicElements: z.array(z.string()).max(10),
  thumbnailStyle: z.string(),
  references: z.array(z.string()).max(10).describe("Referências visuais (estilos, movimentos, marcas) — descritas, não copiadas"),
  logoConcept: z.string(),
  bannerConcept: z.string(),
});
export const ChannelStrategy = z.object({
  series: z.array(z.object({ name: z.string(), format: z.string(), description: z.string(), frequency: z.string() })).max(8),
  categories: z.array(z.string()).max(10),
  formats: z.array(z.object({ name: z.string(), why: z.string() })).max(8),
  initialIdeas: z.array(z.object({ title: z.string(), pillar: z.string(), format: z.string(), hook: z.string() })).min(3).max(15),
  longForm: z.array(z.string()).max(8),
  shorts: z.array(z.string()).max(8),
  frequency: z.string(),
  editorialPlan: z.array(z.object({ period: z.string(), focus: z.string(), actions: z.array(z.string()).max(6) })).max(6),
  evolution: z.array(z.string()).max(8),
});
export const ChannelCommunication = z.object({
  narrationStyle: z.string(), language: z.string(), pacing: z.string(),
  structure: z.array(z.string()).max(10).describe("Estrutura padrão dos vídeos, em etapas"),
  intros: z.array(z.string()).max(6), development: z.string(), endings: z.array(z.string()).max(6), ctas: z.array(z.string()).max(6),
  doNot: z.array(z.string()).max(10).describe("O que evitar na linguagem e na narração"),
});
export const ChannelManual = z.object({
  identity: ChannelIdentity.nullable().default(null),
  contentPillars: z.array(ContentPillar).max(8).default([]),
  narrative: ChannelNarrative.nullable().default(null),
  visual: ChannelVisual.nullable().default(null),
  strategy: ChannelStrategy.nullable().default(null),
  communication: ChannelCommunication.nullable().default(null),
});
export type ChannelManual = z.infer<typeof ChannelManual>;
export const MANUAL_SECTIONS = ["positioning", "visual", "strategy", "communication"] as const;
export type ManualSection = (typeof MANUAL_SECTIONS)[number];

/* Saídas da IA por etapa */
export const PositioningOutput = z.object({ identity: ChannelIdentity, contentPillars: z.array(ContentPillar).min(3).max(6), narrative: ChannelNarrative });
export const VisualDirectionOutput = ChannelVisual;
export const StrategyOutput = ChannelStrategy;
export const CommunicationOutput = ChannelCommunication;
export const ChannelSvgOutput = z.object({ svg: z.string().describe("SVG completo e válido"), rationale: z.string().describe("Por que esta proposta combina com o canal (1–2 frases)") });

/* ---------------- Reformulação ---------------- */

export const ChannelElement = z.enum(["name", "description", "positioning", "audience", "personality", "tone", "pillars", "titleStyle", "thumbnailStyle", "visual", "formats", "frequency"]);
export type ChannelElement = z.infer<typeof ChannelElement>;
export const ELEMENT_LABEL: Record<ChannelElement, string> = {
  name: "Nome", description: "Descrição", positioning: "Posicionamento e proposta de valor", audience: "Público-alvo", personality: "Personalidade",
  tone: "Tom de comunicação", pillars: "Pilares de conteúdo", titleStyle: "Estilo de títulos", thumbnailStyle: "Estilo de thumbnails",
  visual: "Identidade visual (cores, logo, banner)", formats: "Formatos", frequency: "Frequência de publicação",
};
export const ElementDecision = z.enum(["preserve", "update", "replace"]);
export type ElementDecision = z.infer<typeof ElementDecision>;

export const ChannelSnapshot = z.object({
  source: z.enum(["youtube_data_api", "user_provided"]),
  fetchedAt: z.string(),
  title: z.string(),
  handle: z.string().nullable(),
  description: z.string(),
  country: z.string().nullable(),
  publishedAt: z.string().nullable(),
  keywords: z.string().nullable(),
  stats: z.object({ subscribers: z.number().nullable(), views: z.number().nullable(), videos: z.number().nullable() }).nullable(),
  recentVideos: z.array(z.object({ title: z.string(), publishedAt: z.string().nullable(), views: z.number().nullable() })).max(25),
  /** Texto livre informado pelo usuário (posicionamento atual, o que funciona, o que não funciona). */
  notes: z.string(),
});
export type ChannelSnapshot = z.infer<typeof ChannelSnapshot>;
export const SnapshotInput = z.object({
  handle: z.string().trim().max(200).nullable().default(null),
  /** Buscar dados públicos pela YouTube Data API (exige chave configurada no servidor). */
  fetchPublic: z.boolean().default(false),
  title: z.string().trim().max(120).default(""),
  description: z.string().trim().max(5_000).default(""),
  recentTitles: z.array(z.string().trim().max(200)).max(25).default([]),
  notes: z.string().trim().max(5_000).default(""),
});

export const ReformulationAnalysisOutput = z.object({
  summary: z.string(),
  strengths: z.array(z.string()).max(8),
  weaknesses: z.array(z.string()).max(8),
  elements: z.array(z.object({ key: ChannelElement, current: z.string().describe("Como está hoje (do snapshot/entrevista); 'não informado' se não houver"), assessment: z.string(), recommendation: ElementDecision, reason: z.string() })),
});
export type ReformulationAnalysis = z.infer<typeof ReformulationAnalysisOutput>;
export const DecisionsInput = z.object({ decisions: z.partialRecord(ChannelElement, ElementDecision) });

/* ---------------- DTOs ---------------- */

export const ChannelAssetDTO = z.object({
  id: z.string(), kind: z.enum(["logo", "profile", "banner", "element", "thumbnail_template", "reference"]), fileId: z.string(), name: z.string(), mimeType: z.string(),
  source: z.enum(["ai_svg", "upload", "user_edit"]), status: z.enum(["proposal", "approved", "discarded"]), label: z.string(), prompt: z.string().nullable(), createdAt: z.string(),
});
export type ChannelAssetDTO = z.infer<typeof ChannelAssetDTO>;

export const ChannelVersionDTO = z.object({
  id: z.string(), version: z.number(), status: z.enum(["draft", "approved", "superseded", "discarded"]), source: z.enum(["architect", "reformulation", "user_edit"]),
  manual: ChannelManual, preserved: z.array(ChannelElement), changeSummary: z.string(), createdAt: z.string(), updatedAt: z.string(), approvedAt: z.string().nullable(),
});
export type ChannelVersionDTO = z.infer<typeof ChannelVersionDTO>;

export const ChannelSummaryDTO = z.object({
  id: z.string(), name: z.string(), handle: z.string().nullable(), description: z.string(), niche: z.string().nullable(), status: z.enum(["draft", "active", "archived"]),
  currentVersion: z.number().nullable(), hasDraft: z.boolean(), activeSession: z.object({ id: z.string(), mode: z.enum(["create", "reformulate"]), stage: z.string() }).nullable(),
  profileFileId: z.string().nullable(), palette: z.array(z.string()), projects: z.number(), updatedAt: z.string(),
});
export type ChannelSummaryDTO = z.infer<typeof ChannelSummaryDTO>;

export type ChannelDetailDTO = ChannelSummaryDTO & {
  approved: ChannelVersionDTO | null;
  draft: ChannelVersionDTO | null;
  versions: { id: string; version: number; status: string; source: string; changeSummary: string; createdAt: string; approvedAt: string | null }[];
  assets: ChannelAssetDTO[];
  agents: { hireId: string; slug: string; name: string; role: string }[];
  teams: { id: string; name: string; members: string[] }[];
  linkedProjects: { id: string; name: string; sigmaStatus: string; updatedAt: string }[];
  canWrite: boolean;
};

export const ChannelMessageDTO = z.object({ id: z.string(), role: z.enum(["user", "assistant", "system"]), content: z.string(), attachments: z.array(AttachmentDTO), createdAt: z.string() });
export const ChannelSessionDTO = z.object({
  id: z.string(), channelId: z.string(), mode: z.enum(["create", "reformulate"]), stage: z.string(), status: z.enum(["active", "completed", "cancelled"]),
  facts: ChannelFacts, openTopics: z.array(ChannelTopic), canBuild: z.boolean(),
  snapshot: ChannelSnapshot.nullable(), analysis: ReformulationAnalysisOutput.nullable(), decisions: z.record(z.string(), ElementDecision),
  messages: z.array(ChannelMessageDTO), updatedAt: z.string(),
});
export type ChannelSessionDTO = z.infer<typeof ChannelSessionDTO>;

export const StartChannelInput = z.object({
  mode: z.enum(["create", "reformulate"]),
  /** Reformular/construir a identidade de um canal já cadastrado. */
  channelId: z.uuid().nullable().default(null),
  name: z.string().trim().max(120).default(""),
  handle: z.string().trim().max(200).nullable().default(null),
});
export const ChannelTurnInput = z.object({ text: z.string().max(20_000).default(""), attachmentIds: z.array(z.uuid()).max(10).default([]) });
export const UpdateFactsInput = patchOf(ChannelFacts);
export const GenerateSectionInput = z.object({ feedback: z.string().trim().max(4_000).default("") });
export const EditManualInput = z.object({ manual: ChannelManual });
export const GenerateAssetInput = z.object({ kind: z.enum(["logo", "profile", "banner", "thumbnail_template"]), instructions: z.string().trim().max(2_000).default(""), basedOn: z.uuid().nullable().default(null) });
export const ChannelEventDTO = z.object({ id: z.string(), type: z.string(), actor: z.string(), summary: z.string(), createdAt: z.string() });
export type ChannelEventDTO = z.infer<typeof ChannelEventDTO>;
export const YouTubeStatusDTO = z.object({ dataApi: z.boolean(), oauth: z.boolean(), note: z.string() });
export type YouTubeStatusDTO = z.infer<typeof YouTubeStatusDTO>;

/* ---------------- Diretrizes para os agentes ---------------- */

/** Diretrizes compactas do canal (aprovadas) para o contexto dos agentes de produção. */
export function renderChannelGuidelines(channelName: string, m: ChannelManual): string {
  const out: string[] = [`Canal: ${m.identity?.name ?? channelName}`];
  const li = (xs: string[] | undefined) => (xs ?? []).map((x) => `- ${x}`).join("\n");
  if (m.identity) {
    out.push(`Proposta de valor: ${m.identity.valueProposition}`, `Posicionamento: ${m.identity.positioning}`, `Público: ${m.identity.audience.primary} (${m.identity.audience.ageRange}); interesses: ${m.identity.audience.interests.join(", ")}`);
    out.push(`Personalidade: ${m.identity.personality.join(", ")}`, `Tom: ${m.identity.tone}`);
    if (m.identity.differentiators.length) out.push(`Diferenciais:\n${li(m.identity.differentiators)}`);
  }
  if (m.contentPillars.length) out.push(`Pilares de conteúdo:\n${m.contentPillars.map((p) => `- ${p.name}: ${p.description}`).join("\n")}`);
  if (m.narrative) {
    out.push(`Diretrizes narrativas:\n${li(m.narrative.guidelines)}`);
    out.push(`Títulos:\n${li(m.narrative.titleStyle.rules)}${m.narrative.titleStyle.examples.length ? `\nExemplos: ${m.narrative.titleStyle.examples.join(" | ")}` : ""}`);
    out.push(`Thumbnails:\n${li(m.narrative.thumbnailStyle.rules)}\nComposição: ${m.narrative.thumbnailStyle.composition}\nTexto: ${m.narrative.thumbnailStyle.textUsage}`);
  }
  if (m.communication) {
    const c = m.communication;
    out.push(`Narração: ${c.narrationStyle}`, `Linguagem: ${c.language}`, `Ritmo: ${c.pacing}`, `Estrutura dos vídeos:\n${li(c.structure)}`, `Introduções:\n${li(c.intros)}`, `Desenvolvimento: ${c.development}`, `Encerramentos:\n${li(c.endings)}`, `Chamadas para ação:\n${li(c.ctas)}`);
    if (c.doNot.length) out.push(`Evitar:\n${li(c.doNot)}`);
  }
  if (m.visual) out.push(`Cores: ${m.visual.palette.map((p) => `${p.name} ${p.hex} (${p.usage})`).join("; ")}`, `Tipografia: títulos ${m.visual.typography.headings}; textos ${m.visual.typography.body}`, `Estilo das thumbnails: ${m.visual.thumbnailStyle}`);
  if (m.strategy) out.push(`Formatos: ${m.strategy.formats.map((f) => f.name).join(", ")}`, `Séries: ${m.strategy.series.map((s) => s.name).join(", ")}`, `Frequência: ${m.strategy.frequency}`);
  return out.join("\n");
}
