import { z } from "zod";

/* =====================================================================
 * VoiceScript Architect (Bloco 12): preparação de roteiros para narração.
 * O roteiro vira um documento de parágrafos e frases; o agente propõe
 * alterações por trecho (aceitas ou rejeitadas uma a uma) e indicações de
 * pausa, ênfase, entonação e pronúncia. O original nunca é sobrescrito.
 * ===================================================================== */

export const VOICESCRIPT_STYLES = {
  cinematografico: { label: "Cinematográfico", guide: "frases que criam imagens, respiros antes das revelações, ritmo controlado; sem adjetivação exagerada", narration: "cinematografico" },
  documental: { label: "Documental", guide: "tom sóbrio e confiável, frases completas, transições claras entre ideias, nada de suspense artificial", narration: "documental" },
  conversacional: { label: "Conversacional", guide: "como quem fala com uma pessoa: frases curtas, construções da fala, perguntas retóricas só onde o roteiro já sugere", narration: "conversacional" },
  dramatico: { label: "Dramático", guide: "tensão crescente onde o conteúdo tem conflito, pausas marcadas antes de pontos de virada, ênfase nas palavras de impacto", narration: "dramatico" },
  educativo: { label: "Educativo", guide: "didático, um conceito por frase, sinalização de etapas (primeiro, depois, por fim), termos técnicos explicados como já estão no roteiro", narration: "educacional" },
  epico: { label: "Épico", guide: "construção ampla e solene, crescendo nas conclusões, frases de efeito apenas nos clímax do próprio roteiro", narration: "epico" },
  jornalistico: { label: "Jornalístico", guide: "direto e factual, informação principal primeiro, dados e nomes claros e bem pronunciados, sem opinião", narration: "informativo" },
  narrativo: { label: "Narrativo", guide: "contação de história: sequência clara de acontecimentos, ganchos entre parágrafos, voz próxima e envolvente", narration: "natural" },
} as const;
export type VoiceScriptStyle = keyof typeof VOICESCRIPT_STYLES;
export const VoiceScriptStyle = z.enum(["cinematografico", "documental", "conversacional", "dramatico", "educativo", "epico", "jornalistico", "narrativo"]);

export const VOICESCRIPT_LANGUAGES = { pt: "Português", en: "Inglês", es: "Espanhol", fr: "Francês", de: "Alemão", it: "Italiano" } as const;
export type VoiceScriptLanguage = keyof typeof VOICESCRIPT_LANGUAGES;
export const VoiceScriptLanguage = z.enum(["pt", "en", "es", "fr", "de", "it"]);

/** Ritmo de referência da narração para estimar a duração (palavras por minuto). */
export const NARRATION_WPM = 150;
export const VOICESCRIPT_LIMITS = { maxChars: 40_000, adaptMaxUnits: 400, pauseMinMs: 150, pauseMaxMs: 3_000 } as const;

export const ScriptSentence = z.object({
  text: z.string(),
  /** Pausa depois da frase (vira `pauseAfterMs` da frase no Sentence Sync). */
  pauseAfterMs: z.number().int().min(0).max(8_000).nullable().default(null),
  /** Palavras a destacar (indicação para quem revisa; não é enviada como marcação). */
  emphasis: z.array(z.string()).default([]),
  /** Entonação sugerida (indicação; aplicada pelo estilo da voz, não como marcação). */
  intonation: z.string().nullable().default(null),
});
export type ScriptSentence = z.infer<typeof ScriptSentence>;
export const PronunciationEntry = z.object({ term: z.string(), spoken: z.string(), note: z.string().default("") });
export type PronunciationEntry = z.infer<typeof PronunciationEntry>;
export const ScriptDoc = z.object({
  paragraphs: z.array(z.object({ sentences: z.array(ScriptSentence) })),
  pronunciation: z.array(PronunciationEntry).default([]),
});
export type ScriptDoc = z.infer<typeof ScriptDoc>;

export const VoiceScriptSettings = z.object({
  intensity: z.number().int().min(1).max(5).default(3),
  expressiveness: z.number().int().min(1).max(5).default(3),
  audience: z.string().trim().max(300).default(""),
  /** Duração desejada da narração, em segundos. */
  targetDurationSec: z.number().int().min(5).max(7_200).nullable().default(null),
  instructions: z.string().trim().max(2_000).default(""),
  /** Pontos levantados na revisão da narração (Voiceover Architect), considerados na próxima adaptação. */
  reviewNotes: z.array(z.string().max(400)).max(30).default([]),
});
export type VoiceScriptSettings = z.infer<typeof VoiceScriptSettings>;

export const VOICESCRIPT_SOURCES = ["manual", "document", "script_agent", "shorts", "workspace", "sigma", "idea", "voiceover"] as const;
export const CreateVoiceScriptInput = z.object({
  name: z.string().trim().min(1).max(160),
  text: z.string().trim().min(1).max(VOICESCRIPT_LIMITS.maxChars),
  language: VoiceScriptLanguage.default("pt"),
  style: VoiceScriptStyle.default("documental"),
  settings: VoiceScriptSettings.partial().optional(),
  projectId: z.uuid().nullable().default(null),
  channelId: z.uuid().nullable().default(null),
  ideaId: z.uuid().nullable().default(null),
  source: z.enum(VOICESCRIPT_SOURCES).default("manual"),
  sourceRef: z.string().max(200).nullable().default(null),
});
export type CreateVoiceScriptInput = z.infer<typeof CreateVoiceScriptInput>;
export const UpdateVoiceScriptInput = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  language: VoiceScriptLanguage.optional(),
  style: VoiceScriptStyle.optional(),
  settings: VoiceScriptSettings.partial().optional(),
  projectId: z.uuid().nullable().optional(),
  channelId: z.uuid().nullable().optional(),
  ideaId: z.uuid().nullable().optional(),
  archived: z.boolean().optional(),
});
export const VoiceScriptAdaptInput = z.object({
  /** Roteiro inteiro ou só os parágrafos escolhidos (índices a partir de 0). */
  scope: z.discriminatedUnion("kind", [z.object({ kind: z.literal("full") }), z.object({ kind: z.literal("paragraphs"), indexes: z.array(z.number().int().min(0)).min(1).max(200) })]).default({ kind: "full" }),
  style: VoiceScriptStyle.optional(),
  instructions: z.string().trim().max(2_000).default(""),
});
export type VoiceScriptAdaptInput = z.infer<typeof VoiceScriptAdaptInput>;
export const SaveVersionInput = z.object({ text: z.string().trim().min(1).max(VOICESCRIPT_LIMITS.maxChars), label: z.string().trim().max(120).default("") });
export const SentencePatchInput = z.object({
  paragraph: z.number().int().min(0),
  sentence: z.number().int().min(0),
  pauseAfterMs: z.number().int().min(0).max(8_000).nullable().optional(),
  emphasis: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  intonation: z.string().trim().max(120).nullable().optional(),
});

export const EDIT_KINDS = ["ritmo", "fluidez", "transição", "divisão", "clareza", "repetição", "naturalidade", "ênfase", "suspense", "pronúncia", "pausa"] as const;
export const ANALYSIS_ASPECTS = ["ritmo", "fluidez", "transição", "comprimento", "clareza", "repetição", "pausa", "ênfase", "suspense", "naturalidade", "pronúncia"] as const;

/** Saída estruturada do agente (unidades = frases numeradas s1, s2…). */
export const VoiceScriptAgentOutput = z.object({
  analysis: z.array(z.object({ unit: z.string().describe("Frase analisada, ex.: s3"), aspect: z.enum(ANALYSIS_ASPECTS), note: z.string() })).max(80)
    .describe("Problemas e oportunidades encontrados no roteiro, por frase"),
  edits: z.array(z.object({
    from: z.string().describe("Primeira frase substituída, ex.: s3"),
    to: z.string().describe("Última frase substituída (a mesma de 'from' para uma frase só); sempre do mesmo parágrafo"),
    text: z.string().describe("Novo texto para o intervalo (uma ou mais frases, sem marcações); vazio só para remover repetição desnecessária"),
    kind: z.enum(EDIT_KINDS),
    reason: z.string(),
  })).max(120).describe("Alterações propostas; frases não citadas ficam como estão"),
  pauses: z.array(z.object({ after: z.string().describe("Frase depois da qual pausar, ex.: s4"), ms: z.number().int(), reason: z.string() })).max(80),
  emphasis: z.array(z.object({ unit: z.string(), words: z.string().describe("Palavra ou expressão exata da frase a destacar"), reason: z.string() })).max(80),
  intonation: z.array(z.object({ unit: z.string(), tone: z.string().describe("Ex.: curiosidade, suspense, firmeza, alívio"), reason: z.string() })).max(80),
  pronunciation: z.array(z.object({ term: z.string(), spoken: z.string().describe("Como deve ser falado"), reason: z.string() })).max(60),
  notes: z.string().describe("Observações para o usuário (pode ser vazio)"),
});
export type VoiceScriptAgentOutput = z.infer<typeof VoiceScriptAgentOutput>;

export const Decision = z.enum(["pending", "accepted", "rejected"]);
export type Decision = z.infer<typeof Decision>;
export const ProposalEdit = z.object({ id: z.string(), from: z.number(), to: z.number(), paragraph: z.number(), original: z.string(), text: z.string(), kind: z.string(), reason: z.string(), decision: Decision });
export type ProposalEdit = z.infer<typeof ProposalEdit>;
export const ProposalAnnotations = z.object({
  pauses: z.array(z.object({ id: z.string(), after: z.number(), ms: z.number(), reason: z.string(), decision: Decision })),
  emphasis: z.array(z.object({ id: z.string(), unit: z.number(), words: z.string(), reason: z.string(), decision: Decision })),
  intonation: z.array(z.object({ id: z.string(), unit: z.number(), tone: z.string(), reason: z.string(), decision: Decision })),
  pronunciation: z.array(z.object({ id: z.string(), term: z.string(), spoken: z.string(), reason: z.string(), decision: Decision })),
});
export type ProposalAnnotations = z.infer<typeof ProposalAnnotations>;
export const DecideInput = z.object({ decisions: z.record(z.string().max(40), Decision).refine((r) => Object.keys(r).length <= 600, "Decisões demais.") });

export const LocalIssue = z.object({ unit: z.number(), aspect: z.enum(ANALYSIS_ASPECTS), note: z.string(), source: z.enum(["verificação", "agente"]) });
export type LocalIssue = z.infer<typeof LocalIssue>;

export const ProposalDTO = z.object({
  id: z.string(), baseVersion: z.number(), scope: VoiceScriptAdaptInput.shape.scope, style: z.string(), status: z.enum(["proposed", "applied", "discarded"]),
  resultVersion: z.number().nullable(), edits: z.array(ProposalEdit), annotations: ProposalAnnotations, analysis: z.array(LocalIssue), warnings: z.array(z.string()), notes: z.string(),
  /** Frases da versão-base (unidades s1…sN), para comparação. */
  units: z.array(z.object({ n: z.number(), paragraph: z.number(), text: z.string() })),
  context: z.array(z.object({ label: z.string(), value: z.string() })),
  createdAt: z.string(),
});
export type ProposalDTO = z.infer<typeof ProposalDTO>;

export const ScriptVersionDTO = z.object({ number: z.number(), kind: z.string(), label: z.string(), style: z.string().nullable(), text: z.string(), doc: ScriptDoc, words: z.number(), estimatedSec: z.number(), createdAt: z.string(), createdBy: z.string().nullable() });
export type ScriptVersionDTO = z.infer<typeof ScriptVersionDTO>;

export const ContextItem = z.object({ key: z.string(), label: z.string(), value: z.string(), source: z.string() });
export type ContextItem = z.infer<typeof ContextItem>;

export const VoiceScriptDTO = z.object({
  id: z.string(), name: z.string(), language: VoiceScriptLanguage, style: VoiceScriptStyle, settings: VoiceScriptSettings,
  source: z.enum(VOICESCRIPT_SOURCES), sourceRef: z.string().nullable(), originalText: z.string(), currentVersion: z.number(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), channel: z.object({ id: z.string(), name: z.string() }).nullable(),
  idea: z.object({ id: z.string(), title: z.string() }).nullable(), voiceProject: z.object({ id: z.string(), name: z.string() }).nullable(),
  current: ScriptVersionDTO, versions: z.array(ScriptVersionDTO.omit({ doc: true, text: true })),
  proposal: ProposalDTO.nullable(), issues: z.array(LocalIssue), context: z.array(ContextItem),
  archived: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
});
export type VoiceScriptDTO = z.infer<typeof VoiceScriptDTO>;
export const VoiceScriptSummaryDTO = z.object({
  id: z.string(), name: z.string(), language: z.string(), style: z.string(), currentVersion: z.number(), words: z.number(), estimatedSec: z.number(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), voiceProjectId: z.string().nullable(), pendingProposal: z.boolean(), archived: z.boolean(), updatedAt: z.string(),
});
export type VoiceScriptSummaryDTO = z.infer<typeof VoiceScriptSummaryDTO>;

export const SendToVoiceInput = z.object({ target: z.enum(["new", "linked"]).default("linked"), applyPauses: z.boolean().default(true) });
export const SendToVoiceResult = z.object({ voiceProjectId: z.string(), created: z.boolean(), segments: z.number(), pausesApplied: z.number(), pausesSkipped: z.number() });
export type SendToVoiceResult = z.infer<typeof SendToVoiceResult>;

export const VoiceScriptSourceDTO = z.object({ kind: z.enum(["script_agent", "shorts", "workspace", "sigma", "idea"]), ref: z.string(), title: z.string(), detail: z.string(), createdAt: z.string() });
export type VoiceScriptSourceDTO = z.infer<typeof VoiceScriptSourceDTO>;
