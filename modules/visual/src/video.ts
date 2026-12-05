import { InsufficientCreditsError } from "@seo-master/billing";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { MAX_VIDEO_SEC, ScenePlanOutput, VideoTimeline, categoryOfMime, type AudioClip, type VideoDTO, type VideoScene } from "@seo-master/contracts";
import { channels, files, projectFiles, projects, visualCompositions, visualJobs, visualVideoVersions, visualVideos, type Tx } from "@seo-master/db";
import type { LayerSource } from "./imaging";
import { VisualError, VisualService, iso, type Actor, type JobRow } from "./service";
import { videoDuration } from "./timeline";
import { assembleVideo, probeAudio, renderScene } from "./videoRender";

type VideoRow = typeof visualVideos.$inferSelect;
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/ogg", "audio/webm", "audio/flac"]);
export const AUDIO_MIME = /^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|x-m4a|aac|ogg|webm|flac)$/;
const sid = () => randomUUID().slice(0, 8);

/**
 * Visual Studio com edição de vídeo (Fase 2): vídeos como sequência de cenas
 * (composições) com quadros-chave por camada, transições, faixas de áudio,
 * salvamento com revisão, versões e exportação MP4 assíncrona (ffmpeg).
 */
export class VideoStudioService extends VisualService {
  private async loadVideo(tx: Tx, a: Actor, id: string) {
    const [v] = await tx.select().from(visualVideos).where(and(eq(visualVideos.id, id), eq(visualVideos.workspaceId, a.workspaceId)));
    if (!v) throw new VisualError("not_found", "Vídeo não encontrado.");
    return v;
  }

  private async videoDTO(tx: Tx, a: Actor, v: VideoRow): Promise<VideoDTO> {
    const timeline = VideoTimeline.parse(v.timeline ?? {});
    const ids = [...new Set(timeline.scenes.map((s) => s.compositionId))];
    const compositions: VideoDTO["compositions"] = {};
    if (ids.length) {
      const rows = await tx.select().from(visualCompositions).where(and(inArray(visualCompositions.id, ids), eq(visualCompositions.workspaceId, a.workspaceId)));
      for (const r of rows) {
        const c = await this.compDTO(tx, r);
        compositions[c.id] = { id: c.id, name: c.name, width: c.width, height: c.height, background: c.background, layers: c.layers, camera: c.camera, sources: c.sources };
      }
    }
    const [p] = v.projectId ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, v.projectId)) : [];
    const [ch] = v.channelId ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, v.channelId)) : [];
    const versions = await tx.select().from(visualVideoVersions).where(eq(visualVideoVersions.videoId, v.id)).orderBy(desc(visualVideoVersions.revision)).limit(50);
    return {
      id: v.id, name: v.name, width: v.width, height: v.height, timeline, revision: v.revision, durationSec: videoDuration(timeline),
      project: p ?? null, channel: ch ?? null, planId: v.planId, compositions,
      versions: versions.map((x) => ({ revision: x.revision, note: x.note, createdAt: iso(x.createdAt)! })), updatedAt: iso(v.updatedAt)!,
    };
  }

  /** Composições e arquivos de áudio precisam pertencer ao workspace; duração dentro do limite. */
  private async validateTimeline(tx: Tx, a: Actor, tl: VideoTimeline) {
    const comps = [...new Set(tl.scenes.map((s) => s.compositionId))];
    if (comps.length) {
      const found = await tx.select({ id: visualCompositions.id }).from(visualCompositions).where(and(inArray(visualCompositions.id, comps), eq(visualCompositions.workspaceId, a.workspaceId)));
      if (found.length !== comps.length) throw new VisualError("validation_error", "Cena com composição inválida.");
    }
    const fids = [...new Set(tl.audio.map((c) => c.fileId))];
    if (fids.length) {
      const fs = await tx.select({ id: files.id, mimeType: files.mimeType }).from(files).where(and(inArray(files.id, fids), eq(files.workspaceId, a.workspaceId), isNull(files.deletedAt)));
      if (fs.length !== fids.length || fs.some((f) => !AUDIO_MIME.test(f.mimeType))) throw new VisualError("validation_error", "Faixa de áudio inválida.");
    }
    for (const c of tl.audio) if (c.trimStart + c.duration > c.sourceDuration + 0.05) throw new VisualError("validation_error", `O trecho de “${c.name}” passa do fim do arquivo.`);
    if (videoDuration(tl) > MAX_VIDEO_SEC) throw new VisualError("validation_error", `O vídeo pode ter no máximo ${MAX_VIDEO_SEC / 60} minutos.`);
    const ids = new Set<string>();
    for (const x of [...tl.scenes, ...tl.audio]) {
      if (ids.has(x.id)) throw new VisualError("validation_error", "Identificadores repetidos na linha do tempo.");
      ids.add(x.id);
    }
  }

  async listVideos(a: Actor) {
    return this.tx(a, async (tx) => {
      const rows = await tx.select().from(visualVideos).where(and(eq(visualVideos.workspaceId, a.workspaceId), isNull(visualVideos.archivedAt))).orderBy(desc(visualVideos.updatedAt)).limit(100);
      return rows.map((v) => {
        const tl = VideoTimeline.parse(v.timeline ?? {});
        return { id: v.id, name: v.name, width: v.width, height: v.height, scenes: tl.scenes.length, durationSec: videoDuration(tl), updatedAt: iso(v.updatedAt)! };
      });
    });
  }

  async getVideo(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.videoDTO(tx, a, await this.loadVideo(tx, a, id)));
  }

  async createVideo(a: Actor, input: { name: string; width: number; height: number; projectId: string | null; channelId: string | null; compositionIds: string[] }, extra: { scenes?: VideoScene[]; planId?: string | null } = {}) {
    const scenes: VideoScene[] = extra.scenes ?? input.compositionIds.map((cid, i) => ({ id: sid(), compositionId: cid, durationSec: 5, transition: { type: i ? "fade" : "cut", durationSec: 0.6 }, useCamera: false, animations: {} }));
    const timeline: VideoTimeline = { scenes, audio: [] };
    const id = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input.projectId, input.channelId);
      await this.validateTimeline(tx, a, timeline);
      const [v] = await tx.insert(visualVideos).values({ workspaceId: a.workspaceId, name: input.name, width: input.width, height: input.height, projectId: input.projectId, channelId: input.channelId, planId: extra.planId ?? null, timeline, createdBy: a.userId }).returning();
      await tx.insert(visualVideoVersions).values({ workspaceId: a.workspaceId, videoId: v!.id, revision: 1, snapshot: { name: v!.name, timeline }, note: "Criado", createdBy: a.userId });
      return v!.id;
    });
    return this.getVideo(a, id);
  }

  /** Salvamento automático com controle de revisão; `checkpoint` grava uma versão nomeada. */
  async saveVideo(a: Actor, id: string, input: { revision: number; name?: string; timeline?: VideoTimeline; checkpoint?: string }) {
    await this.tx(a, async (tx) => {
      const v = await this.loadVideo(tx, a, id);
      if (v.revision !== input.revision) throw new VisualError("conflict", "O vídeo foi alterado em outro lugar. Recarregue para continuar.");
      if (input.timeline) await this.validateTimeline(tx, a, input.timeline);
      const next = { name: input.name ?? v.name, timeline: input.timeline ?? v.timeline };
      await tx.update(visualVideos).set({ ...next, revision: v.revision + 1, updatedAt: new Date() }).where(eq(visualVideos.id, id));
      if (input.checkpoint !== undefined) await tx.insert(visualVideoVersions).values({ workspaceId: a.workspaceId, videoId: id, revision: v.revision + 1, snapshot: next, note: input.checkpoint || "Versão salva", createdBy: a.userId });
    });
    return this.getVideo(a, id);
  }

  async restoreVideo(a: Actor, id: string, revision: number) {
    await this.tx(a, async (tx) => {
      const v = await this.loadVideo(tx, a, id);
      const [ver] = await tx.select().from(visualVideoVersions).where(and(eq(visualVideoVersions.videoId, id), eq(visualVideoVersions.revision, revision)));
      if (!ver) throw new VisualError("not_found", "Versão não encontrada.");
      const snap = ver.snapshot as { name: string; timeline: unknown };
      const timeline = VideoTimeline.parse(snap.timeline);
      await this.validateTimeline(tx, a, timeline);
      await tx.update(visualVideos).set({ name: snap.name, timeline, revision: v.revision + 1, updatedAt: new Date() }).where(eq(visualVideos.id, id));
      await tx.insert(visualVideoVersions).values({ workspaceId: a.workspaceId, videoId: id, revision: v.revision + 1, snapshot: { name: snap.name, timeline }, note: `Restaurado da revisão ${revision}`, createdBy: a.userId });
    });
    return this.getVideo(a, id);
  }

  async duplicateVideo(a: Actor, id: string) {
    const v = await this.getVideo(a, id);
    return this.createVideo(a, { name: `${v.name} (cópia)`.slice(0, 120), width: v.width, height: v.height, projectId: v.project?.id ?? null, channelId: v.channel?.id ?? null, compositionIds: [] }, { scenes: v.timeline.scenes, planId: v.planId }).then(async (n) =>
      v.timeline.audio.length ? this.saveVideo(a, n.id, { revision: n.revision, timeline: { scenes: n.timeline.scenes, audio: v.timeline.audio } }) : n,
    );
  }

  async archiveVideo(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      await this.loadVideo(tx, a, id);
      await tx.update(visualVideos).set({ archivedAt: new Date() }).where(eq(visualVideos.id, id));
    });
  }

  /** Envio de narração, música ou efeito: duração real (ffprobe) e nova faixa no fim das do mesmo tipo. */
  async uploadAudio(a: Actor, id: string, input: { stream: Readable; name: string; mimeType: string; truncated: () => boolean }, kind: AudioClip["kind"]) {
    if (!AUDIO_TYPES.has(input.mimeType)) throw new VisualError("validation_error", "Envie MP3, WAV, M4A, AAC, OGG, WebM ou FLAC.");
    await this.tx(a, (tx) => this.loadVideo(tx, a, id));
    return this.withTmp(async (dir) => {
      const { pipeline } = await import("node:stream/promises");
      const { createWriteStream } = await import("node:fs");
      const path = join(dir, "audio");
      await pipeline(input.stream, createWriteStream(path));
      if (input.truncated()) throw new VisualError("validation_error", "Arquivo acima do limite de 50 MB.");
      let duration: number;
      try {
        ({ duration } = await probeAudio(path));
      } catch {
        throw new VisualError("validation_error", "O arquivo não contém áudio legível.");
      }
      const name = input.name.replace(/[\\/\0]/g, "_").slice(0, 120) || "audio";
      const mime = input.mimeType === "audio/mp3" ? "audio/mpeg" : input.mimeType === "audio/x-wav" || input.mimeType === "audio/wave" ? "audio/wav" : input.mimeType;
      const f = await this.storeFile(a, null, { path, name, mimeType: mime });
      const v = await this.getVideo(a, id);
      const start = Math.max(0, ...v.timeline.audio.filter((c) => c.kind === kind).map((c) => c.start + c.duration));
      const clip: AudioClip = { id: sid(), fileId: f.id, name, kind, start: Math.round(start * 100) / 100, trimStart: 0, duration: Math.round(Math.min(duration, MAX_VIDEO_SEC) * 1000) / 1000, sourceDuration: duration, volume: kind === "music" ? 0.35 : 1, fadeIn: 0, fadeOut: kind === "music" ? 1 : 0 };
      return this.saveVideo(a, id, { revision: v.revision, timeline: { scenes: v.timeline.scenes, audio: [...v.timeline.audio, clip] } });
    });
  }

  /** Adiciona como faixa de áudio um arquivo já existente (ex.: narração montada no Sentence Sync). */
  async addAudioFile(a: Actor, id: string, fileId: string, kind: AudioClip["kind"] = "narration") {
    const { path, name } = await this.tx(a, async (tx) => {
      await this.loadVideo(tx, a, id);
      const f = await this.fileOf(tx, fileId);
      if (f.workspaceId !== a.workspaceId || !AUDIO_MIME.test(f.mimeType)) throw new VisualError("validation_error", "O arquivo não é um áudio deste workspace.");
      return { path: this.d.storage.localPath(f.storageKey), name: f.name };
    });
    let duration: number;
    try {
      ({ duration } = await probeAudio(path));
    } catch {
      throw new VisualError("validation_error", "O arquivo não contém áudio legível.");
    }
    const v = await this.getVideo(a, id);
    const start = Math.max(0, ...v.timeline.audio.filter((c) => c.kind === kind).map((c) => c.start + c.duration));
    const clip: AudioClip = { id: sid(), fileId, name: name.slice(0, 200), kind, start: Math.round(start * 100) / 100, trimStart: 0, duration: Math.round(Math.min(duration, MAX_VIDEO_SEC) * 1000) / 1000, sourceDuration: duration, volume: 1, fadeIn: 0, fadeOut: 0 };
    return this.saveVideo(a, id, { revision: v.revision, timeline: { scenes: v.timeline.scenes, audio: [...v.timeline.audio, clip] } });
  }

  /** Exportação do vídeo completo (MP4 H.264 + AAC) como trabalho assíncrono. */
  async exportVideo(a: Actor, id: string) {
    const jobId = await this.tx(a, async (tx) => {
      const v = await this.loadVideo(tx, a, id);
      const tl = VideoTimeline.parse(v.timeline ?? {});
      if (!tl.scenes.length) throw new VisualError("conflict", "Adicione ao menos uma cena antes de exportar.");
      const active = await tx.select({ id: visualJobs.id }).from(visualJobs).where(and(eq(visualJobs.videoId, id), inArray(visualJobs.status, ["queued", "running"])));
      if (active.length) throw new VisualError("conflict", "Já existe uma exportação deste vídeo em andamento.");
      // Limite de vídeos do plano e créditos da tabela de renderização, antes de enfileirar.
      try {
        await this.d.credits.assertCanSpend(tx, a.workspaceId, { resource: "video" });
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new VisualError("insufficient_credits", e.message);
        throw e;
      }
      const [j] = await tx.insert(visualJobs).values({ workspaceId: a.workspaceId, kind: "video", input: { revision: v.revision, name: v.name }, videoId: id, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  protected override async runVideo(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const { video, sources, audio } = await this.tx(a, async (tx) => {
      const video = await this.videoDTO(tx, a, await this.loadVideo(tx, a, job.videoId!));
      const sources: Record<string, Record<string, LayerSource>> = {};
      for (const c of Object.values(video.compositions)) {
        sources[c.id] = {};
        for (const [layerId, s] of Object.entries(c.sources)) sources[c.id]![layerId] = { path: this.d.storage.localPath((await this.fileOf(tx, s.fileId)).storageKey), width: s.width, height: s.height };
      }
      const audio = [];
      for (const clip of video.timeline.audio) audio.push({ path: this.d.storage.localPath((await this.fileOf(tx, clip.fileId)).storageKey), clip });
      return { video, sources, audio };
    });
    const { scenes } = video.timeline;
    if (!scenes.length) throw new Error("O vídeo não tem cenas.");
    return this.withTmp(async (dir) => {
      const parts: string[] = [];
      for (const [i, s] of scenes.entries()) {
        if (signal.aborted) throw new Error("Cancelado.");
        const comp = video.compositions[s.compositionId];
        if (!comp) throw new Error(`A composição da cena ${i + 1} não existe mais.`);
        const out = join(dir, `cena-${i}.mp4`);
        await renderScene(comp, sources[comp.id] ?? {}, s, { W: video.width, H: video.height }, out, dir);
        parts.push(out);
      }
      if (signal.aborted) throw new Error("Cancelado.");
      const out = join(dir, "video.mp4");
      await assembleVideo(parts, scenes, audio, video.durationSec, out);
      const f = await this.storeFile(a, null, { path: out, name: `${video.name.replace(/[^\w\- ]+/g, "").trim() || "video"}.mp4`, mimeType: "video/mp4" });
      // Consumo registrado só com o vídeo pronto (falha/cancelamento não cobra). Idempotente por trabalho.
      await this.tx(a, (tx) => this.d.credits.chargeOperation?.(tx, a, "video", { purpose: "visual.video.export", refType: "visual_video", refId: job.videoId!, idempotencyKey: `video:${job.id}` }) ?? Promise.resolve(0));
      return { fileId: f.id, durationSec: video.durationSec, revision: video.revision };
    });
  }

  /** Vídeo a partir de uma proposta do Scene Architect: uma cena por composição montada (monta as que faltam, se houver recursos). */
  async videoFromPlan(a: Actor, planId: string) {
    const plan = await this.report(a, planId);
    const parsed = ScenePlanOutput.parse(plan.data);
    const existing = await this.tx(a, (tx) => tx.select().from(visualCompositions).where(and(eq(visualCompositions.workspaceId, a.workspaceId), eq(visualCompositions.planId, planId), isNull(visualCompositions.archivedAt))).orderBy(desc(visualCompositions.updatedAt)));
    const scenes: VideoScene[] = [];
    for (const [i, s] of parsed.scenes.entries()) {
      let comp = existing.find((c) => c.name === s.title)?.id;
      if (!comp) {
        try {
          comp = (await this.composeFromPlan(a, planId, i)).id;
        } catch (e) {
          if (!(e instanceof VisualError && e.code === "conflict")) throw e;
          continue;
        }
      }
      scenes.push({ id: sid(), compositionId: comp, durationSec: Math.min(60, Math.max(1, s.durationSec)), transition: { type: scenes.length ? "fade" : "cut", durationSec: 0.6 }, useCamera: true, animations: {} });
    }
    if (!scenes.length) throw new VisualError("conflict", "Nenhuma cena tem recursos gerados. Gere os elementos das cenas primeiro.");
    return this.createVideo(a, { name: parsed.title.slice(0, 120), width: 1920, height: 1080, projectId: plan.projectId, channelId: plan.channelId, compositionIds: [] }, { scenes, planId });
  }

  /** Envia um arquivo gerado (vídeo exportado, clipe) aos arquivos de um projeto. */
  async fileToProject(a: Actor, fileId: string, projectId: string) {
    await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, projectId, null);
      const f = await this.fileOf(tx, fileId);
      if (f.workspaceId !== a.workspaceId) throw new VisualError("not_found", "Arquivo não encontrado.");
      await tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId, fileId: f.id, category: categoryOfMime(f.mimeType), source: "upload", addedBy: a.userId }).onConflictDoNothing();
    });
  }
}
