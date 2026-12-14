import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, asc, desc, eq, isNull, like, lt, ne } from "drizzle-orm";
import { ELEVEN_STT_MODEL, type TTSProvider } from "@seo-master/ai";
import type { AgentCoreService } from "@seo-master/agent-core";
import { InsufficientCreditsError, creditsFor, type CreditGate } from "@seo-master/billing";
import {
  REVIEW_CRITERIA, REVIEW_LIMITS, VOICESCRIPT_LANGUAGES, VoiceoverReviewAgentOutput, categoryOfMime,
  type CreateReviewInput, type CriterionStatus, type ReviewAction, type ReviewAudioSourceDTO, type ReviewComparison, type ReviewIssue, type ReviewMetrics, type ReviewReport, type ReviewSentence,
  type ReviewStyle, type VoiceProjectDTO, type VoiceoverReviewDTO, type VoiceoverReviewSummaryDTO,
} from "@seo-master/contracts";
import { asSystem, files, projectFiles, projects, voiceProjects, voiceReviews, withUser, type Database, type Tx } from "@seo-master/db";
import { analyze, automaticOverview } from "./review-analysis";
import { analyzeSignal, decodePcm, measureLoudness, measureStats, probeAudio, rangeStats, sentencesOf, toPlayableMp3, type Word } from "./review-audio";
import { VoiceError, iso, type Actor, type VoiceStorage } from "./service";
import type { VoiceoverService } from "./voiceover";
import type { SaveFilePort, VoiceScriptService } from "./voicescript";

/** Porta do Sigma: registra atividade e memória no projeto (injetada pela API). */
export type ReviewSigmaPort = { note: (a: Actor, projectId: string, n: { type: string; summary: string; memory?: string }) => Promise<unknown> };
/** Envio pelo File Manager (tipo real, varredura, cota); sem ela, grava direto no armazenamento. */
export type UploadFilePort = (a: Actor, f: { stream: Readable; name: string; mimeType: string }, projectId: string | null) => Promise<{ fileId: string }>;
export type ReviewDeps = {
  db: Database; tts: TTSProvider; credits: CreditGate; storage: VoiceStorage; voice: VoiceoverService;
  scripts?: VoiceScriptService; core?: AgentCoreService; sigma?: ReviewSigmaPort; saveFile?: SaveFilePort; uploadFile?: UploadFilePort;
  log?: { error: (o: unknown, m?: string) => void }; concurrency?: number;
};

type Row = typeof voiceReviews.$inferSelect;
type SegmentMapItem = { segmentId: string; number: number; text: string; start: number; end: number; takeId: string; takeFileId: string; trimLead: number; len: number };
type ScriptData = { text: string; origin: string; voiceScriptId: string | null; sentences: string[] };
type StoredResult = {
  metrics: ReviewMetrics; criteria: CriterionStatus[]; issues: ReviewIssue[]; sentences: ReviewSentence[];
  transcript: { text: string; words: Word[] } | null; envelope: number[]; silences: { start: number; end: number }[];
  report: ReviewReport; comparison: ReviewComparison | null; notEvaluated: { aspect: string; reason: string }[];
};

const PLAYABLE = /^audio\/(mpeg|wav|mp4)$/;
const KEEP = 0.04; // margem mantida ao aparar silêncios na montagem (igual a audio.ts)
const STAGES = { measure: "Medindo o áudio", transcribe: "Transcrevendo (ElevenLabs Speech-to-Text)", align: "Alinhando roteiro e transcrição", report: "Gerando o relatório" } as const;

const SYSTEM = `Você é o Voiceover Review do SEO Master: revisa narrações para melhorá-las.

Você recebe SOMENTE fatos medidos no áudio (sinal, loudness, pausas, altura da voz, velocidade) e na comparação transcrição × roteiro, além da lista de apontamentos já detectados (ids i1, i2…). Responda com:
- overview: avaliação geral em 2–4 frases, citando o que foi medido.
- positives: pontos positivos, cada um com a medição que o sustenta.
- priorities: até 6 recomendações práticas, na ordem de impacto, com os ids dos apontamentos que resolvem.
- suggestions: para apontamentos que merecem, uma sugestão concreta e, quando o TEXTO da frase contribui para o problema (frase longa, trava-língua, repetição, pontuação que confunde), uma versão alternativa da frase pronta para narrar.

Regras invioláveis:
- Não invente problemas, trechos, tempos nem medições. Use só os ids recebidos.
- Não conclua nada sobre o que não foi medido (os critérios "não avaliados" continuam não avaliados — por exemplo, naturalidade/timbre).
- A versão alternativa mantém o sentido, os fatos e o idioma; sem SSML, tags, colchetes, emojis ou instruções de interpretação. Use null quando o texto não é a causa.
- Notas e indicadores são orientações práticas, não medidas científicas ou absolutas.`;

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Voiceover Review: análise real de narrações (áudio do Voiceover Architect /
 * Sentence Sync ou enviado pelo usuário). Mede o sinal com ffmpeg, transcreve
 * com a ElevenLabs (quando autorizado), alinha com o roteiro e gera apontamentos
 * com tempo, evidência e sugestão; o Agent Core só interpreta o que foi medido.
 * Correções (regenerar frase, reescrever no VoiceScript) só com ação do usuário.
 */
export class VoiceReviewService {
  private queue: string[] = [];
  private loop: Promise<void> | null = null;

  constructor(private readonly d: ReviewDeps) {}

  private tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }
  private async withTmp<T>(fn: (dir: string) => Promise<T>) {
    const dir = await mkdtemp(join(tmpdir(), "sm-review-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  private async load(tx: Tx, a: Actor, id: string) {
    const [r] = await tx.select().from(voiceReviews).where(and(eq(voiceReviews.id, id), eq(voiceReviews.workspaceId, a.workspaceId)));
    if (!r) throw new VoiceError("not_found", "Revisão não encontrada.");
    return r;
  }
  private async fileRow(tx: Tx, a: Actor, fileId: string) {
    const [f] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, a.workspaceId)));
    if (!f || f.deletedAt) throw new VoiceError("not_found", "Arquivo não encontrado.");
    return f;
  }
  private async storeFile(a: Actor, data: { buf: Buffer; name: string; mimeType: string }) {
    const id = randomUUID();
    const key = `${a.workspaceId}/${id}`;
    await this.d.storage.put(key, data.buf);
    await this.tx(a, (t) => t.insert(files).values({ id, workspaceId: a.workspaceId, uploadedBy: a.userId, name: data.name, mimeType: data.mimeType, size: data.buf.length, storageKey: key, sha256: createHash("sha256").update(data.buf).digest("hex"), origin: "voice" }));
    return id;
  }
  private async logAction(a: Actor, id: string, act: Omit<ReviewAction, "at">) {
    await this.tx(a, async (tx) => {
      const r = await this.load(tx, a, id);
      const actions = [...((r.actions as ReviewAction[]) ?? []), { at: new Date().toISOString(), ...act }].slice(-200);
      await tx.update(voiceReviews).set({ actions, updatedAt: new Date() }).where(eq(voiceReviews.id, id));
    });
  }

  /* ---------------- Consulta ---------------- */

  private summary(r: Row, pname: string | null): VoiceoverReviewSummaryDTO {
    const res = r.result as StoredResult | null;
    return {
      id: r.id, name: r.name, status: r.status as VoiceoverReviewSummaryDTO["status"], stage: r.stage, sourceKind: r.sourceKind as VoiceoverReviewSummaryDTO["sourceKind"], sourceLabel: r.sourceLabel,
      project: r.projectId && pname ? { id: r.projectId, name: pname } : null, voiceProjectId: r.voiceProjectId,
      durationSec: res?.metrics.durationSec ?? null, issues: res?.issues.filter((i) => i.status === "open").length ?? 0, high: res?.issues.filter((i) => i.status === "open" && i.severity === "alta").length ?? 0,
      requestedBy: r.requestedBy === "sigma" ? "sigma" : "user", createdAt: iso(r.createdAt)!,
    };
  }

  async list(a: Actor, f: { projectId?: string; voiceProjectId?: string; fileId?: string } = {}): Promise<VoiceoverReviewSummaryDTO[]> {
    return this.tx(a, async (tx) => {
      const conds = [eq(voiceReviews.workspaceId, a.workspaceId)];
      if (f.projectId) conds.push(eq(voiceReviews.projectId, f.projectId));
      if (f.voiceProjectId) conds.push(eq(voiceReviews.voiceProjectId, f.voiceProjectId));
      if (f.fileId) conds.push(eq(voiceReviews.fileId, f.fileId));
      const rows = await tx.select({ r: voiceReviews, pname: projects.name }).from(voiceReviews).leftJoin(projects, eq(projects.id, voiceReviews.projectId)).where(and(...conds)).orderBy(desc(voiceReviews.createdAt)).limit(200);
      return rows.map(({ r, pname }) => this.summary(r, pname));
    });
  }

  async get(a: Actor, id: string): Promise<VoiceoverReviewDTO> {
    return this.tx(a, async (tx) => {
      const r = await this.load(tx, a, id);
      const f = await tx.select({ name: files.name }).from(files).where(eq(files.id, r.fileId));
      const [p] = r.projectId ? await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, r.projectId)) : [];
      const [vp] = r.voiceProjectId ? await tx.select({ name: voiceProjects.name }).from(voiceProjects).where(eq(voiceProjects.id, r.voiceProjectId)) : [];
      const res = r.result as StoredResult | null;
      const sc = r.script as ScriptData | null;
      return {
        id: r.id, name: r.name, status: r.status as VoiceoverReviewDTO["status"], stage: r.stage, error: r.error,
        source: { kind: r.sourceKind as VoiceoverReviewDTO["source"]["kind"], label: r.sourceLabel, fileId: r.fileId, fileName: f[0]?.name ?? "", playFileId: r.playFileId, voiceProjectId: r.voiceProjectId, voiceProjectName: vp?.name ?? null, bySentence: Array.isArray(r.segmentMap) && (r.segmentMap as unknown[]).length > 0 },
        project: r.projectId && p ? { id: r.projectId, name: p.name } : null,
        script: sc ? { text: sc.text, origin: sc.origin, voiceScriptId: sc.voiceScriptId } : null,
        style: r.style as ReviewStyle, language: r.language as VoiceoverReviewDTO["language"], transcribe: r.transcribe, requestedBy: r.requestedBy === "sigma" ? "sigma" : "user",
        metrics: res?.metrics ?? null, criteria: res?.criteria ?? [], issues: res?.issues ?? [], sentences: res?.sentences ?? [], transcript: res?.transcript ?? null,
        envelope: res?.envelope ?? [], silences: res?.silences ?? [], report: res?.report ?? null, comparison: res?.comparison ?? null, notEvaluated: res?.notEvaluated ?? [],
        actions: (r.actions as ReviewAction[]) ?? [], previousId: r.previousId, reportFileId: r.reportFileId, credits: r.credits, createdAt: iso(r.createdAt)!, finishedAt: iso(r.finishedAt),
      };
    });
  }

  /** Áudios disponíveis para revisar: arquivos de áudio do workspace/projeto e saídas das narrações. */
  async audioSources(a: Actor, f: { projectId?: string } = {}): Promise<ReviewAudioSourceDTO[]> {
    const out: ReviewAudioSourceDTO[] = [];
    await this.tx(a, async (tx) => {
      const conds = [eq(files.workspaceId, a.workspaceId), isNull(files.deletedAt), like(files.mimeType, "audio/%"), ne(files.status, "blocked")];
      const q = tx.select({ f: files, projectId: projectFiles.projectId, pname: projects.name }).from(files).leftJoin(projectFiles, eq(projectFiles.fileId, files.id)).leftJoin(projects, eq(projects.id, projectFiles.projectId));
      const rows = await (f.projectId ? q.where(and(...conds, eq(projectFiles.projectId, f.projectId))) : q.where(and(...conds))).orderBy(desc(files.createdAt)).limit(150);
      const seen = new Set<string>();
      for (const r of rows) {
        if (seen.has(r.f.id)) continue;
        seen.add(r.f.id);
        out.push({ kind: "file", id: r.f.id, label: r.f.name, detail: `${r.f.mimeType} · ${Math.max(1, Math.round(r.f.size / 1024))} KB${r.f.origin !== "upload" ? ` · gerado (${r.f.origin})` : ""}`, voiceProjectId: null, project: r.projectId && r.pname ? { id: r.projectId, name: r.pname } : null, durationSec: null, createdAt: iso(r.f.createdAt)! });
      }
    });
    const vps = (await this.d.voice.list(a, f.projectId ? { projectId: f.projectId } : {})).slice(0, 25);
    for (const v of vps) {
      const dto = await this.d.voice.get(a, v.id).catch(() => null);
      if (!dto) continue;
      for (const o of dto.outputs) {
        out.push({ kind: o.kind === "full" ? "voice_full" : "voice_assembly", id: dto.id, label: `${dto.name} — ${o.label}`, detail: o.kind === "assembly" ? `Sentence Sync · ${dto.segments.length} frases (análise por frase)` : "Voiceover Architect · narração inteira", voiceProjectId: dto.id, project: dto.project, durationSec: Math.round(o.durationMs / 100) / 10, createdAt: o.createdAt });
      }
    }
    return out;
  }

  /* ---------------- Criar revisões ---------------- */

  private async assertAudioFile(tx: Tx, a: Actor, fileId: string) {
    const f = await this.fileRow(tx, a, fileId);
    if (!/^audio\//.test(f.mimeType)) throw new VoiceError("validation_error", "Escolha um arquivo de áudio.");
    if (f.status === "blocked") throw new VoiceError("validation_error", "Este arquivo foi bloqueado pela verificação de segurança.");
    if (f.size > REVIEW_LIMITS.maxBytes) throw new VoiceError("validation_error", `O arquivo passa do limite de ${REVIEW_LIMITS.maxBytes / 1024 / 1024} MB.`);
    return f;
  }

  /** Estimativa de créditos da transcrição (só cobra o que for de fato transcrito). */
  private async assertTranscription(a: Actor, seconds: number) {
    try {
      await this.tx(a, (tx) => this.d.credits.assertCanSpend(tx, a.workspaceId, { resource: "audio", estimate: creditsFor({ model: ELEVEN_STT_MODEL, inputTokens: Math.max(1, Math.ceil(seconds)), outputTokens: 0 }) }));
    } catch (e) {
      if (e instanceof InsufficientCreditsError) throw new VoiceError("insufficient_credits", `${e.message} Desmarque a transcrição para revisar só o sinal do áudio.`);
      throw e;
    }
  }

  async create(a: Actor, input: CreateReviewInput, opts: { requestedBy?: "user" | "sigma"; previousId?: string | null } = {}) {
    const base = {
      name: input.name, style: input.style, language: input.language, transcribe: input.transcribe, requestedBy: opts.requestedBy ?? "user",
      previousId: opts.previousId ?? null, workspaceId: a.workspaceId, createdBy: a.userId,
    };
    let row: typeof voiceReviews.$inferInsert;
    let estimateSec = 0;
    if (input.kind === "file") {
      const f = await this.tx(a, async (tx) => {
        if (input.projectId) await this.checkProject(tx, a, input.projectId);
        return this.assertAudioFile(tx, a, input.fileId);
      });
      estimateSec = f.size / 16_000; // aproximação conservadora (128 kbps); o valor real vem do ffprobe
      const script = input.script?.text.trim() ? { text: input.script.text.trim(), origin: input.script.origin, voiceScriptId: input.script.voiceScriptId, sentences: sentencesOf(input.script.text) } : null;
      row = { ...base, projectId: input.projectId, sourceKind: "file", sourceLabel: f.name, fileId: f.id, script };
    } else {
      const v = await this.d.voice.get(a, input.voiceProjectId);
      const o = v.outputs.find((x) => x.kind === input.output);
      if (!o) throw new VoiceError("conflict", input.output === "assembly" ? "Esta narração ainda não tem montagem frase a frase. Monte a narração no Sentence Sync antes." : "Esta narração ainda não tem a narração inteira gerada.");
      estimateSec = o.durationMs / 1000;
      let segmentMap: SegmentMapItem[] | null = null;
      let script: ScriptData;
      if (input.output === "assembly") {
        segmentMap = await this.segmentMapOf(a, v, o.fileId);
        const sentences = v.segments.map((s) => (s.current?.text ?? s.text));
        script = { text: sentences.join(" "), origin: `Frases do Sentence Sync (${v.name})`, voiceScriptId: null, sentences };
      } else {
        const text = v.full.current ? (v.full.text || v.script) : v.script;
        script = { text, origin: `Texto da narração (${v.name})`, voiceScriptId: null, sentences: sentencesOf(text) };
      }
      if (input.script?.text.trim()) script = { text: input.script.text.trim(), origin: input.script.origin, voiceScriptId: input.script.voiceScriptId, sentences: segmentMap ? script.sentences : sentencesOf(input.script.text) };
      row = { ...base, projectId: input.projectId ?? v.project?.id ?? null, sourceKind: input.output === "assembly" ? "voice_assembly" : "voice_full", sourceLabel: `${v.name} — ${o.label}`, fileId: o.fileId, voiceProjectId: v.id, segmentMap, script };
    }
    if (input.transcribe && this.d.tts.available) await this.assertTranscription(a, estimateSec);
    const id = await this.tx(a, async (tx) => {
      const [r] = await tx.insert(voiceReviews).values({ ...row, stage: "Na fila" }).returning({ id: voiceReviews.id });
      return r!.id;
    });
    this.enqueue(id);
    return this.get(a, id);
  }

  private async checkProject(tx: Tx, a: Actor, projectId: string) {
    const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, a.workspaceId)));
    if (!p) throw new VoiceError("validation_error", "Projeto inválido.");
  }

  /**
   * Tempos de cada frase na montagem analisada. Só quando a montagem corresponde
   * à revisão atual do projeto (as tomadas em uso são as que foram montadas).
   */
  private async segmentMapOf(a: Actor, v: VoiceProjectDTO, fileId: string): Promise<SegmentMapItem[] | null> {
    const jobs = await this.d.voice.listJobs(a, v.id);
    const job = jobs.find((j) => j.kind === "assemble" && j.status === "done" && (j.result as { fileId?: string } | null)?.fileId === fileId);
    const res = job?.result as { revision: number; timings: { segmentId: string; number: number; start: number; end: number }[] } | undefined;
    if (!res || res.revision !== v.revision || res.timings.length !== v.segments.length) return null;
    const map: SegmentMapItem[] = [];
    for (const [i, s] of v.segments.entries()) {
      const t = res.timings[i]!;
      if (!s.current || t.segmentId !== s.id) return null;
      const m = s.current.metrics;
      const trimLead = v.assembly.trimSilence && m ? Math.max(0, m.leadingSilenceMs / 1000 - KEEP) : 0;
      map.push({ segmentId: s.id, number: s.number, text: s.current.text, start: t.start, end: t.end, takeId: s.current.id, takeFileId: s.current.fileId, trimLead, len: t.end - t.start });
    }
    return map;
  }

  /** Envio de arquivo (multipart, em streaming). O original é guardado sem alteração. */
  async upload(a: Actor, up: { stream: Readable; name: string; mimeType: string; truncated: () => boolean }, opts: Omit<Extract<CreateReviewInput, { kind: "file" }>, "kind" | "fileId">) {
    if (opts.projectId) await this.tx(a, (tx) => this.checkProject(tx, a, opts.projectId!));
    let fileId: string;
    if (this.d.uploadFile) {
      fileId = (await this.d.uploadFile(a, { stream: up.stream, name: up.name, mimeType: up.mimeType }, opts.projectId).catch((e) => {
        throw e instanceof VoiceError ? e : new VoiceError("validation_error", e instanceof Error ? e.message : "Não foi possível receber o arquivo.");
      })).fileId;
      if (up.truncated()) throw new VoiceError("validation_error", `O arquivo passa do limite de ${REVIEW_LIMITS.maxBytes / 1024 / 1024} MB.`);
    } else {
      fileId = await this.withTmp(async (dir) => {
        const p = join(dir, "upload");
        await pipeline(up.stream, createWriteStream(p));
        if (up.truncated()) throw new VoiceError("validation_error", `O arquivo passa do limite de ${REVIEW_LIMITS.maxBytes / 1024 / 1024} MB.`);
        const id = await this.storeFile(a, { buf: await readFile(p), name: up.name, mimeType: up.mimeType });
        if (opts.projectId) await this.tx(a, (tx) => tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId: opts.projectId!, fileId: id, category: categoryOfMime(up.mimeType), source: "upload", addedBy: a.userId }));
        return id;
      });
    }
    // Confere que é áudio decodificável e dentro do limite antes de enfileirar.
    const f = await this.tx(a, (tx) => this.fileRow(tx, a, fileId));
    const probe = await probeAudio(this.d.storage.localPath(f.storageKey)).catch(() => null);
    if (!probe) throw new VoiceError("validation_error", "Não foi possível ler este arquivo como áudio.");
    if (probe.durationSec > REVIEW_LIMITS.maxSeconds) throw new VoiceError("validation_error", `O áudio tem ${Math.round(probe.durationSec / 60)} min; o limite por revisão é ${REVIEW_LIMITS.maxSeconds / 60} min.`);
    return this.create(a, { kind: "file", fileId, ...opts });
  }

  /** Nova análise do mesmo áudio (ou da saída mais recente da narração), ligada à anterior para comparação. */
  async reanalyze(a: Actor, id: string) {
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    const sc = r.script as ScriptData | null;
    const common = { name: `${r.name.replace(/ \(nova análise.*\)$/, "")} (nova análise)`.slice(0, 160), projectId: r.projectId, style: r.style as ReviewStyle, language: r.language as CreateReviewInput["language"], transcribe: r.transcribe };
    if (r.voiceProjectId && r.sourceKind !== "file") {
      return this.create(a, { kind: "voice", voiceProjectId: r.voiceProjectId, output: r.sourceKind === "voice_full" ? "full" : "assembly", ...common, script: null }, { previousId: r.id });
    }
    return this.create(a, { kind: "file", fileId: r.fileId, ...common, script: sc ? { text: sc.text, origin: sc.origin, voiceScriptId: sc.voiceScriptId } : null }, { previousId: r.id });
  }

  /** Arquivo do reprodutor: só os arquivos desta revisão, com as permissões do usuário. */
  async fileContent(a: Actor, id: string, which: "play" | "original") {
    return this.tx(a, async (tx) => {
      const r = await this.load(tx, a, id);
      const fid = which === "play" ? (r.playFileId ?? r.fileId) : r.fileId;
      const f = await this.fileRow(tx, a, fid);
      return { path: this.d.storage.localPath(f.storageKey), name: f.name, mimeType: f.mimeType, size: f.size, playable: PLAYABLE.test(f.mimeType) };
    });
  }

  async remove(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const r = await this.load(tx, a, id);
      if (r.status === "processing") throw new VoiceError("conflict", "Aguarde o fim da análise para excluir.");
      // O arquivo de áudio original continua nos arquivos (pode estar em uso em outros módulos).
      await tx.update(voiceReviews).set({ previousId: null }).where(eq(voiceReviews.previousId, id));
      await tx.delete(voiceReviews).where(eq(voiceReviews.id, id));
    });
  }

  /* ---------------- Apontamentos e ações ---------------- */

  private async issueOf(a: Actor, id: string, issueId: string) {
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    const res = r.result as StoredResult | null;
    if (r.status !== "done" || !res) throw new VoiceError("conflict", "A análise ainda não terminou.");
    const issue = res.issues.find((i) => i.id === issueId);
    if (!issue) throw new VoiceError("not_found", "Apontamento não encontrado.");
    return { r, res, issue };
  }

  async setIssueStatus(a: Actor, id: string, issueId: string, status: ReviewIssue["status"]) {
    await this.tx(a, async (tx) => {
      const r = await this.load(tx, a, id);
      const res = r.result as StoredResult | null;
      const issue = res?.issues.find((i) => i.id === issueId);
      if (!res || !issue) throw new VoiceError("not_found", "Apontamento não encontrado.");
      issue.status = status;
      const actions = [...((r.actions as ReviewAction[]) ?? []), { at: new Date().toISOString(), type: "issue_status", label: `${issue.title} → ${status === "resolved" ? "resolvido" : status === "ignored" ? "ignorado" : "em aberto"}`, issueId, ref: null }];
      await tx.update(voiceReviews).set({ result: res, actions, updatedAt: new Date() }).where(eq(voiceReviews.id, id));
    });
    return this.get(a, id);
  }

  private segmentOf(r: Row, issue: ReviewIssue) {
    if (!r.voiceProjectId) throw new VoiceError("conflict", "Este áudio não veio de uma narração do Sentence Sync.");
    if (!issue.segmentId) throw new VoiceError("conflict", "Este apontamento não está ligado a uma frase do Sentence Sync.");
    return { vpid: r.voiceProjectId, segmentId: issue.segmentId };
  }

  /**
   * Regenera somente a frase do apontamento (Sentence Sync). A nova tomada fica
   * como candidata: o áudio anterior continua em uso até o usuário aprovar.
   */
  async regenerate(a: Actor, id: string, issueId: string) {
    const { r, issue } = await this.issueOf(a, id, issueId);
    if (r.sourceKind === "voice_full" && r.voiceProjectId) {
      await this.d.voice.generateFull(a, r.voiceProjectId, { force: true });
      await this.logAction(a, id, { type: "regenerate_full", label: "Nova versão da narração inteira solicitada (a atual continua em uso até aprovar)", issueId, ref: r.voiceProjectId });
      return this.get(a, id);
    }
    const { vpid, segmentId } = this.segmentOf(r, issue);
    await this.d.voice.generate(a, vpid, { segmentIds: [segmentId], force: true });
    const n = (r.segmentMap as SegmentMapItem[] | null)?.find((s) => s.segmentId === segmentId)?.number;
    await this.logAction(a, id, { type: "regenerate_segment", label: `Nova versão da frase ${n ?? ""} solicitada (a atual continua em uso até aprovar)`, issueId, ref: segmentId });
    return this.get(a, id);
  }

  /** Troca o texto da frase pela versão alternativa sugerida (o usuário escolheu aplicar). */
  async applyAlternative(a: Actor, id: string, issueId: string, text?: string) {
    const { r, issue } = await this.issueOf(a, id, issueId);
    const { vpid, segmentId } = this.segmentOf(r, issue);
    const t = (text ?? issue.alternativeText ?? "").trim();
    if (!t) throw new VoiceError("validation_error", "Não há versão alternativa para aplicar.");
    await this.d.voice.patchSegment(a, segmentId, { text: t });
    await this.logAction(a, id, { type: "apply_text", label: `Texto da frase alterado para: “${t.slice(0, 140)}”`, issueId, ref: `${vpid}:${segmentId}` });
    return this.get(a, id);
  }

  /** Estado das frases ligadas aos apontamentos (tomada em uso e candidata a aprovar). */
  async sync(a: Actor, id: string) {
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    if (!r.voiceProjectId) return { voiceProjectId: null, revision: null, segments: [], full: null };
    const v = await this.d.voice.get(a, r.voiceProjectId);
    const map = (r.segmentMap as SegmentMapItem[] | null) ?? [];
    return {
      voiceProjectId: v.id, revision: v.revision,
      segments: v.segments.map((s) => ({
        segmentId: s.id, number: s.number, text: s.text, status: s.status,
        current: s.current ? { takeId: s.current.id, fileId: s.current.fileId, text: s.current.text, durationMs: s.current.durationMs } : null,
        candidate: s.candidate ? { takeId: s.candidate.id, fileId: s.candidate.fileId, text: s.candidate.text, durationMs: s.candidate.durationMs } : null,
        analyzedTakeId: map.find((m) => m.segmentId === s.id)?.takeId ?? null,
      })),
      full: { status: v.full.status, current: v.full.current ? { takeId: v.full.current.id, fileId: v.full.current.fileId } : null, candidate: v.full.candidate ? { takeId: v.full.candidate.id, fileId: v.full.candidate.fileId } : null },
    };
  }

  async decideTake(a: Actor, id: string, input: { takeId: string; decision: "approve" | "discard"; full: boolean }) {
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    if (!r.voiceProjectId) throw new VoiceError("conflict", "Este áudio não veio de uma narração.");
    const v = input.full ? await (input.decision === "approve" ? this.d.voice.approveFull(a, input.takeId) : this.d.voice.discardFull(a, input.takeId)) : await (input.decision === "approve" ? this.d.voice.approveTake(a, input.takeId) : this.d.voice.discardTake(a, input.takeId));
    if (v.id !== r.voiceProjectId) throw new VoiceError("conflict", "A versão não pertence a esta narração.");
    const seg = v.segments.find((s) => s.current?.id === input.takeId || s.candidate?.id === input.takeId);
    await this.logAction(a, id, { type: input.decision === "approve" ? "approve_take" : "discard_take", label: `${input.decision === "approve" ? "Nova versão aprovada" : "Nova versão descartada"}${input.full ? " (narração inteira)" : seg ? ` — frase ${seg.number}` : ""}. As demais frases não mudaram.`, issueId: null, ref: input.takeId });
    return this.sync(a, id);
  }

  /**
   * Encaminha os trechos ao VoiceScript: notas de revisão e versões alternativas
   * como proposta (o usuário aprova antes de qualquer nova geração).
   */
  async toScript(a: Actor, id: string, issueIds: string[]) {
    if (!this.d.scripts) throw new VoiceError("unavailable", "VoiceScript indisponível.");
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    const res = r.result as StoredResult | null;
    if (!res) throw new VoiceError("conflict", "A análise ainda não terminou.");
    const chosen = res.issues.filter((i) => issueIds.includes(i.id) && i.sentence !== null);
    if (!chosen.length) throw new VoiceError("validation_error", "Escolha apontamentos ligados a frases do texto.");
    const sc = r.script as ScriptData | null;
    let scriptId = sc?.voiceScriptId ?? null;
    if (!scriptId && r.voiceProjectId) scriptId = (await this.d.scripts.fromVoice(a, r.voiceProjectId)).scriptId;
    if (!scriptId) {
      const text = sc?.text || res.transcript?.text || "";
      if (!text.trim()) throw new VoiceError("conflict", "Não há texto (roteiro ou transcrição) para encaminhar.");
      const lang = (r.language in VOICESCRIPT_LANGUAGES ? r.language : "pt") as keyof typeof VOICESCRIPT_LANGUAGES;
      const created = await this.d.scripts.create(a, { name: `${r.name} — texto revisado`.slice(0, 160), text, language: lang, style: r.style === "nao_definido" ? "documental" : (r.style as "documental"), projectId: r.projectId, channelId: null, ideaId: null, source: "voiceover", sourceRef: `review:${r.id}` });
      scriptId = created.id;
    }
    const items = chosen.map((i) => ({ sentence: res.sentences[i.sentence!]?.text ?? "", alternative: i.alternativeText, reason: `${i.title}. ${i.aiSuggestion ?? i.suggestion}`.slice(0, 300), kind: kindOf(i.category) })).filter((i) => i.sentence);
    const out = await this.d.scripts.proposeFromReview(a, scriptId, { reviewName: r.name, items });
    await this.tx(a, async (tx) => {
      const cur = await this.load(tx, a, id);
      const s = (cur.script as ScriptData | null) ?? { text: sc?.text ?? res.transcript?.text ?? "", origin: "transcrição", voiceScriptId: null, sentences: [] };
      await tx.update(voiceReviews).set({ script: { ...s, voiceScriptId: scriptId }, updatedAt: new Date() }).where(eq(voiceReviews.id, id));
    });
    await this.logAction(a, id, { type: "to_voicescript", label: `${chosen.length} trecho(s) enviados ao VoiceScript${out.edits ? ` — ${out.edits} versão(ões) alternativa(s) aguardando aprovação` : out.adapted ? " — adaptação dos parágrafos solicitada ao agente (aguarda aprovação)" : " — registrados como notas da próxima adaptação"}`, issueId: chosen.length === 1 ? chosen[0]!.id : null, ref: scriptId });
    return out;
  }

  /* ---------------- Relatório ---------------- */

  async reportMarkdown(a: Actor, id: string) {
    const r = await this.get(a, id);
    if (r.status !== "done" || !r.metrics || !r.report) throw new VoiceError("conflict", "A análise ainda não terminou.");
    const m = r.metrics;
    const t = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
    const lines = [
      `# Revisão da narração — ${r.name}`,
      "",
      `Áudio: ${r.source.label} · ${t(m.durationSec)} · ${m.codec} ${m.sampleRate} Hz${m.bitRate ? ` ${Math.round(m.bitRate / 1000)} kbps` : ""}`,
      `Analisado em ${new Date(r.finishedAt ?? r.createdAt).toLocaleString("pt-BR")}${r.transcript ? " · com transcrição (ElevenLabs Speech-to-Text)" : " · sem transcrição"}${r.script ? ` · roteiro: ${r.script.origin}` : ""}`,
      "",
      "> Indicadores práticos calculados a partir de medições do áudio; não são notas científicas ou absolutas.",
      "",
      "## Avaliação geral",
      "",
      r.report.overview,
      "",
      "## Pontos positivos",
      "",
      ...(r.report.positives.length ? r.report.positives.map((p) => `- ${p.text} _(${p.basis})_`) : ["- Nenhum destacado."]),
      "",
      "## Recomendações prioritárias",
      "",
      ...(r.report.priorities.length ? r.report.priorities.map((p, i) => `${i + 1}. ${p.text}`) : ["Nenhuma."]),
      "",
      "## Critérios",
      "",
      "| Critério | Situação | Base |",
      "| --- | --- | --- |",
      ...r.criteria.map((c) => `| ${c.label} | ${{ ok: "ok", atencao: "atenção", problema: "problema", nao_avaliado: "não avaliado" }[c.state]} | ${c.basis.replace(/\|/g, "/")} |`),
      "",
      "## Trechos que precisam de atenção",
      "",
      ...(r.issues.length
        ? r.issues.map((i) => `- **${i.global ? "arquivo inteiro" : `${t(i.start)}–${t(i.end)}`}** · ${REVIEW_CRITERIA[i.category]} · ${i.severity}${i.status !== "open" ? ` · ${i.status === "resolved" ? "resolvido" : "ignorado"}` : ""} — ${i.title}. ${i.explanation} Sugestão: ${i.aiSuggestion ?? i.suggestion}${i.alternativeText ? ` Versão alternativa: “${i.alternativeText}”` : ""}`)
        : ["Nenhum."]),
      "",
      "## Medições",
      "",
      `- Loudness integrado: ${m.integratedLufs ?? "—"} LUFS · true peak ${m.truePeakDbtp ?? "—"} dBTP · LRA ${m.lraLu ?? "—"} LU`,
      `- Ruído de fundo: ${m.noiseFloorDb ?? "—"} dBFS · relação fala/ruído: ${m.snrDb ?? "—"} dB`,
      `- Fala: ${m.speechSec} s · pausas: ${m.pauses} (longas: ${m.longPauses})`,
      `- Velocidade: ${m.wpm ?? "—"} palavras/min · altura média da voz: ${m.f0Hz ?? "—"} Hz · variação: ${m.pitchSpreadSemis ?? "—"} semitons`,
      m.scriptMatch !== null ? `- Palavras do roteiro reconhecidas: ${Math.round(m.scriptMatch * 100)}%` : "",
      "",
      ...(r.notEvaluated.length ? ["## Não avaliado", "", ...r.notEvaluated.map((n) => `- ${n.aspect}: ${n.reason}`), ""] : []),
      ...(r.comparison
        ? ["## Comparação com a análise anterior", "", `Anterior: ${r.comparison.previousName} (${new Date(r.comparison.previousAt).toLocaleString("pt-BR")}). Apontamentos: ${r.comparison.issues.before} → ${r.comparison.issues.after} (alta: ${r.comparison.issues.highBefore} → ${r.comparison.issues.highAfter}).`, "", ...r.comparison.metrics.map((x) => `- ${x.label}: ${x.before ?? "—"} → ${x.after ?? "—"} ${x.unit}`), ""]
        : []),
      ...(r.actions.length ? ["## Ações registradas", "", ...r.actions.map((x) => `- ${new Date(x.at).toLocaleString("pt-BR")}: ${x.label}`), ""] : []),
    ];
    const name = `${r.name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)} — revisão da narração.md`;
    return { name, text: lines.filter((l, i, xs) => !(l === "" && xs[i - 1] === "")).join("\n") };
  }

  /** Salva o relatório nos arquivos do projeto (um arquivo novo a cada vez; nada é sobrescrito). */
  async saveReport(a: Actor, id: string) {
    const r = await this.tx(a, (tx) => this.load(tx, a, id));
    if (!r.projectId) throw new VoiceError("conflict", "Vincule a revisão a um projeto antes de salvar.");
    const md = await this.reportMarkdown(a, id);
    const buf = Buffer.from(md.text, "utf8");
    let fileId: string;
    if (this.d.saveFile) fileId = (await this.d.saveFile(a, { name: md.name, mimeType: "text/markdown", buf, projectId: r.projectId })).fileId;
    else {
      fileId = await this.storeFile(a, { buf, name: md.name, mimeType: "text/markdown" });
      await this.tx(a, (tx) => tx.insert(projectFiles).values({ workspaceId: a.workspaceId, projectId: r.projectId!, fileId, category: categoryOfMime("text/markdown"), source: "upload", addedBy: a.userId }));
    }
    await this.tx(a, (tx) => tx.update(voiceReviews).set({ reportFileId: fileId, updatedAt: new Date() }).where(eq(voiceReviews.id, id)));
    await this.logAction(a, id, { type: "save_report", label: `Relatório salvo no projeto como “${md.name}”`, issueId: null, ref: fileId });
    return { fileId, name: md.name, projectId: r.projectId };
  }

  async updateMeta(a: Actor, id: string, p: { name?: string; projectId?: string | null }) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      if (p.projectId) await this.checkProject(tx, a, p.projectId);
      await tx.update(voiceReviews).set({ ...(p.name ? { name: p.name } : {}), ...(p.projectId !== undefined ? { projectId: p.projectId } : {}), updatedAt: new Date() }).where(eq(voiceReviews.id, id));
    });
    return this.get(a, id);
  }

  /* ---------------- Sigma ---------------- */

  /**
   * Pedido do Sigma: revisa a narração mais recente do projeto (montagem do
   * Sentence Sync ou narração inteira). O resultado volta para a atividade e a
   * memória do projeto quando a análise termina.
   */
  async requestFromSigma(a: Actor, projectId: string, f: { voiceProjectId?: string | null } = {}) {
    const vps = await this.d.voice.list(a, { projectId });
    const pick = f.voiceProjectId ? vps.filter((v) => v.id === f.voiceProjectId) : vps;
    for (const vp of pick) {
      const v = await this.d.voice.get(a, vp.id);
      const o = v.outputs.find((x) => x.kind === "assembly") ?? v.outputs.find((x) => x.kind === "full");
      if (!o) continue;
      return this.create(a, { kind: "voice", voiceProjectId: v.id, output: o.kind, name: `${v.name} — revisão pedida pelo Sigma`.slice(0, 160), projectId, style: "nao_definido", language: (["pt", "en", "es", "fr", "de", "it"].includes(v.settings.languageCode ?? "") ? v.settings.languageCode : "pt") as CreateReviewInput["language"], transcribe: true, script: null }, { requestedBy: "sigma" });
    }
    throw new VoiceError("conflict", "Nenhuma narração com áudio montado ou gerado neste projeto.");
  }

  /* ---------------- Fila e processamento ---------------- */

  enqueue(id: string) {
    if (!this.queue.includes(id)) this.queue.push(id);
    if (!this.loop) this.loop = this.drain().finally(() => (this.loop = null));
  }
  async idle() {
    while (this.loop) await this.loop;
  }
  async resumeAll() {
    const rows = await asSystem(this.d.db, async (tx) => {
      await tx.update(voiceReviews).set({ status: "queued", stage: "Na fila (retomada)", updatedAt: new Date() }).where(eq(voiceReviews.status, "processing"));
      return tx.select({ id: voiceReviews.id }).from(voiceReviews).where(eq(voiceReviews.status, "queued")).orderBy(asc(voiceReviews.createdAt));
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
        const p = this.run(id).finally(() => active.delete(p));
        active.add(p);
      }
      if (active.size) await Promise.race(active);
    }
  }
  private async setStage(id: string, stage: string) {
    await asSystem(this.d.db, (tx) => tx.update(voiceReviews).set({ stage, updatedAt: new Date() }).where(eq(voiceReviews.id, id)));
  }

  private async run(id: string) {
    const r = await asSystem(this.d.db, async (tx) => {
      const [x] = await tx.select().from(voiceReviews).where(eq(voiceReviews.id, id));
      if (!x || x.status !== "queued") return null;
      const [u] = await tx.update(voiceReviews).set({ status: "processing", stage: STAGES.measure, attempts: x.attempts + 1, error: null, updatedAt: new Date() }).where(and(eq(voiceReviews.id, id), eq(voiceReviews.status, "queued"))).returning();
      return u ?? null;
    });
    if (!r) return;
    const a = { userId: r.createdBy, workspaceId: r.workspaceId };
    try {
      const f = await this.tx(a, (tx) => this.fileRow(tx, a, r.fileId));
      if (f.status === "blocked") throw new VoiceError("validation_error", "O arquivo foi bloqueado pela verificação de segurança.");
      if ((f.status === "pending" || f.status === "processing") && r.attempts < 40) {
        // Ainda na verificação do File Manager: volta para a fila sem analisar nada.
        await asSystem(this.d.db, (tx) => tx.update(voiceReviews).set({ status: "queued", stage: "Aguardando a verificação do arquivo", updatedAt: new Date() }).where(eq(voiceReviews.id, id)));
        setTimeout(() => this.enqueue(id), 1_500).unref?.();
        return;
      }
      const result = await this.process(r, a, this.d.storage.localPath(f.storageKey), f.mimeType, f.name);
      await asSystem(this.d.db, (tx) => tx.update(voiceReviews).set({ status: "done", stage: "Concluída", result: result.stored, playFileId: result.playFileId, credits: result.credits, finishedAt: new Date(), updatedAt: new Date() }).where(eq(voiceReviews.id, id)));
      if (r.requestedBy === "sigma" && r.projectId && this.d.sigma) {
        const open = result.stored.issues;
        const summary = `Voiceover Review “${r.name}”: ${open.length} ponto(s) de atenção (${open.filter((i) => i.severity === "alta").length} de importância alta) em ${Math.round(result.stored.metrics.durationSec)} s de áudio. ${result.stored.report.overview}`.slice(0, 1_500);
        const memory = result.stored.report.priorities.length ? `Revisão da narração “${r.name}” — prioridades: ${result.stored.report.priorities.map((p) => p.text).join(" | ")}`.slice(0, 1_500) : undefined;
        await this.d.sigma.note(a, r.projectId, { type: "voice_review_ready", summary, memory }).catch((e) => this.d.log?.error({ err: e, reviewId: id }, "falha ao registrar revisão no Sigma"));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha inesperada.";
      if (!(e instanceof VoiceError)) this.d.log?.error({ err: e, reviewId: id }, "falha no Voiceover Review");
      await asSystem(this.d.db, (tx) => tx.update(voiceReviews).set({ status: "failed", stage: "Falhou", error: msg.slice(0, 1_000), finishedAt: new Date(), updatedAt: new Date() }).where(eq(voiceReviews.id, id)));
      if (r.requestedBy === "sigma" && r.projectId && this.d.sigma) await this.d.sigma.note(a, r.projectId, { type: "voice_review_failed", summary: `Voiceover Review “${r.name}” não foi concluído: ${msg}`.slice(0, 600) }).catch(() => undefined);
    }
  }

  /** Transcrição pela ElevenLabs: por frase (montagem do Sentence Sync) ou do arquivo inteiro. */
  private async transcribeFor(r: Row, a: Actor, path: string, fileName: string, durationSec: number): Promise<{ words: Word[] | null; reason: string | null; credits: number; text: string }> {
    if (!r.transcribe) return { words: null, reason: "Transcrição desativada nesta revisão.", credits: 0, text: "" };
    if (!this.d.tts.available) return { words: null, reason: "ElevenLabs não configurada (ELEVENLABS_API_KEY ausente): sem transcrição.", credits: 0, text: "" };
    const lang = r.language || null;
    let credits = 0;
    const charge = (seconds: number) =>
      this.tx(a, async (tx) => {
        credits += await this.d.credits.charge(tx, a, { provider: "elevenlabs", model: ELEVEN_STT_MODEL, inputTokens: Math.max(1, Math.ceil(seconds)), outputTokens: 0 }, { purpose: "voice.stt", refType: "voice_review", refId: r.id });
      });
    try {
      const map = r.segmentMap as SegmentMapItem[] | null;
      if (map?.length) {
        const words: Word[] = [];
        for (const m of map) {
          const tf = await this.tx(a, (tx) => this.fileRow(tx, a, m.takeFileId));
          const res = await this.d.tts.transcribe({ audio: await readFile(this.d.storage.localPath(tf.storageKey)), fileName: tf.name, languageCode: lang });
          await charge(res.seconds || tf.size / 16_000);
          const off = m.start - m.trimLead;
          for (const w of res.words) {
            if (w.end < m.trimLead - 0.05 || w.start > m.trimLead + m.len + 0.05) continue; // cortado na montagem
            words.push({ text: w.text, start: Math.max(m.start, w.start + off), end: Math.min(m.end, w.end + off) });
          }
        }
        return { words, reason: null, credits, text: words.map((w) => w.text).join(" ") };
      }
      const res = await this.d.tts.transcribe({ audio: await readFile(path), fileName, languageCode: lang });
      await charge(res.seconds || durationSec);
      return { words: res.words.map((w) => ({ text: w.text, start: w.start, end: w.end })), reason: null, credits, text: res.text };
    } catch (e) {
      // Sem transcrição a análise do sinal continua válida; o motivo fica registrado.
      return { words: null, reason: `Transcrição não realizada: ${e instanceof Error ? e.message : "falha no provedor"}`, credits, text: "" };
    }
  }

  private async process(r: Row, a: Actor, path: string, mimeType: string, fileName: string) {
    return this.withTmp(async (dir) => {
      const probe = await probeAudio(path).catch(() => {
        throw new VoiceError("validation_error", "Não foi possível ler o arquivo como áudio.");
      });
      if (probe.durationSec > REVIEW_LIMITS.maxSeconds) throw new VoiceError("validation_error", `O áudio passa do limite de ${REVIEW_LIMITS.maxSeconds / 60} minutos.`);
      if (probe.durationSec < 0.5) throw new VoiceError("validation_error", "O áudio é curto demais para analisar (menos de 0,5 s).");
      let playFileId = r.playFileId;
      if (!PLAYABLE.test(mimeType) && !playFileId) {
        const out = join(dir, "play.mp3");
        await toPlayableMp3(path, out);
        playFileId = await this.storeFile(a, { buf: await readFile(out), name: `${r.sourceLabel.replace(/\.[^.]+$/, "")} (reprodução).mp3`, mimeType: "audio/mpeg" });
      }
      const [pcm, loud, stats] = await Promise.all([decodePcm(path), measureLoudness(path), measureStats(path)]);
      const sig = analyzeSignal(pcm);

      await this.setStage(r.id, STAGES.transcribe);
      const tr = await this.transcribeFor(r, a, path, fileName, probe.durationSec);

      await this.setStage(r.id, STAGES.align);
      const sc = r.script as ScriptData | null;
      const map = r.segmentMap as SegmentMapItem[] | null;
      const script = map?.length ? map.map((m) => m.text) : sc?.sentences.length ? sc.sentences : null;
      const out = analyze({ probe, loud, stats, sig, words: tr.words, script, segments: map?.length ? map.map((m) => ({ id: m.segmentId, number: m.number })) : null, style: r.style as ReviewStyle, noTranscriptReason: tr.reason });
      // Sem transcrição, a montagem do Sentence Sync ainda dá o tempo exato de cada frase.
      if (map?.length) {
        for (const s of out.sentences) {
          const m = map[s.index];
          if (!m || s.start !== null) continue;
          s.start = m.start;
          s.end = m.end;
          const st = rangeStats(sig, m.start, m.end);
          s.levelDb = st.levelDb;
          s.f0Hz = st.f0Hz;
          s.pitchSpreadSemis = st.pitchSpreadSemis;
          s.finalPitchSemis = st.finalPitchSemis;
        }
      }
      const issues: ReviewIssue[] = out.issues;

      await this.setStage(r.id, STAGES.report);
      const report = await this.report(r, a, out.metrics, out.criteria, issues, out.sentences, out.notEvaluated);
      const comparison = await this.compare(r, a, out.metrics, issues);
      const stored: StoredResult = {
        metrics: out.metrics, criteria: out.criteria, issues, sentences: out.sentences,
        transcript: tr.words ? { text: tr.text, words: tr.words } : null,
        envelope: sig.envelope, silences: sig.silences.map((s) => ({ start: Math.round(s.start * 100) / 100, end: Math.round(s.end * 100) / 100 })),
        report, comparison, notEvaluated: out.notEvaluated,
      };
      return { stored, playFileId, credits: tr.credits + report.credits };
    });
  }

  /** Relatório: o agente (Agent Core) interpreta os fatos medidos; sem ele, resumo automático. */
  private async report(r: Row, a: Actor, m: ReviewMetrics, criteria: CriterionStatus[], issues: ReviewIssue[], sentences: ReviewSentence[], notEvaluated: { aspect: string; reason: string }[]): Promise<ReviewReport & { credits: number }> {
    const fallback = (note: string) => ({ ...automaticOverview(issues, criteria, m), ai: false, note, credits: 0 });
    if (!this.d.core) return fallback("Resumo automático a partir das medições (Agent Core indisponível).");
    const t = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
    const facts = [
      `Áudio: ${r1(m.durationSec)} s, ${m.codec}, ${m.sampleRate} Hz, ${m.channels} canal(is). Estilo pretendido: ${r.style}. Idioma: ${r.language}.`,
      `Medições: loudness ${m.integratedLufs ?? "—"} LUFS; true peak ${m.truePeakDbtp ?? "—"} dBTP; ruído ${m.noiseFloorDb ?? "—"} dBFS; fala/ruído ${m.snrDb ?? "—"} dB; fala ${m.speechSec} s; pausas ${m.pauses} (longas ${m.longPauses}); velocidade ${m.wpm ?? "—"} palavras/min; altura média ${m.f0Hz ?? "—"} Hz; variação ${m.pitchSpreadSemis ?? "—"} semitons; roteiro reconhecido ${m.scriptMatch === null ? "—" : `${Math.round(m.scriptMatch * 100)}%`}.`,
      `Critérios: ${criteria.map((c) => `${c.label}=${c.state}`).join("; ")}.`,
      notEvaluated.length ? `Não avaliado: ${notEvaluated.map((n) => `${n.aspect} (${n.reason})`).join("; ")}.` : "",
      `<apontamentos>\n${issues.slice(0, 80).map((i) => `${i.id} [${i.category}, ${i.severity}, ${i.global ? "arquivo inteiro" : `${t(i.start)}–${t(i.end)}`}] ${i.title}. ${i.explanation} Evidência: ${JSON.stringify(i.evidence)}.${i.sentence !== null ? ` Frase: “${(sentences[i.sentence]?.text ?? "").slice(0, 300)}”${i.textRelated ? " (o texto pode ajudar)" : ""}` : ""}`).join("\n")}\n</apontamentos>`,
    ].filter(Boolean).join("\n\n");
    try {
      const res = await this.d.core.core.execute(a, {
        agent: { kind: "system", slug: "voiceover-review" }, module: "voice", purpose: "voicereview.report",
        ref: { type: "voice_review", id: r.id }, projectId: r.projectId ?? undefined,
        system: SYSTEM, messages: [{ role: "user", content: facts }], schema: VoiceoverReviewAgentOutput, effort: "medium", maxTokens: 8_000,
      });
      const o = res.data;
      const ids = new Set(issues.map((i) => i.id));
      for (const s of o.suggestions) {
        const i = issues.find((x) => x.id === s.issueId);
        if (!i) continue;
        i.aiSuggestion = s.suggestion.trim().slice(0, 800) || null;
        const alt = s.alternativeText?.replace(/<[^>]+>|\[[^\]]*\]|[*_#`]/g, "").replace(/\s+/g, " ").trim();
        i.alternativeText = alt && i.sentence !== null && i.textRelated ? alt.slice(0, 1_200) : null;
      }
      return {
        overview: o.overview.trim().slice(0, 2_000),
        positives: o.positives.map((p) => ({ text: p.text.slice(0, 400), basis: p.basis.slice(0, 300) })),
        priorities: o.priorities.map((p) => ({ text: p.text.slice(0, 500), issueIds: p.issueIds.filter((x) => ids.has(x)) })),
        ai: true,
        note: "Texto do agente Voiceover Review (Agent Core) sobre as medições acima; os apontamentos e tempos vêm da análise do áudio.",
        credits: res.credits ?? 0,
      };
    } catch (e) {
      const code = (e as { code?: string })?.code;
      return fallback(code === "insufficient_credits" ? "Resumo automático (créditos insuficientes para o relatório do agente)." : `Resumo automático a partir das medições (agente indisponível: ${(e as Error).message?.slice(0, 160) ?? "erro"}).`);
    }
  }

  /** Comparação com a análise anterior do mesmo áudio/narração (ou a indicada). */
  private async compare(r: Row, a: Actor, m: ReviewMetrics, issues: ReviewIssue[]): Promise<ReviewComparison | null> {
    const prev = await this.tx(a, async (tx) => {
      if (r.previousId) {
        const [p] = await tx.select().from(voiceReviews).where(and(eq(voiceReviews.id, r.previousId), eq(voiceReviews.workspaceId, a.workspaceId), eq(voiceReviews.status, "done")));
        if (p) return p;
      }
      const subject = r.voiceProjectId && r.sourceKind !== "file" ? and(eq(voiceReviews.voiceProjectId, r.voiceProjectId), eq(voiceReviews.sourceKind, r.sourceKind)) : eq(voiceReviews.fileId, r.fileId);
      const [p] = await tx.select().from(voiceReviews).where(and(eq(voiceReviews.workspaceId, a.workspaceId), eq(voiceReviews.status, "done"), ne(voiceReviews.id, r.id), lt(voiceReviews.createdAt, r.createdAt), subject)).orderBy(desc(voiceReviews.createdAt)).limit(1);
      return p ?? null;
    });
    const pr = prev?.result as StoredResult | null | undefined;
    if (!prev || !pr) return null;
    const pm = pr.metrics;
    const lufsDist = (v: number | null) => (v === null ? null : Math.abs(v - -16));
    const row = (label: string, before: number | null, after: number | null, unit: string, lowerIsBetter: boolean | null) => ({
      label, before, after, unit, better: before === null || after === null || lowerIsBetter === null || before === after ? null : lowerIsBetter ? after < before : after > before,
    });
    const cat = (xs: ReviewIssue[], k: string) => xs.filter((i) => i.category === k).length;
    return {
      previousId: prev.id, previousAt: iso(prev.createdAt)!, previousName: prev.name,
      metrics: [
        row("Duração", r1(pm.durationSec), r1(m.durationSec), "s", null),
        { ...row("Loudness integrado", pm.integratedLufs, m.integratedLufs, "LUFS", null), better: lufsDist(pm.integratedLufs) === null || lufsDist(m.integratedLufs) === null || lufsDist(pm.integratedLufs) === lufsDist(m.integratedLufs) ? null : lufsDist(m.integratedLufs)! < lufsDist(pm.integratedLufs)! },
        row("Ruído de fundo", pm.noiseFloorDb, m.noiseFloorDb, "dBFS", true),
        row("Pausas longas", pm.longPauses, m.longPauses, "", true),
        row("Velocidade", pm.wpm, m.wpm, "palavras/min", null),
        row("Variação da voz", pm.pitchSpreadSemis, m.pitchSpreadSemis, "semitons", false),
        row("Roteiro reconhecido", pm.scriptMatch === null ? null : Math.round(pm.scriptMatch * 100), m.scriptMatch === null ? null : Math.round(m.scriptMatch * 100), "%", false),
      ],
      issues: { before: pr.issues.length, after: issues.length, highBefore: pr.issues.filter((i) => i.severity === "alta").length, highAfter: issues.filter((i) => i.severity === "alta").length },
      categories: (Object.keys(REVIEW_CRITERIA) as (keyof typeof REVIEW_CRITERIA)[]).map((k) => ({ key: k, label: REVIEW_CRITERIA[k], before: cat(pr.issues, k), after: cat(issues, k) })).filter((c) => c.before || c.after),
    };
  }
}

/** Categoria do apontamento → tipo de alteração do VoiceScript. */
function kindOf(c: ReviewIssue["category"]) {
  return ({ ritmo: "ritmo", pausas: "pausa", pronuncia: "pronúncia", articulacao: "clareza", fluidez: "fluidez", estilo: "naturalidade", entonacao: "ênfase", variacao: "ênfase", consistencia: "naturalidade", naturalidade: "naturalidade", cortes: "clareza", tecnica: "clareza" } as const)[c];
}

