import { z } from "zod";

/*
 * Visual Production Studio (Bloco 11) — MVP de imagem e composição.
 * Vídeo (timeline multi-cena, animações por elemento, transições, áudio) fica
 * para a fase de vídeo; aqui só existe o clipe de profundidade (parallax).
 */

export const VISUAL_KINDS = ["scene", "character", "object", "environment", "building", "vehicle", "decorative", "texture", "effect", "foreground", "background", "reference", "template", "composition"] as const;
export const VisualKind = z.enum(VISUAL_KINDS);
export type VisualKind = z.infer<typeof VisualKind>;
export const VISUAL_KIND_LABEL: Record<VisualKind, string> = {
  scene: "Cena", character: "Personagem", object: "Objeto", environment: "Cenário", building: "Construção", vehicle: "Veículo", decorative: "Elemento decorativo",
  texture: "Textura", effect: "Efeito visual", foreground: "Primeiro plano", background: "Fundo", reference: "Referência", template: "Modelo", composition: "Composição",
};
export const ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export const Aspect = z.enum(ASPECTS);

export const VisualVersionDTO = z.object({
  id: z.string(), version: z.number(), fileId: z.string(), mimeType: z.string(), width: z.number(), height: z.number(), hasAlpha: z.boolean(),
  source: z.string(), operation: z.string().nullable(), prompt: z.string().nullable(), createdAt: z.string(),
});
export type VisualVersionDTO = z.infer<typeof VisualVersionDTO>;
export const VisualAssetDTO = z.object({
  id: z.string(), kind: VisualKind, name: z.string(), description: z.string(), tags: z.array(z.string()),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), channel: z.object({ id: z.string(), name: z.string() }).nullable(),
  current: VisualVersionDTO, versions: z.number(), planId: z.string().nullable(), planRef: z.string().nullable(), archived: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
});
export type VisualAssetDTO = z.infer<typeof VisualAssetDTO>;

export const GenerateInput = z.object({
  /** image = modelo de imagem (Gemini); vector = ilustração vetorial (Claude → SVG, fundo transparente). */
  engine: z.enum(["image", "vector"]),
  kind: VisualKind.exclude(["composition"]),
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(3).max(4_000),
  style: z.string().trim().max(300).default(""),
  lighting: z.string().trim().max(300).default(""),
  atmosphere: z.string().trim().max(300).default(""),
  composition: z.string().trim().max(300).default(""),
  aspect: Aspect.default("16:9"),
  /** Fundo transparente: nativo no vetor; no modelo de imagem, gera em fundo verde e remove por cor. */
  transparent: z.boolean().default(false),
  variations: z.number().int().min(1).max(4).default(1),
  projectId: z.uuid().nullable().default(null),
  channelId: z.uuid().nullable().default(null),
  planId: z.uuid().nullable().default(null),
  planRef: z.string().max(40).nullable().default(null),
});
export type GenerateInput = z.infer<typeof GenerateInput>;
/** Pedir alterações em um recurso: gera NOVA versão (a original é preservada). */
export const ReviseInput = z.object({ instructions: z.string().trim().min(3).max(2_000) });

export const EditOperation = z.discriminatedUnion("op", [
  z.object({ op: z.literal("remove_background"), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), similarity: z.number().min(0.01).max(0.6).default(0.25), blend: z.number().min(0).max(0.5).default(0.08) }),
  z.object({ op: z.literal("crop"), x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(8), height: z.number().int().min(8) }),
  z.object({ op: z.literal("scale"), width: z.number().int().min(8).max(8192), height: z.number().int().min(8).max(8192) }),
  z.object({ op: z.literal("flip"), axis: z.enum(["horizontal", "vertical"]) }),
]);
export type EditOperation = z.infer<typeof EditOperation>;
export const EXPORT_FORMATS = ["png", "jpeg", "webp"] as const;

export const UpdateAssetInput = z.object({
  name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(2_000).optional(), tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  kind: VisualKind.optional(), projectId: z.uuid().nullable().optional(), channelId: z.uuid().nullable().optional(), archived: z.boolean().optional(),
});
export const AssetListQuery = z.object({ q: z.string().max(200).optional(), kind: VisualKind.optional(), projectId: z.uuid().optional(), channelId: z.uuid().optional(), archived: z.enum(["0", "1"]).optional() });

export const VisualJobDTO = z.object({ id: z.string(), kind: z.enum(["generate", "edit", "render", "parallax"]), status: z.enum(["queued", "running", "done", "failed", "cancelled"]), error: z.string().nullable(), assetIds: z.array(z.string()), fileId: z.string().nullable(), label: z.string(), createdAt: z.string(), finishedAt: z.string().nullable() });
export type VisualJobDTO = z.infer<typeof VisualJobDTO>;

/* ---------------- Composição (editor) ---------------- */

export const Plane = z.enum(["background", "mid", "foreground"]);
export const Layer = z.object({
  id: z.string().min(1).max(40),
  assetId: z.uuid(),
  /** Versão fixa do recurso (nula = sempre a atual). */
  version: z.number().int().positive().nullable().default(null),
  name: z.string().max(120),
  x: z.number(), y: z.number(), width: z.number().min(1), height: z.number().min(1),
  rotation: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
  flipX: z.boolean().default(false),
  /** Recorte em frações (0–0.9) de cada lado da imagem. */
  crop: z.object({ top: z.number().min(0).max(0.9), right: z.number().min(0).max(0.9), bottom: z.number().min(0).max(0.9), left: z.number().min(0).max(0.9) }).default({ top: 0, right: 0, bottom: 0, left: 0 }),
  plane: Plane.default("mid"),
  /** Profundidade para o parallax: 0 = parado (fundo distante), 1 = acompanha toda a câmera (primeiro plano). */
  depth: z.number().min(0).max(1).default(0.5),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
});
export type Layer = z.infer<typeof Layer>;
export const Camera = z.object({ durationSec: z.number().min(1).max(20).default(6), panX: z.number().min(-2000).max(2000).default(-160), panY: z.number().min(-2000).max(2000).default(0) });
export type Camera = z.infer<typeof Camera>;
export const CompositionInput = z.object({
  name: z.string().trim().min(1).max(120), width: z.number().int().min(64).max(3840).default(1920), height: z.number().int().min(64).max(3840).default(1080),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"), projectId: z.uuid().nullable().default(null), channelId: z.uuid().nullable().default(null),
});
export const SaveCompositionInput = z.object({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(), background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  width: z.number().int().min(64).max(3840).optional(), height: z.number().int().min(64).max(3840).optional(),
  layers: z.array(Layer).max(40).optional(), camera: Camera.optional(),
  /** Grava também um ponto no histórico de versões. */
  checkpoint: z.string().trim().max(120).optional(),
});
export const CompositionDTO = z.object({
  id: z.string(), name: z.string(), width: z.number(), height: z.number(), background: z.string(), layers: z.array(Layer), camera: Camera, revision: z.number(),
  project: z.object({ id: z.string(), name: z.string() }).nullable(), channel: z.object({ id: z.string(), name: z.string() }).nullable(), planId: z.string().nullable(),
  /** Arquivo atual de cada recurso usado (para pré-visualização). */
  sources: z.record(z.string(), z.object({ fileId: z.string(), width: z.number(), height: z.number(), name: z.string() })),
  versions: z.array(z.object({ revision: z.number(), note: z.string(), createdAt: z.string() })),
  updatedAt: z.string(),
});
export type CompositionDTO = z.infer<typeof CompositionDTO>;
export const RenderInput = z.object({ format: z.enum(EXPORT_FORMATS).default("png"), saveToLibrary: z.boolean().default(true) });

/* ---------------- Agentes ---------------- */

export const ScenePlanOutput = z.object({
  title: z.string(),
  scenes: z
    .array(
      z.object({
        title: z.string(), summary: z.string(), durationSec: z.number().min(1).max(600).describe("Duração sugerida em segundos"),
        environment: z.string(), atmosphere: z.string(), lighting: z.string(), composition: z.string(), framing: z.string(), style: z.string(),
        elements: z.array(z.object({ name: z.string(), kind: VisualKind.exclude(["composition", "scene", "template", "reference"]), description: z.string(), plane: Plane, separate: z.boolean().describe("true se pode/deve ser gerado à parte para composição"), prompt: z.string() })).max(10),
        fullScenePrompt: z.string().describe("Instrução completa para gerar a cena inteira em uma imagem"),
        alternatives: z.array(z.object({ name: z.string(), description: z.string() })).max(4),
      }),
    )
    .min(1)
    .max(20),
});
export type ScenePlan = z.infer<typeof ScenePlanOutput>;
export const ScenePlanInput = z.object({ source: z.string().trim().min(10).max(40_000), mode: z.enum(["scene", "script"]).default("scene"), projectId: z.uuid().nullable().default(null), channelId: z.uuid().nullable().default(null) });
export const ReorderScenesInput = z.object({ order: z.array(z.number().int().min(0)).min(1).max(20) });

export const DirectionOutput = z.object({
  summary: z.string(),
  colors: z.string().describe("Aderência à paleta e consistência de cores"),
  lighting: z.string(), atmosphere: z.string(), style: z.string(),
  issues: z.array(z.object({ target: z.string().describe("Nome do recurso ou 'geral'"), problem: z.string(), recommendation: z.string(), severity: z.enum(["alta", "média", "baixa"]) })).max(15),
  compositionTips: z.array(z.string()).max(8),
  references: z.array(z.object({ group: z.string(), items: z.array(z.string()) })).max(6),
});
export type DirectionReport = z.infer<typeof DirectionOutput>;
export const DirectionInput = z.object({ assetIds: z.array(z.uuid()).min(1).max(6), channelId: z.uuid().nullable().default(null), notes: z.string().trim().max(2_000).default("") });
export const ReportDTO = z.object({ id: z.string(), kind: z.enum(["scene_plan", "direction"]), title: z.string(), source: z.string(), data: z.unknown(), projectId: z.string().nullable(), channelId: z.string().nullable(), createdAt: z.string() });
export type ReportDTO = z.infer<typeof ReportDTO>;

export const VisualStatusDTO = z.object({
  image: z.object({ available: z.boolean(), provider: z.string(), model: z.string(), aspects: z.array(z.string()), capabilities: z.object({ edit: z.boolean(), transparentBackground: z.boolean(), references: z.boolean() }), note: z.string() }),
  vector: z.object({ available: z.boolean(), note: z.string() }),
  processing: z.object({ available: z.boolean(), note: z.string() }),
});
export type VisualStatusDTO = z.infer<typeof VisualStatusDTO>;
