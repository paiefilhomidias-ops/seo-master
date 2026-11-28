import { z } from "zod";
import { UsageSummary } from "./canvas";

/*
 * Shorts Architect (Bloco 10). Tudo que é exibido como "analisado" ou
 * "renderizado" vem de processamento real (ffprobe/ffmpeg, IA com as fontes
 * efetivamente enviadas). Recursos sem provedor integrado são marcados como
 * indisponíveis — nunca simulados.
 */

export const SHORTS_LIMITS = {
  /** YouTube aceita Shorts de até 3 minutos. */
  maxShortSeconds: 180,
  idealMaxSeconds: 60,
  minClipSeconds: 1,
  maxSourceSeconds: 3 * 60 * 60,
  maxVideoMB: 1024,
  maxAudioMB: 100,
  maxImageMB: 20,
  maxTranscriptKB: 2_048,
  analysisFrames: 16,
} as const;

/* ---------------- Perfil do canal / briefing ---------------- */

export const ShortBrief = z.object({
  niche: z.string().trim().max(200).default(""),
  audience: z.string().trim().max(300).default(""),
  goal: z.string().trim().max(300).default(""),
  tone: z.string().trim().max(200).default(""),
  language: z.string().trim().max(20).default("pt-BR"),
  targetSeconds: z.number().int().min(10).max(SHORTS_LIMITS.maxShortSeconds).default(45),
});
export type ShortBrief = z.infer<typeof ShortBrief>;

/* ---------------- Documento do Short ---------------- */

export const ScriptBeat = z.object({
  id: z.string().max(40),
  narration: z.string().max(2_000),
  visual: z.string().max(1_000),
  onScreenText: z.string().max(300).default(""),
  seconds: z.number().min(0.5).max(60),
});
export type ScriptBeat = z.infer<typeof ScriptBeat>;

export const ShortScript = z.object({
  title: z.string().max(200).default(""),
  angle: z.string().max(500).default(""),
  hooks: z.array(z.string().max(300)).max(6).default([]),
  selectedHook: z.number().int().min(0).default(0),
  beats: z.array(ScriptBeat).max(40).default([]),
  cta: z.string().max(300).default(""),
  notes: z.string().max(2_000).default(""),
});
export type ShortScript = z.infer<typeof ShortScript>;

export const TimelineClip = z.object({
  id: z.string().max(40),
  kind: z.enum(["video", "image"]),
  mediaId: z.uuid(),
  /** Vídeo: trecho do original (segundos). */
  in: z.number().min(0).default(0),
  out: z.number().min(0).default(0),
  /** Imagem: duração na tela. */
  duration: z.number().min(0.5).max(60).default(3),
  /** Enquadramento vertical: posição horizontal do recorte 9:16 (0 = esquerda, 0,5 = centro, 1 = direita). */
  cropX: z.number().min(0).max(1).default(0.5),
  /** Zoom lento (imagens). */
  zoom: z.boolean().default(false),
  transition: z.enum(["cut", "fade"]).default("cut"),
  label: z.string().max(120).default(""),
});
export type TimelineClip = z.infer<typeof TimelineClip>;

export const AudioTrack = z.object({
  id: z.string().max(40),
  mediaId: z.uuid(),
  role: z.enum(["narration", "music"]),
  /** Início no Short (segundos). */
  start: z.number().min(0).default(0),
  volume: z.number().min(0).max(2).default(1),
});
export type AudioTrack = z.infer<typeof AudioTrack>;

export const Timeline = z.object({
  clips: z.array(TimelineClip).max(60).default([]),
  audio: z.array(AudioTrack).max(8).default([]),
  sourceAudio: z.object({ enabled: z.boolean(), volume: z.number().min(0).max(2) }).default({ enabled: true, volume: 1 }),
});
export type Timeline = z.infer<typeof Timeline>;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const CaptionStyle = z.object({
  font: z.enum(["Inter", "Inter Display", "DejaVu Sans", "Liberation Sans"]).default("Inter"),
  bold: z.boolean().default(true),
  /** Tamanho em pixels para largura 1080. */
  size: z.number().int().min(24).max(160).default(72),
  color: hex.default("#FFFFFF"),
  outlineColor: hex.default("#101010"),
  outline: z.number().min(0).max(12).default(5),
  box: z.boolean().default(false),
  boxColor: hex.default("#101010"),
  position: z.enum(["top", "middle", "bottom"]).default("bottom"),
  /** Distância da borda (pixels em 1920 de altura). */
  marginV: z.number().int().min(0).max(800).default(320),
  uppercase: z.boolean().default(false),
});
export type CaptionStyle = z.infer<typeof CaptionStyle>;

export const CaptionSegment = z.object({ id: z.string().max(40), start: z.number().min(0), end: z.number().min(0), text: z.string().max(500) });
export type CaptionSegment = z.infer<typeof CaptionSegment>;

export const Captions = z.object({
  segments: z.array(CaptionSegment).max(800).default([]),
  style: CaptionStyle.default(CaptionStyle.parse({})),
  styleId: z.uuid().nullable().default(null),
  /** De onde vieram os tempos: estimativa pelo roteiro, transcrição enviada, ou manual. */
  source: z.enum(["script_estimate", "transcript", "manual"]).nullable().default(null),
});
export type Captions = z.infer<typeof Captions>;

export const ShortSeo = z.object({
  titles: z.array(z.string().max(100)).max(10).default([]),
  selectedTitle: z.number().int().min(0).default(0),
  description: z.string().max(5_000).default(""),
  hashtags: z.array(z.string().max(60)).max(15).default([]),
  keywords: z.array(z.string().max(80)).max(30).default([]),
  ctas: z.array(z.string().max(200)).max(6).default([]),
  publishing: z.array(z.string().max(400)).max(10).default([]),
  /** Verificações do código (ex.: termo sem respaldo no conteúdo). */
  warnings: z.array(z.string()).default([]),
});
export type ShortSeo = z.infer<typeof ShortSeo>;

export const ExportSettings = z.object({
  resolution: z.enum(["1080x1920", "720x1280"]).default("1080x1920"),
  fps: z.union([z.literal(30), z.literal(60)]).default(30),
  burnCaptions: z.boolean().default(true),
  quality: z.enum(["standard", "high"]).default("standard"),
});
export type ExportSettings = z.infer<typeof ExportSettings>;

export const ShortDoc = z.object({
  script: ShortScript.default(ShortScript.parse({})),
  timeline: Timeline.default(Timeline.parse({})),
  captions: Captions.default(Captions.parse({})),
  seo: ShortSeo.default(ShortSeo.parse({})),
  export: ExportSettings.default(ExportSettings.parse({})),
});
export type ShortDoc = z.infer<typeof ShortDoc>;
export const emptyShortDoc = (): ShortDoc => ShortDoc.parse({});

/* ---------------- Saídas da IA ---------------- */

export const ResearchOutput = z.object({
  summary: z.string().describe("Panorama do nicho para Shorts em 2–3 frases"),
  opportunities: z.array(z.object({ title: z.string(), why: z.string(), evidence: z.string().describe("O que nas fontes consultadas sustenta isso; 'inferência' se não houver fonte") })).describe("3 a 6 oportunidades"),
  ideas: z
    .array(
      z.object({
        title: z.string(),
        angle: z.string().describe("Abordagem narrativa"),
        hooks: z.array(z.string()).describe("2 ou 3 ganchos para o primeiro segundo"),
        format: z.string().describe("Formato (ex.: lista rápida, mito vs. verdade, antes/depois)"),
        whyItWorks: z.string(),
        seconds: z.number().describe("Duração sugerida em segundos"),
      }),
    )
    .describe("4 a 8 ideias originais"),
  cautions: z.array(z.string()).describe("Limitações da pesquisa e pontos de atenção (ex.: sem acesso a métricas privadas)"),
});
export type ResearchOutput = z.infer<typeof ResearchOutput>;

export const ScriptOutput = z.object({
  title: z.string(),
  angle: z.string(),
  hooks: z.array(z.string()).describe("3 variações de gancho para o primeiro segundo"),
  beats: z
    .array(z.object({ narration: z.string().describe("Fala exata"), visual: z.string().describe("Cena/imagem/elemento visual sugerido"), onScreenText: z.string().describe("Texto curto na tela ou ''"), seconds: z.number() }))
    .describe("Sequência de blocos; a soma dos segundos ≈ duração-alvo"),
  cta: z.string(),
  notes: z.string().describe("Observações de produção (música, ritmo, enquadramento)"),
});
export type ScriptOutput = z.infer<typeof ScriptOutput>;

export const SeoOutput = z.object({
  titles: z.array(z.string()).describe("5 títulos até 100 caracteres, fiéis ao conteúdo"),
  description: z.string(),
  hashtags: z.array(z.string()).describe("3 a 5 hashtags relevantes, incluindo #Shorts"),
  keywords: z.array(z.string()).describe("Palavras-chave presentes ou diretamente relacionadas ao conteúdo"),
  ctas: z.array(z.string()).describe("2 ou 3 chamadas para ação"),
  publishing: z.array(z.string()).describe("Recomendações de publicação (horário, capa, fixar comentário…) sem inventar métricas"),
});
export type SeoOutput = z.infer<typeof SeoOutput>;

export const CutsOutput = z.object({
  clips: z
    .array(
      z.object({
        start: z.number().describe("Início em segundos no vídeo original"),
        end: z.number().describe("Fim em segundos no vídeo original"),
        title: z.string(),
        hook: z.string().describe("Gancho de abertura sugerido"),
        reason: z.string().describe("Por que o trecho funciona, citando o que foi visto/lido"),
        score: z.number().describe("1 a 10"),
      }),
    )
    .describe("Até 6 trechos"),
  notes: z.string(),
});
export type CutsOutput = z.infer<typeof CutsOutput>;

/* ---------------- DTOs ---------------- */

export const MediaProbe = z.object({
  duration: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  fps: z.number().nullable(),
  hasVideo: z.boolean(),
  hasAudio: z.boolean(),
  hasSubtitles: z.boolean(),
  videoCodec: z.string().nullable(),
  audioCodec: z.string().nullable(),
});
export type MediaProbe = z.infer<typeof MediaProbe>;

export const CutAnalysis = z.object({
  analyzedAt: z.string(),
  /** Fontes REALMENTE processadas (o que não está aqui não foi analisado). */
  inputs: z.object({ transcriptSegments: z.number(), frames: z.number(), audioAnalyzed: z.literal(false) }),
  clips: z.array(CutsOutput.shape.clips.element.extend({ id: z.string() })),
  notes: z.string(),
});
export type CutAnalysis = z.infer<typeof CutAnalysis>;

export const ShortMediaDTO = z.object({
  id: z.string(),
  fileId: z.string(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
  kind: z.enum(["video", "audio", "image"]),
  role: z.enum(["source", "narration", "music", "asset", "render"]),
  status: z.enum(["processing", "ready", "failed"]),
  error: z.string().nullable(),
  rights: z.enum(["own", "licensed", "authorized", "generated"]),
  probe: MediaProbe.nullable(),
  transcript: z.object({ source: z.enum(["upload", "embedded"]), name: z.string(), segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })) }).nullable(),
  analysis: CutAnalysis.nullable(),
  url: z.string(),
  createdAt: z.string(),
});
export type ShortMediaDTO = z.infer<typeof ShortMediaDTO>;

export const ShortJobDTO = z.object({
  id: z.string(),
  type: z.enum(["render", "analyze"]),
  status: z.enum(["queued", "running", "done", "failed", "cancelled"]),
  progress: z.number(),
  step: z.string(),
  error: z.string().nullable(),
  attempts: z.number(),
  output: z.object({ mediaId: z.string().optional(), fileId: z.string().optional(), versionNumber: z.number().optional(), seconds: z.number().optional(), sizeBytes: z.number().optional(), processingMs: z.number().optional() }).nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type ShortJobDTO = z.infer<typeof ShortJobDTO>;

export const ShortStatus = z.enum(["draft", "in_review", "approved", "rejected"]);
export type ShortStatus = z.infer<typeof ShortStatus>;

export const ShortSummaryDTO = z.object({
  id: z.string(),
  name: z.string(),
  status: ShortStatus,
  seconds: z.number(),
  clips: z.number(),
  hasRender: z.boolean(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  updatedAt: z.string(),
});
export type ShortSummaryDTO = z.infer<typeof ShortSummaryDTO>;

export const ShortDetailDTO = ShortSummaryDTO.extend({
  brief: ShortBrief,
  doc: ShortDoc,
  version: z.number(),
  review: z.object({ decision: z.enum(["approved", "rejected"]), notes: z.string(), renderJobId: z.string().nullable(), at: z.string() }).nullable(),
  media: z.array(ShortMediaDTO),
  jobs: z.array(ShortJobDTO),
  versions: z.array(z.object({ number: z.number(), label: z.string(), source: z.enum(["user", "ai", "system"]), createdAt: z.string() })),
  events: z.array(z.object({ id: z.string(), type: z.string(), summary: z.string(), createdAt: z.string() })),
  usage: UsageSummary,
  /** Agentes que o Shorts Architect usa e se estão disponíveis (contratados e ativos). */
  agents: z.array(z.object({ slug: z.string(), name: z.string(), available: z.boolean(), role: z.string() })),
  capabilities: z.object({
    ai: z.boolean(),
    rendering: z.boolean(),
    /** Integrações ainda não implementadas (exibidas como indisponíveis). */
    speechToText: z.literal(false),
    voiceGeneration: z.literal(false),
    imageGeneration: z.literal(false),
    youtubePublishing: z.literal(false),
  }),
  /** Render pronto para a versão atual do documento. */
  currentRender: ShortJobDTO.nullable(),
});
export type ShortDetailDTO = z.infer<typeof ShortDetailDTO>;

/* ---------------- Entradas ---------------- */

export const CreateShortInput = z.object({
  name: z.string().trim().min(1).max(120),
  brief: ShortBrief.default(ShortBrief.parse({})),
  projectId: z.uuid().nullable().default(null),
  /** Cria a partir de uma ideia da pesquisa (título, ângulo e ganchos). */
  idea: z.object({ title: z.string().max(200), angle: z.string().max(500), hooks: z.array(z.string().max(300)).max(6) }).nullable().default(null),
  /** Importa a entrega de uma tarefa concluída do Sigma. */
  fromTask: z.object({ projectId: z.uuid(), taskKey: z.string().max(40) }).nullable().default(null),
});
export const SaveShortInput = z.object({ name: z.string().trim().min(1).max(120), brief: ShortBrief, doc: ShortDoc, baseVersion: z.number().int(), projectId: z.uuid().nullable() });
export const ResearchInput = z.object({ brief: ShortBrief, focus: z.string().trim().max(500).default("") });
export const ScriptRequest = z.object({ instructions: z.string().trim().max(2_000).default(""), targetSeconds: z.number().int().min(10).max(180).optional() });
export const ReviewInput = z.object({ decision: z.enum(["approved", "rejected"]), notes: z.string().trim().max(2_000).default("") });
export const CorrectionInput = z.object({ target: z.enum(["script", "seo"]), notes: z.string().trim().min(3).max(2_000) });
export const RightsInput = z.enum(["own", "licensed", "authorized"]);
export const CaptionStyleInput = z.object({ name: z.string().trim().min(1).max(60), style: CaptionStyle });
export const CaptionsFromInput = z.object({ source: z.enum(["script", "transcript"]) });
