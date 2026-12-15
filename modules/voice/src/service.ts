import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ELEVEN_STT_MODEL, TTSError, enforcesLanguage, type TTSModel, type TTSProvider, type TTSVoice } from "@seo-master/ai";
import type { AgentCoreService } from "@seo-master/agent-core";
import { InsufficientCreditsError, creditsFor, type CreditGate } from "@seo-master/billing";
import {
  AgentTaskOutput, Assembly, AudioMetrics, ExportApproval, Segmentation, ShortDoc, TakeTranscript, VoiceConfig, categoryOfMime,
  type AssemblyResult, type ScriptSourceDTO, type SegmentDTO, type SegmentStatus, type TakeDTO, type VoiceJobDTO, type VoiceProjectDTO, type VoiceReviewDTO, type VoiceStatusDTO,
} from "@seo-master/contracts";
import {
  agentConversations, agentMessages, asSystem, channels, files, projectFiles, projectTasks, projects, shortsProjects, taskResults, usageEvents, voiceFullTakes, voiceJobs, voiceProjects, voiceSegments, voiceTakes, withUser, type Database, type Tx,
} from "@seo-master/db";
import { analyzeAudio, assembleNarration, documentText, toSrt, wordsFromAlignment } from "./audio";
import { compareWords, normWords, splitScript, HARD_MAX } from "./split";

export type Actor = { userId: string; workspaceId: string };
export interface VoiceStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  localPath(key: string): string;
}
/** Integrações de saída (injetadas pela API para evitar dependência circular entre módulos). */
export type VoiceIntegrations = {
  addToVideo?: (a: Actor, videoId: string, fileId: string) => Promise<unknown>;
  addToShort?: (a: Actor, shortId: string, fileId: string) => Promise<unknown>;
};
export type VoiceDeps = { db: Database; tts: TTSProvider; credits: CreditGate; storage: VoiceStorage; integrations?: VoiceIntegrations; core?: AgentCoreService; log?: { error: (o: unknown, m?: string) => void }; concurrency?: number };

export type VoiceErrorCode = "not_found" | "conflict" | "validation_error" | "unavailable" | "insufficient_credits" | "budget_exceeded" | "provider_error" | "review_required";
export class VoiceError extends Error {
  constructor(readonly code: VoiceErrorCode, message: string) {
    super(message);
  }
}
export const VOICE_HTTP: Record<VoiceErrorCode, number> = { not_found: 404, conflict: 409, validation_error: 400, unavailable: 503, insufficient_credits: 402, budget_exceeded: 402, provider_error: 502, review_required: 409 };

type ProjectRow = typeof voiceProjects.$inferSelect;
type SegmentRow = typeof voiceSegments.$inferSelect;
type TakeRow = typeof voiceTakes.$inferSelect;
export type JobRow = typeof voiceJobs.$inferSelect;
type FullTakeRow = typeof voiceFullTakes.$inferSelect;
/** Texto da narração inteira: as frases atuais, com parágrafos preservados. */
export const fullTextOf = (segs: { text: string; paragraphEnd: boolean }[]) => segs.map((s, i) => s.text + (i === segs.length - 1 ? "" : s.paragraphEnd ? "\n\n" : " ")).join("").trim();
export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const MAX_SEGMENTS = 600;
const STATUS_LABEL: Record<SegmentStatus, string> = { missing: "Sem áudio", queued: "Na fila", generating: "Gerando", ready: "Pronto", outdated: "Desatualizado", review: "Nova versão para aprovar", error: "Erro" };
export { STATUS_LABEL };

/** Configuração efetiva de um segmento (própria ou a do projeto). */
const effective = (p: ProjectRow, s: SegmentRow) => VoiceConfig.parse(s.override ?? p.settings ?? {});
/** Impressão digital do que muda o áudio: texto, voz, modelo, idioma imposto e parâmetros. */
export function audioHash(text: string, c: VoiceConfig) {
  const lang = enforcesLanguage(c.modelId) ? c.languageCode : null;
  return createHash("sha256").update(JSON.stringify([text.trim(), c.voiceId, c.modelId, lang, c.params])).digest("hex");
}

/**
 * ElevenLabs Sentence Sync: roteiro → frases → áudio por frase (tomadas
 * versionadas), regeneração seletiva com aprovação, montagem contínua com
 * pausas e legendas, e revisão com medições reais e conferência por STT.
 */
export class VoiceService {
  private queue: string[] = [];
  private running = new Map<string, AbortController>();
  private loop: Promise<void> | null = null;
  private cache: { at: number; voices: TTSVoice[]; models: TTSModel[] } | null = null;

  constructor(protected readonly d: VoiceDeps) {}

  protected tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }
  protected async withTmp<T>(fn: (dir: string) => Promise<T>) {
    const dir = await mkdtemp(join(tmpdir(), "sm-voice-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  protected async storeFile(a: Actor, data: { buf: Buffer; name: string; mimeType: string }) {
    const id = randomUUID();
    const key = `${a.workspaceId}/${id}`;
    await this.d.storage.put(key, data.buf);
    await this.tx(a, (t) => t.insert(files).values({ id, workspaceId: a.workspaceId, uploadedBy: a.userId, name: data.name, mimeType: data.mimeType, size: data.buf.length, storageKey: key, sha256: createHash("sha256").update(data.buf).digest("hex") }));
    return id;
  }
  protected async fileOf(tx: Tx, a: Actor, fileId: string) {
    const [f] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, a.workspaceId)));
    if (!f || f.deletedAt) throw new VoiceError("not_found", "Arquivo não encontrado.");
    return f;
  }

  /* ---------------- Provedor ---------------- */

  async status(): Promise<VoiceStatusDTO> {
    const available = this.d.tts.available;
    let quota: VoiceStatusDTO["quota"] = null;
    if (available) quota = await this.d.tts.quota().catch(() => null);
    return {
      available,
      provider: this.d.tts.label,
      note: available
        ? "API oficial da ElevenLabs: vozes da sua conta, modelos, narração com tempos por caractere e transcrição (Speech-to-Text) para conferir a pronúncia. Clonagem de voz não é oferecida."
        : "ElevenLabs não configurada neste ambiente (ELEVENLABS_API_KEY ausente). Dá para preparar o roteiro e as frases; a geração de áudio fica bloqueada até a chave ser configurada.",
      quota,
    };
  }

  protected async catalog() {
    if (!this.d.tts.available) return { voices: [], models: [] };
    if (this.cache && Date.now() - this.cache.at < 5 * 60_000) return this.cache;
    try {
      const [voices, models] = await Promise.all([this.d.tts.voices(), this.d.tts.models()]);
      this.cache = { at: Date.now(), voices, models };
      return this.cache;
    } catch (e) {
      throw new VoiceError("provider_error", e instanceof Error ? e.message : "Falha ao consultar a ElevenLabs.");
    }
  }
  /** Só as vozes já disponíveis na conta (próprias, da biblioteca ou pré-definidas): nenhuma clonagem. */
  async voices() {
    return (await this.catalog()).voices;
  }
  async models() {
    return (await this.catalog()).models;
  }

  /* ---------------- Projetos ---------------- */

  protected async loadProject(tx: Tx, a: Actor, id: string) {
    const [p] = await tx.select().from(voiceProjects).where(and(eq(voiceProjects.id, id), eq(voiceProjects.workspaceId, a.workspaceId)));
    if (!p) throw new VoiceError("not_found", "Narração não encontrada.");
    return p;
  }
  protected async checkRefs(tx: Tx, a: Actor, projectId?: string | null, channelId?: string | null) {
    if (projectId) {
      const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, a.workspaceId)));
      if (!p) throw new VoiceError("validation_error", "Projeto inválido.");
    }
    if (channelId) {
      const [c] = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.id, channelId), eq(channels.workspaceId, a.workspaceId)));
      if (!c) throw new VoiceError("validation_error", "Canal inválido.");
    }
  }
  protected async segRows(tx: Tx, pid: string) {
    return tx.select().from(voiceSegments).where(and(eq(voiceSegments.voiceProjectId, pid), isNull(voiceSegments.removedAt))).orderBy(asc(voiceSegments.position));
  }

  protected takeDTO(t: TakeRow | FullTakeRow, current: boolean): TakeDTO {
    const al = t.alignment as { characters: string[]; starts: number[]; ends: number[] } | null;
    return {
      id: t.id, version: t.version, text: t.text, config: VoiceConfig.parse(t.settings), fileId: t.fileId, durationMs: t.durationMs, status: t.status, current, characters: t.characters, credits: t.credits,
      metrics: t.metrics ? AudioMetrics.parse(t.metrics) : null, transcript: t.transcript ? TakeTranscript.parse(t.transcript) : null, words: wordsFromAlignment(al), createdAt: iso(t.createdAt)!,
    };
  }

  protected async projectDTO(tx: Tx, a: Actor, p: ProjectRow): Promise<VoiceProjectDTO> {
    const segs = await this.segRows(tx, p.id);
    const ids = segs.map((s) => s.id);
    const takes = ids.length ? await tx.select().from(voiceTakes).where(inArray(voiceTakes.segmentId, ids)).orderBy(desc(voiceTakes.version)) : [];
    const jobs = ids.length ? await tx.select().from(voiceJobs).where(and(eq(voiceJobs.voiceProjectId, p.id), inArray(voiceJobs.status, ["queued", "running"]))) : [];
    const asm = Assembly.parse(p.assembly ?? {});
    const settings = VoiceConfig.parse(p.settings ?? {});
    const totals = { segments: segs.length, ready: 0, missing: 0, outdated: 0, review: 0, durationMs: 0, pendingChars: 0, estimatedCredits: 0 };
    const segments: SegmentDTO[] = segs.map((s, i) => {
      const cfg = effective(p, s);
      const mine = takes.filter((t) => t.segmentId === s.id);
      const cur = mine.find((t) => t.id === s.currentTakeId) ?? null;
      const cand = mine.find((t) => t.status === "candidate" && t.id !== s.currentTakeId) ?? null;
      const job = jobs.find((j) => j.segmentId === s.id && j.kind === "generate");
      const fresh = cur ? cur.hash === audioHash(s.text, cfg) : false;
      const status: SegmentStatus = job ? (job.status === "running" ? "generating" : "queued") : cand ? "review" : !cur ? (s.lastError ? "error" : "missing") : fresh ? "ready" : "outdated";
      if (status === "ready") totals.ready++;
      if (status === "review") totals.review++;
      if (!cur) totals.missing++;
      else if (!fresh) totals.outdated++;
      if (cur) totals.durationMs += cur.durationMs;
      if (!cur || !fresh) {
        totals.pendingChars += s.text.length;
        totals.estimatedCredits += creditsFor({ model: cfg.modelId, inputTokens: s.text.length, outputTokens: 0 });
      }
      return {
        id: s.id, number: i + 1, text: s.text, originalText: s.originalText, edited: s.text !== s.originalText, pauseAfterMs: s.pauseAfterMs,
        effectivePauseMs: s.pauseAfterMs ?? (s.paragraphEnd ? asm.paragraphPauseMs : asm.sentencePauseMs), paragraphEnd: s.paragraphEnd,
        override: s.override ? VoiceConfig.parse(s.override) : null, voiceName: cfg.voiceName || (cfg.voiceId ? cfg.voiceId : "Sem voz"), status,
        current: cur ? this.takeDTO(cur, true) : null, candidate: cand ? this.takeDTO(cand, false) : null, takes: mine.length, lastError: s.lastError,
      };
    });
    const [pr] = p.projectId ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, p.projectId)) : [];
    const [ch] = p.channelId ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, p.channelId)) : [];
    // Narração inteira (Voiceover Architect)
    const fullText = fullTextOf(segs);
    const fulls = await tx.select().from(voiceFullTakes).where(eq(voiceFullTakes.voiceProjectId, p.id)).orderBy(desc(voiceFullTakes.version));
    const fcur = fulls.find((t) => t.id === p.currentFullTakeId) ?? null;
    const fcand = fulls.find((t) => t.status === "candidate" && t.id !== p.currentFullTakeId) ?? null;
    const fjob = (await tx.select().from(voiceJobs).where(and(eq(voiceJobs.voiceProjectId, p.id), eq(voiceJobs.kind, "full"))).orderBy(desc(voiceJobs.createdAt)).limit(1))[0];
    const ffresh = fcur ? fcur.hash === audioHash(fullText, settings) : false;
    const fbusy = fjob && ["queued", "running"].includes(fjob.status) ? fjob : null;
    const ferror = fjob?.status === "failed" && (!fcur || fjob.createdAt > fcur.createdAt) ? fjob.error : null;
    const fstatus = fbusy ? (fbusy.status === "running" ? "generating" : "queued") : fcand ? "review" : !fcur ? (ferror ? "error" : "missing") : ffresh ? "ready" : "outdated";
    const [sp] = await tx.select({ n: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` }).from(usageEvents).where(and(eq(usageEvents.workspaceId, p.workspaceId), eq(usageEvents.refType, "voice_project"), eq(usageEvents.refId, p.id)));
    const lastAsm = (await tx.select().from(voiceJobs).where(and(eq(voiceJobs.voiceProjectId, p.id), eq(voiceJobs.kind, "assemble"), eq(voiceJobs.status, "done"))).orderBy(desc(voiceJobs.createdAt)).limit(1))[0];
    const asmRes = lastAsm?.result as AssemblyResult | undefined;
    const outputs: VoiceProjectDTO["outputs"] = [];
    if (fcur) outputs.push({ kind: "full", fileId: fcur.fileId, srtFileId: null, durationMs: fcur.durationMs, label: `Narração inteira v${fcur.version}`, createdAt: iso(fcur.createdAt)! });
    if (asmRes) outputs.push({ kind: "assembly", fileId: asmRes.fileId, srtFileId: asmRes.srtFileId, durationMs: asmRes.durationMs, label: `Montagem frase a frase (${asmRes.format.toUpperCase()})`, createdAt: iso(lastAsm!.finishedAt ?? lastAsm!.createdAt)! });
    const approval = p.exportApproval ? ExportApproval.safeParse(p.exportApproval).data ?? null : null;
    return {
      full: { status: fstatus, text: fullText, chars: fullText.length, estimatedCredits: fullText ? creditsFor({ model: settings.modelId, inputTokens: fullText.length, outputTokens: 0 }) : 0, current: fcur ? this.takeDTO(fcur, true) : null, candidate: fcand ? this.takeDTO(fcand, false) : null, takes: fulls.length, lastError: ferror },
      budget: { limit: p.budgetCredits, spent: sp?.n ?? 0 },
      exportApproval: approval && outputs.some((o) => o.fileId === approval.fileId) ? approval : null,
      outputs,
      id: p.id, name: p.name, script: p.script, source: p.source as VoiceProjectDTO["source"], sourceRef: p.sourceRef, project: pr ?? null, channel: ch ?? null,
      settings, segmentation: Segmentation.parse(p.segmentation ?? {}), assembly: asm, revision: p.revision, segments, totals, updatedAt: iso(p.updatedAt)!,
    };
  }

  async list(a: Actor, f: { projectId?: string } = {}) {
    return this.tx(a, async (tx) => {
      const conds = [eq(voiceProjects.workspaceId, a.workspaceId), isNull(voiceProjects.archivedAt)];
      if (f.projectId) conds.push(eq(voiceProjects.projectId, f.projectId));
      const rows = await tx.select().from(voiceProjects).where(and(...conds)).orderBy(desc(voiceProjects.updatedAt)).limit(100);
      const counts = rows.length
        ? await tx.select({ id: voiceSegments.voiceProjectId, n: sql<number>`count(*)::int`, done: sql<number>`count(${voiceSegments.currentTakeId})::int` }).from(voiceSegments).where(and(inArray(voiceSegments.voiceProjectId, rows.map((r) => r.id)), isNull(voiceSegments.removedAt))).groupBy(voiceSegments.voiceProjectId)
        : [];
      return rows.map((r) => ({ id: r.id, name: r.name, voiceName: VoiceConfig.parse(r.settings ?? {}).voiceName, segments: counts.find((c) => c.id === r.id)?.n ?? 0, withAudio: counts.find((c) => c.id === r.id)?.done ?? 0, updatedAt: iso(r.updatedAt)! }));
    });
  }

  async get(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.projectDTO(tx, a, await this.loadProject(tx, a, id)));
  }

  async create(a: Actor, input: { name: string; script: string; source: VoiceProjectDTO["source"]; sourceRef: string | null; projectId: string | null; channelId: string | null; settings?: VoiceConfig; segmentation?: Segmentation }) {
    const id = await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, input.projectId, input.channelId);
      const [p] = await tx.insert(voiceProjects).values({ workspaceId: a.workspaceId, name: input.name, projectId: input.projectId, channelId: input.channelId, source: input.source, sourceRef: input.sourceRef, script: "", settings: VoiceConfig.parse(input.settings ?? {}), segmentation: Segmentation.parse(input.segmentation ?? {}), assembly: Assembly.parse({}), createdBy: a.userId }).returning();
      return p!.id;
    });
    if (input.script.trim()) await this.split(a, id, { script: input.script });
    return this.get(a, id);
  }

  async update(a: Actor, id: string, p: { name?: string; settings?: VoiceConfig; segmentation?: Segmentation; assembly?: Assembly; projectId?: string | null; channelId?: string | null; archived?: boolean }) {
    await this.tx(a, async (tx) => {
      const cur = await this.loadProject(tx, a, id);
      await this.checkRefs(tx, a, p.projectId, p.channelId);
      const set: Partial<ProjectRow> = { revision: cur.revision + 1, updatedAt: new Date() };
      if (p.name !== undefined) set.name = p.name;
      if (p.settings) set.settings = p.settings;
      if (p.segmentation) set.segmentation = p.segmentation;
      if (p.assembly) set.assembly = p.assembly;
      if (p.projectId !== undefined) set.projectId = p.projectId;
      if (p.channelId !== undefined) set.channelId = p.channelId;
      if (p.archived !== undefined) set.archivedAt = p.archived ? new Date() : null;
      await tx.update(voiceProjects).set(set).where(eq(voiceProjects.id, id));
    });
    return this.get(a, id);
  }

  protected async touch(tx: Tx, id: string) {
    await tx.update(voiceProjects).set({ revision: sql`${voiceProjects.revision} + 1`, updatedAt: new Date() }).where(eq(voiceProjects.id, id));
  }
  protected async renumber(tx: Tx, pid: string, ordered: string[]) {
    for (const [i, sid] of ordered.entries()) await tx.update(voiceSegments).set({ position: i, updatedAt: new Date() }).where(eq(voiceSegments.id, sid));
    void pid;
  }

  /**
   * (Re)divide o roteiro. Frases com texto idêntico a um segmento existente
   * reaproveitam esse segmento — e seus áudios e versões; as demais ficam
   * guardadas como removidas (com o histórico), nunca apagadas.
   */
  async split(a: Actor, id: string, input: { script: string; segmentation?: Segmentation; source?: VoiceProjectDTO["source"]; sourceRef?: string | null }) {
    await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, id);
      const seg = Segmentation.parse(input.segmentation ?? p.segmentation ?? {});
      const pieces = splitScript(input.script, seg);
      if (!pieces.length) throw new VoiceError("validation_error", "O roteiro não tem texto para narrar.");
      if (pieces.length > MAX_SEGMENTS) throw new VoiceError("validation_error", `O roteiro gerou ${pieces.length} segmentos; o limite é ${MAX_SEGMENTS}. Divida em mais de uma narração ou aumente o tamanho-alvo.`);
      const existing = await this.segRows(tx, id);
      const pool = new Map<string, SegmentRow[]>();
      for (const s of existing) pool.set(s.text, [...(pool.get(s.text) ?? []), s]);
      const keep = new Set<string>();
      for (const [i, piece] of pieces.entries()) {
        const reuse = pool.get(piece.text)?.shift();
        if (reuse) {
          keep.add(reuse.id);
          await tx.update(voiceSegments).set({ position: i, paragraphEnd: piece.paragraphEnd, updatedAt: new Date() }).where(eq(voiceSegments.id, reuse.id));
        } else await tx.insert(voiceSegments).values({ workspaceId: a.workspaceId, voiceProjectId: id, position: i, originalText: piece.text, text: piece.text, paragraphEnd: piece.paragraphEnd });
      }
      const drop = existing.filter((s) => !keep.has(s.id)).map((s) => s.id);
      if (drop.length) await tx.update(voiceSegments).set({ removedAt: new Date() }).where(inArray(voiceSegments.id, drop));
      await tx.update(voiceProjects).set({ script: input.script, segmentation: seg, ...(input.source ? { source: input.source, sourceRef: input.sourceRef ?? null } : {}), revision: p.revision + 1, updatedAt: new Date() }).where(eq(voiceProjects.id, id));
    });
    return this.get(a, id);
  }

  /* ---------------- Segmentos ---------------- */

  protected async loadSeg(tx: Tx, a: Actor, sid: string) {
    const [s] = await tx.select().from(voiceSegments).where(and(eq(voiceSegments.id, sid), eq(voiceSegments.workspaceId, a.workspaceId), isNull(voiceSegments.removedAt)));
    if (!s) throw new VoiceError("not_found", "Frase não encontrada.");
    return s;
  }

  async patchSegment(a: Actor, sid: string, p: { text?: string; pauseAfterMs?: number | null; override?: VoiceConfig | null }) {
    if (p.text && p.text.length > HARD_MAX) throw new VoiceError("validation_error", `Cada frase pode ter até ${HARD_MAX} caracteres. Separe-a em duas.`);
    const pid = await this.tx(a, async (tx) => {
      const s = await this.loadSeg(tx, a, sid);
      await tx.update(voiceSegments).set({ ...(p.text !== undefined ? { text: p.text } : {}), ...(p.pauseAfterMs !== undefined ? { pauseAfterMs: p.pauseAfterMs } : {}), ...(p.override !== undefined ? { override: p.override } : {}), updatedAt: new Date() }).where(eq(voiceSegments.id, sid));
      await this.touch(tx, s.voiceProjectId);
      return s.voiceProjectId;
    });
    return this.get(a, pid);
  }

  /** Separa uma frase em duas no ponto indicado; a original mantém a primeira parte e o histórico. */
  async splitSegment(a: Actor, sid: string, at: number) {
    const pid = await this.tx(a, async (tx) => {
      const s = await this.loadSeg(tx, a, sid);
      // Nunca no meio de uma palavra: ajusta para o espaço mais próximo.
      if (at > 0 && at < s.text.length && /\S/.test(s.text[at - 1]!) && /\S/.test(s.text[at]!)) {
        const back = s.text.lastIndexOf(" ", at), fwd = s.text.indexOf(" ", at);
        at = back < 0 ? fwd : fwd < 0 ? back : at - back <= fwd - at ? back : fwd;
      }
      const first = s.text.slice(0, at).trim(), second = s.text.slice(at).trim();
      if (!first || !second) throw new VoiceError("validation_error", "Escolha um ponto no meio da frase.");
      const segs = await this.segRows(tx, s.voiceProjectId);
      const [n] = await tx.insert(voiceSegments).values({ workspaceId: a.workspaceId, voiceProjectId: s.voiceProjectId, position: s.position + 1, originalText: second, text: second, paragraphEnd: s.paragraphEnd, pauseAfterMs: s.pauseAfterMs, override: s.override }).returning();
      await tx.update(voiceSegments).set({ text: first, paragraphEnd: false, pauseAfterMs: null, updatedAt: new Date() }).where(eq(voiceSegments.id, sid));
      const order = segs.map((x) => x.id);
      order.splice(order.indexOf(sid) + 1, 0, n!.id);
      await this.renumber(tx, s.voiceProjectId, order);
      await this.touch(tx, s.voiceProjectId);
      return s.voiceProjectId;
    });
    return this.get(a, pid);
  }

  /** Une frases consecutivas na primeira; as outras ficam guardadas como removidas. */
  async merge(a: Actor, pid: string, ids: string[]) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      const segs = await this.segRows(tx, pid);
      const idx = ids.map((x) => segs.findIndex((s) => s.id === x)).sort((x, y) => x - y);
      if (idx.length < 2 || idx.some((i) => i < 0) || idx.some((v, k) => k > 0 && v !== idx[k - 1]! + 1)) throw new VoiceError("validation_error", "Selecione frases vizinhas para unir.");
      const group = idx.map((i) => segs[i]!);
      const text = group.map((s) => s.text).join(" ");
      if (text.length > HARD_MAX) throw new VoiceError("validation_error", `A frase unida passaria de ${HARD_MAX} caracteres.`);
      await tx.update(voiceSegments).set({ text, paragraphEnd: group.at(-1)!.paragraphEnd, pauseAfterMs: group.at(-1)!.pauseAfterMs, updatedAt: new Date() }).where(eq(voiceSegments.id, group[0]!.id));
      await tx.update(voiceSegments).set({ removedAt: new Date() }).where(inArray(voiceSegments.id, group.slice(1).map((s) => s.id)));
      await this.renumber(tx, pid, segs.filter((s) => !group.slice(1).includes(s)).map((s) => s.id));
      await this.touch(tx, pid);
    });
    return this.get(a, pid);
  }

  async reorder(a: Actor, pid: string, ids: string[]) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      const segs = await this.segRows(tx, pid);
      if (ids.length !== segs.length || new Set(ids).size !== ids.length || ids.some((x) => !segs.find((s) => s.id === x))) throw new VoiceError("validation_error", "A nova ordem precisa conter todas as frases uma vez.");
      await this.renumber(tx, pid, ids);
      await this.touch(tx, pid);
    });
    return this.get(a, pid);
  }

  async insertSegment(a: Actor, pid: string, input: { afterId: string | null; text: string }) {
    await this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      const segs = await this.segRows(tx, pid);
      if (segs.length >= MAX_SEGMENTS) throw new VoiceError("validation_error", `Limite de ${MAX_SEGMENTS} frases.`);
      const at = input.afterId ? segs.findIndex((s) => s.id === input.afterId) + 1 : 0;
      if (input.afterId && at === 0) throw new VoiceError("not_found", "Frase de referência não encontrada.");
      const [n] = await tx.insert(voiceSegments).values({ workspaceId: a.workspaceId, voiceProjectId: pid, position: at, originalText: input.text, text: input.text }).returning();
      const order = segs.map((s) => s.id);
      order.splice(at, 0, n!.id);
      await this.renumber(tx, pid, order);
      await this.touch(tx, pid);
    });
    return this.get(a, pid);
  }

  async removeSegment(a: Actor, sid: string) {
    const pid = await this.tx(a, async (tx) => {
      const s = await this.loadSeg(tx, a, sid);
      await tx.update(voiceSegments).set({ removedAt: new Date() }).where(eq(voiceSegments.id, sid));
      await this.renumber(tx, s.voiceProjectId, (await this.segRows(tx, s.voiceProjectId)).map((x) => x.id));
      await this.touch(tx, s.voiceProjectId);
      return s.voiceProjectId;
    });
    return this.get(a, pid);
  }

  /** Histórico de versões (tomadas) de uma frase. */
  async takes(a: Actor, sid: string) {
    return this.tx(a, async (tx) => {
      const s = await this.loadSeg(tx, a, sid);
      const rows = await tx.select().from(voiceTakes).where(eq(voiceTakes.segmentId, sid)).orderBy(desc(voiceTakes.version));
      return rows.map((t) => this.takeDTO(t, t.id === s.currentTakeId));
    });
  }

  /** Aprovar uma tomada: vira o áudio da frase (também serve para restaurar uma versão anterior). */
  async approveTake(a: Actor, takeId: string) {
    const pid = await this.tx(a, async (tx) => {
      const [t] = await tx.select().from(voiceTakes).where(and(eq(voiceTakes.id, takeId), eq(voiceTakes.workspaceId, a.workspaceId)));
      if (!t) throw new VoiceError("not_found", "Versão não encontrada.");
      const s = await this.loadSeg(tx, a, t.segmentId);
      await tx.update(voiceTakes).set({ status: "approved" }).where(eq(voiceTakes.id, takeId));
      await tx.update(voiceSegments).set({ currentTakeId: takeId, lastError: null, updatedAt: new Date() }).where(eq(voiceSegments.id, s.id));
      await this.touch(tx, s.voiceProjectId);
      return s.voiceProjectId;
    });
    return this.get(a, pid);
  }

  async discardTake(a: Actor, takeId: string) {
    const pid = await this.tx(a, async (tx) => {
      const [t] = await tx.select().from(voiceTakes).where(and(eq(voiceTakes.id, takeId), eq(voiceTakes.workspaceId, a.workspaceId)));
      if (!t) throw new VoiceError("not_found", "Versão não encontrada.");
      const s = await this.loadSeg(tx, a, t.segmentId);
      if (s.currentTakeId === takeId) throw new VoiceError("conflict", "A versão em uso não pode ser descartada; aprove outra antes.");
      await tx.update(voiceTakes).set({ status: "discarded" }).where(eq(voiceTakes.id, takeId));
      await this.touch(tx, s.voiceProjectId);
      return s.voiceProjectId;
    });
    return this.get(a, pid);
  }

  /** Limite de créditos da narração: gasto registrado + estimativa da operação não pode passar do limite. */
  protected async assertBudget(tx: Tx, a: Actor, p: ProjectRow, estimate: number, resource: "voice" | "audio" = "voice") {
    try {
      await this.d.credits.assertCanSpend(tx, a.workspaceId, { resource, estimate });
    } catch (e) {
      if (e instanceof InsufficientCreditsError) throw new VoiceError("insufficient_credits", e.message);
      throw e;
    }
    if (p.budgetCredits == null) return;
    const [sp] = await tx.select({ n: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` }).from(usageEvents).where(and(eq(usageEvents.workspaceId, a.workspaceId), eq(usageEvents.refType, "voice_project"), eq(usageEvents.refId, p.id)));
    const spent = sp?.n ?? 0;
    if (spent + estimate > p.budgetCredits) throw new VoiceError("budget_exceeded", `Limite de créditos desta narração: ${p.budgetCredits}. Já usados: ${spent}; esta operação estima ${estimate}. Aumente o limite para continuar.`);
  }

  /** Exportar (baixar, enviar ao projeto, vídeo ou Short) só depois da revisão aprovada para aquele arquivo. */
  protected async assertExportable(tx: Tx, a: Actor, fileId: string) {
    const rows = await tx.select({ id: voiceProjects.id, approval: voiceProjects.exportApproval }).from(voiceProjects).where(and(eq(voiceProjects.workspaceId, a.workspaceId), sql`(${voiceProjects.exportApproval}->>'fileId' = ${fileId} or ${voiceProjects.exportApproval}->>'srtFileId' = ${fileId})`));
    if (!rows.length) throw new VoiceError("review_required", "Revise e aprove a narração antes de exportar (aba Revisão e exportação).");
  }
  async assertDownloadable(a: Actor, fileId: string) {
    await this.tx(a, (tx) => this.assertExportable(tx, a, fileId));
  }

  /* ---------------- Geração (assíncrona) ---------------- */

  /**
   * Enfileira a geração. Sem ids: só frases sem áudio ou desatualizadas (as que
   * não mudaram nunca são geradas de novo). Com `force`: nova versão das frases
   * escolhidas (Regenerar Frase) — vira candidata e só substitui após aprovação.
   */
  async generate(a: Actor, pid: string, input: { segmentIds?: string[]; force?: boolean }) {
    // Dono primeiro: projeto alheio é 404, mesmo sem a ElevenLabs configurada (Bloco 33).
    await this.tx(a, (tx) => this.loadProject(tx, a, pid));
    if (!this.d.tts.available) throw new VoiceError("unavailable", "ElevenLabs não configurada (ELEVENLABS_API_KEY ausente).");
    const models = await this.models();
    const ids = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      const dto = await this.projectDTO(tx, a, p);
      const busy = new Set(dto.segments.filter((s) => s.status === "queued" || s.status === "generating").map((s) => s.id));
      if (input.segmentIds?.some((x) => !dto.segments.find((s) => s.id === x))) throw new VoiceError("not_found", "Frase não encontrada.");
      const targets = dto.segments.filter((s) => !busy.has(s.id) && (input.segmentIds ? input.segmentIds.includes(s.id) && (input.force || s.status !== "ready") : ["missing", "outdated", "error"].includes(s.status)));
      if (!targets.length) return [];
      const segs = await this.segRows(tx, pid);
      for (const t of targets) {
        const cfg = effective(p, segs.find((s) => s.id === t.id)!);
        if (!cfg.voiceId) throw new VoiceError("validation_error", `Escolha uma voz antes de gerar (frase ${t.number}).`);
        const m = models.find((x) => x.id === cfg.modelId);
        if (!m) throw new VoiceError("validation_error", `Modelo “${cfg.modelId}” indisponível na conta ElevenLabs.`);
        if (t.text.length > Math.min(m.maxChars, HARD_MAX)) throw new VoiceError("validation_error", `A frase ${t.number} passa do limite do modelo.`);
      }
      await this.assertBudget(tx, a, p, targets.reduce((n, t) => n + creditsFor({ model: effective(p, segs.find((s) => s.id === t.id)!).modelId, inputTokens: t.text.length, outputTokens: 0 }), 0));
      const rows = await tx.insert(voiceJobs).values(targets.map((t) => ({ workspaceId: a.workspaceId, voiceProjectId: pid, segmentId: t.id, kind: "generate" as const, input: { force: Boolean(input.force), number: t.number }, createdBy: a.userId }))).returning();
      await tx.update(voiceSegments).set({ lastError: null }).where(inArray(voiceSegments.id, targets.map((t) => t.id)));
      return rows.map((r) => r.id);
    });
    ids.forEach((id) => this.enqueue(id));
    return this.jobsByIds(a, ids);
  }

  private async runGenerate(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const force = Boolean((job.input as { force?: boolean }).force);
    const ctx = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, job.voiceProjectId);
      const segs = await this.segRows(tx, p.id);
      const i = segs.findIndex((s) => s.id === job.segmentId);
      if (i < 0) throw new Error("A frase foi removida.");
      const s = segs[i]!;
      const cfg = effective(p, s);
      const hash = audioHash(s.text, cfg);
      const reuse = force ? null : (await tx.select().from(voiceTakes).where(and(eq(voiceTakes.segmentId, s.id), eq(voiceTakes.hash, hash))).orderBy(desc(voiceTakes.version)).limit(1))[0];
      const [row] = await tx.select({ max: sql<number>`coalesce(max(${voiceTakes.version}), 0)::int` }).from(voiceTakes).where(eq(voiceTakes.segmentId, s.id));
      return { p, s, cfg, hash, reuse, next: (row?.max ?? 0) + 1, number: i + 1, prev: segs[i - 1]?.text ?? "", after: segs[i + 1]?.text ?? "" };
    });
    if (ctx.reuse) {
      // Mesmo texto e configuração de uma versão já gerada: reaproveita, sem custo.
      await this.tx(a, async (tx) => {
        if (!ctx.s.currentTakeId) await tx.update(voiceSegments).set({ currentTakeId: ctx.reuse!.id }).where(eq(voiceSegments.id, ctx.s.id));
        else if (ctx.s.currentTakeId !== ctx.reuse!.id) {
          await this.supersede(tx, ctx.s.id, ctx.reuse!.id);
          await tx.update(voiceTakes).set({ status: "candidate" }).where(eq(voiceTakes.id, ctx.reuse!.id));
        }
        await this.touch(tx, ctx.p.id);
      });
      return { takeId: ctx.reuse.id, reused: true, credits: 0 };
    }
    try {
      const res = await this.d.tts.speak({ voiceId: ctx.cfg.voiceId!, modelId: ctx.cfg.modelId, text: ctx.s.text, languageCode: ctx.cfg.languageCode, settings: ctx.cfg.params, previousText: ctx.prev.slice(-300), nextText: ctx.after.slice(0, 300), signal });
      const metrics = await this.withTmp(async (dir) => {
        const path = join(dir, "take.mp3");
        await writeFile(path, res.audio);
        return analyzeAudio(path, ctx.s.text);
      });
      const fileId = await this.storeFile(a, { buf: res.audio, name: `frase-${ctx.number}-v${ctx.next}.mp3`, mimeType: res.mimeType });
      const takeId = await this.tx(a, async (tx) => {
        const credits = await this.d.credits.charge(tx, a, { provider: "elevenlabs", model: ctx.cfg.modelId, inputTokens: res.characters, outputTokens: 0 }, { purpose: "voice.tts", refType: "voice_project", refId: ctx.p.id });
        const first = !ctx.s.currentTakeId;
        if (!first) await this.supersede(tx, ctx.s.id, null);
        const [t] = await tx.insert(voiceTakes).values({ workspaceId: a.workspaceId, segmentId: ctx.s.id, version: ctx.next, text: ctx.s.text, settings: ctx.cfg, hash: ctx.hash, fileId, durationMs: metrics.durationMs, alignment: res.alignment, metrics, requestId: res.requestId, characters: res.characters, credits, status: first ? "approved" : "candidate", createdBy: a.userId }).returning();
        await tx.update(voiceSegments).set({ ...(first ? { currentTakeId: t!.id } : {}), lastError: null, updatedAt: new Date() }).where(eq(voiceSegments.id, ctx.s.id));
        await this.touch(tx, ctx.p.id);
        return t!.id;
      });
      return { takeId, reused: false, characters: res.characters };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha na geração.";
      if (!signal.aborted) await this.tx(a, (tx) => tx.update(voiceSegments).set({ lastError: msg }).where(eq(voiceSegments.id, ctx.s.id)));
      throw e;
    }
  }

  /** Uma candidata por vez: a anterior ainda não aprovada fica no histórico como descartada. */
  protected async supersede(tx: Tx, segmentId: string, keep: string | null) {
    const conds = [eq(voiceTakes.segmentId, segmentId), eq(voiceTakes.status, "candidate")];
    await tx.update(voiceTakes).set({ status: "discarded" }).where(keep ? and(...conds, sql`${voiceTakes.id} <> ${keep}`) : and(...conds));
  }

  /* ---------------- Montagem ---------------- */

  async assemble(a: Actor, pid: string, input: { allowOutdated?: boolean }) {
    const jobId = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      const dto = await this.projectDTO(tx, a, p);
      if (!dto.segments.length) throw new VoiceError("conflict", "Não há frases para montar.");
      const missing = dto.segments.filter((s) => !s.current).map((s) => s.number);
      if (missing.length) throw new VoiceError("conflict", `Frases sem áudio: ${missing.join(", ")}. Gere-as antes de montar.`);
      const outdated = dto.segments.filter((s) => s.current && s.current.text !== s.text || s.status === "outdated").map((s) => s.number);
      if (outdated.length && !input.allowOutdated) throw new VoiceError("conflict", `Frases desatualizadas: ${outdated.join(", ")}. Gere novamente ou monte mesmo assim.`);
      const [j] = await tx.insert(voiceJobs).values({ workspaceId: a.workspaceId, voiceProjectId: pid, kind: "assemble", input: { revision: p.revision, outdated }, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  private async runAssemble(job: JobRow): Promise<AssemblyResult> {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const { dto, paths } = await this.tx(a, async (tx) => {
      const dto = await this.projectDTO(tx, a, await this.loadProject(tx, a, job.voiceProjectId));
      const paths: string[] = [];
      for (const s of dto.segments) {
        if (!s.current) throw new Error(`A frase ${s.number} ficou sem áudio.`);
        paths.push(this.d.storage.localPath((await this.fileOf(tx, a, s.current.fileId)).storageKey));
      }
      return { dto, paths };
    });
    const fmt = dto.assembly.format;
    return this.withTmp(async (dir) => {
      const out = join(dir, `narracao.${fmt}`);
      const parts = dto.segments.map((s, i) => ({ path: paths[i]!, durationMs: s.current!.durationMs, metrics: s.current!.metrics, pauseAfterMs: s.effectivePauseMs }));
      const r = await assembleNarration(parts, { trimSilence: dto.assembly.trimSilence, format: fmt }, out);
      const base = dto.name.replace(/[^\w\- ]+/g, "").trim() || "narracao";
      const mime = fmt === "mp3" ? "audio/mpeg" : fmt === "wav" ? "audio/wav" : "audio/mp4";
      const fileId = await this.storeFile(a, { buf: await readFile(out), name: `${base}.${fmt}`, mimeType: mime });
      const srt = toSrt(dto.segments.map((s, i) => ({ text: s.current!.text, ...r.timings[i]! })));
      const srtFileId = await this.storeFile(a, { buf: Buffer.from(srt, "utf8"), name: `${base}.srt`, mimeType: "application/x-subrip" });
      return {
        fileId, srtFileId, format: fmt, durationMs: r.durationMs, revision: dto.revision,
        timings: dto.segments.map((s, i) => ({ segmentId: s.id, number: s.number, start: r.timings[i]!.start, end: r.timings[i]!.end })),
        outdated: dto.segments.filter((s) => s.status === "outdated").map((s) => s.number),
      };
    });
  }

  /* ---------------- Voiceover Review ---------------- */

  /** Confere a pronúncia: transcreve o áudio aprovado (ElevenLabs Speech-to-Text) e compara com o texto. */
  async transcribe(a: Actor, pid: string, input: { segmentIds?: string[]; full?: boolean }) {
    // Dono primeiro: projeto alheio é 404, mesmo sem a ElevenLabs configurada (Bloco 33).
    await this.tx(a, (tx) => this.loadProject(tx, a, pid));
    if (!this.d.tts.available) throw new VoiceError("unavailable", "ElevenLabs não configurada (ELEVENLABS_API_KEY ausente).");
    const jobId = await this.tx(a, async (tx) => {
      const p = await this.loadProject(tx, a, pid);
      const dto = await this.projectDTO(tx, a, p);
      const full = input.full ? dto.full.current : null;
      if (input.full && !full) throw new VoiceError("conflict", "A narração inteira ainda não foi gerada.");
      const targets = input.full ? [] : dto.segments.filter((s) => s.current && (!input.segmentIds || input.segmentIds.includes(s.id)));
      if (!input.full && !targets.length) throw new VoiceError("conflict", "Nenhuma frase com áudio para conferir.");
      const seconds = full ? Math.ceil(full.durationMs / 1000) : targets.reduce((n, s) => n + Math.max(1, Math.ceil(s.current!.durationMs / 1000)), 0);
      await this.assertBudget(tx, a, p, creditsFor({ model: ELEVEN_STT_MODEL, inputTokens: seconds, outputTokens: 0 }), "audio");
      const [j] = await tx.insert(voiceJobs).values({ workspaceId: a.workspaceId, voiceProjectId: pid, kind: "transcribe", input: { takeIds: targets.map((s) => s.current!.id), fullTakeIds: full ? [full.id] : [] }, createdBy: a.userId }).returning();
      return j!.id;
    });
    this.enqueue(jobId);
    return (await this.jobsByIds(a, [jobId]))[0]!;
  }

  private async runTranscribe(job: JobRow, signal: AbortSignal) {
    const a = { userId: job.createdBy, workspaceId: job.workspaceId };
    const ids = (job.input as { takeIds: string[] }).takeIds;
    let checked = 0;
    for (const id of (job.input as { fullTakeIds?: string[] }).fullTakeIds ?? []) {
      if (signal.aborted) throw new Error("Cancelado.");
      const { take, path } = await this.tx(a, async (tx) => {
        const [take] = await tx.select().from(voiceFullTakes).where(and(eq(voiceFullTakes.id, id), eq(voiceFullTakes.workspaceId, a.workspaceId)));
        return take ? { take, path: this.d.storage.localPath((await this.fileOf(tx, a, take.fileId)).storageKey) } : { take: null, path: "" };
      });
      if (!take) continue;
      const res = await this.d.tts.transcribe({ audio: await readFile(path), fileName: `narracao-${take.version}.mp3`, languageCode: VoiceConfig.parse(take.settings).languageCode, signal });
      const cmp = compareWords(take.text, res.text);
      await this.tx(a, async (tx) => {
        await this.d.credits.charge(tx, a, { provider: "elevenlabs", model: ELEVEN_STT_MODEL, inputTokens: Math.max(1, Math.ceil(take.durationMs / 1000)), outputTokens: 0 }, { purpose: "voice.stt", refType: "voice_project", refId: job.voiceProjectId });
        await tx.update(voiceFullTakes).set({ transcript: { text: res.text, ...cmp, checkedAt: new Date().toISOString() } }).where(eq(voiceFullTakes.id, take.id));
        await this.touch(tx, job.voiceProjectId);
      });
      checked++;
    }
    for (const id of ids) {
      if (signal.aborted) throw new Error("Cancelado.");
      const { take, path, lang } = await this.tx(a, async (tx) => {
        const [take] = await tx.select().from(voiceTakes).where(and(eq(voiceTakes.id, id), eq(voiceTakes.workspaceId, a.workspaceId)));
        if (!take) return { take: null, path: "", lang: null };
        const f = await this.fileOf(tx, a, take.fileId);
        return { take, path: this.d.storage.localPath(f.storageKey), lang: VoiceConfig.parse(take.settings).languageCode };
      });
      if (!take) continue;
      const res = await this.d.tts.transcribe({ audio: await readFile(path), fileName: `frase-${take.version}.mp3`, languageCode: lang, signal });
      const cmp = compareWords(take.text, res.text);
      await this.tx(a, async (tx) => {
        await this.d.credits.charge(tx, a, { provider: "elevenlabs", model: ELEVEN_STT_MODEL, inputTokens: Math.max(1, Math.ceil(take.durationMs / 1000)), outputTokens: 0 }, { purpose: "voice.stt", refType: "voice_project", refId: job.voiceProjectId });
        await tx.update(voiceTakes).set({ transcript: { text: res.text, ...cmp, checkedAt: new Date().toISOString() } }).where(eq(voiceTakes.id, take.id));
        await this.touch(tx, job.voiceProjectId);
      });
      checked++;
    }
    return { checked };
  }

  /** Revisão com base apenas no que foi realmente medido (ffmpeg) ou transcrito (STT). */
  async review(a: Actor, pid: string): Promise<VoiceReviewDTO> {
    const dto = await this.get(a, pid);
    const items: VoiceReviewDTO["items"] = [];
    const cur = dto.segments.filter((s) => s.current);
    const median = (xs: number[]) => {
      if (!xs.length) return null;
      const v = [...xs].sort((x, y) => x - y);
      return v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
    };
    const paces = cur.map((s) => s.current!.metrics?.charsPerSec).filter((x): x is number => typeof x === "number" && x > 0);
    const vols = cur.map((s) => s.current!.metrics?.meanDb).filter((x): x is number => typeof x === "number");
    const mp = median(paces), mv = median(vols);
    for (const s of dto.segments) {
      if (!s.current) items.push({ segmentId: s.id, number: s.number, severity: "alta", aspect: "atualização", message: "Frase sem áudio." });
      else if (s.status === "outdated") items.push({ segmentId: s.id, number: s.number, severity: "alta", aspect: "atualização", message: "O texto ou a voz mudou depois da geração: o áudio está desatualizado." });
      const m = s.current?.metrics;
      if (!m) continue;
      if (mp && m.charsPerSec > 0) {
        const r = m.charsPerSec / mp;
        if (r > 1.25 || r < 0.75) items.push({ segmentId: s.id, number: s.number, severity: r > 1.4 || r < 0.6 ? "alta" : "média", aspect: "ritmo", message: `${m.charsPerSec.toFixed(1)} caracteres/s contra a mediana de ${mp.toFixed(1)} (${r > 1 ? "mais rápida" : "mais lenta"} que o restante).` });
      }
      if (mv !== null && m.meanDb !== null && Math.abs(m.meanDb - mv) > 3) items.push({ segmentId: s.id, number: s.number, severity: Math.abs(m.meanDb - mv) > 6 ? "alta" : "média", aspect: "volume", message: `Volume médio de ${m.meanDb.toFixed(1)} dB contra ${mv.toFixed(1)} dB nas demais frases.` });
      if (m.peakDb !== null && m.peakDb > -0.3) items.push({ segmentId: s.id, number: s.number, severity: "média", aspect: "volume", message: `Pico em ${m.peakDb.toFixed(1)} dB: possível saturação.` });
      for (const pz of m.pauses) if (pz.end - pz.start > 1.2) items.push({ segmentId: s.id, number: s.number, severity: "média", aspect: "pausas", message: `Pausa interna de ${(pz.end - pz.start).toFixed(1)} s (em ${pz.start.toFixed(1)} s).` });
      if (!dto.assembly.trimSilence && m.leadingSilenceMs + m.trailingSilenceMs > 900) items.push({ segmentId: s.id, number: s.number, severity: "baixa", aspect: "pausas", message: `${m.leadingSilenceMs + m.trailingSilenceMs} ms de silêncio nas pontas (ative “aparar silêncios” na montagem).` });
      if (m.trailingSilenceMs < 15) items.push({ segmentId: s.id, number: s.number, severity: "baixa", aspect: "continuidade", message: "O áudio termina sem silêncio: confira se a última palavra não foi cortada." });
      const t = s.current!.transcript;
      if (t && t.wer > 0.1) items.push({ segmentId: s.id, number: s.number, severity: t.wer > 0.3 ? "alta" : "média", aspect: "pronúncia", message: `A transcrição difere do texto em ${Math.round(t.wer * 100)}% das palavras${t.missing.length ? ` (não reconhecidas: ${t.missing.slice(0, 6).join(", ")})` : ""}.` });
    }
    for (let i = 1; i < cur.length; i++) {
      const x = cur[i - 1]!.current!.metrics, y = cur[i]!.current!.metrics;
      if (x && y && x.meanDb !== null && y.meanDb !== null && Math.abs(x.meanDb - y.meanDb) > 4) items.push({ segmentId: cur[i]!.id, number: cur[i]!.number, severity: "média", aspect: "continuidade", message: `Salto de volume de ${Math.abs(x.meanDb - y.meanDb).toFixed(1)} dB em relação à frase ${cur[i - 1]!.number}.` });
    }
    const spokenMs = cur.reduce((s, x) => s + (x.current!.metrics ? x.current!.metrics.durationMs - x.current!.metrics.leadingSilenceMs - x.current!.metrics.trailingSilenceMs : x.current!.durationMs), 0);
    const words = cur.reduce((s, x) => s + normWords(x.current!.text).length, 0);
    const checked = cur.filter((s) => s.current!.transcript).length;
    const notEvaluated = [
      { aspect: "Naturalidade, entonação e fluidez", reason: "Exigem análise perceptiva do áudio por um modelo especializado; nenhum provedor integrado faz essa avaliação. Ouça e regenere as frases que soarem estranhas." },
      ...(checked ? [] : [{ aspect: "Pronúncia", reason: "Ainda não conferida. Use “Conferir pronúncia” (transcrição pela ElevenLabs Speech-to-Text)." }]),
    ];
    const order = { alta: 0, média: 1, baixa: 2 } as const;
    return {
      generatedAt: new Date().toISOString(),
      overall: { durationMs: dto.totals.durationMs, wordsPerMinute: spokenMs > 0 ? Math.round(words / (spokenMs / 60_000)) : null, medianCharsPerSec: mp, loudnessSpreadDb: vols.length > 1 ? Math.round((Math.max(...vols) - Math.min(...vols)) * 10) / 10 : null, checkedPronunciation: checked, segments: dto.segments.length },
      items: items.sort((x, y) => order[x.severity] - order[y.severity] || x.number - y.number),
      notEvaluated,
    };
  }

  /* ---------------- Fila ---------------- */

  enqueue(id: string) {
    if (!this.queue.includes(id)) this.queue.push(id);
    if (!this.loop) this.loop = this.drain().finally(() => (this.loop = null));
  }
  async idle() {
    while (this.loop) await this.loop;
  }
  async resumeAll() {
    const rows = await asSystem(this.d.db, async (tx) => {
      await tx.update(voiceJobs).set({ status: "queued", updatedAt: new Date() }).where(eq(voiceJobs.status, "running"));
      return tx.select({ id: voiceJobs.id }).from(voiceJobs).where(eq(voiceJobs.status, "queued")).orderBy(asc(voiceJobs.createdAt));
    });
    rows.forEach((r) => this.enqueue(r.id));
    return rows.length;
  }
  private async drain() {
    const limit = this.d.concurrency ?? 3;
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
      const [j] = await tx.select().from(voiceJobs).where(eq(voiceJobs.id, id));
      if (!j || j.status !== "queued") return null;
      const [u] = await tx.update(voiceJobs).set({ status: "running", attempts: j.attempts + 1, updatedAt: new Date() }).where(and(eq(voiceJobs.id, id), eq(voiceJobs.status, "queued"))).returning();
      return u ?? null;
    });
    if (!job) return;
    const ctrl = new AbortController();
    this.running.set(id, ctrl);
    try {
      const result = job.kind === "generate" ? await this.runGenerate(job, ctrl.signal) : job.kind === "assemble" ? await this.runAssemble(job) : job.kind === "full" ? await this.runFull(job, ctrl.signal) : await this.runTranscribe(job, ctrl.signal);
      await asSystem(this.d.db, (tx) => tx.update(voiceJobs).set({ status: "done", result, error: null, finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(voiceJobs.id, id), eq(voiceJobs.status, "running"))));
    } catch (e) {
      const cancelled = ctrl.signal.aborted || (e instanceof TTSError && e.code === "cancelled");
      const retry = !cancelled && e instanceof TTSError && e.retryable && job.attempts < 3;
      const msg = e instanceof Error ? e.message : "Falha inesperada.";
      if (!cancelled && !retry) this.d.log?.error({ err: e, jobId: id }, "falha em trabalho de voz");
      await asSystem(this.d.db, (tx) => tx.update(voiceJobs).set(retry ? { status: "queued", error: msg, updatedAt: new Date() } : { status: cancelled ? "cancelled" : "failed", error: cancelled ? "Cancelado." : msg, finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(voiceJobs.id, id), eq(voiceJobs.status, "running"))));
      if (retry) setTimeout(() => this.enqueue(id), 1_500 * job.attempts).unref?.();
    } finally {
      this.running.delete(id);
    }
  }

  /** Narração inteira (implementada no Voiceover Architect). */
  protected async runFull(_job: JobRow, _signal: AbortSignal): Promise<unknown> {
    throw new Error("Geração da narração inteira indisponível.");
  }

  protected jobDTO(j: JobRow): VoiceJobDTO {
    const n = (j.input as { number?: number }).number;
    const label = j.kind === "generate" ? `Gerar frase ${n ?? ""}${(j.input as { force?: boolean }).force ? " (nova versão)" : ""}` : j.kind === "assemble" ? "Montar narração completa" : j.kind === "full" ? `Gerar narração inteira${(j.input as { force?: boolean }).force ? " (nova versão)" : ""}` : "Conferir pronúncia (Speech-to-Text)";
    return { id: j.id, kind: j.kind, status: j.status, error: j.error, segmentId: j.segmentId, label, result: j.result ?? null, createdAt: iso(j.createdAt)!, finishedAt: iso(j.finishedAt) };
  }
  async jobsByIds(a: Actor, ids: string[]) {
    if (!ids.length) return [];
    return this.tx(a, async (tx) => (await tx.select().from(voiceJobs).where(and(inArray(voiceJobs.id, ids), eq(voiceJobs.workspaceId, a.workspaceId))).orderBy(asc(voiceJobs.createdAt))).map((j) => this.jobDTO(j)));
  }
  async listJobs(a: Actor, pid: string) {
    return this.tx(a, async (tx) => {
      await this.loadProject(tx, a, pid);
      return (await tx.select().from(voiceJobs).where(eq(voiceJobs.voiceProjectId, pid)).orderBy(desc(voiceJobs.createdAt)).limit(60)).map((j) => this.jobDTO(j));
    });
  }
  async cancelJob(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const [j] = await tx.select().from(voiceJobs).where(and(eq(voiceJobs.id, id), eq(voiceJobs.workspaceId, a.workspaceId)));
      if (!j) throw new VoiceError("not_found", "Trabalho não encontrado.");
      if (!["queued", "running"].includes(j.status)) throw new VoiceError("conflict", "O trabalho já terminou.");
      await tx.update(voiceJobs).set({ status: "cancelled", error: "Cancelado.", finishedAt: new Date() }).where(eq(voiceJobs.id, id));
    });
    this.queue = this.queue.filter((x) => x !== id);
    this.running.get(id)?.abort();
    return (await this.jobsByIds(a, [id]))[0]!;
  }
  async retryJob(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const [j] = await tx.select().from(voiceJobs).where(and(eq(voiceJobs.id, id), eq(voiceJobs.workspaceId, a.workspaceId)));
      if (!j) throw new VoiceError("not_found", "Trabalho não encontrado.");
      if (!["failed", "cancelled"].includes(j.status)) throw new VoiceError("conflict", "Só trabalhos com falha ou cancelados podem ser repetidos.");
      await tx.update(voiceJobs).set({ status: "queued", attempts: 0, error: null, finishedAt: null, updatedAt: new Date() }).where(eq(voiceJobs.id, id));
    });
    this.enqueue(id);
    return (await this.jobsByIds(a, [id]))[0]!;
  }

  /* ---------------- Arquivos, importação e integrações ---------------- */

  async fileContent(a: Actor, fileId: string) {
    return this.tx(a, async (tx) => {
      const f = await this.fileOf(tx, a, fileId);
      return { path: this.d.storage.localPath(f.storageKey), name: f.name, mimeType: f.mimeType, size: f.size };
    });
  }

  /** Roteiros disponíveis: entregas e respostas do Script Agent e roteiros do Shorts Architect. */
  async sources(a: Actor): Promise<ScriptSourceDTO[]> {
    return this.tx(a, async (tx) => {
      const results = await tx.select({ id: taskResults.id, createdAt: taskResults.createdAt, title: projectTasks.title, project: projects.name }).from(taskResults).innerJoin(projectTasks, eq(projectTasks.id, taskResults.taskId)).innerJoin(projects, eq(projects.id, taskResults.projectId)).where(and(eq(taskResults.workspaceId, a.workspaceId), eq(taskResults.agentSlug, "script-agent"))).orderBy(desc(taskResults.createdAt)).limit(30);
      const msgs = await tx.select({ id: agentMessages.id, createdAt: agentMessages.createdAt, title: agentConversations.title, content: agentMessages.content }).from(agentMessages).innerJoin(agentConversations, eq(agentConversations.id, agentMessages.conversationId)).where(and(eq(agentConversations.workspaceId, a.workspaceId), eq(agentMessages.role, "assistant"), eq(agentMessages.kind, "chat"), eq(agentMessages.status, "complete"), sql`coalesce(${agentMessages.agentSlug}, ${agentConversations.agentSlug}) = 'script-agent'`)).orderBy(desc(agentMessages.createdAt)).limit(30);
      const shorts = await tx.select({ id: shortsProjects.id, name: shortsProjects.name, doc: shortsProjects.doc, updatedAt: shortsProjects.updatedAt }).from(shortsProjects).where(eq(shortsProjects.workspaceId, a.workspaceId)).orderBy(desc(shortsProjects.updatedAt)).limit(30);
      return [
        ...results.map((r) => ({ kind: "script_agent" as const, ref: `task:${r.id}`, title: r.title, detail: `Script Agent · tarefa do projeto “${r.project}”`, createdAt: iso(r.createdAt)! })),
        ...msgs.map((m) => ({ kind: "script_agent" as const, ref: `msg:${m.id}`, title: m.title, detail: `Script Agent · conversa — ${m.content.slice(0, 80).replace(/\s+/g, " ")}…`, createdAt: iso(m.createdAt)! })),
        ...shorts.filter((s) => ShortDoc.safeParse(s.doc).data?.script.beats.length).map((s) => ({ kind: "shorts" as const, ref: `short:${s.id}`, title: s.name, detail: "Shorts Architect · roteiro (gancho, narração das partes e CTA)", createdAt: iso(s.updatedAt)! })),
      ];
    });
  }

  async importSource(a: Actor, ref: string): Promise<{ text: string; source: VoiceProjectDTO["source"]; sourceRef: string }> {
    const [kind, id] = ref.split(":") as [string, string];
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new VoiceError("validation_error", "Origem inválida.");
    return this.tx(a, async (tx) => {
      if (kind === "task") {
        const [r] = await tx.select().from(taskResults).where(and(eq(taskResults.id, id), eq(taskResults.workspaceId, a.workspaceId), eq(taskResults.agentSlug, "script-agent")));
        if (!r) throw new VoiceError("not_found", "Entrega não encontrada.");
        const out = AgentTaskOutput.safeParse(r.output);
        return { text: out.success ? out.data.deliverable : JSON.stringify(r.output), source: "script_agent" as const, sourceRef: ref };
      }
      if (kind === "msg") {
        const [m] = await tx.select({ content: agentMessages.content, ws: agentConversations.workspaceId }).from(agentMessages).innerJoin(agentConversations, eq(agentConversations.id, agentMessages.conversationId)).where(eq(agentMessages.id, id));
        if (!m || m.ws !== a.workspaceId) throw new VoiceError("not_found", "Mensagem não encontrada.");
        return { text: m.content, source: "script_agent" as const, sourceRef: ref };
      }
      if (kind === "short") {
        const [s] = await tx.select().from(shortsProjects).where(and(eq(shortsProjects.id, id), eq(shortsProjects.workspaceId, a.workspaceId)));
        if (!s) throw new VoiceError("not_found", "Short não encontrado.");
        const sc = ShortDoc.parse(s.doc).script;
        const hook = sc.hooks[sc.selectedHook] ?? sc.hooks[0] ?? "";
        return { text: [hook, ...sc.beats.map((b) => b.narration), sc.cta].filter((x) => x.trim()).join("\n\n"), source: "shorts" as const, sourceRef: ref };
      }
      throw new VoiceError("validation_error", "Origem inválida.");
    });
  }

  async importDocument(input: { stream: Readable; name: string; mimeType: string; truncated: () => boolean }) {
    return this.withTmp(async (dir) => {
      const { pipeline } = await import("node:stream/promises");
      const { createWriteStream } = await import("node:fs");
      const path = join(dir, "doc");
      await pipeline(input.stream, createWriteStream(path));
      if (input.truncated()) throw new VoiceError("validation_error", "Documento acima de 5 MB.");
      try {
        const text = (await documentText(path, input.name, input.mimeType)).slice(0, 100_000);
        if (!text.trim()) throw new Error("O documento está vazio.");
        return { text, name: input.name };
      } catch (e) {
        throw new VoiceError("validation_error", e instanceof Error ? e.message : "Documento ilegível.");
      }
    });
  }

  /** Envia um arquivo da narração (montagem, legenda ou frase) aos arquivos de um projeto. */
  async toProject(a: Actor, fileId: string, projectId: string) {
    await this.tx(a, async (tx) => {
      await this.checkRefs(tx, a, projectId, null);
      const f = await this.fileOf(tx, a, fileId);
      await this.assertExportable(tx, a, fileId);
      await tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId, fileId: f.id, category: categoryOfMime(f.mimeType), source: "upload", addedBy: a.userId }).onConflictDoNothing();
    });
  }
  async toVideo(a: Actor, fileId: string, videoId: string) {
    if (!this.d.integrations?.addToVideo) throw new VoiceError("unavailable", "Integração com o Visual Studio indisponível.");
    await this.tx(a, async (tx) => {
      await this.fileOf(tx, a, fileId);
      await this.assertExportable(tx, a, fileId);
    });
    return this.d.integrations.addToVideo(a, videoId, fileId);
  }
  async toShort(a: Actor, fileId: string, shortId: string) {
    if (!this.d.integrations?.addToShort) throw new VoiceError("unavailable", "Integração com o Shorts Architect indisponível.");
    await this.tx(a, async (tx) => {
      await this.fileOf(tx, a, fileId);
      await this.assertExportable(tx, a, fileId);
    });
    return this.d.integrations.addToShort(a, shortId, fileId);
  }
}
