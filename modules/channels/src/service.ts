import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { AgentCoreService } from "@seo-master/agent-core";
import type { AIContentPart } from "@seo-master/ai";
import {
  ChannelFacts, ChannelInterviewTurnOutput, ChannelManual, ChannelSnapshot, ChannelSvgOutput, CommunicationOutput, ELEMENT_LABEL, PositioningOutput,
  ReformulationAnalysisOutput, StrategyOutput, VisualDirectionOutput, canBuild, openTopics,
  type ChannelAssetDTO, type ChannelDetailDTO, type ChannelElement, type ChannelEventDTO, type ChannelSessionDTO, type ChannelSummaryDTO,
  type ChannelVersionDTO, type ElementDecision, type ManualSection, type ReformulationAnalysis, type YouTubeStatusDTO,
} from "@seo-master/contracts";
import {
  agentHires, agentTeamMembers, agentTeams, channelAssets, channelEvents, channelLinks, channelMessages, channelSessions, channelVersions, channels, files,
  projects, withUser, workspaceMembers, type Database, type Tx,
} from "@seo-master/db";
import type { AgentDirectory } from "@seo-master/module-agents";
import { sanitizeSvg, SvgRejectedError } from "@seo-master/module-agents";
import { ChannelError, toChannelError } from "./errors";
import { applyTurn, changedSections, decisionsBlock, enforcePreserved, factsOf, interviewState, manualMarkdown, preservedOf } from "./manual";
import { ANALYSIS_SYSTEM, COMMUNICATION_SYSTEM, INTERVIEW_SYSTEM, POSITIONING_SYSTEM, REFORMULATE_INTERVIEW_EXTRA, STRATEGY_SYSTEM, SVG_SPECS, SVG_SYSTEM, VISUAL_SYSTEM } from "./prompts";
import { YouTubeDataClient } from "./youtube";

const run = promisify(execFile);
export type Actor = { userId: string; workspaceId: string };
export interface ChannelStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  localPath(key: string): string;
}
export type ChannelDeps = { db: Database; core: AgentCoreService; directory: AgentDirectory; storage: ChannelStorage; youtube?: YouTubeDataClient; log?: { error: (o: unknown, m?: string) => void } };

type Row = typeof channels.$inferSelect;
type SessionRow = typeof channelSessions.$inferSelect;
type VersionRow = typeof channelVersions.$inferSelect;
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const STAGES = ["interview", "analysis", "positioning", "visual", "strategy", "manual", "review", "done"] as const;
export type Stage = (typeof STAGES)[number];
const OPENING = {
  create: "Vamos construir o seu canal. Para começar: sobre o que é o canal e para quem você quer falar? Pode responder livremente, do seu jeito — se ainda não souber algo, é só dizer que pulamos.",
  reformulate: "Vamos reformular o seu canal sem perder o que já funciona. Primeiro: o que você sente que precisa mudar no canal hoje, e o que de jeito nenhum você quer perder?",
};
const PNG_SIZE: Record<string, [number, number]> = { logo: [1024, 1024], profile: [800, 800], banner: [2560, 1440], thumbnail_template: [1280, 720], element: [1024, 1024] };

/**
 * Channel Architect: entrevista adaptativa, construção da identidade por
 * etapas (posicionamento, visual, estratégia, comunicação), Manual de
 * Identidade versionado, reformulação com preservação garantida, peças
 * vetoriais (SVG → PNG real) e diretrizes para os agentes via Agent Core.
 */
export class ChannelService {
  readonly youtube: YouTubeDataClient;
  constructor(private readonly d: ChannelDeps) {
    this.youtube = d.youtube ?? new YouTubeDataClient();
  }

  private tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }
  private async load(tx: Tx, a: Actor, id: string): Promise<Row> {
    const [c] = await tx.select().from(channels).where(and(eq(channels.id, id), eq(channels.workspaceId, a.workspaceId)));
    if (!c) throw new ChannelError("not_found", "Canal não encontrado.");
    return c;
  }
  private async loadSession(tx: Tx, a: Actor, id: string): Promise<SessionRow> {
    const [s] = await tx.select().from(channelSessions).where(and(eq(channelSessions.id, id), eq(channelSessions.workspaceId, a.workspaceId)));
    if (!s) throw new ChannelError("not_found", "Sessão do Channel Architect não encontrada.");
    return s;
  }
  private async event(tx: Tx, a: Actor, channelId: string, type: string, summary: string, actor = "user", data: Record<string, unknown> = {}) {
    await tx.insert(channelEvents).values({ workspaceId: a.workspaceId, channelId, type, actor, summary, data: { ...data, userId: a.userId } });
    await tx.update(channels).set({ updatedAt: new Date() }).where(eq(channels.id, channelId));
  }
  private async ai<T>(a: Actor, channelId: string, req: { purpose: string; system: string; content: string | AIContentPart[]; schema: import("zod").ZodType<T>; maxTokens?: number; effort?: "low" | "medium" | "high"; vision?: boolean }) {
    try {
      const res = await this.d.core.core.execute(a, {
        agent: { kind: "system", slug: "channel-architect" },
        module: "channels",
        purpose: req.purpose,
        ref: { type: "channel", id: channelId },
        system: req.system,
        messages: [{ role: "user", content: req.content }],
        schema: req.schema,
        maxTokens: req.maxTokens ?? 8_000,
        effort: req.effort ?? "medium",
        tools: req.vision ? ["vision"] : [],
      });
      return res.data;
    } catch (e) {
      throw toChannelError(e);
    }
  }

  youtubeStatus(): YouTubeStatusDTO {
    return {
      dataApi: this.youtube.configured,
      oauth: false,
      note: this.youtube.configured
        ? "Dados públicos dos canais pela YouTube Data API (oficial). Dados privados (YouTube Analytics) exigem conexão OAuth do dono do canal — ainda não disponível."
        : "YouTube Data API não configurada (YOUTUBE_API_KEY). Informe os dados do canal manualmente. Dados privados (Analytics) exigem OAuth — ainda não disponível.",
    };
  }

  /* ---------------- Leitura ---------------- */

  private async summaries(tx: Tx, rows: Row[]): Promise<ChannelSummaryDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const sessions = await tx.select().from(channelSessions).where(and(inArray(channelSessions.channelId, ids), eq(channelSessions.status, "active")));
    const drafts = await tx.select({ channelId: channelVersions.channelId }).from(channelVersions).where(and(inArray(channelVersions.channelId, ids), eq(channelVersions.status, "draft")));
    const approved = await tx.select().from(channelVersions).where(and(inArray(channelVersions.channelId, ids), eq(channelVersions.status, "approved")));
    const profiles = await tx.select({ channelId: channelAssets.channelId, fileId: channelAssets.fileId }).from(channelAssets).where(and(inArray(channelAssets.channelId, ids), eq(channelAssets.kind, "profile"), eq(channelAssets.status, "approved")));
    const pc = await tx.select({ id: projects.channelId, n: sql<number>`count(*)::int` }).from(projects).where(inArray(projects.channelId, ids)).groupBy(projects.channelId);
    return rows.map((r) => {
      const s = sessions.filter((x) => x.channelId === r.id).sort((a, b) => +b.updatedAt - +a.updatedAt)[0];
      const ap = approved.find((v) => v.channelId === r.id);
      return {
        id: r.id, name: r.name, handle: r.youtubeChannelId, description: r.description, niche: r.niche, status: r.status, currentVersion: r.currentVersion,
        hasDraft: drafts.some((x) => x.channelId === r.id), activeSession: s ? { id: s.id, mode: s.mode, stage: s.stage } : null,
        profileFileId: profiles.find((p) => p.channelId === r.id)?.fileId ?? null,
        palette: ap ? (ChannelManual.parse(ap.manual).visual?.palette.map((p) => p.hex) ?? []) : [],
        projects: pc.find((x) => x.id === r.id)?.n ?? 0, updatedAt: iso(r.updatedAt)!,
      };
    });
  }

  async list(a: Actor, f: { archived?: boolean } = {}) {
    return this.tx(a, async (tx) => {
      const rows = await tx.select().from(channels).where(and(eq(channels.workspaceId, a.workspaceId), f.archived ? eq(channels.status, "archived") : ne(channels.status, "archived"))).orderBy(desc(channels.updatedAt));
      return this.summaries(tx, rows);
    });
  }

  private versionDTO(v: VersionRow): ChannelVersionDTO {
    return { id: v.id, version: v.version, status: v.status, source: v.source, manual: ChannelManual.parse(v.manual ?? {}), preserved: v.preserved as ChannelElement[], changeSummary: v.changeSummary, createdAt: iso(v.createdAt)!, updatedAt: iso(v.updatedAt)!, approvedAt: iso(v.approvedAt) };
  }
  private assetDTO(r: typeof channelAssets.$inferSelect, f: { name: string; mimeType: string }): ChannelAssetDTO {
    return { id: r.id, kind: r.kind, fileId: r.fileId, name: f.name, mimeType: f.mimeType, source: r.source, status: r.status, label: r.label, prompt: r.prompt, createdAt: iso(r.createdAt)! };
  }

  async get(a: Actor, id: string): Promise<ChannelDetailDTO> {
    await this.d.core.warm(a);
    return this.tx(a, async (tx) => {
      const c = await this.load(tx, a, id);
      const [summary] = await this.summaries(tx, [c]);
      const versions = await tx.select().from(channelVersions).where(eq(channelVersions.channelId, id)).orderBy(desc(channelVersions.version));
      const assets = await tx.select({ a: channelAssets, f: { name: files.name, mimeType: files.mimeType } }).from(channelAssets).innerJoin(files, eq(files.id, channelAssets.fileId)).where(and(eq(channelAssets.channelId, id), ne(channelAssets.status, "discarded"), isNull(files.deletedAt))).orderBy(desc(channelAssets.createdAt));
      const links = await tx.select().from(channelLinks).where(eq(channelLinks.channelId, id));
      const hires = await this.d.directory.activeForWorkspace(tx, a.workspaceId);
      const teamIds = links.filter((l) => l.teamId).map((l) => l.teamId!);
      const teams = teamIds.length ? await tx.select().from(agentTeams).where(inArray(agentTeams.id, teamIds)) : [];
      const members = teamIds.length ? await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teamIds)) : [];
      const linked = await tx.select({ id: projects.id, name: projects.name, sigmaStatus: projects.status, updatedAt: projects.updatedAt }).from(projects).where(and(eq(projects.channelId, id), isNull(projects.archivedAt))).orderBy(desc(projects.updatedAt)).limit(50);
      const [m] = await tx.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.userId)));
      const ap = versions.find((v) => v.status === "approved");
      const dr = versions.find((v) => v.status === "draft");
      return {
        ...summary!,
        approved: ap ? this.versionDTO(ap) : null,
        draft: dr ? this.versionDTO(dr) : null,
        versions: versions.map((v) => ({ id: v.id, version: v.version, status: v.status, source: v.source, changeSummary: v.changeSummary, createdAt: iso(v.createdAt)!, approvedAt: iso(v.approvedAt) })),
        assets: assets.map((x) => this.assetDTO(x.a, x.f)),
        agents: links.filter((l) => l.hireId).flatMap((l) => {
          const h = hires.find((x) => x.hireId === l.hireId);
          return h ? [{ hireId: h.hireId, slug: h.def.slug, name: h.def.name, role: h.def.role }] : [];
        }),
        teams: teams.map((t) => ({ id: t.id, name: t.name, members: members.filter((x) => x.teamId === t.id).map((x) => this.d.core.name(x.agentSlug)) })),
        linkedProjects: linked.map((p) => ({ id: p.id, name: p.name, sigmaStatus: p.sigmaStatus, updatedAt: iso(p.updatedAt)! })),
        canWrite: ["owner", "admin", "editor"].includes(m?.role ?? ""),
      };
    });
  }

  async version(a: Actor, id: string, version: number) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      const [v] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, id), eq(channelVersions.version, version)));
      if (!v) throw new ChannelError("not_found", "Versão não encontrada.");
      return this.versionDTO(v);
    });
  }

  async events(a: Actor, id: string): Promise<ChannelEventDTO[]> {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      const rows = await tx.select().from(channelEvents).where(eq(channelEvents.channelId, id)).orderBy(desc(channelEvents.seq)).limit(200);
      return rows.map((r) => ({ id: r.id, type: r.type, actor: r.actor, summary: r.summary, createdAt: iso(r.createdAt)! }));
    });
  }

  /* ---------------- Sessões e entrevista ---------------- */

  private async sessionDTO(tx: Tx, s: SessionRow): Promise<ChannelSessionDTO> {
    const msgs = await tx.select().from(channelMessages).where(eq(channelMessages.sessionId, s.id)).orderBy(asc(channelMessages.seq));
    const ids = [...new Set(msgs.flatMap((m) => m.attachmentIds))];
    const fs = ids.length ? await tx.select().from(files).where(inArray(files.id, ids)) : [];
    const facts = factsOf(s.facts);
    return {
      id: s.id, channelId: s.channelId, mode: s.mode, stage: s.stage, status: s.status, facts, openTopics: openTopics(facts), canBuild: canBuild(facts),
      snapshot: s.snapshot ? ChannelSnapshot.parse(s.snapshot) : null, analysis: s.analysis ? ReformulationAnalysisOutput.parse(s.analysis) : null,
      decisions: (s.decisions ?? {}) as Record<string, ElementDecision>,
      messages: msgs.map((m) => ({ id: m.id, role: m.role, content: m.content, attachments: m.attachmentIds.flatMap((x) => { const f = fs.find((y) => y.id === x); return f ? [{ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size }] : []; }), createdAt: iso(m.createdAt)! })),
      updatedAt: iso(s.updatedAt)!,
    };
  }

  async session(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.sessionDTO(tx, await this.loadSession(tx, a, id)));
  }

  /** Inicia criação (canal novo ou identidade de um canal cadastrado) ou reformulação. Retoma a sessão ativa, se houver. */
  async start(a: Actor, input: { mode: "create" | "reformulate"; channelId: string | null; name: string; handle: string | null }) {
    return this.tx(a, async (tx) => {
      let c: Row;
      if (input.channelId) {
        c = await this.load(tx, a, input.channelId);
        const [active] = await tx.select().from(channelSessions).where(and(eq(channelSessions.channelId, c.id), eq(channelSessions.status, "active"))).orderBy(desc(channelSessions.updatedAt)).limit(1);
        if (active) {
          if (active.mode !== input.mode) throw new ChannelError("conflict", `Este canal já tem uma ${active.mode === "create" ? "criação" : "reformulação"} em andamento. Retome-a ou cancele-a antes.`);
          return this.sessionDTO(tx, active);
        }
      } else {
        [c] = (await tx.insert(channels).values({ workspaceId: a.workspaceId, name: input.name || "Novo canal", youtubeChannelId: input.handle, status: input.mode === "create" ? "draft" : "active", createdBy: a.userId }).returning()) as [Row];
        await this.event(tx, a, c.id, "channel_created", input.mode === "create" ? "Canal criado no Channel Architect." : "Canal existente cadastrado para reformulação.");
      }
      const knownName = input.name || (c.name !== "Novo canal" ? c.name : "");
      const facts = ChannelFacts.parse({ desiredName: knownName || null });
      const [s] = await tx.insert(channelSessions).values({ workspaceId: a.workspaceId, channelId: c.id, mode: input.mode, facts, createdBy: a.userId }).returning();
      await tx.insert(channelMessages).values({ workspaceId: a.workspaceId, sessionId: s!.id, role: "assistant", content: OPENING[input.mode] });
      await this.event(tx, a, c.id, "session_started", input.mode === "create" ? "Criação da identidade iniciada." : "Reformulação iniciada.");
      return this.sessionDTO(tx, s!);
    });
  }

  async cancelSession(a: Actor, id: string) {
    await this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, id);
      if (s.status !== "active") throw new ChannelError("conflict", "A sessão já foi encerrada.");
      await tx.update(channelSessions).set({ status: "cancelled", updatedAt: new Date() }).where(eq(channelSessions.id, id));
      await this.event(tx, a, s.channelId, "session_cancelled", "Sessão do Channel Architect cancelada. Versões aprovadas não foram alteradas.");
    });
  }

  private async attachments(tx: Tx, a: Actor, ids: string[]) {
    if (!ids.length) return [];
    const fs = await tx.select().from(files).where(and(inArray(files.id, ids), eq(files.workspaceId, a.workspaceId), isNull(files.deletedAt)));
    if (fs.length !== new Set(ids).size) throw new ChannelError("validation_error", "Anexo inválido.");
    return fs;
  }

  /** Turno da entrevista: salva a resposta, extrai fatos (salvos a cada turno) e faz a próxima pergunta adaptada. */
  async turn(a: Actor, sessionId: string, input: { text: string; attachmentIds: string[] }) {
    const text = input.text.trim();
    if (!text && !input.attachmentIds.length) throw new ChannelError("validation_error", "Mensagem vazia.");
    await this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      if (s.status !== "active") throw new ChannelError("conflict", "Esta sessão foi encerrada.");
      await this.attachments(tx, a, input.attachmentIds);
      await tx.insert(channelMessages).values({ workspaceId: a.workspaceId, sessionId, role: "user", content: text, attachmentIds: input.attachmentIds });
      await tx.update(channelSessions).set({ updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
    });
    return this.respond(a, sessionId);
  }

  /** Responde à última mensagem do usuário (também usado para tentar de novo após falha). */
  async respond(a: Actor, sessionId: string) {
    const ctx = await this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      const msgs = await tx.select().from(channelMessages).where(eq(channelMessages.sessionId, sessionId)).orderBy(asc(channelMessages.seq));
      if (msgs.at(-1)?.role !== "user") throw new ChannelError("conflict", "Não há resposta aguardando.");
      const fs = await tx.select().from(files).where(inArray(files.id, [...new Set(msgs.flatMap((m) => m.attachmentIds)), "00000000-0000-0000-0000-000000000000"]));
      return { s, msgs, fs };
    });
    const facts = factsOf(ctx.s.facts);
    const transcript = ctx.msgs.slice(-40).map((m) => `${m.role === "user" ? "Criador" : "Channel Architect"}: ${m.content}${m.attachmentIds.length ? ` [anexos: ${m.attachmentIds.map((x) => ctx.fs.find((f) => f.id === x)?.name).filter(Boolean).join(", ")}]` : ""}`).join("\n\n");
    const docs = ctx.fs.filter((f) => f.textExcerpt).map((f) => `<anexo nome="${f.name.replace(/"/g, "'")}">\n${f.textExcerpt!.slice(0, 15_000)}\n</anexo>`).join("\n");
    const snap = ctx.s.snapshot ? `<canal_atual origem="${(ctx.s.snapshot as ChannelSnapshot).source}">\n${JSON.stringify(ctx.s.snapshot)}\n</canal_atual>` : "";
    const out = await this.ai(a, ctx.s.channelId, {
      purpose: "channels.interview",
      system: INTERVIEW_SYSTEM + (ctx.s.mode === "reformulate" ? REFORMULATE_INTERVIEW_EXTRA : ""),
      content: [snap, docs && `<materiais>\n${docs}\n</materiais>`, `<conversa>\n${transcript}\n</conversa>`, interviewState(facts)].filter(Boolean).join("\n\n"),
      schema: ChannelInterviewTurnOutput,
      effort: "low",
      maxTokens: 3_000,
    });
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      const next = applyTurn(factsOf(s.facts), out.updates);
      await tx.insert(channelMessages).values({ workspaceId: a.workspaceId, sessionId, role: "assistant", content: out.reply, metadata: { readyToBuild: out.readyToBuild } });
      await tx.update(channelSessions).set({ facts: next, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  /** O usuário altera respostas diretamente (ou pula/retoma tópicos). Salvo na hora. */
  async updateFacts(a: Actor, sessionId: string, patch: Partial<ChannelFacts>) {
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      const next = ChannelFacts.parse({ ...factsOf(s.facts), ...patch });
      await tx.update(channelSessions).set({ facts: next, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      await tx.insert(channelMessages).values({ workspaceId: a.workspaceId, sessionId, role: "system", content: "Respostas atualizadas por você no painel da entrevista." });
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  async setStage(a: Actor, sessionId: string, stage: Stage) {
    if (!STAGES.includes(stage)) throw new ChannelError("validation_error", "Etapa inválida.");
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      if (s.status !== "active") throw new ChannelError("conflict", "Esta sessão foi encerrada.");
      if (stage !== "interview" && !canBuild(factsOf(s.facts))) throw new ChannelError("conflict", "Responda (ou pule) nicho, público, objetivos e tipos de conteúdo antes de seguir.");
      if (stage === "analysis" && s.mode !== "reformulate") throw new ChannelError("validation_error", "A análise só existe na reformulação.");
      await tx.update(channelSessions).set({ stage, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  /* ---------------- Reformulação ---------------- */

  async setSnapshot(a: Actor, sessionId: string, input: { handle: string | null; fetchPublic: boolean; title: string; description: string; recentTitles: string[]; notes: string }) {
    const s0 = await this.tx(a, (tx) => this.loadSession(tx, a, sessionId));
    let snapshot: ChannelSnapshot;
    if (input.fetchPublic) {
      if (!input.handle) throw new ChannelError("validation_error", "Informe o @, ID ou endereço do canal.");
      snapshot = await this.youtube.channelSnapshot(input.handle, input.notes);
    } else {
      if (!input.title && !input.description && !input.recentTitles.length) throw new ChannelError("validation_error", "Informe ao menos o nome, a descrição ou títulos recentes do canal.");
      snapshot = { source: "user_provided", fetchedAt: new Date().toISOString(), title: input.title, handle: input.handle, description: input.description, country: null, publishedAt: null, keywords: null, stats: null, recentVideos: input.recentTitles.map((t) => ({ title: t, publishedAt: null, views: null })), notes: input.notes };
    }
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      await tx.update(channelSessions).set({ snapshot, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      const c = await this.load(tx, a, s0.channelId);
      await tx.update(channels).set({ youtubeChannelId: snapshot.handle ?? c.youtubeChannelId, name: c.name === "Novo canal" && snapshot.title ? snapshot.title : c.name, description: c.description || snapshot.description }).where(eq(channels.id, c.id));
      await this.event(tx, a, c.id, "snapshot", snapshot.source === "youtube_data_api" ? "Dados públicos do canal obtidos pela YouTube Data API." : "Dados atuais do canal informados pelo usuário.");
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  /** Analisa o canal atual e recomenda, por elemento, preservar/atualizar/substituir (o usuário decide). */
  async analyze(a: Actor, sessionId: string) {
    const ctx = await this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      if (s.mode !== "reformulate") throw new ChannelError("validation_error", "A análise só existe na reformulação.");
      const c = await this.load(tx, a, s.channelId);
      const current = await this.approvedManual(tx, c);
      return { s, c, current };
    });
    if (!ctx.s.snapshot && !ctx.current) throw new ChannelError("conflict", "Informe os dados atuais do canal antes da análise.");
    const out = await this.ai(a, ctx.c.id, {
      purpose: "channels.analysis",
      system: ANALYSIS_SYSTEM,
      content: [
        ctx.s.snapshot ? `<canal_atual>\n${JSON.stringify(ctx.s.snapshot)}\n</canal_atual>` : "",
        ctx.current ? `<manual_aprovado_atual>\n${JSON.stringify(ctx.current)}\n</manual_aprovado_atual>` : "",
        `<entrevista>\n${JSON.stringify(factsOf(ctx.s.facts))}\n</entrevista>`,
        `Elementos a avaliar (use exatamente estas chaves): ${Object.keys(ELEMENT_LABEL).join(", ")}`,
      ].filter(Boolean).join("\n\n"),
      schema: ReformulationAnalysisOutput,
    });
    const seen = new Set<string>();
    const analysis: ReformulationAnalysis = { ...out, elements: out.elements.filter((e) => !seen.has(e.key) && seen.add(e.key)) };
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      // Decisões iniciais = recomendações; decisões já tomadas pelo usuário são mantidas.
      const decisions = { ...Object.fromEntries(analysis.elements.map((e) => [e.key, e.recommendation])), ...((s.decisions ?? {}) as Record<string, ElementDecision>) };
      await tx.update(channelSessions).set({ analysis, decisions, stage: "analysis", updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      await this.event(tx, a, s.channelId, "analysis", `Análise do canal: ${analysis.elements.filter((e) => e.recommendation === "preserve").length} elemento(s) para preservar, ${analysis.elements.filter((e) => e.recommendation !== "preserve").length} para atualizar ou substituir (recomendação).`, "channel-architect");
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  async setDecisions(a: Actor, sessionId: string, decisions: Record<string, ElementDecision>) {
    return this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      if (s.mode !== "reformulate") throw new ChannelError("validation_error", "Decisões só existem na reformulação.");
      const merged = { ...((s.decisions ?? {}) as Record<string, ElementDecision>), ...decisions };
      await tx.update(channelSessions).set({ decisions: merged, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      // O rascunho passa a respeitar imediatamente os elementos preservados.
      const [draft] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, s.channelId), eq(channelVersions.status, "draft")));
      if (draft) {
        const c = await this.load(tx, a, s.channelId);
        const preserved = preservedOf(merged);
        const manual = enforcePreserved(ChannelManual.parse(draft.manual), preserved, await this.approvedManual(tx, c), s.snapshot ? ChannelSnapshot.parse(s.snapshot) : null, c.name, s.analysis ? ReformulationAnalysisOutput.parse(s.analysis) : null);
        await tx.update(channelVersions).set({ manual, preserved, updatedAt: new Date() }).where(eq(channelVersions.id, draft.id));
      }
      return this.sessionDTO(tx, (await this.loadSession(tx, a, sessionId)));
    });
  }

  /* ---------------- Construção do manual (rascunho) ---------------- */

  private async approvedManual(tx: Tx, c: Row) {
    if (!c.currentVersion) return null;
    const [v] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, c.id), eq(channelVersions.version, c.currentVersion)));
    return v ? ChannelManual.parse(v.manual) : null;
  }

  /** Rascunho único por canal: parte do manual aprovado (se houver) e é editado até a aprovação. */
  private async draftOf(tx: Tx, a: Actor, c: Row, source: "architect" | "reformulation" | "user_edit"): Promise<VersionRow> {
    const [d] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, c.id), eq(channelVersions.status, "draft")));
    if (d) return d;
    const [{ max }] = (await tx.select({ max: sql<number>`coalesce(max(${channelVersions.version}),0)::int` }).from(channelVersions).where(eq(channelVersions.channelId, c.id))) as [{ max: number }];
    const base = (await this.approvedManual(tx, c)) ?? ChannelManual.parse({});
    const [v] = await tx.insert(channelVersions).values({ workspaceId: a.workspaceId, channelId: c.id, version: max + 1, source, manual: base, createdBy: a.userId }).returning();
    return v!;
  }

  /** Gera (ou refaz com o pedido do usuário) uma seção do manual. Nunca altera elementos preservados. */
  async generate(a: Actor, sessionId: string, section: ManualSection, feedback: string) {
    const ctx = await this.tx(a, async (tx) => {
      const s = await this.loadSession(tx, a, sessionId);
      if (s.status !== "active") throw new ChannelError("conflict", "Esta sessão foi encerrada.");
      const facts = factsOf(s.facts);
      if (!canBuild(facts)) throw new ChannelError("conflict", "Responda (ou pule) nicho, público, objetivos e tipos de conteúdo antes de construir a identidade.");
      if (s.mode === "reformulate" && !s.analysis) throw new ChannelError("conflict", "Faça a análise do canal e decida o que preservar antes de gerar a proposta.");
      const c = await this.load(tx, a, s.channelId);
      const draft = await this.draftOf(tx, a, c, s.mode === "reformulate" ? "reformulation" : "architect");
      const current = await this.approvedManual(tx, c);
      return { s, c, facts, draft: ChannelManual.parse(draft.manual), current };
    });
    const decisions = (ctx.s.decisions ?? {}) as Record<string, ElementDecision>;
    const preserved = ctx.s.mode === "reformulate" ? preservedOf(decisions) : [];
    const snapshot = ctx.s.snapshot ? ChannelSnapshot.parse(ctx.s.snapshot) : null;
    const analysis = ctx.s.analysis ? ReformulationAnalysisOutput.parse(ctx.s.analysis) : null;
    if (section !== "positioning" && !ctx.draft.identity) throw new ChannelError("conflict", "Defina o posicionamento antes desta etapa.");
    const content = [
      `<entrevista>\n${JSON.stringify(ctx.facts, null, 2)}\n</entrevista>`,
      snapshot ? `<canal_atual origem="${snapshot.source}">\n${JSON.stringify(snapshot)}\n</canal_atual>` : "",
      analysis ? `<analise_do_canal>\n${JSON.stringify(analysis)}\n</analise_do_canal>` : "",
      decisionsBlock(preserved, decisions, analysis),
      ctx.current ? `<manual_aprovado_atual>\n${JSON.stringify(ctx.current)}\n</manual_aprovado_atual>` : "",
      `<manual_em_construcao>\n${JSON.stringify(ctx.draft)}\n</manual_em_construcao>`,
      feedback ? `<pedido_do_usuario>\nRefaça esta etapa aplicando: ${feedback}\n</pedido_do_usuario>` : "",
    ].filter(Boolean).join("\n\n");
    const next: ChannelManual = structuredClone(ctx.draft);
    const purpose = `channels.${section}`;
    if (section === "positioning") {
      const o = await this.ai(a, ctx.c.id, { purpose, system: POSITIONING_SYSTEM, content, schema: PositioningOutput, effort: "high", maxTokens: 10_000 });
      Object.assign(next, { identity: o.identity, contentPillars: o.contentPillars, narrative: o.narrative });
    } else if (section === "visual") {
      next.visual = await this.ai(a, ctx.c.id, { purpose, system: VISUAL_SYSTEM, content, schema: VisualDirectionOutput, maxTokens: 6_000 });
    } else if (section === "strategy") {
      next.strategy = await this.ai(a, ctx.c.id, { purpose, system: STRATEGY_SYSTEM, content, schema: StrategyOutput, effort: "high", maxTokens: 12_000 });
    } else {
      next.communication = await this.ai(a, ctx.c.id, { purpose, system: COMMUNICATION_SYSTEM, content, schema: CommunicationOutput, maxTokens: 6_000 });
    }
    const manual = enforcePreserved(next, preserved, ctx.current, snapshot, ctx.c.name, analysis);
    const label = { positioning: "posicionamento e identidade", visual: "direção visual", strategy: "estratégia de conteúdo", communication: "comunicação e roteiro" }[section];
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, ctx.c.id);
      const draft = await this.draftOf(tx, a, c, ctx.s.mode === "reformulate" ? "reformulation" : "architect");
      await tx.update(channelVersions).set({ manual, preserved, updatedAt: new Date() }).where(eq(channelVersions.id, draft.id));
      const nextStage = ({ positioning: "visual", visual: "strategy", strategy: "strategy", communication: "manual" } as const)[section];
      const s = await this.loadSession(tx, a, sessionId);
      const order = STAGES.indexOf(s.stage as Stage);
      if (STAGES.indexOf(nextStage) > order) await tx.update(channelSessions).set({ stage: nextStage, updatedAt: new Date() }).where(eq(channelSessions.id, sessionId));
      await this.event(tx, a, c.id, `generated_${section}`, `${feedback ? "Refeito" : "Gerado"}: ${label} (rascunho v${draft.version})${preserved.length ? `; preservados: ${preserved.map((k) => ELEMENT_LABEL[k]).join(", ")}` : ""}.`, "channel-architect");
    });
    return this.get(a, ctx.c.id);
  }

  /** Edição manual do rascunho pelo usuário (o usuário pode editar tudo; a IA não altera preservados). */
  async editDraft(a: Actor, channelId: string, manual: ChannelManual) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const draft = await this.draftOf(tx, a, c, "user_edit");
      const before = ChannelManual.parse(draft.manual);
      const changed = changedSections(before, manual);
      await tx.update(channelVersions).set({ manual, updatedAt: new Date() }).where(eq(channelVersions.id, draft.id));
      if (changed.length) await this.event(tx, a, channelId, "draft_edited", `Rascunho v${draft.version} editado: ${changed.join(", ")}.`);
    });
    return this.get(a, channelId);
  }

  async discardDraft(a: Actor, channelId: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const r = await tx.update(channelVersions).set({ status: "discarded", updatedAt: new Date() }).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.status, "draft"))).returning();
      if (!r.length) throw new ChannelError("conflict", "Não há rascunho.");
      await this.event(tx, a, channelId, "draft_discarded", `Rascunho v${r[0]!.version} descartado; a versão aprovada continua valendo.`);
    });
    return this.get(a, channelId);
  }

  /** Aprovação: o rascunho vira a identidade vigente; a anterior fica no histórico. Nada é aplicado sem este passo. */
  async approve(a: Actor, channelId: string) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const [draft] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.status, "draft")));
      if (!draft) throw new ChannelError("conflict", "Não há proposta para aprovar.");
      const m = ChannelManual.parse(draft.manual);
      const missing = [!m.identity && "posicionamento", !m.communication && "comunicação e roteiro"].filter(Boolean);
      if (missing.length) throw new ChannelError("conflict", `Complete antes de aprovar: ${missing.join(", ")}.`);
      const prev = await this.approvedManual(tx, c);
      const changed = changedSections(prev, m);
      await tx.update(channelVersions).set({ status: "superseded", updatedAt: new Date() }).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.status, "approved")));
      await tx.update(channelVersions).set({ status: "approved", approvedAt: new Date(), approvedBy: a.userId, changeSummary: changed.join(", "), updatedAt: new Date() }).where(eq(channelVersions.id, draft.id));
      await tx.update(channels).set({ name: m.identity!.name, description: m.identity!.description, niche: m.identity!.audience ? (c.niche ?? null) : c.niche, status: "active", currentVersion: draft.version, updatedAt: new Date() }).where(eq(channels.id, channelId));
      const [s] = await tx.select().from(channelSessions).where(and(eq(channelSessions.channelId, channelId), eq(channelSessions.status, "active")));
      if (s) {
        await tx.update(channelSessions).set({ status: "completed", stage: "done", updatedAt: new Date() }).where(eq(channelSessions.id, s.id));
        const niche = factsOf(s.facts).niche;
        if (niche) await tx.update(channels).set({ niche }).where(eq(channels.id, channelId));
      }
      await this.event(tx, a, channelId, "approved", `Manual de Identidade v${draft.version} aprovado${changed.length ? ` (mudanças: ${changed.join(", ")})` : ""}.`);
    });
    return this.get(a, channelId);
  }

  /** Volta a uma versão aprovada anterior criando um novo rascunho a partir dela (histórico preservado). */
  async restoreAsDraft(a: Actor, channelId: string, version: number) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const [v] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.version, version)));
      if (!v || !["approved", "superseded"].includes(v.status)) throw new ChannelError("not_found", "Versão aprovada não encontrada.");
      const draft = await this.draftOf(tx, a, c, "user_edit");
      await tx.update(channelVersions).set({ manual: v.manual, updatedAt: new Date() }).where(eq(channelVersions.id, draft.id));
      await this.event(tx, a, channelId, "restored", `Rascunho v${draft.version} criado a partir da versão ${version}.`);
    });
    return this.get(a, channelId);
  }

  async markdown(a: Actor, channelId: string, version?: number) {
    return this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const [v] = version
        ? await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.version, version)))
        : await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, channelId), inArray(channelVersions.status, ["approved", "draft"]))).orderBy(desc(channelVersions.version)).limit(1);
      if (!v) throw new ChannelError("not_found", "Ainda não há Manual de Identidade para este canal.");
      return { name: `manual-${(c.name || "canal").toLowerCase().normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "")}-v${v.version}.md`, body: manualMarkdown(c.name, ChannelManual.parse(v.manual), { version: v.version, status: v.status, approvedAt: iso(v.approvedAt), preserved: v.preserved as ChannelElement[] }) };
    });
  }

  /* ---------------- Identidade visual (SVG → PNG) ---------------- */

  async generateAsset(a: Actor, channelId: string, input: { kind: "logo" | "profile" | "banner" | "thumbnail_template"; instructions: string; basedOn: string | null }) {
    const ctx = await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const [draft] = await tx.select().from(channelVersions).where(and(eq(channelVersions.channelId, channelId), eq(channelVersions.status, "draft")));
      const manual = draft ? ChannelManual.parse(draft.manual) : await this.approvedManual(tx, c);
      if (!manual?.visual || !manual.identity) throw new ChannelError("conflict", "Defina o posicionamento e a direção visual (paleta e tipografia) antes de gerar peças.");
      let base: string | null = null;
      if (input.basedOn) {
        const [asset] = await tx.select({ a: channelAssets, f: files }).from(channelAssets).innerJoin(files, eq(files.id, channelAssets.fileId)).where(and(eq(channelAssets.id, input.basedOn), eq(channelAssets.channelId, channelId)));
        if (!asset || asset.f.mimeType !== "image/svg+xml") throw new ChannelError("validation_error", "Só é possível criar variações de peças vetoriais geradas aqui.");
        base = (await this.d.storage.read(asset.f.storageKey)).toString("utf8");
      }
      return { c, manual, base };
    });
    const spec = SVG_SPECS[input.kind];
    const { identity, visual } = ctx.manual;
    const out = await this.ai(a, channelId, {
      purpose: `channels.asset.${input.kind}`,
      system: SVG_SYSTEM,
      content: [
        `Peça: ${spec.label}. ${spec.brief}`,
        `<canal>\nNome: ${identity!.name}\nPersonalidade: ${identity!.personality.join(", ")}\nPosicionamento: ${identity!.positioning}\n</canal>`,
        `<direcao_visual>\n${JSON.stringify(visual)}\n</direcao_visual>`,
        ctx.base ? `<versao_base>\nCrie uma VARIAÇÃO desta proposta, mantendo o conceito:\n${ctx.base.slice(0, 60_000)}\n</versao_base>` : "",
        input.instructions ? `<pedido_do_usuario>${input.instructions}</pedido_do_usuario>` : "",
      ].filter(Boolean).join("\n\n"),
      schema: ChannelSvgOutput,
      maxTokens: 16_000,
    });
    let svg: string;
    try {
      svg = sanitizeSvg(out.svg);
    } catch (e) {
      if (e instanceof SvgRejectedError) throw new ChannelError("ai_refused", `A peça gerada não passou na verificação de segurança (${e.message}). Gere novamente.`);
      throw e;
    }
    const buf = Buffer.from(svg, "utf8");
    const fileId = randomUUID();
    const key = `${a.workspaceId}/${fileId}`;
    await this.d.storage.put(key, buf);
    return this.tx(a, async (tx) => {
      await tx.insert(files).values({ id: fileId, workspaceId: a.workspaceId, uploadedBy: a.userId, name: `${input.kind}-${fileId.slice(0, 8)}.svg`, mimeType: "image/svg+xml", size: buf.length, storageKey: key, sha256: createHash("sha256").update(buf).digest("hex") });
      const [row] = await tx.insert(channelAssets).values({ workspaceId: a.workspaceId, channelId, kind: input.kind, fileId, source: "ai_svg", label: out.rationale.slice(0, 300), prompt: input.instructions || null, parentId: input.basedOn, createdBy: a.userId }).returning();
      await this.event(tx, a, channelId, "asset_generated", `Nova proposta de ${spec.label.toLowerCase()}${input.basedOn ? " (variação)" : ""}.`, "channel-architect");
      return this.assetDTO(row!, { name: `${input.kind}.svg`, mimeType: "image/svg+xml" });
    });
  }

  /** Peça enviada pelo usuário (logo, banner, referência…) a partir de um arquivo já enviado. */
  async addAsset(a: Actor, channelId: string, input: { fileId: string; kind: "logo" | "profile" | "banner" | "element" | "thumbnail_template" | "reference"; label: string }) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [f] = await tx.select().from(files).where(and(eq(files.id, input.fileId), eq(files.workspaceId, a.workspaceId), isNull(files.deletedAt)));
      if (!f || !f.mimeType.startsWith("image/")) throw new ChannelError("validation_error", "Envie uma imagem (PNG, JPEG, WebP ou GIF).");
      const [row] = await tx.insert(channelAssets).values({ workspaceId: a.workspaceId, channelId, kind: input.kind, fileId: f.id, source: "upload", label: input.label, createdBy: a.userId }).returning();
      await this.event(tx, a, channelId, "asset_uploaded", `Imagem enviada: ${f.name}.`);
      return this.assetDTO(row!, f);
    });
  }

  /** Aprovar uma proposta: uma peça aprovada por tipo (logo, foto, banner, modelo de thumbnail). */
  async setAssetStatus(a: Actor, channelId: string, assetId: string, status: "approved" | "proposal" | "discarded") {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [row] = await tx.select().from(channelAssets).where(and(eq(channelAssets.id, assetId), eq(channelAssets.channelId, channelId)));
      if (!row) throw new ChannelError("not_found", "Peça não encontrada.");
      if (status === "approved" && ["logo", "profile", "banner", "thumbnail_template"].includes(row.kind))
        await tx.update(channelAssets).set({ status: "proposal" }).where(and(eq(channelAssets.channelId, channelId), eq(channelAssets.kind, row.kind), eq(channelAssets.status, "approved")));
      await tx.update(channelAssets).set({ status }).where(eq(channelAssets.id, assetId));
      await this.event(tx, a, channelId, `asset_${status}`, `${status === "approved" ? "Aprovada" : status === "discarded" ? "Descartada" : "Reaberta"}: ${ELEMENT_ASSET[row.kind]}.`);
    });
    return this.get(a, channelId);
  }

  /** PNG real a partir do SVG (ffmpeg + librsvg) nas dimensões do YouTube. */
  async png(a: Actor, channelId: string, assetId: string) {
    const { f, kind } = await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [r] = await tx.select({ a: channelAssets, f: files }).from(channelAssets).innerJoin(files, eq(files.id, channelAssets.fileId)).where(and(eq(channelAssets.id, assetId), eq(channelAssets.channelId, channelId)));
      if (!r) throw new ChannelError("not_found", "Peça não encontrada.");
      if (r.f.mimeType !== "image/svg+xml") throw new ChannelError("validation_error", "A peça já é uma imagem; baixe o arquivo original.");
      return { f: r.f, kind: r.a.kind };
    });
    const [w, h] = PNG_SIZE[kind] ?? [1024, 1024];
    const dir = await mkdtemp(join(tmpdir(), "sm-png-"));
    try {
      const src = join(dir, "in.svg");
      await writeFile(src, await this.d.storage.read(f.storageKey));
      const out = join(dir, "out.png");
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-width", String(w), "-height", String(h), "-i", src, "-frames:v", "1", out], { timeout: 60_000 });
      return { name: f.name.replace(/\.svg$/, ".png"), data: await readFile(out), width: w, height: h };
    } catch (e) {
      this.d.log?.error({ err: e }, "falha ao converter SVG em PNG");
      throw new ChannelError("integration_unavailable", "Não foi possível converter a peça para PNG neste servidor (ffmpeg com librsvg é necessário).");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async assetContent(a: Actor, channelId: string, fileId: string) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [r] = await tx.select({ f: files }).from(channelAssets).innerJoin(files, eq(files.id, channelAssets.fileId)).where(and(eq(channelAssets.channelId, channelId), eq(channelAssets.fileId, fileId)));
      if (!r || r.f.deletedAt) throw new ChannelError("not_found", "Arquivo não encontrado.");
      return { name: r.f.name, mimeType: r.f.mimeType, data: await this.d.storage.read(r.f.storageKey) };
    });
  }

  /* ---------------- Canal: dados, agentes, equipes ---------------- */

  async update(a: Actor, channelId: string, input: { name?: string; handle?: string | null; niche?: string | null }) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      await tx.update(channels).set({ ...(input.name ? { name: input.name } : {}), ...(input.handle !== undefined ? { youtubeChannelId: input.handle } : {}), ...(input.niche !== undefined ? { niche: input.niche } : {}), updatedAt: new Date() }).where(eq(channels.id, channelId));
      await this.event(tx, a, channelId, "updated", "Dados do canal atualizados.");
    });
    return this.get(a, channelId);
  }

  async setArchived(a: Actor, channelId: string, archived: boolean) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      await tx.update(channels).set({ status: archived ? "archived" : c.currentVersion ? "active" : "draft", updatedAt: new Date() }).where(eq(channels.id, channelId));
      await this.event(tx, a, channelId, archived ? "archived" : "restored", archived ? "Canal arquivado: as diretrizes deixam de ir para os agentes." : "Canal restaurado.");
    });
    return this.get(a, channelId);
  }

  async remove(a: Actor, channelId: string, confirmName: string) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      if (confirmName.trim() !== c.name) throw new ChannelError("validation_error", "Digite o nome exato do canal para confirmar.");
      await tx.delete(channels).where(eq(channels.id, channelId));
    });
  }

  async authorizeAgent(a: Actor, channelId: string, hireId: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [h] = await tx.select().from(agentHires).where(and(eq(agentHires.id, hireId), eq(agentHires.workspaceId, a.workspaceId), eq(agentHires.status, "active")));
      if (!h) throw new ChannelError("agent_unavailable", "Agente não contratado ou inativo.");
      await tx.insert(channelLinks).values({ workspaceId: a.workspaceId, channelId, kind: "agent", hireId, addedBy: a.userId }).onConflictDoNothing();
      await this.event(tx, a, channelId, "agent_authorized", `Agente autorizado a consultar as diretrizes: ${this.d.core.name(h.agentSlug ?? `custom-${h.customAgentId}`)}.`);
    });
    return this.get(a, channelId);
  }

  async removeAgent(a: Actor, channelId: string, hireId: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      await tx.delete(channelLinks).where(and(eq(channelLinks.channelId, channelId), eq(channelLinks.hireId, hireId)));
      await this.event(tx, a, channelId, "agent_removed", "Autorização de agente removida.");
    });
    return this.get(a, channelId);
  }

  async attachTeam(a: Actor, channelId: string, teamId: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      const [t] = await tx.select().from(agentTeams).where(and(eq(agentTeams.id, teamId), eq(agentTeams.workspaceId, a.workspaceId)));
      if (!t || t.status === "archived") throw new ChannelError("not_found", "Equipe não encontrada.");
      await tx.insert(channelLinks).values({ workspaceId: a.workspaceId, channelId, kind: "team", teamId, addedBy: a.userId }).onConflictDoNothing();
      await this.event(tx, a, channelId, "team_attached", `Equipe associada ao canal: ${t.name}.`);
    });
    return this.get(a, channelId);
  }

  async detachTeam(a: Actor, channelId: string, teamId: string) {
    await this.tx(a, async (tx) => {
      await this.load(tx, a, channelId);
      await tx.delete(channelLinks).where(and(eq(channelLinks.channelId, channelId), eq(channelLinks.teamId, teamId)));
      await this.event(tx, a, channelId, "team_detached", "Equipe desassociada do canal.");
    });
    return this.get(a, channelId);
  }

  /** Vincular um projeto existente ao canal (o projeto passa a receber as diretrizes aprovadas). */
  async linkProject(a: Actor, channelId: string, projectId: string, linked: boolean) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, channelId);
      const [p] = await tx.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, a.workspaceId)));
      if (!p) throw new ChannelError("not_found", "Projeto não encontrado.");
      await tx.update(projects).set({ channelId: linked ? channelId : null, updatedAt: new Date() }).where(eq(projects.id, projectId));
      await this.event(tx, a, channelId, linked ? "project_linked" : "project_unlinked", `${linked ? "Projeto vinculado" : "Projeto desvinculado"}: ${p.name}.`, "user", { projectId });
      void c;
    });
    return this.get(a, channelId);
  }
}

const ELEMENT_ASSET: Record<string, string> = { logo: "logotipo", profile: "foto de perfil", banner: "banner", element: "elemento gráfico", thumbnail_template: "modelo de thumbnail", reference: "referência visual" };
