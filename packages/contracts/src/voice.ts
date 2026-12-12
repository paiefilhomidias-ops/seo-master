import { z } from "zod";

/* =====================================================================
 * ElevenLabs Sentence Sync (Bloco 14): roteiro dividido em frases, áudio
 * por frase com versões, regeneração seletiva, montagem e revisão.
 * ===================================================================== */

export const VoiceParams = z.object({
  stability: z.number().min(0).max(1).default(0.5),
  similarityBoost: z.number().min(0).max(1).default(0.75),
  /** Exagero de estilo — só tem efeito em modelos que aceitam `style`. */
  style: z.number().min(0).max(1).default(0),
  useSpeakerBoost: z.boolean().default(true),
  speed: z.number().min(0.7).max(1.2).default(1),
});
export type VoiceParams = z.infer<typeof VoiceParams>;

/** Estilos de narração = combinações dos parâmetros oficiais de voz (não são vozes diferentes). */
export const NARRATION_STYLES = {
  natural: { label: "Natural", params: { stability: 0.5, similarityBoost: 0.75, style: 0, speed: 1 } },
  calmo: { label: "Calmo", params: { stability: 0.7, similarityBoost: 0.75, style: 0, speed: 0.94 } },
  documental: { label: "Documental", params: { stability: 0.65, similarityBoost: 0.8, style: 0.1, speed: 0.96 } },
  expressivo: { label: "Expressivo", params: { stability: 0.3, similarityBoost: 0.8, style: 0.45, speed: 1 } },
  energetico: { label: "Energético", params: { stability: 0.35, similarityBoost: 0.8, style: 0.3, speed: 1.1 } },
  cinematografico: { label: "Cinematográfico", params: { stability: 0.45, similarityBoost: 0.8, style: 0.35, speed: 0.92 } },
  conversacional: { label: "Conversacional", params: { stability: 0.4, similarityBoost: 0.75, style: 0.15, speed: 1.03 } },
  dramatico: { label: "Dramático", params: { stability: 0.3, similarityBoost: 0.8, style: 0.55, speed: 0.92 } },
  educacional: { label: "Educacional", params: { stability: 0.6, similarityBoost: 0.75, style: 0.05, speed: 0.97 } },
  epico: { label: "Épico", params: { stability: 0.35, similarityBoost: 0.85, style: 0.6, speed: 0.9 } },
  informativo: { label: "Informativo", params: { stability: 0.65, similarityBoost: 0.75, style: 0, speed: 1.02 } },
} as const;
export type NarrationStyle = keyof typeof NARRATION_STYLES | "custom";

export const VoiceConfig = z.object({
  voiceId: z.string().max(100).nullable().default(null),
  voiceName: z.string().max(200).default(""),
  modelId: z.string().max(100).default("eleven_multilingual_v2"),
  /** ISO 639-1; só é imposto nos modelos que aceitam `language_code`. */
  languageCode: z.string().max(10).nullable().default("pt"),
  style: z.enum(["natural", "calmo", "documental", "expressivo", "energetico", "cinematografico", "conversacional", "dramatico", "educacional", "epico", "informativo", "custom"]).default("natural"),
  params: VoiceParams.default(VoiceParams.parse({})),
});
export type VoiceConfig = z.infer<typeof VoiceConfig>;

export const Segmentation = z.object({
  /** sentence = uma frase por segmento; target = junta frases curtas até o tamanho-alvo. */
  mode: z.enum(["sentence", "target"]).default("sentence"),
  targetChars: z.number().int().min(40).max(1_000).default(220),
  stripMarkdown: z.boolean().default(true),
  /** Remove indicações de cena entre colchetes, ex.: [música sobe]. */
  dropBracketed: z.boolean().default(true),
});
export type Segmentation = z.infer<typeof Segmentation>;

export const AUDIO_EXPORT_FORMATS = ["mp3", "wav", "m4a"] as const;
export const Assembly = z.object({
  sentencePauseMs: z.number().int().min(0).max(5_000).default(350),
  paragraphPauseMs: z.number().int().min(0).max(8_000).default(800),
  /** Apara silêncios das pontas de cada frase (medidos), mantendo uma margem. */
  trimSilence: z.boolean().default(true),
  format: z.enum(AUDIO_EXPORT_FORMATS).default("mp3"),
});
export type Assembly = z.infer<typeof Assembly>;

export const VOICE_SOURCES = ["manual", "script_agent", "shorts", "document", "workspace", "voicescript"] as const;
export const VoiceProjectInput = z.object({
  name: z.string().trim().min(1).max(120),
  script: z.string().max(100_000).default(""),
  source: z.enum(VOICE_SOURCES).default("manual"),
  sourceRef: z.string().max(200).nullable().default(null),
  projectId: z.uuid().nullable().default(null),
  channelId: z.uuid().nullable().default(null),
  settings: VoiceConfig.optional(),
  segmentation: Segmentation.optional(),
});
export const UpdateVoiceProjectInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  settings: VoiceConfig.optional(),
  segmentation: Segmentation.optional(),
  assembly: Assembly.optional(),
  projectId: z.uuid().nullable().optional(),
  channelId: z.uuid().nullable().optional(),
  archived: z.boolean().optional(),
});
export const SplitScriptInput = z.object({ script: z.string().trim().min(1).max(100_000), segmentation: Segmentation.optional(), source: z.enum(VOICE_SOURCES).optional(), sourceRef: z.string().max(200).nullable().optional() });
export const SegmentPatchInput = z.object({
  text: z.string().trim().min(1).max(5_000).optional(),
  pauseAfterMs: z.number().int().min(0).max(8_000).nullable().optional(),
  override: VoiceConfig.nullable().optional(),
});
export const GenerateSegmentsInput = z.object({
  /** Sem ids: gera só o que falta ou está desatualizado. */
  segmentIds: z.array(z.uuid()).max(500).optional(),
  /** Nova versão mesmo que o áudio atual esteja em dia (Regenerar Frase). */
  force: z.boolean().default(false),
});
export const AssembleInput = z.object({ allowOutdated: z.boolean().default(false) });

export const SEGMENT_STATUS = ["missing", "queued", "generating", "ready", "outdated", "review", "error"] as const;
export type SegmentStatus = (typeof SEGMENT_STATUS)[number];

export const AudioMetrics = z.object({
  durationMs: z.number(),
  meanDb: z.number().nullable(),
  peakDb: z.number().nullable(),
  leadingSilenceMs: z.number(),
  trailingSilenceMs: z.number(),
  /** Pausas internas ≥ 400 ms (início/fim em s). */
  pauses: z.array(z.object({ start: z.number(), end: z.number() })),
  /** Caracteres falados por segundo (texto / duração sem as pontas de silêncio). */
  charsPerSec: z.number(),
});
export type AudioMetrics = z.infer<typeof AudioMetrics>;
export const TakeTranscript = z.object({ text: z.string(), wer: z.number(), missing: z.array(z.string()), extra: z.array(z.string()), checkedAt: z.string() });
export type TakeTranscript = z.infer<typeof TakeTranscript>;

export const TakeDTO = z.object({
  id: z.string(), version: z.number(), text: z.string(), config: VoiceConfig, fileId: z.string(), durationMs: z.number(),
  status: z.enum(["candidate", "approved", "discarded"]), current: z.boolean(), characters: z.number(), credits: z.number(),
  metrics: AudioMetrics.nullable(), transcript: TakeTranscript.nullable(),
  /** Palavras com tempos (a partir do alinhamento por caractere devolvido pela ElevenLabs). */
  words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
  createdAt: z.string(),
});
export type TakeDTO = z.infer<typeof TakeDTO>;

export const SegmentDTO = z.object({
  id: z.string(), number: z.number(), text: z.string(), originalText: z.string(), edited: z.boolean(),
  pauseAfterMs: z.number().nullable(), effectivePauseMs: z.number(), paragraphEnd: z.boolean(),
  override: VoiceConfig.nullable(), voiceName: z.string(), status: z.enum(SEGMENT_STATUS),
  current: TakeDTO.nullable(), candidate: TakeDTO.nullable(), takes: z.number(), lastError: z.string().nullable(),
});
export type SegmentDTO = z.infer<typeof SegmentDTO>;

export const VoiceProjectDTO = z.object({
  id: z.string(), name: z.string(), script: z.string(), source: z.enum(VOICE_SOURCES), sourceRef: z.string().nullable(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), channel: z.object({ id: z.string(), name: z.string() }).nullable(),
  settings: VoiceConfig, segmentation: Segmentation, assembly: Assembly, revision: z.number(),
  segments: z.array(SegmentDTO),
  totals: z.object({ segments: z.number(), ready: z.number(), missing: z.number(), outdated: z.number(), review: z.number(), durationMs: z.number(), pendingChars: z.number(), estimatedCredits: z.number() }),
  /** Voiceover Architect: narração inteira (uma geração) com versões. */
  full: z.object({ status: z.enum(["missing", "queued", "generating", "ready", "outdated", "review", "error"]), text: z.string(), chars: z.number(), estimatedCredits: z.number(), current: z.lazy(() => TakeDTO).nullable(), candidate: z.lazy(() => TakeDTO).nullable(), takes: z.number(), lastError: z.string().nullable() }),
  budget: z.object({ limit: z.number().nullable(), spent: z.number() }),
  exportApproval: z.lazy(() => ExportApproval).nullable(),
  outputs: z.array(z.lazy(() => NarrationOutput)),
  updatedAt: z.string(),
});
export type VoiceProjectDTO = z.infer<typeof VoiceProjectDTO>;

export const VoiceJobDTO = z.object({
  id: z.string(), kind: z.enum(["generate", "assemble", "transcribe", "full"]), status: z.enum(["queued", "running", "done", "failed", "cancelled"]),
  error: z.string().nullable(), segmentId: z.string().nullable(), label: z.string(), result: z.unknown(), createdAt: z.string(), finishedAt: z.string().nullable(),
});
export type VoiceJobDTO = z.infer<typeof VoiceJobDTO>;

export const AssemblyResult = z.object({
  fileId: z.string(), srtFileId: z.string(), format: z.enum(AUDIO_EXPORT_FORMATS), durationMs: z.number(), revision: z.number(),
  timings: z.array(z.object({ segmentId: z.string(), number: z.number(), start: z.number(), end: z.number() })),
  outdated: z.array(z.number()),
});
export type AssemblyResult = z.infer<typeof AssemblyResult>;

export const VoiceStatusDTO = z.object({
  available: z.boolean(), provider: z.string(), note: z.string(),
  quota: z.object({ tier: z.string(), used: z.number(), limit: z.number(), resetsAt: z.string().nullable() }).nullable(),
});
export type VoiceStatusDTO = z.infer<typeof VoiceStatusDTO>;

/** Revisão da narração: só medições realmente feitas; o resto aparece como “não avaliado”. */
export const VoiceReviewDTO = z.object({
  generatedAt: z.string(),
  overall: z.object({ durationMs: z.number(), wordsPerMinute: z.number().nullable(), medianCharsPerSec: z.number().nullable(), loudnessSpreadDb: z.number().nullable(), checkedPronunciation: z.number(), segments: z.number() }),
  items: z.array(z.object({
    segmentId: z.string(), number: z.number(), severity: z.enum(["alta", "média", "baixa"]),
    aspect: z.enum(["ritmo", "pausas", "volume", "pronúncia", "continuidade", "atualização"]), message: z.string(),
  })),
  notEvaluated: z.array(z.object({ aspect: z.string(), reason: z.string() })),
});
export type VoiceReviewDTO = z.infer<typeof VoiceReviewDTO>;

export const ScriptSourceDTO = z.object({ kind: z.enum(["script_agent", "shorts", "workspace"]), ref: z.string(), title: z.string(), detail: z.string(), createdAt: z.string() });
export type ScriptSourceDTO = z.infer<typeof ScriptSourceDTO>;

/* =====================================================================
 * Voiceover Architect (Bloco 13): adaptação para a fala, narração inteira
 * com versões, predefinições de voz, comparação, limites de créditos e
 * revisão obrigatória antes da exportação.
 * ===================================================================== */

/** Limites por operação (controle de custo). */
export const VOICE_LIMITS = { fullMaxChars: 5_000, sampleMaxChars: 200, compareMaxVoices: 3, confirmAboveCredits: 50, adaptMaxChars: 20_000 } as const;

export const ADAPT_STYLES = {
  cinematografico: { label: "Cinematográfico", guide: "frases com imagem e respiro, pausas dramáticas antes das revelações, ritmo controlado" },
  documental: { label: "Documental", guide: "tom sóbrio e confiável, frases completas, transições claras entre ideias" },
  conversacional: { label: "Conversacional", guide: "como quem conversa com uma pessoa, frases curtas, contrações naturais da fala" },
  dramatico: { label: "Dramático", guide: "tensão crescente, pausas marcadas, ênfase nas palavras de impacto" },
  educacional: { label: "Educacional", guide: "didático, um conceito por frase, sinalização de etapas e exemplos" },
  epico: { label: "Épico", guide: "grandioso, frases de construção ampla, crescendo nas conclusões" },
  informativo: { label: "Informativo", guide: "direto e objetivo, prioridade à clareza dos dados e nomes" },
} as const;
export type AdaptStyle = keyof typeof ADAPT_STYLES | "custom";
export const AdaptInput = z.object({
  style: z.enum(["cinematografico", "documental", "conversacional", "dramatico", "educacional", "epico", "informativo", "custom"]),
  instructions: z.string().trim().max(2_000).default(""),
});
export const ADAPT_CHANGE_KINDS = ["pausa", "pontuação", "ritmo", "ênfase", "transição", "clareza", "pronúncia", "continuidade"] as const;
/** Saída estruturada do agente de adaptação. */
export const AdaptationOutput = z.object({
  adapted: z.string().describe("Roteiro adaptado para a fala, sem marcações (sem SSML, Markdown ou colchetes), com parágrafos separados por linha em branco"),
  changes: z.array(z.object({ original: z.string(), adapted: z.string(), kind: z.enum(ADAPT_CHANGE_KINDS), reason: z.string() })).max(80).describe("Cada alteração feita, com o trecho original e o novo"),
  notes: z.string().describe("Observações para o narrador ou para o usuário (pode ser vazio)"),
});
export const AdaptationDTO = z.object({
  id: z.string(), style: z.string(), instructions: z.string(), sourceText: z.string(), adaptedText: z.string(),
  changes: AdaptationOutput.shape.changes, notes: z.string(), warnings: z.array(z.string()), status: z.enum(["proposed", "accepted", "rejected"]), createdAt: z.string(),
});
export type AdaptationDTO = z.infer<typeof AdaptationDTO>;
export const AcceptAdaptationInput = z.object({ text: z.string().trim().min(1).max(100_000).optional() });

export const PresetInput = z.object({ name: z.string().trim().min(1).max(80), notes: z.string().trim().max(500).default(""), config: VoiceConfig });
export const PresetDTO = z.object({ id: z.string(), name: z.string(), notes: z.string(), config: VoiceConfig, updatedAt: z.string() });
export type PresetDTO = z.infer<typeof PresetDTO>;

export const CompareVoicesInput = z.object({
  voiceIds: z.array(z.string().min(1).max(100)).min(1).max(VOICE_LIMITS.compareMaxVoices),
  text: z.string().trim().min(3).max(VOICE_LIMITS.sampleMaxChars),
  modelId: z.string().max(100).optional(),
  params: VoiceParams.optional(),
});
export const CompareResultDTO = z.array(z.object({ voiceId: z.string(), voiceName: z.string(), fileId: z.string(), durationMs: z.number(), credits: z.number() }));
export type CompareResultDTO = z.infer<typeof CompareResultDTO>;

export const FULL_STATUS = ["missing", "queued", "generating", "ready", "outdated", "review", "error"] as const;
export const ExportApproval = z.object({
  kind: z.enum(["full", "assembly"]), fileId: z.string(), srtFileId: z.string().nullable(), durationMs: z.number(),
  at: z.string(), by: z.string(), note: z.string(), highIssues: z.number(), acknowledged: z.boolean(),
});
export type ExportApproval = z.infer<typeof ExportApproval>;
export const ApproveExportInput = z.object({ kind: z.enum(["full", "assembly"]), note: z.string().trim().max(1_000).default(""), acknowledgeIssues: z.boolean().default(false) });
export const BudgetInput = z.object({ budgetCredits: z.number().int().min(1).max(1_000_000).nullable() });

export const NarrationOutput = z.object({ kind: z.enum(["full", "assembly"]), fileId: z.string(), srtFileId: z.string().nullable(), durationMs: z.number(), label: z.string(), createdAt: z.string() });
export type NarrationOutput = z.infer<typeof NarrationOutput>;

export const LibraryAudioDTO = z.object({
  kind: z.enum(["full", "assembly", "segment"]), id: z.string(), narrationId: z.string(), narrationName: z.string(), label: z.string(), text: z.string(),
  fileId: z.string(), durationMs: z.number(), voiceName: z.string(), status: z.string(), deletable: z.boolean(), createdAt: z.string(),
});
export type LibraryAudioDTO = z.infer<typeof LibraryAudioDTO>;
