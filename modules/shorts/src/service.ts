import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  CaptionStyle,
  CutsOutput,
  ResearchOutput,
  ScriptOutput,
  SeoOutput,
  SHORTS_LIMITS,
  ShortBrief,
  ShortDoc,
  emptyShortDoc,
  type CutAnalysis,
  type MediaProbe,
  type ShortDetailDTO,
  type ShortJobDTO,
  type ShortMediaDTO,
  type ShortSummaryDTO,
} from "@seo-master/contracts";
import { AIError, type AIContentPart, type AIProvider, type StructuredRequest } from "@seo-master/ai";
import { runOptions, type AgentDefinition, type HireSettings } from "@seo-master/agents";
import { AgentCore, CoreError, analyticsContextFor, channelGuidelinesFor, knowledgeTextFor } from "@seo-master/agent-core";
import { InsufficientCreditsError, type CreditGate } from "@seo-master/billing";
import { captionStyles, files, shortsEvents, shortsJobs, shortsMedia, shortsProjects, shortsResearch, shortsVersions, usageEvents, withUser, type Database, type Tx } from "@seo-master/db";
import type { AgentDirectory } from "@seo-master/module-agents";
import type { SigmaService } from "@seo-master/module-sigma";
import { CUTS_TASK, IMPORT_TASK, RESEARCH_TASK, SCRIPT_TASK, SEO_TASK, briefBlock, checkSeo, scriptContext, toScript, validCuts } from "./ai";
import { captionsFromScript, captionsFromTranscript, renderHash, renderProblems, timelineSeconds } from "./captions";
import { ShortsJobRunner, type JobRow } from "./jobs";
import { extractEmbeddedSubtitles, extractFrames, mediaToolsAvailable, parseSubtitles, probe, type Segment } from "./media";
import { buildRenderPlan, executeRender, type RenderMedia } from "./render";

export type ShortsErrorCode = "not_found" | "conflict" | "validation_error" | "ai_unavailable" | "ai_refused" | "insufficient_credits" | "agent_required" | "unsupported";
export class ShortsError extends Error {
  constructor(readonly code: ShortsErrorCode, message: string, readonly details?: unknown) {
    super(message);
  }
}

export type Actor = { userId: string; workspaceId: string };

/** Armazenamento de mídia (streaming e caminho local para o ffmpeg). */
export interface MediaStore {
  writeStream(key: string, stream: Readable): Promise<void>;
  putFile(key: string, path: string): Promise<void>;
  localPath(key: string): string;
}

export type ShortsDeps = {
  db: Database;
  ai: AIProvider;
  credits: CreditGate;
  directory: AgentDirectory;
  sigma: SigmaService;
  storage: MediaStore;
  /** Pasta de trabalho temporária do ffmpeg. */
  workDir: string;
  notify?: (shortId: string) => void;
  log?: { error: (obj: unknown, msg?: string) => void };
  agentCore?: AgentCore;
};

const iso = (d: Date | string) => new Date(d).toISOString();
const MIME_KIND: Record<string, "video" | "audio" | "image"> = {
  "video/mp4": "video", "video/quicktime": "video", "video/webm": "video",
  "audio/mpeg": "audio", "audio/wav": "audio", "audio/x-wav": "audio", "audio/mp4": "audio", "audio/aac": "audio",
  "image/png": "image", "image/jpeg": "image", "image/webp": "image",
};
export const SHORTS_MIME = Object.keys(MIME_KIND);
const ROLE_FOR: Record<"video" | "audio" | "image", ("source" | "narration" | "music" | "asset")[]> = { video: ["source", "asset"], audio: ["narration", "music"], image: ["asset"] };

/**
 * Shorts Architect: pesquisa, roteiro, cortes de vídeos longos, montagem,
 * legendas, SEO, revisão e exportação. A IA é a dos agentes contratados
 * (Shorts Architect, Research Agent, SEO Agent); o vídeo é processado de
 * verdade pelo ffmpeg em tarefas assíncronas.
 */
export class ShortsService {
  readonly runner: ShortsJobRunner;
  private readonly core: AgentCore;

  constructor(private readonly deps: ShortsDeps) {
    this.core = deps.agentCore ?? new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits });
    this.runner = new ShortsJobRunner(deps.db, (job, signal, progress) => this.execute(job, signal, progress), deps.log, deps.notify);
  }

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  private async load(tx: Tx, actor: Actor, id: string) {
    const [s] = await tx.select().from(shortsProjects).where(and(eq(shortsProjects.id, id), eq(shortsProjects.workspaceId, actor.workspaceId), isNull(shortsProjects.deletedAt)));
    if (!s) throw new ShortsError("not_found", "Short não encontrado.");
    return s;
  }

  private async event(tx: Tx, actor: Actor, shortId: string, type: string, summary: string) {
    await tx.insert(shortsEvents).values({ workspaceId: actor.workspaceId, shortId, type, summary, actorId: actor.userId });
    this.deps.notify?.(shortId);
  }

  /** Registra no projeto do Sigma vinculado (Agent Canvas mostra na atividade). */
  private async noteSigma(actor: Actor, projectId: string | null, type: string, summary: string) {
    if (!projectId) return;
    try {
      await this.deps.sigma.note(actor, projectId, { type, summary });
    } catch {
      /* projeto removido ou sem acesso: o histórico do Short continua íntegro */
    }
  }

  private async nextVersion(tx: Tx, shortId: string) {
    const [v] = await tx.select({ n: shortsVersions.number }).from(shortsVersions).where(eq(shortsVersions.shortId, shortId)).orderBy(desc(shortsVersions.number)).limit(1);
    return (v?.n ?? 0) + 1;
  }

  private async snapshot(tx: Tx, actor: Actor, shortId: string, doc: ShortDoc, label: string, source: "user" | "ai" | "system") {
    const number = await this.nextVersion(tx, shortId);
    await tx.insert(shortsVersions).values({ workspaceId: actor.workspaceId, shortId, number, label, source, doc, createdBy: actor.userId });
    return number;
  }

  /** Guarda o estado atual antes de a IA alterá-lo (se mudou desde a última versão). */
  private async snapshotIfChanged(tx: Tx, actor: Actor, shortId: string, doc: ShortDoc) {
    const [last] = await tx.select().from(shortsVersions).where(eq(shortsVersions.shortId, shortId)).orderBy(desc(shortsVersions.number)).limit(1);
    // jsonb reordena chaves: compara documentos normalizados pelo schema.
    if (!last || JSON.stringify(ShortDoc.parse(last.doc)) !== JSON.stringify(ShortDoc.parse(doc))) await this.snapshot(tx, actor, shortId, doc, "Antes da alteração pela IA", "system");
  }

  /* ---------------- Agentes (Agent Core) ---------------- */

  private async agent(actor: Actor, prefs: string[]): Promise<{ def: AgentDefinition; hireId: string; settings: HireSettings }> {
    const active = await this.tx(actor, (tx) => this.deps.directory.activeForWorkspace(tx, actor.workspaceId));
    for (const slug of prefs) {
      const a = active.find((x) => x.def.slug === slug && x.def.available !== false);
      if (a) return a;
    }
    throw new ShortsError("agent_required", `Contrate e ative o ${prefs.length > 1 ? `${prefs.map((s) => this.deps.directory.listing(s)?.name ?? s).join(" ou o ")}` : (this.deps.directory.listing(prefs[0]!)?.name ?? prefs[0])} no Marketplace (contratação gratuita; o uso consome créditos).`);
  }

  private async agentsStatus(actor: Actor) {
    const active = await this.tx(actor, (tx) => this.deps.directory.activeForWorkspace(tx, actor.workspaceId));
    const ROLES: [string, string][] = [
      ["shorts-architect", "Ideias, roteiros, cortes e legendas"],
      ["research-agent", "Pesquisa na web (opcional; senão o Shorts Architect pesquisa)"],
      ["seo-agent", "Títulos, descrições e hashtags (opcional; senão o Shorts Architect)"],
    ];
    return ROLES.map(([slug, role]) => ({ slug, name: this.deps.directory.listing(slug)?.name ?? slug, role, available: active.some((a) => a.def.slug === slug && a.def.available !== false) }));
  }

  private async callAgent<T>(
    actor: Actor,
    agent: { def: AgentDefinition; hireId: string; settings: HireSettings },
    req: { purpose: string; task: string; content: string | AIContentPart[]; schema: StructuredRequest<T>["schema"]; webResearch?: { maxSearches: number }; ref: { type: string; id: string } },
  ) {
    // Diretrizes do canal do projeto vinculado ao Short (Manual aprovado), se o agente estiver autorizado no canal.
    const { guidelines, knowledge, analytics } = await this.tx(actor, async (tx) => {
      const [sp] = req.ref.type === "short" ? await tx.select({ projectId: shortsProjects.projectId }).from(shortsProjects).where(eq(shortsProjects.id, req.ref.id)) : [];
      const projectId = sp?.projectId ?? null;
      return {
        guidelines: req.ref.type === "short" ? await channelGuidelinesFor(tx, { workspaceId: actor.workspaceId, projectId, agentSlug: agent.def.slug, system: false }) : null,
        // SEO Knowledge Studio: bibliotecas autorizadas ao agente (pelo Agent Core).
        knowledge: await knowledgeTextFor(tx, { workspaceId: actor.workspaceId, agentSlug: agent.def.slug, projectId, query: `${req.task}\n${typeof req.content === "string" ? req.content.slice(0, 2_000) : ""}`, userId: actor.userId }),
        // YouTube Analytics do canal do projeto (resultados de Shorts), se liberado para o agente.
        analytics: await analyticsContextFor(tx, { workspaceId: actor.workspaceId, projectId, agentSlug: agent.def.slug }),
      };
    });
    // Pelo Agent Core: identidade e permissões do agente, modelo, limites, custos e registro.
    return this.core
      .execute(actor, {
        agent: { kind: "hired", def: agent.def, hireId: agent.hireId, settings: agent.settings },
        module: "shorts",
        purpose: req.purpose,
        ref: req.ref,
        system: `Você está trabalhando no módulo Shorts Architect do SEO Master.\n${req.task}${guidelines ? `\n\n<diretrizes_do_canal>\nSiga a identidade e as diretrizes aprovadas do canal:\n${guidelines}\n</diretrizes_do_canal>` : ""}${knowledge ? `\n\n<base_de_conhecimento>\n${knowledge}\n</base_de_conhecimento>` : ""}${analytics ? `\n\n<desempenho_do_canal>\n${analytics}\n</desempenho_do_canal>` : ""}`,
        messages: [{ role: "user", content: req.content }],
        schema: req.schema,
        maxTokens: Math.max(runOptions(agent.def).maxTokens, 4_000),
        webResearch: req.webResearch,
        tools: [...(req.webResearch ? (["web_research"] as const) : []), ...(Array.isArray(req.content) && req.content.some((c) => c.type === "image") ? (["vision"] as const) : [])],
      })
      .catch((e) => {
        if (!(e instanceof CoreError)) throw e;
        const code = e.code === "insufficient_credits" ? "insufficient_credits" : e.code === "ai_refused" ? "ai_refused" : e.code === "permission_denied" ? "agent_required" : "ai_unavailable";
        throw new ShortsError(code, e.message);
      });
  }

  /* ---------------- Projetos ---------------- */

  async list(actor: Actor): Promise<ShortSummaryDTO[]> {
    const projects = new Map((await this.deps.sigma.list(actor)).map((p) => [p.id, p.name]));
    const { rows, renders } = await this.tx(actor, async (tx) => {
      const rows = await tx.select().from(shortsProjects).where(and(eq(shortsProjects.workspaceId, actor.workspaceId), isNull(shortsProjects.deletedAt))).orderBy(desc(shortsProjects.updatedAt));
      const renders = rows.length ? await tx.select({ shortId: shortsJobs.shortId }).from(shortsJobs).where(and(inArray(shortsJobs.shortId, rows.map((r) => r.id)), eq(shortsJobs.type, "render"), eq(shortsJobs.status, "done"))) : [];
      return { rows, renders };
    });
    return rows.map((r) => this.summary(r, projects.get(r.projectId ?? "") ?? null, renders.some((x) => x.shortId === r.id)));
  }

  private summary(r: typeof shortsProjects.$inferSelect, projectName: string | null, hasRender: boolean): ShortSummaryDTO {
    const doc = ShortDoc.parse(r.doc);
    return { id: r.id, name: r.name, status: r.status, seconds: timelineSeconds(doc.timeline), clips: doc.timeline.clips.length, hasRender, projectId: r.projectId, projectName, updatedAt: iso(r.updatedAt) };
  }

  async create(actor: Actor, input: { name: string; brief: ShortBrief; projectId: string | null; idea: { title: string; angle: string; hooks: string[] } | null; fromTask: { projectId: string; taskKey: string } | null }) {
    const projectId = input.fromTask?.projectId ?? input.projectId;
    if (projectId) await this.deps.sigma.get(actor, projectId);
    const doc = emptyShortDoc();
    if (input.idea) Object.assign(doc.script, { title: input.idea.title, angle: input.idea.angle, hooks: input.idea.hooks });
    const id = randomUUID();
    await this.tx(actor, async (tx) => {
      await tx.insert(shortsProjects).values({ id, workspaceId: actor.workspaceId, name: input.name, projectId, brief: input.brief, doc, createdBy: actor.userId });
      await this.snapshot(tx, actor, id, doc, input.idea ? "Criado a partir de ideia da pesquisa" : "Criado", "user");
      await this.event(tx, actor, id, "created", input.fromTask ? `Criado a partir da tarefa ${input.fromTask.taskKey} do Sigma.` : "Short criado.");
    });
    await this.noteSigma(actor, projectId, "short_created", `Short “${input.name}” criado no Shorts Architect.`);
    if (input.fromTask) await this.importFromTask(actor, id, input.fromTask);
    return this.get(actor, id);
  }

  /** Converte a entrega aceita de uma tarefa do Sigma em roteiro (delegação Sigma → Shorts). */
  private async importFromTask(actor: Actor, shortId: string, from: { projectId: string; taskKey: string }) {
    const d = await this.deps.sigma.get(actor, from.projectId);
    const task = d.tasks.find((t) => t.key === from.taskKey);
    const accepted = task && [...task.results].reverse().find((r) => r.status === "accepted" || r.status === "accepted_by_user");
    if (!task || !accepted) throw new ShortsError("conflict", "A tarefa não tem resultado aceito para importar.");
    const s = await this.tx(actor, (tx) => this.load(tx, actor, shortId));
    const agent = await this.agent(actor, ["shorts-architect"]);
    const res = await this.callAgent(actor, agent, {
      purpose: "shorts.import",
      task: IMPORT_TASK,
      content: `${briefBlock(ShortBrief.parse(s.brief))}\n\n<entrega task="${task.key}" titulo="${task.title}">\n${accepted.output.deliverable.slice(0, 30_000)}\n</entrega>`,
      schema: ScriptOutput,
      ref: { type: "short", id: shortId },
    });
    await this.tx(actor, async (tx) => {
      const cur = await this.load(tx, actor, shortId);
      const doc = ShortDoc.parse(cur.doc);
      doc.script = toScript(res.data);
      await tx.update(shortsProjects).set({ doc, version: cur.version + 1, updatedAt: new Date() }).where(eq(shortsProjects.id, shortId));
      await this.snapshot(tx, actor, shortId, doc, `Roteiro importado de ${task.key} (Sigma)`, "ai");
      await this.event(tx, actor, shortId, "imported", `Roteiro importado da entrega de ${task.key} — ${task.title}.`);
    });
  }

  async get(actor: Actor, id: string): Promise<ShortDetailDTO> {
    const data = await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      const media = await tx.select({ m: shortsMedia, f: files }).from(shortsMedia).innerJoin(files, eq(files.id, shortsMedia.fileId)).where(eq(shortsMedia.shortId, id)).orderBy(desc(shortsMedia.createdAt));
      const jobs = await tx.select().from(shortsJobs).where(eq(shortsJobs.shortId, id)).orderBy(desc(shortsJobs.createdAt)).limit(30);
      const versions = await tx.select({ number: shortsVersions.number, label: shortsVersions.label, source: shortsVersions.source, createdAt: shortsVersions.createdAt }).from(shortsVersions).where(eq(shortsVersions.shortId, id)).orderBy(desc(shortsVersions.number)).limit(100);
      const events = await tx.select().from(shortsEvents).where(eq(shortsEvents.shortId, id)).orderBy(desc(shortsEvents.seq)).limit(100);
      const usage = await tx.select().from(usageEvents).where(and(eq(usageEvents.refType, "short"), eq(usageEvents.refId, id)));
      return { s, media, jobs, versions, events, usage };
    });
    const { s } = data;
    const doc = ShortDoc.parse(s.doc);
    const hash = renderHash(doc);
    const jobs = data.jobs.map((j) => this.jobDTO(j));
    const current = data.jobs.find((j) => j.type === "render" && j.status === "done" && (j.input as { docHash?: string }).docHash === hash);
    const projectName = s.projectId ? await this.deps.sigma.get(actor, s.projectId).then((p) => p.name, () => null) : null;
    return {
      ...this.summary(s, projectName, data.jobs.some((j) => j.type === "render" && j.status === "done")),
      brief: ShortBrief.parse(s.brief),
      doc,
      version: s.version,
      review: (s.review as ShortDetailDTO["review"]) ?? null,
      media: data.media.map(({ m, f }) => this.mediaDTO(m, f)),
      jobs,
      versions: data.versions.map((v) => ({ ...v, createdAt: iso(v.createdAt) })),
      events: data.events.map((e) => ({ id: e.id, type: e.type, summary: e.summary, createdAt: iso(e.createdAt) })),
      usage: data.usage.reduce((a, u) => ({ credits: a.credits + u.credits, inputTokens: a.inputTokens + u.inputTokens, outputTokens: a.outputTokens + u.outputTokens, calls: a.calls + 1 }), { credits: 0, inputTokens: 0, outputTokens: 0, calls: 0 }),
      agents: await this.agentsStatus(actor),
      capabilities: { ai: this.deps.ai.available, rendering: await mediaToolsAvailable(), speechToText: false, voiceGeneration: false, imageGeneration: false, youtubePublishing: false },
      currentRender: current ? this.jobDTO(current) : null,
    };
  }

  private jobDTO(j: JobRow): ShortJobDTO {
    return { id: j.id, type: j.type, status: j.status, progress: j.progress, step: j.step, error: j.error, attempts: j.attempts, output: (j.output as ShortJobDTO["output"]) ?? null, createdAt: iso(j.createdAt), startedAt: j.startedAt ? iso(j.startedAt) : null, finishedAt: j.finishedAt ? iso(j.finishedAt) : null };
  }

  private mediaDTO(m: typeof shortsMedia.$inferSelect, f: typeof files.$inferSelect): ShortMediaDTO {
    return {
      id: m.id,
      fileId: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size,
      kind: m.kind,
      role: m.role,
      status: m.status,
      error: m.error,
      rights: m.rights,
      probe: (m.probe as MediaProbe | null) ?? null,
      transcript: (m.transcript as ShortMediaDTO["transcript"]) ?? null,
      analysis: (m.analysis as CutAnalysis | null) ?? null,
      url: `/api/shorts/media/${m.id}/content`,
      createdAt: iso(m.createdAt),
    };
  }

  /** Salvamento automático. Mudanças no vídeo depois da aprovação voltam o Short a rascunho. */
  async save(actor: Actor, id: string, input: { name: string; brief: ShortBrief; doc: ShortDoc; baseVersion: number; projectId: string | null }) {
    if (input.projectId) await this.deps.sigma.get(actor, input.projectId);
    await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      if (s.version !== input.baseVersion) throw new ShortsError("conflict", "O Short foi alterado em outra janela. Recarregue para continuar.");
      const before = ShortDoc.parse(s.doc);
      const videoChanged = renderHash(before) !== renderHash(input.doc);
      const reopen = videoChanged && (s.status === "approved" || s.status === "in_review");
      const [up] = await tx
        .update(shortsProjects)
        .set({ name: input.name, brief: input.brief, doc: input.doc, projectId: input.projectId, version: s.version + 1, updatedAt: new Date(), ...(reopen ? { status: "draft" as const, review: null } : {}) })
        .where(and(eq(shortsProjects.id, id), eq(shortsProjects.version, input.baseVersion)))
        .returning();
      if (!up) throw new ShortsError("conflict", "O Short foi alterado em outra janela. Recarregue para continuar.");
      if (reopen) await this.event(tx, actor, id, "reopened", "Edição depois do envio para revisão: o Short voltou a rascunho.");
    });
    return this.get(actor, id);
  }

  async saveVersion(actor: Actor, id: string, label: string) {
    await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      const n = await this.snapshot(tx, actor, id, ShortDoc.parse(s.doc), label || "Versão salva", "user");
      await this.event(tx, actor, id, "version", `Versão ${n} salva${label ? `: ${label}` : ""}.`);
    });
    return this.get(actor, id);
  }

  async version(actor: Actor, id: string, number: number) {
    return this.tx(actor, async (tx) => {
      await this.load(tx, actor, id);
      const [v] = await tx.select().from(shortsVersions).where(and(eq(shortsVersions.shortId, id), eq(shortsVersions.number, number)));
      if (!v) throw new ShortsError("not_found", "Versão não encontrada.");
      return { number: v.number, label: v.label, source: v.source, createdAt: iso(v.createdAt), doc: ShortDoc.parse(v.doc) };
    });
  }

  async restore(actor: Actor, id: string, number: number) {
    const v = await this.version(actor, id, number);
    await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      await this.snapshotIfChanged(tx, actor, id, ShortDoc.parse(s.doc));
      const reopen = s.status !== "draft" && renderHash(ShortDoc.parse(s.doc)) !== renderHash(v.doc);
      await tx.update(shortsProjects).set({ doc: v.doc, version: s.version + 1, updatedAt: new Date(), ...(reopen ? { status: "draft" as const, review: null } : {}) }).where(eq(shortsProjects.id, id));
      await this.snapshot(tx, actor, id, v.doc, `Restaurada da versão ${number}`, "user");
      await this.event(tx, actor, id, "restored", `Versão ${number} restaurada.`);
    });
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      await this.load(tx, actor, id);
      const running = await tx.select({ id: shortsJobs.id }).from(shortsJobs).where(and(eq(shortsJobs.shortId, id), inArray(shortsJobs.status, ["queued", "running"])));
      for (const j of running) await this.runner.cancel(j.id);
      await tx.update(shortsProjects).set({ deletedAt: new Date() }).where(eq(shortsProjects.id, id));
    });
  }

  /* ---------------- Pesquisa e roteiro ---------------- */

  async research(actor: Actor, input: { brief: ShortBrief; focus: string }) {
    const agent = await this.agent(actor, ["research-agent", "shorts-architect"]);
    const refId = randomUUID();
    const res = await this.callAgent(actor, agent, {
      purpose: "shorts.research",
      task: RESEARCH_TASK,
      content: `${briefBlock(input.brief)}${input.focus ? `\n\n<foco>${input.focus}</foco>` : ""}`,
      schema: ResearchOutput,
      webResearch: { maxSearches: 5 },
      ref: { type: "shorts_research", id: refId },
    });
    const result = { ...res.data, sources: res.sources ?? [], agent: agent.def.name };
    const [row] = await this.tx(actor, (tx) => tx.insert(shortsResearch).values({ id: refId, workspaceId: actor.workspaceId, brief: input.brief, result, createdBy: actor.userId }).returning());
    return { id: row!.id, brief: input.brief, result, createdAt: iso(row!.createdAt) };
  }

  async researchHistory(actor: Actor) {
    const rows = await this.tx(actor, (tx) => tx.select().from(shortsResearch).where(eq(shortsResearch.workspaceId, actor.workspaceId)).orderBy(desc(shortsResearch.createdAt)).limit(20));
    return rows.map((r) => ({ id: r.id, brief: ShortBrief.parse(r.brief), result: r.result as ResearchOutput & { sources: { url: string; title: string }[]; agent: string }, createdAt: iso(r.createdAt) }));
  }

  private async projectContext(actor: Actor, projectId: string | null) {
    if (!projectId) return null;
    try {
      const p = await this.deps.sigma.get(actor, projectId);
      return p.briefing ? `Projeto vinculado: ${p.name}. Ideia: ${p.briefing.coreIdea}. Público: ${p.briefing.targetAudience}. Estilo: ${p.briefing.narrativeStyle}.` : `Projeto vinculado: ${p.name}.`;
    } catch {
      return null;
    }
  }

  /** Gera ou revisa o roteiro (alterações pedidas, nova duração). */
  async generateScript(actor: Actor, id: string, input: { instructions: string; targetSeconds?: number }) {
    const s = await this.tx(actor, (tx) => this.load(tx, actor, id));
    const brief = ShortBrief.parse(s.brief);
    const doc = ShortDoc.parse(s.doc);
    const target = input.targetSeconds ?? brief.targetSeconds;
    const agent = await this.agent(actor, ["shorts-architect"]);
    const transcript = await this.usedTranscriptText(actor, id, doc);
    const res = await this.callAgent(actor, agent, {
      purpose: "shorts.script",
      task: SCRIPT_TASK,
      content: [
        briefBlock({ ...brief, targetSeconds: target }, await this.projectContext(actor, s.projectId)),
        doc.script.title || doc.script.angle ? `<ideia>\nTítulo: ${doc.script.title}\nÂngulo: ${doc.script.angle}\nGanchos: ${doc.script.hooks.join(" | ")}\n</ideia>` : "",
        scriptContext(doc),
        transcript ? `<fala_dos_trechos_usados>\n${transcript}\n</fala_dos_trechos_usados>` : "",
        input.instructions ? `<alteracoes_pedidas>${input.instructions}</alteracoes_pedidas>\nRevise o roteiro atual aplicando as alterações.` : doc.script.beats.length ? "Melhore o roteiro atual." : "Escreva o roteiro.",
        `Duração-alvo: ${target} segundos.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      schema: ScriptOutput,
      ref: { type: "short", id },
    });
    await this.tx(actor, async (tx) => {
      const cur = await this.load(tx, actor, id);
      const d = ShortDoc.parse(cur.doc);
      await this.snapshotIfChanged(tx, actor, id, d);
      d.script = toScript(res.data, d.script);
      await tx.update(shortsProjects).set({ doc: d, version: cur.version + 1, updatedAt: new Date() }).where(eq(shortsProjects.id, id));
      const label = input.instructions ? `Roteiro revisado pela IA: ${input.instructions.slice(0, 60)}` : input.targetSeconds ? `Roteiro ajustado para ${target} s` : "Roteiro gerado pela IA";
      await this.snapshot(tx, actor, id, d, label, "ai");
      await this.event(tx, actor, id, "script", `${label} (${agent.def.name}).`);
    });
    return this.get(actor, id);
  }

  /** Fala real dos trechos usados (transcrição enviada), para roteiros a partir de vídeos longos. */
  private async usedTranscriptText(actor: Actor, id: string, doc: ShortDoc) {
    const ids = [...new Set(doc.timeline.clips.filter((c) => c.kind === "video").map((c) => c.mediaId))];
    if (!ids.length) return "";
    const rows = await this.tx(actor, (tx) => tx.select().from(shortsMedia).where(and(eq(shortsMedia.shortId, id), inArray(shortsMedia.id, ids))));
    const map = new Map(rows.map((r) => [r.id, ((r.transcript as { segments: Segment[] } | null)?.segments ?? [])]));
    return captionsFromTranscript(doc.timeline, map, 40).map((c) => `[${c.start.toFixed(1)}s] ${c.text}`).join("\n").slice(0, 12_000);
  }

  async generateSeo(actor: Actor, id: string, instructions = "") {
    const s = await this.tx(actor, (tx) => this.load(tx, actor, id));
    const doc = ShortDoc.parse(s.doc);
    if (!doc.script.beats.length && !doc.captions.segments.length) throw new ShortsError("conflict", "Escreva o roteiro ou as legendas antes: o SEO precisa refletir o conteúdo real do Short.");
    const agent = await this.agent(actor, ["seo-agent", "shorts-architect"]);
    const res = await this.callAgent(actor, agent, {
      purpose: "shorts.seo",
      task: SEO_TASK,
      content: [
        briefBlock(ShortBrief.parse(s.brief)),
        scriptContext(doc),
        doc.captions.segments.length ? `<legendas>\n${doc.captions.segments.map((c) => c.text).join(" ").slice(0, 8_000)}\n</legendas>` : "",
        `Duração real da montagem: ${timelineSeconds(doc.timeline).toFixed(0)} s.`,
        instructions ? `<alteracoes_pedidas>${instructions}</alteracoes_pedidas>` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      schema: SeoOutput,
      ref: { type: "short", id },
    });
    await this.tx(actor, async (tx) => {
      const cur = await this.load(tx, actor, id);
      const d = ShortDoc.parse(cur.doc);
      await this.snapshotIfChanged(tx, actor, id, d);
      d.seo = checkSeo(res.data, d);
      await tx.update(shortsProjects).set({ doc: d, version: cur.version + 1, updatedAt: new Date() }).where(eq(shortsProjects.id, id));
      await this.snapshot(tx, actor, id, d, instructions ? "SEO revisado pela IA" : "SEO gerado pela IA", "ai");
      await this.event(tx, actor, id, "seo", `SEO ${instructions ? "revisado" : "gerado"} por ${agent.def.name}${d.seo.warnings.length ? ` com ${d.seo.warnings.length} alerta(s)` : ""}.`);
    });
    return this.get(actor, id);
  }

  /** Revalida o SEO editado pelo usuário (sem IA). */
  checkSeo(doc: ShortDoc) {
    return checkSeo(doc.seo, doc);
  }

  /** Correção pedida a um agente na revisão. */
  async requestCorrection(actor: Actor, id: string, input: { target: "script" | "seo"; notes: string }) {
    await this.tx(actor, (tx) => this.event(tx, actor, id, "correction", `Correção pedida (${input.target === "script" ? "roteiro" : "SEO"}): ${input.notes}`));
    return input.target === "script" ? this.generateScript(actor, id, { instructions: input.notes }) : this.generateSeo(actor, id, input.notes);
  }

  /* ---------------- Legendas ---------------- */

  async captionsFrom(actor: Actor, id: string, source: "script" | "transcript") {
    await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      const doc = ShortDoc.parse(s.doc);
      if (source === "script") {
        if (!doc.script.beats.length) throw new ShortsError("conflict", "O roteiro está vazio.");
        doc.captions.segments = captionsFromScript(doc.script);
        doc.captions.source = "script_estimate";
      } else {
        const ids = [...new Set(doc.timeline.clips.filter((c) => c.kind === "video").map((c) => c.mediaId))];
        const rows = ids.length ? await tx.select().from(shortsMedia).where(and(eq(shortsMedia.shortId, id), inArray(shortsMedia.id, ids))) : [];
        const map = new Map(rows.filter((r) => r.transcript).map((r) => [r.id, (r.transcript as { segments: Segment[] }).segments]));
        if (!map.size) throw new ShortsError("conflict", "Nenhum vídeo da linha do tempo tem transcrição. Envie um arquivo SRT/VTT do vídeo (transcrição automática do áudio ainda não está integrada).");
        doc.captions.segments = captionsFromTranscript(doc.timeline, map);
        doc.captions.source = "transcript";
      }
      await this.snapshotIfChanged(tx, actor, id, ShortDoc.parse(s.doc));
      const reopen = s.status !== "draft";
      await tx.update(shortsProjects).set({ doc, version: s.version + 1, updatedAt: new Date(), ...(reopen ? { status: "draft" as const, review: null } : {}) }).where(eq(shortsProjects.id, id));
      await this.event(tx, actor, id, "captions", `${doc.captions.segments.length} legendas geradas ${source === "script" ? "a partir do roteiro (tempos estimados)" : "a partir da transcrição (sincronizadas com a fala)"}.`);
    });
    return this.get(actor, id);
  }

  async captionStyles(actor: Actor) {
    const rows = await this.tx(actor, (tx) => tx.select().from(captionStyles).where(eq(captionStyles.workspaceId, actor.workspaceId)).orderBy(desc(captionStyles.createdAt)));
    return rows.map((r) => ({ id: r.id, name: r.name, style: CaptionStyle.parse(r.style), createdAt: iso(r.createdAt) }));
  }
  async createCaptionStyle(actor: Actor, input: { name: string; style: CaptionStyle }) {
    const [r] = await this.tx(actor, (tx) => tx.insert(captionStyles).values({ workspaceId: actor.workspaceId, name: input.name, style: input.style, createdBy: actor.userId }).returning());
    return { id: r!.id, name: r!.name, style: CaptionStyle.parse(r!.style), createdAt: iso(r!.createdAt) };
  }
  async deleteCaptionStyle(actor: Actor, styleId: string) {
    const gone = await this.tx(actor, (tx) => tx.delete(captionStyles).where(and(eq(captionStyles.id, styleId), eq(captionStyles.workspaceId, actor.workspaceId))).returning({ id: captionStyles.id }));
    // Estilo inexistente ou de outro workspace: 404 (antes respondia 204 sem apagar nada).
    if (!gone.length) throw new ShortsError("not_found", "Estilo de legenda não encontrado.");
  }

  /* ---------------- Mídia ---------------- */

  /**
   * Recebe um arquivo em streaming, guarda o original intacto e mede de verdade
   * (ffprobe). Limites de tamanho e duração são validados no servidor.
   */
  async upload(actor: Actor, shortId: string, input: { stream: Readable; name: string; mimeType: string; role: string; rights: "own" | "licensed" | "authorized"; maxBytes: number; truncated: () => boolean }) {
    const s = await this.tx(actor, (tx) => this.load(tx, actor, shortId));
    const kind = MIME_KIND[input.mimeType];
    if (!kind) throw new ShortsError("validation_error", "Formato não suportado. Use MP4/MOV/WebM, MP3/WAV/M4A ou PNG/JPEG/WebP.");
    const role = input.role as "source" | "narration" | "music" | "asset";
    if (!ROLE_FOR[kind].includes(role)) throw new ShortsError("validation_error", "Uso do arquivo incompatível com o tipo.");
    const fileId = randomUUID();
    const key = `${actor.workspaceId}/${fileId}`;
    await this.deps.storage.writeStream(key, input.stream);
    if (input.truncated()) throw new ShortsError("validation_error", "Arquivo acima do limite permitido.");
    const path = this.deps.storage.localPath(key);
    const size = (await stat(path)).size;
    const limit = (kind === "video" ? SHORTS_LIMITS.maxVideoMB : kind === "audio" ? SHORTS_LIMITS.maxAudioMB : SHORTS_LIMITS.maxImageMB) * 1024 * 1024;
    if (size > limit) throw new ShortsError("validation_error", `Arquivo acima do limite de ${limit / 1024 / 1024} MB para ${kind === "video" ? "vídeo" : kind === "audio" ? "áudio" : "imagem"}.`);
    const sha256 = await new Promise<string>((res, rej) => {
      const h = createHash("sha256");
      createReadStream(path).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej);
    });
    const mediaId = await this.tx(actor, async (tx) => {
      await tx.insert(files).values({ id: fileId, workspaceId: actor.workspaceId, uploadedBy: actor.userId, name: input.name, mimeType: input.mimeType, size, storageKey: key, sha256 });
      const [m] = await tx.insert(shortsMedia).values({ workspaceId: actor.workspaceId, shortId, fileId, kind, role, rights: input.rights, rightsConfirmedAt: new Date(), createdBy: actor.userId }).returning();
      return m!.id;
    });
    await this.measure(actor, s.id, mediaId, path, kind, input.name);
    return this.get(actor, shortId);
  }

  /** Narração gerada em outro módulo (ex.: ElevenLabs Sentence Sync) adicionada como mídia de narração. */
  async addGeneratedAudio(actor: Actor, shortId: string, fileId: string) {
    const { mediaId, key, name } = await this.tx(actor, async (tx) => {
      await this.load(tx, actor, shortId);
      const [row] = await tx.select().from(files).where(and(eq(files.id, fileId), eq(files.workspaceId, actor.workspaceId)));
      if (!row || row.deletedAt || MIME_KIND[row.mimeType] !== "audio") throw new ShortsError("validation_error", "O arquivo não é um áudio deste workspace.");
      const [m] = await tx.insert(shortsMedia).values({ workspaceId: actor.workspaceId, shortId, fileId, kind: "audio", role: "narration", rights: "generated", rightsConfirmedAt: new Date(), createdBy: actor.userId }).returning();
      return { mediaId: m!.id, key: row.storageKey, name: row.name };
    });
    await this.measure(actor, shortId, mediaId, this.deps.storage.localPath(key), "audio", name);
    return this.get(actor, shortId);
  }

  /** Arquivos do projeto do Sigma vinculado (anexos), utilizáveis como mídia. */
  async projectFiles(actor: Actor, shortId: string) {
    const s = await this.tx(actor, (tx) => this.load(tx, actor, shortId));
    if (!s.projectId) return [];
    const d = await this.deps.sigma.get(actor, s.projectId);
    const seen = new Map<string, { id: string; name: string; mimeType: string; size: number }>();
    for (const m of d.messages) for (const a of m.attachments) if (MIME_KIND[a.mimeType]) seen.set(a.id, a);
    return [...seen.values()];
  }

  async addProjectFile(actor: Actor, shortId: string, input: { fileId: string; role: string; rights: "own" | "licensed" | "authorized" }) {
    const allowed = await this.projectFiles(actor, shortId);
    const f = allowed.find((x) => x.id === input.fileId);
    if (!f) throw new ShortsError("not_found", "Arquivo não pertence ao projeto vinculado.");
    const kind = MIME_KIND[f.mimeType]!;
    if (!ROLE_FOR[kind].includes(input.role as "source")) throw new ShortsError("validation_error", "Uso do arquivo incompatível com o tipo.");
    const { mediaId, key } = await this.tx(actor, async (tx) => {
      const [row] = await tx.select().from(files).where(eq(files.id, f.id));
      const [m] = await tx.insert(shortsMedia).values({ workspaceId: actor.workspaceId, shortId, fileId: f.id, kind, role: input.role as "source", rights: input.rights, rightsConfirmedAt: new Date(), createdBy: actor.userId }).returning();
      return { mediaId: m!.id, key: row!.storageKey };
    });
    await this.measure(actor, shortId, mediaId, this.deps.storage.localPath(key), kind, f.name);
    return this.get(actor, shortId);
  }

  private async measure(actor: Actor, shortId: string, mediaId: string, path: string, kind: "video" | "audio" | "image", name: string) {
    let update: Partial<typeof shortsMedia.$inferInsert>;
    try {
      const p = await probe(path);
      const problem =
        kind === "video" && !p.hasVideo
          ? "O arquivo não contém vídeo legível."
          : kind === "audio" && !p.hasAudio
            ? "O arquivo não contém áudio legível."
            : kind !== "image" && p.duration > SHORTS_LIMITS.maxSourceSeconds
              ? "Duração acima do limite de 3 horas."
              : kind === "video" && p.duration < 1
                ? "Vídeo curto demais."
                : null;
      let transcript = null;
      if (!problem && kind === "video" && p.hasSubtitles) {
        const segs = await extractEmbeddedSubtitles(path).catch(() => []);
        if (segs.length) transcript = { source: "embedded" as const, name: "Legenda embutida no vídeo", segments: segs };
      }
      update = problem ? { status: "failed", error: problem, probe: p } : { status: "ready", probe: p, transcript };
    } catch (e) {
      update = { status: "failed", error: `Não foi possível ler o arquivo: ${(e as Error).message.slice(0, 300)}` };
    }
    await this.tx(actor, async (tx) => {
      await tx.update(shortsMedia).set(update).where(eq(shortsMedia.id, mediaId));
      await this.event(tx, actor, shortId, "media", update.status === "ready" ? `Mídia adicionada: ${name}${update.transcript ? " (legenda embutida extraída)" : ""}.` : `Falha ao processar ${name}: ${update.error}`);
    });
  }

  private async loadMedia(tx: Tx, actor: Actor, mediaId: string) {
    const [r] = await tx.select({ m: shortsMedia, f: files }).from(shortsMedia).innerJoin(files, eq(files.id, shortsMedia.fileId)).where(and(eq(shortsMedia.id, mediaId), eq(shortsMedia.workspaceId, actor.workspaceId)));
    if (!r || !r.m.shortId) throw new ShortsError("not_found", "Mídia não encontrada.");
    await this.load(tx, actor, r.m.shortId);
    return r;
  }

  /** Transcrição com tempos (SRT/VTT) para um vídeo enviado. */
  async attachTranscript(actor: Actor, mediaId: string, input: { name: string; text: string }) {
    if (Buffer.byteLength(input.text) > SHORTS_LIMITS.maxTranscriptKB * 1024) throw new ShortsError("validation_error", "Transcrição grande demais.");
    const segments = parseSubtitles(input.text);
    if (!segments.length) throw new ShortsError("validation_error", "Nenhuma legenda com tempo válido encontrada. Use SRT ou WebVTT.");
    const shortId = await this.tx(actor, async (tx) => {
      const { m } = await this.loadMedia(tx, actor, mediaId);
      if (m.kind !== "video") throw new ShortsError("validation_error", "Transcrições se aplicam a vídeos.");
      const dur = (m.probe as MediaProbe | null)?.duration ?? 0;
      if (segments.at(-1)!.start > dur + 1) throw new ShortsError("validation_error", "Os tempos da transcrição passam da duração do vídeo — confira se é o arquivo certo.");
      await tx.update(shortsMedia).set({ transcript: { source: "upload", name: input.name, segments } }).where(eq(shortsMedia.id, mediaId));
      await this.event(tx, actor, m.shortId!, "transcript", `Transcrição ${input.name} anexada (${segments.length} falas).`);
      return m.shortId!;
    });
    return this.get(actor, shortId);
  }

  async removeMedia(actor: Actor, mediaId: string) {
    const shortId = await this.tx(actor, async (tx) => {
      const { m, f } = await this.loadMedia(tx, actor, mediaId);
      const s = await this.load(tx, actor, m.shortId!);
      const doc = ShortDoc.parse(s.doc);
      if (doc.timeline.clips.some((c) => c.mediaId === mediaId) || doc.timeline.audio.some((a) => a.mediaId === mediaId)) throw new ShortsError("conflict", "Esta mídia está na linha do tempo. Remova-a da montagem primeiro.");
      // O arquivo original é preservado (pode ser usado por outro módulo); só o vínculo com o Short sai.
      await tx.update(shortsMedia).set({ shortId: null }).where(eq(shortsMedia.id, mediaId));
      await this.event(tx, actor, m.shortId!, "media_removed", `Mídia ${f.name} removida do Short (original preservado).`);
      return m.shortId!;
    });
    return this.get(actor, shortId);
  }

  /** Arquivo para reprodução/download (verifica acesso pelo workspace). */
  async mediaFile(actor: Actor, mediaId: string) {
    return this.tx(actor, async (tx) => {
      const [r] = await tx.select({ m: shortsMedia, f: files }).from(shortsMedia).innerJoin(files, eq(files.id, shortsMedia.fileId)).where(and(eq(shortsMedia.id, mediaId), eq(shortsMedia.workspaceId, actor.workspaceId)));
      if (!r) throw new ShortsError("not_found", "Mídia não encontrada.");
      return { path: this.deps.storage.localPath(r.f.storageKey), mimeType: r.f.mimeType, name: r.f.name, size: r.f.size };
    });
  }

  /* ---------------- Tarefas assíncronas ---------------- */

  async analyze(actor: Actor, mediaId: string) {
    const { m } = await this.tx(actor, (tx) => this.loadMedia(tx, actor, mediaId));
    if (m.kind !== "video" || m.status !== "ready") throw new ShortsError("conflict", "Só vídeos processados podem ser analisados.");
    await this.agent(actor, ["shorts-architect"]);
    if (!this.deps.ai.available) throw new ShortsError("ai_unavailable", "A IA ainda não está configurada neste ambiente (chave da API ausente).");
    return this.enqueue(actor, m.shortId!, "analyze", { mediaId }, mediaId);
  }

  async render(actor: Actor, id: string) {
    if (!(await mediaToolsAvailable())) throw new ShortsError("unsupported", "O processamento de vídeo (ffmpeg) não está disponível neste servidor.");
    const { doc, problems, number } = await this.tx(actor, async (tx) => {
      const s = await this.load(tx, actor, id);
      const doc = ShortDoc.parse(s.doc);
      const media = await tx.select().from(shortsMedia).where(eq(shortsMedia.shortId, id));
      const problems = renderProblems(doc, new Map(media.map((m) => [m.id, { kind: m.kind, status: m.status, duration: (m.probe as MediaProbe | null)?.duration ?? 0 }])));
      if (problems.length) return { doc, problems, number: 0 };
      const busy = await tx.select({ id: shortsJobs.id }).from(shortsJobs).where(and(eq(shortsJobs.shortId, id), eq(shortsJobs.type, "render"), inArray(shortsJobs.status, ["queued", "running"])));
      if (busy.length) throw new ShortsError("conflict", "Já há um render em andamento para este Short.");
      const number = await this.snapshot(tx, actor, id, doc, "Enviada para render", "system");
      return { doc, problems, number };
    });
    if (problems.length) throw new ShortsError("validation_error", problems.join(" "), problems);
    return this.enqueue(actor, id, "render", { docHash: renderHash(doc), versionNumber: number, doc }, null);
  }

  private async enqueue(actor: Actor, shortId: string, type: "render" | "analyze", input: unknown, mediaId: string | null) {
    const job = await this.tx(actor, async (tx) => {
      const [j] = await tx.insert(shortsJobs).values({ workspaceId: actor.workspaceId, shortId, mediaId, type, input, createdBy: actor.userId, step: "Na fila" }).returning();
      await this.event(tx, actor, shortId, type, type === "render" ? "Render enviado para a fila." : "Análise de cortes enviada para a fila.");
      return j!;
    });
    this.runner.enqueue(job.id);
    return this.get(actor, shortId);
  }

  async cancelJob(actor: Actor, jobId: string) {
    const shortId = await this.tx(actor, async (tx) => {
      const [j] = await tx.select().from(shortsJobs).where(and(eq(shortsJobs.id, jobId), eq(shortsJobs.workspaceId, actor.workspaceId)));
      if (!j) throw new ShortsError("not_found", "Tarefa não encontrada.");
      if (j.status !== "queued" && j.status !== "running") throw new ShortsError("conflict", "A tarefa já terminou.");
      await this.event(tx, actor, j.shortId, "job_cancelled", `${j.type === "render" ? "Render" : "Análise"} cancelado.`);
      return j.shortId;
    });
    await this.runner.cancel(jobId);
    return this.get(actor, shortId);
  }

  async retryJob(actor: Actor, jobId: string) {
    const shortId = await this.tx(actor, async (tx) => {
      const [j] = await tx.select().from(shortsJobs).where(and(eq(shortsJobs.id, jobId), eq(shortsJobs.workspaceId, actor.workspaceId)));
      if (!j) throw new ShortsError("not_found", "Tarefa não encontrada.");
      if (j.status !== "failed" && j.status !== "cancelled") throw new ShortsError("conflict", "Só tarefas com falha ou canceladas podem ser retomadas.");
      await tx.update(shortsJobs).set({ status: "queued", attempts: 0, error: null, progress: 0, step: "Na fila (nova tentativa)", finishedAt: null }).where(eq(shortsJobs.id, jobId));
      return j.shortId;
    });
    this.runner.enqueue(jobId);
    return this.get(actor, shortId);
  }

  /** Execução de uma tarefa (chamada pelo runner, fora da requisição). */
  private async execute(job: JobRow, signal: AbortSignal, progress: (pct: number, step: string) => Promise<void>) {
    const actor = { userId: job.createdBy, workspaceId: job.workspaceId };
    await mkdir(this.deps.workDir, { recursive: true });
    const dir = await mkdtemp(join(this.deps.workDir, `${job.type}-`));
    try {
      return job.type === "render" ? await this.executeRender(actor, job, dir, signal, progress) : await this.executeAnalysis(actor, job, dir, signal, progress);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async executeRender(actor: Actor, job: JobRow, dir: string, signal: AbortSignal, progress: (pct: number, step: string) => Promise<void>) {
    const started = Date.now();
    const input = job.input as { doc: ShortDoc; versionNumber: number; docHash: string };
    const doc = ShortDoc.parse(input.doc);
    const rows = await this.tx(actor, (tx) => tx.select({ m: shortsMedia, f: files }).from(shortsMedia).innerJoin(files, eq(files.id, shortsMedia.fileId)).where(eq(shortsMedia.shortId, job.shortId)));
    const media = new Map<string, RenderMedia>(
      rows.map(({ m, f }) => [m.id, { path: this.deps.storage.localPath(f.storageKey), kind: m.kind, hasAudio: Boolean((m.probe as MediaProbe | null)?.hasAudio), duration: (m.probe as MediaProbe | null)?.duration ?? 0 }]),
    );
    const out = join(dir, "short.mp4");
    const plan = buildRenderPlan(doc, media, dir, out);
    await executeRender(plan, { signal, onProgress: (p, step) => void progress(p, step) });
    const p = await probe(out);
    const size = (await stat(out)).size;
    const fileId = randomUUID();
    const key = `${actor.workspaceId}/${fileId}`;
    await this.deps.storage.putFile(key, out);
    const s = await this.tx(actor, (tx) => this.load(tx, actor, job.shortId));
    const name = `${s.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "short"} v${input.versionNumber}.mp4`;
    const mediaId = await this.tx(actor, async (tx) => {
      await tx.insert(files).values({ id: fileId, workspaceId: actor.workspaceId, uploadedBy: actor.userId, name, mimeType: "video/mp4", size, storageKey: key, sha256: "render" });
      const [m] = await tx.insert(shortsMedia).values({ workspaceId: actor.workspaceId, shortId: job.shortId, fileId, kind: "video", role: "render", status: "ready", probe: p, rights: "generated", createdBy: actor.userId }).returning();
      await this.event(tx, actor, job.shortId, "rendered", `Render concluído: ${p.width}×${p.height}, ${p.duration.toFixed(1)} s, ${(size / 1024 / 1024).toFixed(1)} MB (versão ${input.versionNumber}).`);
      return m!.id;
    });
    await this.noteSigma(actor, s.projectId, "short_rendered", `Short “${s.name}” renderizado (${p.duration.toFixed(0)} s) e pronto para revisão.`);
    return { mediaId, fileId, versionNumber: input.versionNumber, seconds: Math.round(p.duration * 10) / 10, sizeBytes: size, processingMs: Date.now() - started };
  }

  private async executeAnalysis(actor: Actor, job: JobRow, dir: string, signal: AbortSignal, progress: (pct: number, step: string) => Promise<void>) {
    const { m, f } = await this.tx(actor, (tx) => this.loadMedia(tx, actor, job.mediaId!));
    const p = m.probe as MediaProbe;
    const transcript = (m.transcript as { segments: Segment[] } | null)?.segments ?? [];
    await progress(10, "Extraindo quadros do vídeo");
    const frames = await extractFrames(this.deps.storage.localPath(f.storageKey), p.duration, SHORTS_LIMITS.analysisFrames, dir, signal);
    await progress(45, "Analisando com o Shorts Architect");
    const s = await this.tx(actor, (tx) => this.load(tx, actor, job.shortId));
    const agent = await this.agent(actor, ["shorts-architect"]);
    const content: AIContentPart[] = [
      { type: "text", text: `${briefBlock(ShortBrief.parse(s.brief))}\n\nVídeo: ${f.name} (${p.duration.toFixed(1)} s, ${p.width}×${p.height}).` },
      transcript.length
        ? { type: "document", title: "Transcrição com tempos (fornecida pelo usuário)", text: transcript.map((x) => `[${x.start.toFixed(1)}–${x.end.toFixed(1)}] ${x.text}`).join("\n").slice(0, 60_000) }
        : { type: "text", text: "Não há transcrição deste vídeo: a fala NÃO foi analisada." },
      ...frames.flatMap((fr): AIContentPart[] => [{ type: "text", text: `Quadro em ${fr.t.toFixed(1)} s:` }, { type: "image", mediaType: "image/jpeg", base64: fr.base64 }]),
    ];
    const res = await this.callAgent(actor, agent, { purpose: "shorts.cuts", task: CUTS_TASK, content, schema: CutsOutput, ref: { type: "short", id: job.shortId } });
    const analysis: CutAnalysis = {
      analyzedAt: new Date().toISOString(),
      inputs: { transcriptSegments: transcript.length, frames: frames.length, audioAnalyzed: false },
      clips: validCuts(res.data, p.duration),
      notes: res.data.notes,
    };
    await this.tx(actor, async (tx) => {
      await tx.update(shortsMedia).set({ analysis }).where(eq(shortsMedia.id, m.id));
      await this.event(tx, actor, job.shortId, "analyzed", `Análise de ${f.name}: ${analysis.clips.length} trecho(s) sugerido(s) a partir de ${frames.length} quadros${transcript.length ? ` e ${transcript.length} falas da transcrição` : " (sem transcrição: fala não analisada)"}.`);
    });
    return {};
  }

  /* ---------------- Revisão e exportação ---------------- */

  async submitForReview(actor: Actor, id: string) {
    const d = await this.get(actor, id);
    if (!d.currentRender) throw new ShortsError("conflict", "Renderize a versão atual antes de enviar para revisão.");
    await this.tx(actor, async (tx) => {
      await tx.update(shortsProjects).set({ status: "in_review", review: null, updatedAt: new Date() }).where(eq(shortsProjects.id, id));
      await this.event(tx, actor, id, "submitted", "Enviado para revisão.");
    });
    return this.get(actor, id);
  }

  /** Aprovação exige um render da versão atual. Nada é publicado automaticamente. */
  async review(actor: Actor, id: string, input: { decision: "approved" | "rejected"; notes: string }) {
    const d = await this.get(actor, id);
    if (d.status !== "in_review") throw new ShortsError("conflict", "Envie o Short para revisão primeiro.");
    if (input.decision === "approved" && !d.currentRender) throw new ShortsError("conflict", "A versão atual mudou depois do render: renderize de novo antes de aprovar.");
    if (input.decision === "rejected" && !input.notes) throw new ShortsError("validation_error", "Explique o motivo da rejeição.");
    await this.tx(actor, async (tx) => {
      await tx
        .update(shortsProjects)
        .set({ status: input.decision, review: { decision: input.decision, notes: input.notes, renderJobId: d.currentRender?.id ?? null, at: new Date().toISOString() }, updatedAt: new Date() })
        .where(eq(shortsProjects.id, id));
      await this.event(tx, actor, id, input.decision, input.decision === "approved" ? `Versão final aprovada${input.notes ? `: ${input.notes}` : ""}.` : `Rejeitado: ${input.notes}`);
    });
    await this.noteSigma(actor, d.projectId, `short_${input.decision}`, `Short “${d.name}” ${input.decision === "approved" ? "aprovado para publicação" : "rejeitado na revisão"}.`);
    return this.get(actor, id);
  }

  /** Pacote de metadados para publicação manual (a publicação direta no YouTube não está integrada). */
  async metadata(actor: Actor, id: string) {
    const d = await this.get(actor, id);
    const seo = d.doc.seo;
    const title = seo.titles[seo.selectedTitle] ?? d.doc.script.title ?? d.name;
    const description = [seo.description, seo.hashtags.join(" ")].filter(Boolean).join("\n\n");
    return {
      title,
      description,
      hashtags: seo.hashtags,
      keywords: seo.keywords,
      ctas: seo.ctas,
      publishing: seo.publishing,
      status: d.status,
      approved: d.status === "approved",
      video: d.currentRender?.output ?? null,
      seconds: d.seconds,
      text: `TÍTULO\n${title}\n\nDESCRIÇÃO\n${description}\n\nTAGS (palavras-chave)\n${seo.keywords.join(", ")}\n\nCHAMADAS PARA AÇÃO\n${seo.ctas.map((c) => `- ${c}`).join("\n")}\n\nRECOMENDAÇÕES DE PUBLICAÇÃO\n${seo.publishing.map((c) => `- ${c}`).join("\n")}\n\nSTATUS: ${d.status === "approved" ? "aprovado" : "não aprovado"}\n`,
    };
  }
}
