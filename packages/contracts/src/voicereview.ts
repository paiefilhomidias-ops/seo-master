import { z } from "zod";
import { VOICESCRIPT_STYLES } from "./voicescript";

/** Voiceover Review (Bloco 15): análise real de narrações e recomendações. */

export const REVIEW_CRITERIA = {
  naturalidade: "Naturalidade da voz",
  fluidez: "Fluidez",
  ritmo: "Ritmo e velocidade",
  pausas: "Pausas",
  entonacao: "Entonação",
  pronuncia: "Clareza da pronúncia",
  articulacao: "Articulação (inteligibilidade)",
  variacao: "Variação vocal",
  consistencia: "Consistência entre frases",
  estilo: "Adequação ao estilo",
  cortes: "Cortes e interrupções",
  tecnica: "Qualidade técnica do áudio",
} as const;
export type ReviewCriterion = keyof typeof REVIEW_CRITERIA;
export const ReviewCriterion = z.enum(Object.keys(REVIEW_CRITERIA) as [ReviewCriterion, ...ReviewCriterion[]]);
export const ReviewSeverity = z.enum(["alta", "média", "baixa"]);
export type ReviewSeverity = z.infer<typeof ReviewSeverity>;

/**
 * Faixas práticas de velocidade (palavras por minuto em português) usadas só como referência de estilo —
 * não são normas. A interface sempre mostra a faixa e o valor medido.
 */
export const STYLE_WPM: Record<keyof typeof VOICESCRIPT_STYLES, [number, number]> = {
  cinematografico: [120, 150], documental: [130, 160], conversacional: [150, 180], dramatico: [110, 145],
  educativo: [130, 160], epico: [115, 150], jornalistico: [155, 185], narrativo: [135, 165],
};
export const ReviewStyle = z.enum(["nao_definido", ...(Object.keys(VOICESCRIPT_STYLES) as [keyof typeof VOICESCRIPT_STYLES])]);
export type ReviewStyle = z.infer<typeof ReviewStyle>;
export const REVIEW_LANGUAGES = { pt: "Português", en: "Inglês", es: "Espanhol", fr: "Francês", de: "Alemão", it: "Italiano" } as const;
export const ReviewLanguage = z.enum(["pt", "en", "es", "fr", "de", "it"]);
export type ReviewLanguage = z.infer<typeof ReviewLanguage>;
export const REVIEW_LIMITS = { maxSeconds: 30 * 60, maxBytes: 200 * 1024 * 1024, maxScriptChars: 60_000 } as const;
export const REVIEW_AUDIO_MIME = /^(audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave|mp4|x-m4a|m4a|aac|ogg|opus|webm|flac|x-flac))$/;

export const IssueStatus = z.enum(["open", "resolved", "ignored"]);
export const ReviewIssue = z.object({
  id: z.string(),
  category: ReviewCriterion,
  severity: ReviewSeverity,
  /** Posição no áudio (s). Problemas do arquivo inteiro: start 0 e end = duração, global = true. */
  start: z.number(), end: z.number(), global: z.boolean(),
  title: z.string(),
  explanation: z.string(),
  suggestion: z.string(),
  /** Valores medidos que sustentam o apontamento. */
  evidence: z.record(z.string(), z.union([z.string(), z.number()])),
  /** Frase associada (índice em sentences) e, no Sentence Sync, a frase da narração. */
  sentence: z.number().nullable(), segmentId: z.string().nullable(),
  /** O texto pode ajudar (encaminhar ao VoiceScript). */
  textRelated: z.boolean(),
  /** Sugestão e versão alternativa do agente (quando houver Agent Core). */
  aiSuggestion: z.string().nullable(), alternativeText: z.string().nullable(),
  status: IssueStatus,
});
export type ReviewIssue = z.infer<typeof ReviewIssue>;

export const CriterionStatus = z.object({ key: ReviewCriterion, label: z.string(), state: z.enum(["ok", "atencao", "problema", "nao_avaliado"]), basis: z.string() });
export type CriterionStatus = z.infer<typeof CriterionStatus>;

export const ReviewSentence = z.object({
  index: z.number(), text: z.string(), start: z.number().nullable(), end: z.number().nullable(),
  heard: z.string(), missing: z.array(z.string()), extra: z.array(z.string()), substituted: z.array(z.object({ expected: z.string(), heard: z.string() })),
  wer: z.number(), words: z.number(), wpm: z.number().nullable(), levelDb: z.number().nullable(), f0Hz: z.number().nullable(),
  pitchSpreadSemis: z.number().nullable(), finalPitchSemis: z.number().nullable(),
  segmentId: z.string().nullable(), segmentNumber: z.number().nullable(),
});
export type ReviewSentence = z.infer<typeof ReviewSentence>;

export const ReviewMetrics = z.object({
  durationSec: z.number(), codec: z.string(), format: z.string(), sampleRate: z.number(), channels: z.number(), bitRate: z.number().nullable(),
  integratedLufs: z.number().nullable(), truePeakDbtp: z.number().nullable(), lraLu: z.number().nullable(),
  peakDb: z.number().nullable(), clippedSamples: z.number().nullable(), dcOffset: z.number().nullable(),
  noiseFloorDb: z.number().nullable(), speechLevelDb: z.number().nullable(), snrDb: z.number().nullable(),
  speechSec: z.number(), leadingSilenceSec: z.number(), trailingSilenceSec: z.number(), pauses: z.number(), longPauses: z.number(), meanPauseSec: z.number().nullable(),
  words: z.number().nullable(), wpm: z.number().nullable(), articulationWps: z.number().nullable(),
  f0Hz: z.number().nullable(), pitchSpreadSemis: z.number().nullable(),
  /** Palavras do roteiro reconhecidas na transcrição (0–1). */
  scriptMatch: z.number().nullable(),
});
export type ReviewMetrics = z.infer<typeof ReviewMetrics>;

export const ReviewReport = z.object({
  overview: z.string(),
  positives: z.array(z.object({ text: z.string(), basis: z.string() })),
  priorities: z.array(z.object({ text: z.string(), issueIds: z.array(z.string()) })),
  /** true = texto do agente (Agent Core) sobre os fatos medidos; false = resumo automático sem IA. */
  ai: z.boolean(),
  note: z.string(),
});
export type ReviewReport = z.infer<typeof ReviewReport>;

export const ReviewComparison = z.object({
  previousId: z.string(), previousAt: z.string(), previousName: z.string(),
  metrics: z.array(z.object({ label: z.string(), before: z.number().nullable(), after: z.number().nullable(), unit: z.string(), better: z.boolean().nullable() })),
  issues: z.object({ before: z.number(), after: z.number(), highBefore: z.number(), highAfter: z.number() }),
  categories: z.array(z.object({ key: ReviewCriterion, label: z.string(), before: z.number(), after: z.number() })),
});
export type ReviewComparison = z.infer<typeof ReviewComparison>;

export const ReviewAction = z.object({ at: z.string(), type: z.string(), label: z.string(), issueId: z.string().nullable(), ref: z.string().nullable() });
export type ReviewAction = z.infer<typeof ReviewAction>;

export const REVIEW_SOURCE_KINDS = ["upload", "file", "voice_assembly", "voice_full"] as const;
export const ReviewSource = z.object({
  kind: z.enum(REVIEW_SOURCE_KINDS), label: z.string(),
  /** Arquivo original (nunca alterado) e a cópia usada no reprodutor. */
  fileId: z.string(), fileName: z.string(), playFileId: z.string().nullable(),
  voiceProjectId: z.string().nullable(), voiceProjectName: z.string().nullable(),
  /** Frases do Sentence Sync com o tempo exato na montagem analisada. */
  bySentence: z.boolean(),
});
export type ReviewSource = z.infer<typeof ReviewSource>;

export const ReviewStatus = z.enum(["queued", "processing", "done", "failed"]);
export const VoiceoverReviewDTO = z.object({
  id: z.string(), name: z.string(), status: ReviewStatus, stage: z.string(), error: z.string().nullable(),
  source: ReviewSource, project: z.object({ id: z.string(), name: z.string() }).nullable(),
  script: z.object({ text: z.string(), origin: z.string(), voiceScriptId: z.string().nullable() }).nullable(),
  style: ReviewStyle, language: ReviewLanguage, transcribe: z.boolean(), requestedBy: z.enum(["user", "sigma"]),
  metrics: ReviewMetrics.nullable(), criteria: z.array(CriterionStatus), issues: z.array(ReviewIssue), sentences: z.array(ReviewSentence),
  transcript: z.object({ text: z.string(), words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })) }).nullable(),
  envelope: z.array(z.number()), silences: z.array(z.object({ start: z.number(), end: z.number() })),
  report: ReviewReport.nullable(), comparison: ReviewComparison.nullable(),
  notEvaluated: z.array(z.object({ aspect: z.string(), reason: z.string() })),
  actions: z.array(ReviewAction), previousId: z.string().nullable(), reportFileId: z.string().nullable(),
  credits: z.number(), createdAt: z.string(), finishedAt: z.string().nullable(),
});
export type VoiceoverReviewDTO = z.infer<typeof VoiceoverReviewDTO>;
export const VoiceoverReviewSummaryDTO = z.object({
  id: z.string(), name: z.string(), status: ReviewStatus, stage: z.string(), sourceKind: z.enum(REVIEW_SOURCE_KINDS), sourceLabel: z.string(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), voiceProjectId: z.string().nullable(),
  durationSec: z.number().nullable(), issues: z.number(), high: z.number(), requestedBy: z.enum(["user", "sigma"]), createdAt: z.string(),
});
export type VoiceoverReviewSummaryDTO = z.infer<typeof VoiceoverReviewSummaryDTO>;

export const ReviewScriptInput = z.object({ text: z.string().trim().max(REVIEW_LIMITS.maxScriptChars), origin: z.string().trim().max(120).default("texto informado"), voiceScriptId: z.uuid().nullable().default(null) });
const ReviewOptions = {
  name: z.string().trim().min(1, "Dê um nome à revisão.").max(160),
  projectId: z.uuid().nullable().default(null),
  style: ReviewStyle.default("nao_definido"),
  language: ReviewLanguage.default("pt"),
  /** Transcrição pela ElevenLabs Speech-to-Text (cobra por segundo de áudio). */
  transcribe: z.boolean().default(true),
  script: ReviewScriptInput.nullable().default(null),
};
export const CreateReviewInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), fileId: z.uuid(), ...ReviewOptions }),
  z.object({ kind: z.literal("voice"), voiceProjectId: z.uuid(), output: z.enum(["assembly", "full"]), ...ReviewOptions }),
]);
export type CreateReviewInput = z.infer<typeof CreateReviewInput>;
/** Campos do envio de arquivo (multipart): os mesmos, como JSON no campo "options". */
export const UploadReviewOptions = z.object(ReviewOptions);
export const IssueStatusInput = z.object({ status: IssueStatus });

export const ReviewAudioSourceDTO = z.object({
  kind: z.enum(["file", "voice_assembly", "voice_full"]), id: z.string(), label: z.string(), detail: z.string(),
  voiceProjectId: z.string().nullable(), project: z.object({ id: z.string(), name: z.string() }).nullable(), durationSec: z.number().nullable(), createdAt: z.string(),
});
export type ReviewAudioSourceDTO = z.infer<typeof ReviewAudioSourceDTO>;

/** Saída do agente (Agent Core): só interpreta o que foi medido. */
export const VoiceoverReviewAgentOutput = z.object({
  overview: z.string().describe("Avaliação geral em 2–4 frases, baseada apenas nas medições e apontamentos recebidos"),
  positives: z.array(z.object({ text: z.string(), basis: z.string().describe("Medição que sustenta o ponto positivo") })).max(6),
  priorities: z.array(z.object({ text: z.string().describe("Recomendação prioritária prática"), issueIds: z.array(z.string()).describe("Apontamentos (ids, ex.: i3) que ela resolve") })).max(6),
  suggestions: z.array(z.object({
    issueId: z.string(),
    suggestion: z.string().describe("Como melhorar este trecho"),
    alternativeText: z.string().nullable().describe("Versão alternativa da frase para narração (só quando o texto ajuda; sem marcações); null se não se aplica"),
  })).max(60),
});
export type VoiceoverReviewAgentOutput = z.infer<typeof VoiceoverReviewAgentOutput>;
