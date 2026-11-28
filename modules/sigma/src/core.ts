import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  AgentTaskOutput,
  Briefing,
  DEFAULT_SETTINGS,
  Delivery,
  ExecutionPlan,
  PlanEstimate,
  ProjectSettings,
  SigmaHandoffV1,
  TaskReview,
  type ActivityDTO,
  type AttachmentDTO,
  type DeliveryDTO,
  type MemoryEntryDTO,
  type PlanVersionDTO,
  type SigmaMessageDTO,
  type SigmaProjectDetailDTO,
  type TaskDTO,
  type ProjectTeamContext,
} from "@seo-master/contracts";
import { AIError, type AIProvider, type AIUsage, type StructuredRequest } from "@seo-master/ai";
import { AgentRegistry, type AgentDefinition, type HireSettings } from "@seo-master/agents";
import { InsufficientCreditsError, type CreditGate } from "@seo-master/billing";
import { categoryOfMime, type AgentInfoDTO } from "@seo-master/contracts";
import {
  executionPlans,
  files,
  memoryEntries,
  projectActivity,
  projectContexts,
  projectDeliveries,
  projectFiles,
  projectTasks,
  projects,
  sigmaMessages,
  taskResults,
  usageEvents,
  withUser,
  type Database,
  type Tx,
} from "@seo-master/db";
import { costUsd } from "./planner";
import { AgentCore, CommsBus, CoreError, MemoryService } from "@seo-master/agent-core";

export type Actor = { userId: string; workspaceId: string };

export class SigmaError extends Error {
  constructor(
    readonly code: "not_found" | "conflict" | "validation_error" | "ai_unavailable" | "ai_refused" | "insufficient_credits",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** CoreError → erro do domínio do Sigma. */
export function toSigmaError(e: unknown) {
  if (!(e instanceof CoreError)) return e;
  const code = e.code === "insufficient_credits" ? "insufficient_credits" : e.code === "ai_refused" ? "ai_refused" : e.code === "validation_error" || e.code === "permission_denied" ? "validation_error" : "ai_unavailable";
  return new SigmaError(code, e.message);
}

export type ProjectRow = typeof projects.$inferSelect;
export type TaskRow = typeof projectTasks.$inferSelect;
export type ResultRow = typeof taskResults.$inferSelect;
export type PlanRow = typeof executionPlans.$inferSelect;

/** Agente autorizado e pronto para uso (contratação + configurações). */
export type ResolvedAgent = { def: AgentDefinition; hireId: string; settings: HireSettings };

/**
 * Porta para o diretório de agentes (implementada pelo módulo Marketplace).
 * O Sigma só usa agentes que o workspace contratou, mantém ativos e autorizou no projeto.
 */
export interface AgentDirectoryPort {
  catalog(): AgentDefinition[];
  forProject(tx: Tx, workspaceId: string, projectId: string): Promise<ResolvedAgent[]>;
  authorizeDefaults(tx: Tx, actor: Actor, projectId: string): Promise<number>;
  /** Autoriza um agente já contratado e ativo no projeto (comando do usuário ao Sigma). */
  authorize(tx: Tx, actor: Actor, projectId: string, agentSlug: string): Promise<"authorized" | "not_hired" | "inactive">;
  infoForWorkspace(tx: Tx, workspaceId: string): Promise<AgentInfoDTO[]>;
}

export type SigmaDeps = {
  db: Database;
  ai: AIProvider;
  directory: AgentDirectoryPort;
  credits: CreditGate;
  /** Avisa ouvintes (ex.: Agent Canvas) que o estado de um projeto mudou. */
  notify?: (projectId: string) => void;
  /** Mudança de situação do projeto (ex.: notificações de aprovação pendente ou entrega). */
  onStatus?: (projectId: string, status: string) => void;
  /** Equipes associadas ao projeto (módulo AI Teams): papéis, líder e acordos. */
  teams?: TeamContextPort;
  /** Agent Core compartilhado (execução, custos, saúde dos provedores). */
  agentCore?: AgentCore;
};

export interface TeamContextPort {
  forProject(tx: Tx, workspaceId: string, projectId: string): Promise<ProjectTeamContext[]>;
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const isoNN = (d: Date | string) => new Date(d).toISOString();

/** Acesso a dados e utilidades compartilhadas por serviço e motor de execução. */
export class SigmaCore {
  private readonly catalogNames: Map<string, string>;
  readonly agentCore: AgentCore;
  readonly comms: CommsBus;
  readonly memory: MemoryService;
  constructor(readonly deps: SigmaDeps) {
    this.catalogNames = new Map(deps.directory.catalog().map((a) => [a.slug, a.name]));
    this.agentCore = deps.agentCore ?? new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits });
    this.comms = new CommsBus((slug) => this.agentName(slug));
    this.memory = new MemoryService(deps.db, (slug) => this.agentName(slug));
  }

  private readonly pendingNotify = new Map<string, ReturnType<typeof setTimeout>>();

  /** Sinaliza mudança de estado (agrupado em 120 ms para depois do commit). */
  touch(projectId: string) {
    if (!this.deps.notify || this.pendingNotify.has(projectId)) return;
    this.pendingNotify.set(
      projectId,
      setTimeout(() => {
        this.pendingNotify.delete(projectId);
        this.deps.notify!(projectId);
      }, 120),
    );
  }

  /** Equipes ativas ou pausadas associadas ao projeto. */
  async teamsOf(tx: Tx, actor: Actor, projectId: string): Promise<ProjectTeamContext[]> {
    return this.deps.teams ? this.deps.teams.forProject(tx, actor.workspaceId, projectId) : [];
  }

  /** Nome de exibição de um agente (catálogo ou personalizado). */
  agentName(slug: string, resolved?: Map<string, ResolvedAgent>) {
    return resolved?.get(slug)?.def.name ?? this.catalogNames.get(slug) ?? slug;
  }

  /** Agentes autorizados no projeto, como registro (para planejamento, validação e execução). */
  async agentsFor(tx: Tx, actor: Actor, projectId: string) {
    const resolved = await this.deps.directory.forProject(tx, actor.workspaceId, projectId);
    return { registry: new AgentRegistry(resolved.map((r) => r.def)), resolved: new Map(resolved.map((r) => [r.def.slug, r])) };
  }

  tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  async loadProject(tx: Tx, actor: Actor, projectId: string): Promise<ProjectRow> {
    const [p] = await tx.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.workspaceId, actor.workspaceId)));
    if (!p) throw new SigmaError("not_found", "Projeto não encontrado.");
    return p;
  }

  settingsOf(p: ProjectRow): ProjectSettings {
    return ProjectSettings.parse({ ...DEFAULT_SETTINGS, ...((p.settings as object | null) ?? {}) });
  }

  async setStatus(tx: Tx, projectId: string, status: ProjectRow["status"]) {
    this.touch(projectId);
    await tx.update(projects).set({ status, updatedAt: new Date() }).where(eq(projects.id, projectId));
    // Depois da gravação: quem escuta lê o estado já confirmado.
    if (this.deps.onStatus) setTimeout(() => this.deps.onStatus!(projectId, status), 50);
  }

  async latestPlan(tx: Tx, projectId: string): Promise<PlanRow | undefined> {
    const [p] = await tx.select().from(executionPlans).where(eq(executionPlans.projectId, projectId)).orderBy(desc(executionPlans.version)).limit(1);
    return p;
  }

  async approvedPlan(tx: Tx, projectId: string): Promise<PlanRow | undefined> {
    const [p] = await tx
      .select()
      .from(executionPlans)
      .where(and(eq(executionPlans.projectId, projectId), eq(executionPlans.status, "approved")))
      .orderBy(desc(executionPlans.version))
      .limit(1);
    return p;
  }

  async tasksOf(tx: Tx, projectId: string, planVersion: number) {
    return tx
      .select()
      .from(projectTasks)
      .where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.planVersion, planVersion)))
      .orderBy(asc(projectTasks.position));
  }

  async resultsOf(tx: Tx, taskIds: string[]) {
    if (!taskIds.length) return [];
    return tx.select().from(taskResults).where(inArray(taskResults.taskId, taskIds)).orderBy(asc(taskResults.createdAt));
  }

  /** Resultado aceito mais recente de uma tarefa (pelo Sigma ou pelo usuário). */
  acceptedOf(results: ResultRow[], taskId: string) {
    return [...results].reverse().find((r) => r.taskId === taskId && (r.status === "accepted" || r.status === "accepted_by_user"));
  }

  async activeDelivery(tx: Tx, projectId: string, planVersion: number) {
    const [d] = await tx
      .select()
      .from(projectDeliveries)
      .where(and(eq(projectDeliveries.projectId, projectId), eq(projectDeliveries.planVersion, planVersion), or(eq(projectDeliveries.status, "awaiting_approval"), eq(projectDeliveries.status, "accepted"))))
      .orderBy(desc(projectDeliveries.createdAt))
      .limit(1);
    return d;
  }

  async handoff(tx: Tx, projectId: string): Promise<SigmaHandoffV1 | null> {
    const [c] = await tx.select().from(projectContexts).where(eq(projectContexts.projectId, projectId)).orderBy(desc(projectContexts.createdAt)).limit(1);
    return c ? SigmaHandoffV1.parse(c.payload) : null;
  }

  async addActivity(tx: Tx, actor: Actor, projectId: string, a: { type: string; actor: string; summary: string; taskKey?: string | null; data?: unknown }) {
    this.touch(projectId);
    await tx.insert(projectActivity).values({
      projectId,
      workspaceId: actor.workspaceId,
      type: a.type,
      actor: a.actor,
      summary: a.summary,
      taskKey: a.taskKey ?? null,
      data: a.data ?? {},
    });
  }

  async addMessage(
    tx: Tx,
    actor: Actor,
    projectId: string,
    m: { role: "user" | "assistant" | "system"; kind?: "chat" | "plan" | "delivery" | "event"; content: string; attachmentIds?: string[]; ref?: number | null; byUser?: boolean },
  ) {
    this.touch(projectId);
    await tx.insert(sigmaMessages).values({
      projectId,
      workspaceId: actor.workspaceId,
      role: m.role,
      kind: m.kind ?? "chat",
      content: m.content,
      attachmentIds: m.attachmentIds ?? [],
      ref: m.ref ?? null,
      createdBy: m.byUser ? actor.userId : null,
    });
    // Anexos enviados ao Sigma passam a constar nos arquivos do projeto (referência, sem cópia).
    if (m.byUser && m.attachmentIds?.length) {
      const rows = await tx.select({ id: files.id, mimeType: files.mimeType }).from(files).where(inArray(files.id, m.attachmentIds));
      for (const f of rows)
        await tx.insert(projectFiles).values({ workspaceId: actor.workspaceId, projectId, fileId: f.id, category: categoryOfMime(f.mimeType), source: "sigma", addedBy: actor.userId }).onConflictDoNothing();
    }
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));
  }

  async addMemory(
    tx: Tx,
    actor: Actor,
    m: { projectId: string | null; scope: "project" | "agent" | "shared"; kind: string; content: string; source: string; agentSlug?: string },
  ) {
    await tx.insert(memoryEntries).values({
      workspaceId: actor.workspaceId,
      projectId: m.projectId,
      scope: m.scope,
      kind: m.kind,
      agentSlug: m.agentSlug ?? null,
      content: m.content,
      source: m.source,
      createdBy: actor.userId,
    });
  }

  /** Memória visível no projeto: do projeto, individual dos agentes e compartilhada do workspace. */
  async memoryOf(tx: Tx, actor: Actor, projectId: string) {
    return tx
      .select()
      .from(memoryEntries)
      .where(and(eq(memoryEntries.workspaceId, actor.workspaceId), or(eq(memoryEntries.projectId, projectId), and(isNull(memoryEntries.projectId), eq(memoryEntries.scope, "shared")))))
      .orderBy(asc(memoryEntries.createdAt));
  }

  async assertCredits(actor: Actor) {
    try {
      await this.tx(actor, (tx) => this.deps.credits.assertCanSpend(tx, actor.workspaceId));
    } catch (e) {
      if (e instanceof InsufficientCreditsError) throw new SigmaError("insufficient_credits", e.message);
      throw e;
    }
  }

  async costOf(tx: Tx, projectId: string, budget: number) {
    const [row] = await tx
      .select({
        input: sql<number>`coalesce(sum(${usageEvents.inputTokens}), 0)::int`,
        output: sql<number>`coalesce(sum(${usageEvents.outputTokens}), 0)::int`,
        calls: sql<number>`count(*)::int`,
        credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int`,
      })
      .from(usageEvents)
      .where(and(eq(usageEvents.refType, "project"), eq(usageEvents.refId, projectId)));
    const input = row?.input ?? 0;
    const output = row?.output ?? 0;
    return { inputTokens: input, outputTokens: output, estimatedUsd: costUsd(input, output), budgetTokens: budget, aiCalls: row?.calls ?? 0, credits: row?.credits ?? 0 };
  }

  /**
   * Chamada do próprio Sigma (planejar, conversar, revisar, consolidar, avaliar
   * condições) pelo Agent Core: agente de sistema "sigma", registro, custos e
   * saúde do provedor centralizados. Erros traduzidos para o domínio.
   */
  async callAI<T>(actor: Actor, req: StructuredRequest<T>, ref: { projectId: string; taskKey?: string | null }) {
    try {
      return await this.agentCore.execute(actor, {
        agent: { kind: "system", slug: "sigma" },
        module: "sigma",
        purpose: req.purpose,
        ref: { type: "project", id: ref.projectId, taskKey: ref.taskKey ?? null },
        system: req.system,
        messages: req.messages,
        schema: req.schema,
        effort: req.effort,
        maxTokens: req.maxTokens,
        model: req.model,
      });
    } catch (e) {
      throw toSigmaError(e);
    }
  }

  /** Arquivos do projeto: anexos do briefing, da conversa com o Sigma e os compartilhados com agentes na área de arquivos. */
  async projectFiles(tx: Tx, projectId: string): Promise<(typeof files.$inferSelect)[]> {
    const handoff = await this.handoff(tx, projectId);
    const msgs = await tx.select({ ids: sigmaMessages.attachmentIds }).from(sigmaMessages).where(eq(sigmaMessages.projectId, projectId));
    const links = await tx.select({ id: projectFiles.fileId, shared: projectFiles.sharedWithAgents }).from(projectFiles).where(eq(projectFiles.projectId, projectId));
    const hidden = new Set(links.filter((l) => !l.shared).map((l) => l.id));
    const ids = [...new Set([...(handoff?.attachments.map((a) => a.id) ?? []), ...msgs.flatMap((m) => m.ids), ...links.filter((l) => l.shared).map((l) => l.id)])].filter((id) => !hidden.has(id));
    if (!ids.length) return [];
    return tx.select().from(files).where(and(inArray(files.id, ids), isNull(files.deletedAt)));
  }

  /* ---------------- Montagem do DTO de detalhe ---------------- */

  planDTO(p: PlanRow): PlanVersionDTO {
    return {
      id: p.id,
      version: p.version,
      status: p.status,
      source: p.source,
      data: ExecutionPlan.parse(p.data),
      estimate: PlanEstimate.parse(p.estimate),
      createdAt: isoNN(p.createdAt),
      approvedAt: iso(p.approvedAt),
    };
  }

  taskDTO(t: TaskRow, results: ResultRow[]): TaskDTO {
    return {
      id: t.id,
      key: t.key,
      stageKey: t.stageKey,
      title: t.title,
      description: t.description,
      agentSlug: t.agentSlug,
      dependsOn: t.dependsOn,
      priority: t.priority,
      expectedOutput: t.expectedOutput,
      qualityCriteria: t.qualityCriteria as string[],
      condition: (t.condition as TaskDTO["condition"]) ?? null,
      conditionResult: (t.conditionResult as TaskDTO["conditionResult"]) ?? null,
      dueDate: t.dueDate,
      status: t.status,
      attempts: t.attempts,
      lastError: t.lastError,
      results: results
        .filter((r) => r.taskId === t.id)
        .map((r) => ({
          id: r.id,
          attempt: r.attempt,
          agentSlug: r.agentSlug,
          status: r.status,
          output: AgentTaskOutput.parse(r.output),
          review: r.review ? TaskReview.parse(r.review) : null,
          createdAt: isoNN(r.createdAt),
        })),
      startedAt: iso(t.startedAt),
      finishedAt: iso(t.finishedAt),
    };
  }

  async detail(tx: Tx, actor: Actor, projectId: string): Promise<SigmaProjectDetailDTO> {
    const p = await this.loadProject(tx, actor, projectId);
    const settings = this.settingsOf(p);
    const plan = await this.latestPlan(tx, projectId);
    const approved = await this.approvedPlan(tx, projectId);
    const tasks = approved ? await this.tasksOf(tx, projectId, approved.version) : [];
    const results = await this.resultsOf(tx, tasks.map((t) => t.id));
    const msgs = await tx.select().from(sigmaMessages).where(eq(sigmaMessages.projectId, projectId)).orderBy(asc(sigmaMessages.seq));
    const fileIds = [...new Set(msgs.flatMap((m) => m.attachmentIds))];
    const fileRows = fileIds.length ? await tx.select().from(files).where(inArray(files.id, fileIds)) : [];
    const fileMap = new Map<string, AttachmentDTO>(fileRows.map((f) => [f.id, { id: f.id, name: f.name, mimeType: f.mimeType, size: f.size }]));
    const [delivery] = await tx.select().from(projectDeliveries).where(eq(projectDeliveries.projectId, projectId)).orderBy(desc(projectDeliveries.createdAt)).limit(1);
    const memory = await this.memoryOf(tx, actor, projectId);
    const activity = await tx.select().from(projectActivity).where(eq(projectActivity.projectId, projectId)).orderBy(desc(projectActivity.seq)).limit(200);
    const handoff = await this.handoff(tx, projectId);
    const cost = await this.costOf(tx, projectId, settings.tokenBudget);
    const authorized = await this.deps.directory.forProject(tx, actor.workspaceId, projectId);

    const pending: SigmaProjectDetailDTO["pending"] = [];
    if (plan?.status === "draft" && p.status === "awaiting_plan_approval") pending.push({ type: "plan", label: `Aprovar o plano v${plan.version}`, taskKey: null });
    for (const t of tasks) {
      if (t.status === "awaiting_approval") pending.push({ type: "task", label: `Autorizar a tarefa ${t.key} — ${t.title}`, taskKey: t.key });
      if (t.status === "needs_user") pending.push({ type: "attention", label: `Decidir sobre a tarefa ${t.key} — ${t.title}`, taskKey: t.key });
      if (t.status === "failed") pending.push({ type: "attention", label: `A tarefa ${t.key} falhou`, taskKey: t.key });
    }
    if (delivery?.status === "awaiting_approval") pending.push({ type: "delivery", label: "Aprovar a entrega final", taskKey: null });

    const deliveryDTO: DeliveryDTO | null = delivery
      ? { id: delivery.id, planVersion: delivery.planVersion, status: delivery.status, data: Delivery.parse(delivery.data), createdAt: isoNN(delivery.createdAt) }
      : null;

    return {
      id: p.id,
      name: p.name,
      status: p.status,
      progress: { done: tasks.filter((t) => t.status === "done").length, total: tasks.filter((t) => t.status !== "cancelled").length },
      updatedAt: isoNN(p.updatedAt),
      sourceIdeaId: p.sourceIdeaId,
      settings,
      briefing: handoff ? Briefing.parse(handoff.briefing) : null,
      messages: msgs.map(
        (m): SigmaMessageDTO => ({
          id: m.id,
          role: m.role,
          kind: m.kind,
          content: m.content,
          attachments: m.attachmentIds.map((id) => fileMap.get(id)).filter((a): a is AttachmentDTO => Boolean(a)),
          ref: m.ref,
          createdAt: isoNN(m.createdAt),
        }),
      ),
      plan: plan ? this.planDTO(plan) : null,
      tasks: tasks.map((t) => this.taskDTO(t, results)),
      delivery: deliveryDTO,
      memory: memory.map(
        (m): MemoryEntryDTO => ({
          id: m.id,
          scope: m.scope,
          kind: m.kind as MemoryEntryDTO["kind"],
          agentSlug: m.agentSlug,
          content: m.content,
          source: m.source,
          createdAt: isoNN(m.createdAt),
        }),
      ),
      activity: activity.map(
        (a): ActivityDTO => ({ id: a.id, type: a.type, actor: a.actor, summary: a.summary, taskKey: a.taskKey, createdAt: isoNN(a.createdAt) }),
      ),
      cost,
      authorizedAgents: authorized.map((a) => ({ slug: a.def.slug, hireId: a.hireId, name: a.def.name })),
      pending,
    };
  }
}
