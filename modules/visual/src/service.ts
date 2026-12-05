import { createHash, randomUUID } from "node:crypto";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { channelGuidelinesFor, guidelinesForChannel, type AgentCoreService } from "@seo-master/agent-core";
import { ImageError, type ImageAspect, type ImageProvider, type AIContentPart } from "@seo-master/ai";
import { InsufficientCreditsError, type CreditGate } from "@seo-master/billing";
import {
  Camera, ChannelSvgOutput, DirectionOutput, Layer, ScenePlanOutput, categoryOfMime,
  type CompositionDTO, type EditOperation, type GenerateInput, type ReportDTO, type ScenePlan, type VisualAssetDTO, type VisualJobDTO, type VisualKind, type VisualStatusDTO, type VisualVersionDTO,
} from "@seo-master/contracts";
import {
  asSystem, channels, files, projectFiles, projects, visualAssetVersions, visualAssets, visualCompositionVersions, visualCompositions, visualJobs, visualReports, withUser, type Database, type Tx,
} from "@seo-master/db";
import { sanitizeSvg, SvgRejectedError } from "@seo-master/module-agents";
import { convertImage, cropImage, flipImage, keyColor, probeImage, renderParallax, renderStill, scaleImage, svgToPng, thumbnail, type LayerSource } from "./imaging";

export type Actor = { userId: string; workspaceId: string };
export interface VisualStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  localPath(key: string): string;
  putFile(key: string, path: string): Promise<void>;
  writeStream(key: string, stream: Readable): Promise<void>;
}
export type VisualDeps = { db: Database; core: AgentCoreService; credits: CreditGate; image: ImageProvider; storage: VisualStorage; log?: { error: (o: unknown, m?: string) => void }; concurrency?: number };

export type VisualErrorCode = "not_found" | "conflict" | "validation_error" | "unavailable" | "refused" | "insufficient_credits";
export class VisualError extends Error {
  constructor(readonly code: VisualErrorCode, message: string) {
    super(message);
    this.name = "VisualError";
  }
}
export const VISUAL_HTTP: Record<VisualErrorCode, number> = { not_found: 404, conflict: 409, validation_error: 400, unavailable: 503, refused: 422, insufficient_credits: 402 };

type AssetRow = typeof visualAssets.$inferSelect;
type VersionRow = typeof visualAssetVersions.$inferSelect;
export type JobRow = typeof visualJobs.$inferSelect;
type CompRow = typeof visualCompositions.$inferSelect;
export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_DIM = 8192;
const GREEN = "#00FF00";
const ASPECT_PX: Record<ImageAspect, [number, number]> = { "1:1": [1024, 1024], "2:3": [832, 1248], "3:2": [1248, 832], "3:4": [864, 1184], "4:3": [1184, 864], "4:5": [896, 1152], "5:4": [1152, 896], "9:16": [768, 1344], "16:9": [1344, 768], "21:9": [1536, 672] };

const VECTOR_SYSTEM = `Você desenha recursos visuais ORIGINAIS em SVG vetorial para vídeos do YouTube (não copie marcas, personagens ou obras existentes).
Regras técnicas obrigatórias: somente formas vetoriais (path, circle, ellipse, rect, polygon, line, g, gradientes, filtros simples); sem <image>, <script>, <style>, <foreignObject>, eventos, links ou fontes externas; texto só se pedido, com font-family "Inter, Arial, sans-serif".
Fundo: TRANSPARENTE (não desenhe retângulo de fundo) quando o pedido for um elemento isolado; desenhe o fundo só para cenários, texturas e cenas.
Use a paleta e o estilo do canal quando informados. Composição limpa e legível.`;
const SCENE_SYSTEM = `Você é o Scene Architect do SEO Master. Transforme a descrição ou o roteiro em uma proposta visual estruturada, cena a cena.
Para cada cena: interprete o que precisa ser mostrado; defina ambiente, atmosfera, iluminação, composição, enquadramento e estilo; liste os elementos necessários indicando o plano (fundo, intermediário, primeiro plano) e quais podem ser gerados separadamente para composição em camadas; escreva instruções de geração claras e autossuficientes (em português ou inglês, como funcionar melhor para modelos de imagem); sugira alternativas de composição.
Respeite a identidade visual do canal, quando informada. Não inclua marcas, pessoas reais ou obras protegidas.`;
const DIRECTOR_SYSTEM = `Você é o Visual Director do SEO Master. Avalie as imagens enviadas como um conjunto de produção: coerência de cores com a paleta do canal, iluminação, atmosfera e estilo entre as cenas; aponte diferenças concretas citando o recurso pelo nome; recomende ajustes acionáveis (o que pedir na próxima geração ou edição); sugira melhorias de composição; organize as referências visuais em grupos.
Baseie-se somente no que é visível nas imagens e nas diretrizes fornecidas. Não invente problemas.`;

/**
 * Visual Production Studio (MVP de imagem e composição): geração por
 * provedor de imagem (Gemini) ou vetorial (Claude), Asset Creator com
 * ffmpeg, biblioteca versionada, composição em camadas renderizada no
 * servidor, clipe de profundidade, Scene Architect e Visual Director.
 */
export class VisualService {
  private queue: string[] = [];
  private running = new Map<string, AbortController>();
  private loop: Promise<void> | null = null;

  constructor(protected readonly d: VisualDeps) {}

  protected tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }

  status(): VisualStatusDTO {
    const m = this.d.image.model;
    return {
      image: {
        available: this.d.image.available,
        provider: m.provider,
        model: m.label,
        aspects: m.aspects,
        capabilities: m.capabilities,
        note: this.d.image.available
          ? `${m.label} pela API oficial. Gera e edita imagens; fundo transparente não é nativo (o Studio gera em fundo verde e remove por cor).`
          : `${m.label} não configurado (GEMINI_API_KEY ausente). Use a ilustração vetorial ou envie suas imagens.`,
      },
      vector: { available: true, note: "Ilustração vetorial original (SVG → PNG) pelo Asset Creator, com fundo transparente nativo. Indicada para personagens estilizados, objetos, ícones, elementos decorativos e cenários simples." },
      processing: { available: true, note: "Remoção de fundo por cor, recorte, escala, espelhamento, conversão (PNG, JPEG, WebP), composição e clipe de profundidade processados no servidor (ffmpeg)." },
    };
  }

  /* ---------------- Arquivos ---------------- */

  protected async storeFile(a: Actor, tx: Tx | null, data: { path?: string; buf?: Buffer; name: string; mimeType: string }) {
    const id = randomUUID();
    const key = `${a.workspaceId}/${id}`;
    // Copia (não move): o arquivo de trabalho ainda pode ser usado pelos passos seguintes.
    const buf = data.buf ?? (await readFile(data.path!));
    await this.d.storage.put(key, buf);
    const row = { id, workspaceId: a.workspaceId, uploadedBy: a.userId, name: data.name, mimeType: data.mimeType, size: buf.length, storageKey: key, sha256: createHash("sha256").update(buf).digest("hex") };
    if (tx) await tx.insert(files).values(row);
    else await this.tx(a, (t) => t.insert(files).values(row));
    return { id, key };
  }

  protected async fileOf(tx: Tx, fileId: string) {
    const [f] = await tx.select().from(files).where(eq(files.id, fileId));
    if (!f || f.deletedAt) throw new VisualError("not_found", "Arquivo não encontrado.");
    return f;
  }

  protected async withTmp<T>(fn: (dir: string) => Promise<T>) {
    const dir = await mkdtemp(join(tmpdir(), "sm-visual-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /* ---------------- Biblioteca ---------------- */

  private versionDTO(v: VersionRow, mime: string): VisualVersionDTO {
    return { id: v.id, version: v.version, fileId: v.fileId, mimeType: mime, width: v.width, height: v.height, hasAlpha: v.hasAlpha, source: v.source, operation: v.operation, prompt: v.prompt, createdAt: iso(v.createdAt)! };
  }

  private async assetDTOs(tx: Tx, rows: AssetRow[]): Promise<VisualAssetDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const vs = await tx.select({ v: visualAssetVersions, mime: files.mimeType }).from(visualAssetVersions).innerJoin(files, eq(files.id, visualAssetVersions.fileId)).where(inArray(visualAssetVersions.assetId, ids));
    const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
    const cIds = [...new Set(rows.map((r) => r.channelId).filter((x): x is string => Boolean(x)))];
    const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
    const cs = cIds.length ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(inArray(channels.id, cIds)) : [];
    return rows.flatMap((r) => {
      const mine = vs.filter((x) => x.v.assetId === r.id);
      const cur = mine.find((x) => x.v.version === r.currentVersion) ?? mine.sort((a, b) => b.v.version - a.v.version)[0];
      if (!cur) return [];
      return [{
        id: r.id, kind: r.kind as VisualKind, name: r.name, description: r.description, tags: r.tags,
        project: ps.find((p) => p.id === r.projectId) ?? null, channel: cs.find((c) => c.id === r.channelId) ?? null,
        current: this.versionDTO(cur.v, cur.mime), versions: mine.length, planId: r.planId, planRef: r.planRef, archived: Boolean(r.archivedAt), createdAt: iso(r.createdAt)!, updatedAt: iso(r.updatedAt)!,
      }];
    });
  }

  async listAssets(a: Actor, f: { q?: string; kind?: string; projectId?: string; channelId?: string; archived?: boolean } = {}) {
    return this.tx(a, async (tx) => {
      const conds = [eq(visualAssets.workspaceId, a.workspaceId), f.archived ? isNotNull(visualAssets.archivedAt) : isNull(visualAssets.archivedAt)];
      if (f.kind) conds.push(eq(visualAssets.kind, f.kind));
      if (f.projectId) conds.push(eq(visualAssets.projectId, f.projectId));
      if (f.channelId) conds.push(eq(visualAssets.channelId, f.channelId));
      if (f.q) {
        const like = `%${f.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
        conds.push(or(ilike(visualAssets.name, like), ilike(visualAssets.description, like), sql`array_to_string(${visualAssets.tags}, ' ') ilike ${like}`)!);
      }
      const rows = await tx.select().from(visualAssets).where(and(...conds)).orderBy(desc(visualAssets.updatedAt)).limit(300);
      return this.assetDTOs(tx, rows);
    });
  }

  private async loadAsset(tx: Tx, a: Actor, id: string) {
    const [r] = await tx.select().from(visualAssets).where(and(eq(visualAssets.id, id), eq(visualAssets.workspaceId, a.workspaceId)));
    if (!r) throw new VisualError("not_found", "Recurso não encontrado.");
    return r;
  }

  async getAsset(a: Actor, id: string) {
    return this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      const [dto] = await this.assetDTOs(tx, [r]);
      const versions = await tx.select({ v: visualAssetVersions, mime: files.mimeType }).from(visualAssetVersions).innerJoin(files, eq(files.id, visualAssetVersions.fileId)).where(eq(visualAssetVersions.assetId, id)).orderBy(desc(visualAssetVersions.version));
      return { ...dto!, history: versions.map((x) => this.versionDTO(x.v, x.mime)) };
    });
  }

  async updateAsset(a: Actor, id: string, p: { name?: string; description?: string; tags?: string[]; kind?: VisualKind; projectId?: string | null; channelId?: string | null; archived?: boolean }) {
    await this.tx(a, async (tx) => {
      await this.loadAsset(tx, a, id);
      await this.checkRefs(tx, a, p.projectId, p.channelId);
      const set: Partial<typeof visualAssets.$inferInsert> = { updatedAt: new Date() };
      for (const k of ["name", "description", "tags", "kind", "projectId", "channelId"] as const) if (p[k] !== undefined) (set as Record<string, unknown>)[k] = p[k];
      if (p.archived !== undefined) set.archivedAt = p.archived ? new Date() : null;
      await tx.update(visualAssets).set(set).where(eq(visualAssets.id, id));
    });
    return this.getAsset(a, id);
  }

  /** Duplicar: novo recurso que referencia o mesmo arquivo da versão atual (sem copiar o conteúdo). */
  async duplicateAsset(a: Actor, id: string) {
    const newId = await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, r.currentVersion)));
      const [n] = await tx.insert(visualAssets).values({ workspaceId: a.workspaceId, kind: r.kind, name: `${r.name} (cópia)`.slice(0, 120), description: r.description, tags: r.tags, projectId: r.projectId, channelId: r.channelId, createdBy: a.userId }).returning();
      await tx.insert(visualAssetVersions).values({ workspaceId: a.workspaceId, assetId: n!.id, version: 1, fileId: v!.fileId, source: v!.source, operation: "duplicate", prompt: v!.prompt, params: v!.params, width: v!.width, height: v!.height, hasAlpha: v!.hasAlpha, createdBy: a.userId });
      return n!.id;
    });
    return this.getAsset(a, newId);
  }

  async deleteAsset(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      await this.loadAsset(tx, a, id);
      const used = await tx.select({ id: visualCompositions.id, name: visualCompositions.name }).from(visualCompositions).where(and(eq(visualCompositions.workspaceId, a.workspaceId), sql`${visualCompositions.layers} @> ${JSON.stringify([{ assetId: id }])}::jsonb`));
      if (used.length) throw new VisualError("conflict", `O recurso está em uso na composição “${used[0]!.name}”. Remova-o da composição ou arquive o recurso.`);
      await tx.delete(visualAssets).where(eq(visualAssets.id, id));
    });
  }

  protected async checkRefs(tx: Tx, a: Actor, projectId?: string | null, channelId?: string | null) {
    if (projectId) {
      const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, a.workspaceId)));
      if (!p) throw new VisualError("validation_error", "Projeto inválido.");
    }
    if (channelId) {
      const [c] = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.id, channelId), eq(channels.workspaceId, a.workspaceId)));
      if (!c) throw new VisualError("validation_error", "Canal inválido.");
    }
  }

  /** Nova versão de um recurso a partir de um arquivo em disco (medido de verdade). */
  private async addVersion(a: Actor, assetId: string, path: string, meta: { name: string; mimeType: string; source: string; operation: string | null; prompt: string | null; params?: Record<string, unknown> }) {
    const info = await probeImage(path);
    if (info.width > MAX_DIM || info.height > MAX_DIM) throw new VisualError("validation_error", `Dimensões acima de ${MAX_DIM}px.`);
    const f = await this.storeFile(a, null, { path, name: meta.name, mimeType: meta.mimeType });
    return this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, assetId);
      const [{ max }] = (await tx.select({ max: sql<number>`coalesce(max(${visualAssetVersions.version}),0)::int` }).from(visualAssetVersions).where(eq(visualAssetVersions.assetId, assetId))) as [{ max: number }];
      await tx.insert(visualAssetVersions).values({ workspaceId: a.workspaceId, assetId, version: max + 1, fileId: f.id, source: meta.source, operation: meta.operation, prompt: meta.prompt, params: meta.params ?? {}, width: info.width, height: info.height, hasAlpha: info.hasAlpha || meta.mimeType === "image/png" && info.hasAlpha, createdBy: a.userId });
      await tx.update(visualAssets).set({ currentVersion: max + 1, updatedAt: new Date() }).where(eq(visualAssets.id, r.id));
      return max + 1;
    });
  }

  async setCurrentVersion(a: Actor, id: string, version: number) {
    await this.tx(a, async (tx) => {
      await this.loadAsset(tx, a, id);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, version)));
      if (!v) throw new VisualError("not_found", "Versão não encontrada.");
      await tx.update(visualAssets).set({ currentVersion: version, updatedAt: new Date() }).where(eq(visualAssets.id, id));
    });
    return this.getAsset(a, id);
  }

  /** Envio de imagem própria (PNG, JPEG, WebP) para a biblioteca. */
  async upload(a: Actor, input: { stream: Readable; name: string; mimeType: string; truncated: () => boolean }, meta: { kind: VisualKind; projectId: string | null; channelId: string | null }) {
    if (!IMAGE_TYPES.has(input.mimeType)) throw new VisualError("validation_error", "Envie PNG, JPEG ou WebP.");
    await this.tx(a, (tx) => this.checkRefs(tx, a, meta.projectId, meta.channelId));
    return this.withTmp(async (dir) => {
      const { pipeline } = await import("node:stream/promises");
      const { createWriteStream } = await import("node:fs");
      const path = join(dir, "upload");
      await pipeline(input.stream, createWriteStream(path));
      if (input.truncated()) throw new VisualError("validation_error", "Arquivo acima do limite de 25 MB.");
      let info;
      try {
        info = await probeImage(path);
      } catch {
        throw new VisualError("validation_error", "O conteúdo não é uma imagem válida.");
      }
      const name = input.name.replace(/[\\/\0]/g, "_").slice(0, 120) || "imagem";
      const id = await this.tx(a, async (tx) => (await tx.insert(visualAssets).values({ workspaceId: a.workspaceId, kind: meta.kind, name, projectId: meta.projectId, channelId: meta.channelId, currentVersion: 0, createdBy: a.userId }).returning())[0]!.id);
      void info;
      await this.addVersion(a, id, path, { name, mimeType: input.mimeType, source: "upload", operation: null, prompt: null });
      return this.getAsset(a, id);
    });
  }

  /* ---------------- Asset Creator: edições (nova versão, original preservado) ---------------- */

  async edit(a: Actor, id: string, op: EditOperation) {
    const { file, v } = await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, r.currentVersion)));
      return { v: v!, file: await this.fileOf(tx, v!.fileId) };
    });
    if (op.op === "crop" && (op.x + op.width > v.width || op.y + op.height > v.height)) throw new VisualError("validation_error", "O recorte ultrapassa a imagem.");
    await this.withTmp(async (dir) => {
      const out = join(dir, "out.png");
      const src = this.d.storage.localPath(file.storageKey);
      if (op.op === "remove_background") await keyColor(src, out, op.color, op.similarity, op.blend);
      else if (op.op === "crop") await cropImage(src, out, op);
      else if (op.op === "scale") await scaleImage(src, out, op.width, op.height);
      else await flipImage(src, out, op.axis);
      const label = { remove_background: "fundo removido", crop: "recortado", scale: "redimensionado", flip: "espelhado" }[op.op];
      await this.addVersion(a, id, out, { name: `${file.name.replace(/\.[a-z]+$/i, "")}-${op.op}.png`, mimeType: "image/png", source: "edit", operation: label, prompt: null, params: op });
    });
    return this.getAsset(a, id);
  }

  /** Exportar em PNG, JPEG ou WebP (conversão real; o original não muda). */
  async exportAsset(a: Actor, id: string, format: "png" | "jpeg" | "webp", version?: number) {
    const { file, r } = await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, version ?? r.currentVersion)));
      if (!v) throw new VisualError("not_found", "Versão não encontrada.");
      return { r, file: await this.fileOf(tx, v.fileId) };
    });
    return this.withTmp(async (dir) => {
      const out = join(dir, `out.${format === "jpeg" ? "jpg" : format}`);
      await convertImage(this.d.storage.localPath(file.storageKey), out, format);
      return { name: `${r.name.replace(/[^\w\- ]+/g, "").trim() || "recurso"}.${format === "jpeg" ? "jpg" : format}`, mimeType: `image/${format}`, data: await readFile(out) };
    });
  }

  /** Envia a versão atual para os arquivos de um projeto (referência, sem cópia). */
  async addToProject(a: Actor, id: string, projectId: string) {
    await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      await this.checkRefs(tx, a, projectId, null);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, r.currentVersion)));
      const f = await this.fileOf(tx, v!.fileId);
      await tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId, fileId: f.id, category: categoryOfMime(f.mimeType), source: "upload", addedBy: a.userId }).onConflictDoNothing();
      if (!r.projectId) await tx.update(visualAssets).set({ projectId }).where(eq(visualAssets.id, id));
    });
    return this.getAsset(a, id);
  }

  async fileContent(a: Actor, fileId: string) {
    return this.tx(a, async (tx) => {
      const [f] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, a.workspaceId)));
      if (!f || f.deletedAt) throw new VisualError("not_found", "Arquivo não encontrado.");
      return { path: this.d.storage.localPath(f.storageKey), name: f.name, mimeType: f.mimeType, size: f.size };
    });
  }

  /* ---------------- Geração (assíncrona) ---------------- */

  private async channelVisual(tx: Tx, a: Actor, channelId: string | null, projectId: string | null) {
    if (channelId) return guidelinesForChannel(tx, { workspaceId: a.workspaceId, channelId, agentSlug: "scene-architect", system: true });
    if (projectId) return channelGuidelinesFor(tx, { workspaceId: a.workspaceId, projectId, agentSlug: "scene-architect", system: true });
    return null;
  }

  /** Cria os recursos e enfileira uma geração por variação. */
  async generate(a: Actor, input: GenerateInput) {
    if (input.engine === "image" && !this.d.image.available) throw new VisualError("unavailable", this.status().image.note);
    if (input.engine === "image" && !this.d.image.model.aspects.includes(input.aspect)) throw new VisualError("validation_error", "Proporção não suportada pelo modelo.");
    const jobs = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input.projectId, input.channelId);
      try {
        // Verificação prévia: limite de imagens do plano e créditos para o custo previsto de todas as variações
        // (Gemini: ~1.290 tokens de saída por imagem, conforme a documentação do modelo).
        const resource = "image" as const;
        const per = input.engine === "image" ? (this.d.credits.estimate?.({ provider: "google", model: this.d.image.model.id, inputTokens: Math.ceil(input.prompt.length / 3.5) + 500, outputTokens: 1_290 }, resource) ?? 0) : 0;
        await this.d.credits.assertCanSpend(tx, a.workspaceId, input.engine === "image" ? { resource, estimate: per * input.variations } : { resource: "text" });
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new VisualError("insufficient_credits", e.message);
        throw e;
      }
      const out: string[] = [];
      for (let i = 0; i < input.variations; i++) {
        const [asset] = await tx
          .insert(visualAssets)
          .values({ workspaceId: a.workspaceId, kind: input.kind, name: input.variations > 1 ? `${input.name} (${i + 1})` : input.name, description: input.prompt.slice(0, 2_000), projectId: input.projectId, channelId: input.channelId, planId: input.planId, planRef: input.planRef, currentVersion: 0, tags: [input.engine === "image" ? "gerado" : "vetorial"], createdBy: a.userId })
          .returning();
        const [j] = await tx.insert(visualJobs).values({ workspaceId: a.workspaceId, kind: "generate", input: { ...input, variation: i + 1 }, assetId: asset!.id, createdBy: a.userId }).returning();
        out.push(j!.id);
      }
      return out;
    });
    jobs.forEach((j) => this.enqueue(j));
    return this.jobsByIds(a, jobs);
  }

  /** Pedir alterações: nova versão a partir da atual (edição por imagem de referência ou novo SVG). */
  async revise(a: Actor, id: string, instructions: string) {
    const jobId = await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, id);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, id), eq(visualAssetVersions.version, r.currentVersion)));
      const engine = v!.source === "vector" ? "vector" : "image";
      if (engine === "image" && (!this.d.image.available || !this.d.image.model.capabilities.edit)) throw new VisualError("unavailable", "Edição por IA de imagens exige o Gemini configurado. Use as ferramentas do Asset Creator ou gere uma nova versão vetorial.");
      const [j] = await tx.insert(visualJobs).values({ workspaceId: a.workspaceId, kind: "edit", input: { instructions, engine, fromVersion: r.currentVersion }, assetId: id, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  private buildPrompt(p: { prompt: string; style?: string; lighting?: string; atmosphere?: string; composition?: string; transparent?: boolean }, guidelines: string | null, engine: "image" | "vector") {
    return [
      p.prompt,
      p.style && `Estilo: ${p.style}.`,
      p.lighting && `Iluminação: ${p.lighting}.`,
      p.atmosphere && `Atmosfera: ${p.atmosphere}.`,
      p.composition && `Composição: ${p.composition}.`,
      p.transparent && engine === "image" ? `Elemento isolado e centralizado sobre fundo verde chroma key liso (${GREEN}), uniforme, sem sombras, gradientes ou objetos no fundo, sem verde no elemento.` : null,
      guidelines ? `Siga a identidade visual do canal (cores, estilo, atmosfera):\n${guidelines.split("\n").filter((l) => /Cores|Tipografia|thumbnails|Personalidade|Tom|Estilo/i.test(l)).join("\n")}` : null,
    ].filter(Boolean).join("\n");
  }

  private async runGenerate(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const input = job.input as GenerateInput & { variation: number };
    const guidelines = await this.tx(a, (tx) => this.channelVisual(tx, a, input.channelId, input.projectId));
    const [w, h] = ASPECT_PX[input.aspect];
    await this.withTmp(async (dir) => {
      if (input.engine === "image") {
        const prompt = this.buildPrompt(input, guidelines, "image");
        const res = await this.d.image.generate({ purpose: `visual.image.${input.kind}`, prompt: input.variation > 1 ? `${prompt}\n(Variação ${input.variation}: proponha uma alternativa diferente.)` : prompt, aspect: input.aspect, signal });
        await this.chargeImage(a, res.usage, `visual.image.${input.kind}`, job.assetId!);
        const ext = res.mimeType === "image/jpeg" ? "jpg" : res.mimeType === "image/webp" ? "webp" : "png";
        const raw = join(dir, `raw.${ext}`);
        await writeFile(raw, res.data);
        let path = raw;
        let mime = res.mimeType;
        if (input.transparent) {
          // Original preservado como versão 1; a versão sem fundo vira a 2.
          await this.addVersion(a, job.assetId!, raw, { name: `${input.name}.${ext}`, mimeType: mime, source: "gemini", operation: null, prompt, params: { aspect: input.aspect, model: res.usage.model } });
          path = join(dir, "keyed.png");
          await keyColor(raw, path, GREEN, 0.3, 0.1);
          mime = "image/png";
          await this.addVersion(a, job.assetId!, path, { name: `${input.name}-sem-fundo.png`, mimeType: mime, source: "edit", operation: "fundo removido", prompt: null, params: { op: "remove_background", color: GREEN } });
        } else {
          await this.addVersion(a, job.assetId!, path, { name: `${input.name}.${ext}`, mimeType: mime, source: "gemini", operation: null, prompt, params: { aspect: input.aspect, model: res.usage.model } });
        }
      } else {
        await this.vectorVersion(a, job.assetId!, dir, { prompt: this.buildPrompt(input, guidelines, "vector"), name: input.name, w, h, aspect: input.aspect, base: null, signal, variation: input.variation });
      }
    });
    return { assetIds: [job.assetId!] };
  }

  private async vectorVersion(a: Actor, assetId: string, dir: string, p: { prompt: string; name: string; w: number; h: number; aspect: string; base: string | null; signal: AbortSignal; variation?: number }) {
    const res = await this.d.core.core
      .execute(a, {
        agent: { kind: "system", slug: "asset-creator" },
        module: "visual",
        purpose: "visual.vector",
        ref: { type: "visual_asset", id: assetId },
        system: VECTOR_SYSTEM,
        messages: [{ role: "user", content: [`Desenhe: ${p.prompt}`, `SVG com viewBox="0 0 ${p.w} ${p.h}" (proporção ${p.aspect}).`, p.variation && p.variation > 1 ? `Variação ${p.variation}: proponha uma alternativa visualmente diferente.` : "", p.base ? `<versao_atual>\nAltere esta versão conforme o pedido, mantendo o que não foi pedido para mudar:\n${p.base.slice(0, 60_000)}\n</versao_atual>` : ""].filter(Boolean).join("\n\n") }],
        schema: ChannelSvgOutput,
        maxTokens: 16_000,
        signal: p.signal,
      })
      .catch((e) => {
        throw new VisualError(e?.code === "insufficient_credits" ? "insufficient_credits" : e?.code === "ai_refused" ? "refused" : "unavailable", (e as Error).message);
      });
    let svg: string;
    try {
      svg = sanitizeSvg(res.data.svg);
    } catch (e) {
      if (e instanceof SvgRejectedError) throw new VisualError("refused", `O desenho gerado não passou na verificação de segurança (${e.message}).`);
      throw e;
    }
    const svgPath = join(dir, "v.svg");
    await writeFile(svgPath, svg);
    const png = join(dir, "v.png");
    await svgToPng(svgPath, png, p.w, p.h);
    const svgFile = await this.storeFile(a, null, { buf: Buffer.from(svg), name: `${p.name}.svg`, mimeType: "image/svg+xml" });
    await this.addVersion(a, assetId, png, { name: `${p.name}.png`, mimeType: "image/png", source: "vector", operation: p.base ? "alterado" : null, prompt: p.prompt, params: { svgFileId: svgFile.id, rationale: res.data.rationale } });
  }

  private async runEdit(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const input = job.input as { instructions: string; engine: "image" | "vector"; fromVersion: number };
    const { r, v, file, svgKey } = await this.tx(a, async (tx) => {
      const r = await this.loadAsset(tx, a, job.assetId!);
      const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, r.id), eq(visualAssetVersions.version, input.fromVersion)));
      const file = await this.fileOf(tx, v!.fileId);
      const svgId = (v!.params as { svgFileId?: string }).svgFileId;
      return { r, v: v!, file, svgKey: svgId ? (await this.fileOf(tx, svgId)).storageKey : null };
    });
    await this.withTmp(async (dir) => {
      if (input.engine === "vector") {
        const base = svgKey ? (await this.d.storage.read(svgKey)).toString("utf8") : null;
        await this.vectorVersion(a, r.id, dir, { prompt: `${v.prompt ?? r.description}\nAlteração pedida: ${input.instructions}`, name: r.name, w: v.width, h: v.height, aspect: `${v.width}:${v.height}`, base, signal });
      } else {
        const data = await this.d.storage.read(file.storageKey);
        const aspect = (v.params as { aspect?: ImageAspect }).aspect ?? "16:9";
        const res = await this.d.image.generate({ purpose: "visual.image.edit", prompt: `Altere a imagem conforme o pedido, mantendo o restante: ${input.instructions}`, aspect, inputs: [{ mimeType: file.mimeType, base64: data.toString("base64") }], signal });
        await this.chargeImage(a, res.usage, "visual.image.edit", r.id);
        const out = join(dir, "edit.png");
        await writeFile(out, res.data);
        await this.addVersion(a, r.id, out, { name: `${r.name}-alterado.png`, mimeType: res.mimeType, source: "gemini", operation: "alterado por IA", prompt: input.instructions, params: { aspect, model: res.usage.model } });
      }
    });
    return { assetIds: [r.id] };
  }

  private async chargeImage(a: Actor, usage: { provider: string; model: string; inputTokens: number; outputTokens: number }, purpose: string, assetId: string) {
    await this.tx(a, (tx) => this.d.credits.charge(tx, a, usage, { purpose, refType: "visual_asset", refId: assetId, resource: /thumbnail/.test(purpose) ? "thumbnail" : "image" }));
  }

  /* ---------------- Fila de trabalhos ---------------- */

  enqueue(id: string) {
    if (!this.queue.includes(id)) this.queue.push(id);
    this.loop ??= this.drain().finally(() => (this.loop = null));
  }

  async idle() {
    while (this.loop) await this.loop;
  }

  /** Após reinício: trabalhos em execução voltam para a fila (até 3 tentativas). */
  async resumeAll() {
    const rows = await asSystem(this.d.db, async (tx) => {
      await tx.update(visualJobs).set({ status: "queued", updatedAt: new Date() }).where(eq(visualJobs.status, "running"));
      return tx.select({ id: visualJobs.id }).from(visualJobs).where(eq(visualJobs.status, "queued")).orderBy(asc(visualJobs.createdAt));
    });
    rows.forEach((r) => this.enqueue(r.id));
    return rows.length;
  }

  private async drain() {
    const limit = this.d.concurrency ?? 2;
    const active = new Set<Promise<void>>();
    while (this.queue.length || active.size) {
      while (this.queue.length && active.size < limit) {
        const id = this.queue.shift()!;
        const p = this.runJob(id).finally(() => active.delete(p));
        active.add(p);
      }
      if (active.size) await Promise.race(active);
    }
  }

  private async runJob(id: string) {
    const job = await asSystem(this.d.db, async (tx) => {
      const [j] = await tx.select().from(visualJobs).where(eq(visualJobs.id, id));
      if (!j || j.status !== "queued") return null;
      if (j.attempts >= 3) {
        await tx.update(visualJobs).set({ status: "failed", error: "Limite de tentativas atingido.", finishedAt: new Date() }).where(eq(visualJobs.id, id));
        return null;
      }
      const [u] = await tx.update(visualJobs).set({ status: "running", attempts: j.attempts + 1, updatedAt: new Date() }).where(and(eq(visualJobs.id, id), eq(visualJobs.status, "queued"))).returning();
      return u ?? null;
    });
    if (!job) return;
    const ctrl = new AbortController();
    this.running.set(id, ctrl);
    try {
      const result = job.kind === "generate" ? await this.runGenerate(job, ctrl.signal) : job.kind === "edit" ? await this.runEdit(job, ctrl.signal) : job.kind === "video" ? await this.runVideo(job, ctrl.signal) : await this.runRender(job);
      await asSystem(this.d.db, (tx) => tx.update(visualJobs).set({ status: "done", result, error: null, finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(visualJobs.id, id), eq(visualJobs.status, "running"))));
    } catch (e) {
      const cancelled = ctrl.signal.aborted || (e instanceof ImageError && e.code === "cancelled");
      const msg = e instanceof Error ? e.message : "Falha inesperada.";
      if (!cancelled) this.d.log?.error({ err: e, jobId: id }, "falha em trabalho visual");
      await asSystem(this.d.db, (tx) => tx.update(visualJobs).set({ status: cancelled ? "cancelled" : "failed", error: cancelled ? "Cancelado." : msg, finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(visualJobs.id, id), eq(visualJobs.status, "running"))));
    } finally {
      this.running.delete(id);
    }
  }

  async cancelJob(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const [j] = await tx.select().from(visualJobs).where(and(eq(visualJobs.id, id), eq(visualJobs.workspaceId, a.workspaceId)));
      if (!j) throw new VisualError("not_found", "Trabalho não encontrado.");
      if (!["queued", "running"].includes(j.status)) throw new VisualError("conflict", "O trabalho já terminou.");
      await tx.update(visualJobs).set({ status: "cancelled", error: "Cancelado.", finishedAt: new Date() }).where(eq(visualJobs.id, id));
    });
    this.queue = this.queue.filter((x) => x !== id);
    this.running.get(id)?.abort();
    return (await this.jobsByIds(a, [id]))[0]!;
  }

  /** Repetir um trabalho que falhou ou foi cancelado. */
  async retryJob(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const [j] = await tx.select().from(visualJobs).where(and(eq(visualJobs.id, id), eq(visualJobs.workspaceId, a.workspaceId)));
      if (!j) throw new VisualError("not_found", "Trabalho não encontrado.");
      if (!["failed", "cancelled"].includes(j.status)) throw new VisualError("conflict", "Só trabalhos com falha ou cancelados podem ser repetidos.");
      await tx.update(visualJobs).set({ status: "queued", attempts: 0, error: null, finishedAt: null, updatedAt: new Date() }).where(eq(visualJobs.id, id));
    });
    this.enqueue(id);
    return (await this.jobsByIds(a, [id]))[0]!;
  }

  /** Exportação de vídeo (implementada em `VideoStudioService`). */
  protected async runVideo(_job: JobRow, _signal: AbortSignal): Promise<unknown> {
    throw new VisualError("unavailable", "Exportação de vídeo indisponível.");
  }

  protected jobDTO(j: JobRow): VisualJobDTO {
    const r = (j.result ?? {}) as { assetIds?: string[]; fileId?: string };
    const i = j.input as { name?: string; instructions?: string; format?: string };
    const label = j.kind === "generate" ? `Gerar: ${i.name}` : j.kind === "edit" ? `Alterar: ${i.instructions?.slice(0, 60)}` : j.kind === "render" ? `Exportar composição (${i.format ?? "png"})` : j.kind === "video" ? `Exportar vídeo (MP4, revisão ${(i as { revision?: number }).revision ?? "?"})` : "Clipe de profundidade (MP4)";
    return { id: j.id, kind: j.kind, status: j.status, error: j.error, assetIds: r.assetIds ?? (j.assetId ? [j.assetId] : []), fileId: r.fileId ?? null, label, createdAt: iso(j.createdAt)!, finishedAt: iso(j.finishedAt) };
  }

  async jobsByIds(a: Actor, ids: string[]) {
    return this.tx(a, async (tx) => (await tx.select().from(visualJobs).where(and(inArray(visualJobs.id, ids), eq(visualJobs.workspaceId, a.workspaceId))).orderBy(asc(visualJobs.createdAt))).map((j) => this.jobDTO(j)));
  }

  async listJobs(a: Actor, f: { active?: boolean; compositionId?: string; videoId?: string } = {}) {
    return this.tx(a, async (tx) => {
      const conds = [eq(visualJobs.workspaceId, a.workspaceId)];
      if (f.active) conds.push(inArray(visualJobs.status, ["queued", "running"]));
      if (f.compositionId) conds.push(eq(visualJobs.compositionId, f.compositionId));
      if (f.videoId) conds.push(eq(visualJobs.videoId, f.videoId));
      return (await tx.select().from(visualJobs).where(and(...conds)).orderBy(desc(visualJobs.createdAt)).limit(50)).map((j) => this.jobDTO(j));
    });
  }

  /* ---------------- Composições ---------------- */

  protected async loadComp(tx: Tx, a: Actor, id: string) {
    const [c] = await tx.select().from(visualCompositions).where(and(eq(visualCompositions.id, id), eq(visualCompositions.workspaceId, a.workspaceId)));
    if (!c) throw new VisualError("not_found", "Composição não encontrada.");
    return c;
  }

  protected async compDTO(tx: Tx, c: CompRow): Promise<CompositionDTO> {
    const layers = Layer.array().parse(c.layers ?? []);
    const ids = [...new Set(layers.map((l) => l.assetId))];
    const assets = ids.length ? await tx.select().from(visualAssets).where(inArray(visualAssets.id, ids)) : [];
    const vers = ids.length ? await tx.select().from(visualAssetVersions).where(inArray(visualAssetVersions.assetId, ids)) : [];
    const sources: CompositionDTO["sources"] = {};
    for (const l of layers) {
      const asset = assets.find((x) => x.id === l.assetId);
      const v = vers.find((x) => x.assetId === l.assetId && x.version === (l.version ?? asset?.currentVersion));
      if (asset && v) sources[l.id] = { fileId: v.fileId, width: v.width, height: v.height, name: asset.name };
    }
    const [p] = c.projectId ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, c.projectId)) : [];
    const [ch] = c.channelId ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, c.channelId)) : [];
    const versions = await tx.select().from(visualCompositionVersions).where(eq(visualCompositionVersions.compositionId, c.id)).orderBy(desc(visualCompositionVersions.revision)).limit(50);
    return {
      id: c.id, name: c.name, width: c.width, height: c.height, background: c.background, layers, camera: Camera.parse(c.camera ?? {}), revision: c.revision,
      project: p ?? null, channel: ch ?? null, planId: c.planId, sources, versions: versions.map((v) => ({ revision: v.revision, note: v.note, createdAt: iso(v.createdAt)! })), updatedAt: iso(c.updatedAt)!,
    };
  }

  async listCompositions(a: Actor, f: { projectId?: string } = {}) {
    return this.tx(a, async (tx) => {
      const conds = [eq(visualCompositions.workspaceId, a.workspaceId), isNull(visualCompositions.archivedAt)];
      if (f.projectId) conds.push(eq(visualCompositions.projectId, f.projectId));
      const rows = await tx.select().from(visualCompositions).where(and(...conds)).orderBy(desc(visualCompositions.updatedAt)).limit(100);
      return rows.map((c) => ({ id: c.id, name: c.name, width: c.width, height: c.height, layers: (c.layers as unknown[]).length, revision: c.revision, updatedAt: iso(c.updatedAt)! }));
    });
  }

  async getComposition(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.compDTO(tx, await this.loadComp(tx, a, id)));
  }

  async createComposition(a: Actor, input: { name: string; width: number; height: number; background: string; projectId: string | null; channelId: string | null }, extra: { layers?: Layer[]; planId?: string | null } = {}) {
    const id = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input.projectId, input.channelId);
      const [c] = await tx.insert(visualCompositions).values({ workspaceId: a.workspaceId, ...input, layers: extra.layers ?? [], camera: Camera.parse({}), planId: extra.planId ?? null, createdBy: a.userId }).returning();
      await tx.insert(visualCompositionVersions).values({ workspaceId: a.workspaceId, compositionId: c!.id, revision: 1, snapshot: { name: c!.name, width: c!.width, height: c!.height, background: c!.background, layers: c!.layers, camera: c!.camera }, note: "Criada", createdBy: a.userId });
      return c!.id;
    });
    return this.getComposition(a, id);
  }

  /** Salvamento automático com controle de revisão (evita sobrescrever alterações de outra aba). */
  async saveComposition(a: Actor, id: string, input: { revision: number; name?: string; background?: string; width?: number; height?: number; layers?: Layer[]; camera?: Camera; checkpoint?: string }) {
    await this.tx(a, async (tx) => {
      const c = await this.loadComp(tx, a, id);
      if (c.revision !== input.revision) throw new VisualError("conflict", "A composição foi alterada em outro lugar. Recarregue para continuar.");
      if (input.layers) {
        const ids = [...new Set(input.layers.map((l) => l.assetId))];
        const found = ids.length ? await tx.select({ id: visualAssets.id }).from(visualAssets).where(and(inArray(visualAssets.id, ids), eq(visualAssets.workspaceId, a.workspaceId))) : [];
        if (found.length !== ids.length) throw new VisualError("validation_error", "Camada com recurso inválido.");
      }
      const next = { name: input.name ?? c.name, background: input.background ?? c.background, width: input.width ?? c.width, height: input.height ?? c.height, layers: input.layers ?? c.layers, camera: input.camera ?? c.camera };
      await tx.update(visualCompositions).set({ ...next, revision: c.revision + 1, updatedAt: new Date() }).where(eq(visualCompositions.id, id));
      if (input.checkpoint !== undefined) await tx.insert(visualCompositionVersions).values({ workspaceId: a.workspaceId, compositionId: id, revision: c.revision + 1, snapshot: next, note: input.checkpoint || "Versão salva", createdBy: a.userId });
    });
    return this.getComposition(a, id);
  }

  async restoreComposition(a: Actor, id: string, revision: number) {
    await this.tx(a, async (tx) => {
      const c = await this.loadComp(tx, a, id);
      const [v] = await tx.select().from(visualCompositionVersions).where(and(eq(visualCompositionVersions.compositionId, id), eq(visualCompositionVersions.revision, revision)));
      if (!v) throw new VisualError("not_found", "Versão não encontrada.");
      const s = v.snapshot as { name: string; width: number; height: number; background: string; layers: unknown; camera: unknown };
      await tx.update(visualCompositions).set({ ...s, revision: c.revision + 1, updatedAt: new Date() }).where(eq(visualCompositions.id, id));
      await tx.insert(visualCompositionVersions).values({ workspaceId: a.workspaceId, compositionId: id, revision: c.revision + 1, snapshot: s, note: `Restaurada da revisão ${revision}`, createdBy: a.userId });
    });
    return this.getComposition(a, id);
  }

  async duplicateComposition(a: Actor, id: string) {
    const c = await this.getComposition(a, id);
    return this.createComposition(a, { name: `${c.name} (cópia)`.slice(0, 120), width: c.width, height: c.height, background: c.background, projectId: c.project?.id ?? null, channelId: c.channel?.id ?? null }, { layers: c.layers, planId: c.planId });
  }

  async archiveComposition(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      await this.loadComp(tx, a, id);
      await tx.update(visualCompositions).set({ archivedAt: new Date() }).where(eq(visualCompositions.id, id));
    });
  }

  /** Renderização no servidor: imagem (PNG/JPEG/WebP) ou clipe de profundidade (MP4). */
  async render(a: Actor, id: string, input: { kind: "render" | "parallax"; format?: "png" | "jpeg" | "webp"; saveToLibrary?: boolean }) {
    const jobId = await this.tx(a, async (tx) => {
      const c = await this.loadComp(tx, a, id);
      if (!(c.layers as unknown[]).length) throw new VisualError("conflict", "Adicione ao menos uma camada antes de exportar.");
      const [j] = await tx.insert(visualJobs).values({ workspaceId: a.workspaceId, kind: input.kind, input: { format: input.format ?? "png", saveToLibrary: input.saveToLibrary ?? true, revision: c.revision }, compositionId: id, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  private async runRender(job: JobRow) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const input = job.input as { format: "png" | "jpeg" | "webp"; saveToLibrary: boolean };
    const { comp, sources } = await this.tx(a, async (tx) => {
      const c = await this.loadComp(tx, a, job.compositionId!);
      const dto = await this.compDTO(tx, c);
      const sources: Record<string, LayerSource> = {};
      for (const [layerId, s] of Object.entries(dto.sources)) sources[layerId] = { path: this.d.storage.localPath((await this.fileOf(tx, s.fileId)).storageKey), width: s.width, height: s.height };
      return { comp: dto, sources };
    });
    return this.withTmp(async (dir) => {
      if (job.kind === "parallax") {
        const out = join(dir, "clip.mp4");
        await renderParallax(comp, sources, out);
        const f = await this.storeFile(a, null, { path: out, name: `${comp.name}-profundidade.mp4`, mimeType: "video/mp4" });
        return { fileId: f.id };
      }
      const png = join(dir, "frame.png");
      await renderStill(comp, sources, png);
      let path = png;
      if (input.format !== "png") {
        path = join(dir, `frame.${input.format === "jpeg" ? "jpg" : "webp"}`);
        await convertImage(png, path, input.format);
      }
      const mime = `image/${input.format}`;
      if (!input.saveToLibrary) return { fileId: (await this.storeFile(a, null, { path, name: `${comp.name}.${input.format}`, mimeType: mime })).id };
      const assetId = await this.tx(a, async (tx) => {
        const [existing] = await tx.select().from(visualAssets).where(and(eq(visualAssets.workspaceId, a.workspaceId), eq(visualAssets.kind, "composition"), eq(visualAssets.planRef, `composition:${comp.id}`)));
        if (existing) return existing.id;
        const [n] = await tx.insert(visualAssets).values({ workspaceId: a.workspaceId, kind: "composition", name: comp.name, description: `Renderização da composição “${comp.name}”.`, projectId: comp.project?.id ?? null, channelId: comp.channel?.id ?? null, planRef: `composition:${comp.id}`, currentVersion: 0, createdBy: a.userId }).returning();
        return n!.id;
      });
      await this.addVersion(a, assetId, path, { name: `${comp.name}.${input.format}`, mimeType: mime, source: "render", operation: `revisão ${comp.revision}`, prompt: null, params: { compositionId: comp.id, revision: comp.revision } });
      const fileId = await this.tx(a, async (tx) => {
        const r = await this.loadAsset(tx, a, assetId);
        const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, assetId), eq(visualAssetVersions.version, r.currentVersion)));
        return v!.fileId;
      });
      return { assetIds: [assetId], fileId };
    });
  }

  /* ---------------- Scene Architect ---------------- */

  async planScenes(a: Actor, input: { source: string; mode: "scene" | "script"; projectId: string | null; channelId: string | null }) {
    const guidelines = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input.projectId, input.channelId);
      return this.channelVisual(tx, a, input.channelId, input.projectId);
    });
    const res = await this.d.core.core
      .execute(a, {
        agent: { kind: "system", slug: "scene-architect" },
        module: "visual",
        purpose: "visual.scene_plan",
        system: SCENE_SYSTEM,
        messages: [{ role: "user", content: [input.mode === "script" ? "Converta o ROTEIRO abaixo em uma sequência de cenas visuais (uma por trecho relevante)." : "Estruture a CENA descrita abaixo (uma cena, com alternativas).", guidelines ? `<identidade_visual_do_canal>\n${guidelines}\n</identidade_visual_do_canal>` : "", `<${input.mode === "script" ? "roteiro" : "descricao"} origem="usuário">\n${input.source}\n</${input.mode === "script" ? "roteiro" : "descricao"}>`].filter(Boolean).join("\n\n") }],
        schema: ScenePlanOutput,
        effort: "medium",
        maxTokens: 12_000,
      })
      .catch((e) => {
        throw new VisualError(e?.code === "insufficient_credits" ? "insufficient_credits" : e?.code === "ai_refused" ? "refused" : "unavailable", (e as Error).message);
      });
    const id = await this.tx(a, async (tx) => (await tx.insert(visualReports).values({ workspaceId: a.workspaceId, kind: "scene_plan", title: res.data.title, source: input.source.slice(0, 40_000), data: res.data, projectId: input.projectId, channelId: input.channelId, createdBy: a.userId }).returning())[0]!.id);
    return this.report(a, id);
  }

  async report(a: Actor, id: string): Promise<ReportDTO> {
    return this.tx(a, async (tx) => {
      const [r] = await tx.select().from(visualReports).where(and(eq(visualReports.id, id), eq(visualReports.workspaceId, a.workspaceId)));
      if (!r) throw new VisualError("not_found", "Relatório não encontrado.");
      return { id: r.id, kind: r.kind, title: r.title, source: r.source, data: r.data, projectId: r.projectId, channelId: r.channelId, createdAt: iso(r.createdAt)! };
    });
  }

  async listReports(a: Actor, kind: "scene_plan" | "direction") {
    return this.tx(a, async (tx) => (await tx.select().from(visualReports).where(and(eq(visualReports.workspaceId, a.workspaceId), eq(visualReports.kind, kind))).orderBy(desc(visualReports.createdAt)).limit(50)).map((r) => ({ id: r.id, title: r.title, createdAt: iso(r.createdAt)!, projectId: r.projectId, channelId: r.channelId })));
  }

  /** Reordenar as cenas de um plano (sequência do roteiro). */
  async reorderScenes(a: Actor, id: string, order: number[]) {
    await this.tx(a, async (tx) => {
      const [r] = await tx.select().from(visualReports).where(and(eq(visualReports.id, id), eq(visualReports.workspaceId, a.workspaceId), eq(visualReports.kind, "scene_plan")));
      if (!r) throw new VisualError("not_found", "Plano não encontrado.");
      const plan = ScenePlanOutput.parse(r.data);
      if (order.length !== plan.scenes.length || new Set(order).size !== order.length || order.some((i) => i >= plan.scenes.length)) throw new VisualError("validation_error", "Ordem inválida.");
      await tx.update(visualReports).set({ data: { ...plan, scenes: order.map((i) => plan.scenes[i]!) }, updatedAt: new Date() }).where(eq(visualReports.id, id));
    });
    return this.report(a, id);
  }

  /** Envia uma cena ao Studio: gera a cena inteira e/ou os elementos separáveis. */
  async generateFromPlan(a: Actor, planId: string, sceneIndex: number, opts: { what: "scene" | "elements" | "both"; engine: "image" | "vector" }) {
    const plan = await this.report(a, planId);
    const scene = ScenePlanOutput.parse(plan.data).scenes[sceneIndex];
    if (!scene) throw new VisualError("not_found", "Cena não encontrada.");
    const base = { engine: opts.engine, style: scene.style, lighting: scene.lighting, atmosphere: scene.atmosphere, composition: "", aspect: "16:9" as const, variations: 1, projectId: plan.projectId, channelId: plan.channelId, planId };
    const jobs: VisualJobDTO[] = [];
    if (opts.what !== "elements") jobs.push(...(await this.generate(a, { ...base, kind: "scene", name: scene.title, prompt: `${scene.fullScenePrompt}\nEnquadramento: ${scene.framing}. Composição: ${scene.composition}.`, transparent: false, planRef: `${sceneIndex}:scene` })));
    if (opts.what !== "scene")
      for (const [i, el] of scene.elements.entries())
        if (el.separate) jobs.push(...(await this.generate(a, { ...base, kind: el.kind, name: el.name, prompt: el.prompt, transparent: el.plane !== "background", aspect: el.plane === "background" ? "16:9" : "1:1", planRef: `${sceneIndex}:${i}` })));
    return jobs;
  }

  /** Monta uma composição com os recursos já gerados para a cena, posicionados por plano. */
  async composeFromPlan(a: Actor, planId: string, sceneIndex: number) {
    const plan = await this.report(a, planId);
    const scene = ScenePlanOutput.parse(plan.data).scenes[sceneIndex];
    if (!scene) throw new VisualError("not_found", "Cena não encontrada.");
    const assets = (await this.listAssets(a)).filter((x) => x.planId === planId && x.planRef?.startsWith(`${sceneIndex}:`));
    if (!assets.length) throw new VisualError("conflict", "Gere a cena ou os elementos antes de montar a composição.");
    const W = 1920;
    const H = 1080;
    const order = { background: 0, mid: 1, foreground: 2 } as const;
    const pick = assets.map((x) => {
      const idx = x.planRef!.split(":")[1]!;
      const el = idx === "scene" ? null : scene.elements[Number(idx)];
      return { x, plane: idx === "scene" ? ("background" as const) : (el?.plane ?? "mid") };
    }).sort((p, q) => order[p.plane] - order[q.plane]);
    let k = 0;
    const layers: Layer[] = pick.map(({ x, plane }) => {
      const ratio = x.current.width / x.current.height;
      const full = plane === "background";
      const h = full ? H : plane === "mid" ? H * 0.55 : H * 0.7;
      const w = full ? W : h * ratio;
      const lx = full ? 0 : plane === "mid" ? W * (0.3 + 0.2 * (k % 3)) - w / 2 : W * (0.2 + 0.6 * (k++ % 2)) - w / 2;
      return Layer.parse({ id: randomUUID().slice(0, 8), assetId: x.id, name: x.name, x: lx, y: full ? 0 : H - h - (plane === "mid" ? H * 0.12 : 0), width: w, height: full ? H : h, plane, depth: full ? 0.15 : plane === "mid" ? 0.5 : 1 });
    });
    return this.createComposition(a, { name: scene.title, width: W, height: H, background: "#000000", projectId: plan.projectId, channelId: plan.channelId }, { layers, planId });
  }

  /* ---------------- Visual Director ---------------- */

  async direction(a: Actor, input: { assetIds: string[]; channelId: string | null; notes: string }) {
    const { items, guidelines } = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, null, input.channelId);
      const rows = await tx.select().from(visualAssets).where(and(inArray(visualAssets.id, input.assetIds), eq(visualAssets.workspaceId, a.workspaceId)));
      if (rows.length !== new Set(input.assetIds).size) throw new VisualError("validation_error", "Recurso inválido.");
      const items: { name: string; kind: string; key: string }[] = [];
      for (const r of rows) {
        const [v] = await tx.select().from(visualAssetVersions).where(and(eq(visualAssetVersions.assetId, r.id), eq(visualAssetVersions.version, r.currentVersion)));
        items.push({ name: r.name, kind: r.kind, key: (await this.fileOf(tx, v!.fileId)).storageKey });
      }
      const channelId = input.channelId ?? rows.find((r) => r.channelId)?.channelId ?? null;
      return { items, guidelines: channelId ? await guidelinesForChannel(tx, { workspaceId: a.workspaceId, channelId, agentSlug: "visual-director", system: true }) : null };
    });
    const parts: AIContentPart[] = [];
    await this.withTmp(async (dir) => {
      for (const [i, it] of items.entries()) {
        const out = join(dir, `${i}.png`);
        await thumbnail(this.d.storage.localPath(it.key), out);
        parts.push({ type: "text", text: `Recurso ${i + 1}: “${it.name}” (${it.kind})` }, { type: "image", mediaType: "image/png", base64: (await readFile(out)).toString("base64") });
      }
    });
    parts.push({ type: "text", text: [guidelines ? `<identidade_visual_do_canal>\n${guidelines}\n</identidade_visual_do_canal>` : "Sem canal associado: avalie a coerência entre os recursos.", input.notes ? `<observacoes_do_usuario>${input.notes}</observacoes_do_usuario>` : ""].filter(Boolean).join("\n\n") });
    const res = await this.d.core.core
      .execute(a, { agent: { kind: "system", slug: "visual-director" }, module: "visual", purpose: "visual.direction", system: DIRECTOR_SYSTEM, messages: [{ role: "user", content: parts }], schema: DirectionOutput, tools: ["vision"], maxTokens: 6_000 })
      .catch((e) => {
        throw new VisualError(e?.code === "insufficient_credits" ? "insufficient_credits" : "unavailable", (e as Error).message);
      });
    const id = await this.tx(a, async (tx) => (await tx.insert(visualReports).values({ workspaceId: a.workspaceId, kind: "direction", title: `Revisão de ${items.length} recurso(s)`, source: items.map((i) => i.name).join(", "), data: res.data, channelId: input.channelId, createdBy: a.userId }).returning())[0]!.id);
    return this.report(a, id);
  }
}

export type { ScenePlan };
