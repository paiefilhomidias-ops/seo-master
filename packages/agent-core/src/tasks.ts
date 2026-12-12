import { agentReadable } from "@seo-master/files";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { AgentTaskOutput, type CoreTaskDTO, type CoreTaskStatus } from "@seo-master/contracts";
import { TASK_NOTE, renderTaskPrompt, type TaskContext } from "@seo-master/agents";
import { agentRuns, agentTasks, asSystem, files, projects, withUser, type Database, type Tx } from "@seo-master/db";
import { channelGuidelinesFor } from "./channels";
import { knowledgeTextFor } from "./knowledge";
import { analyticsContextFor } from "./analytics";
import { CommsBus } from "./comms";
import { CoreError } from "./errors";
import type { AgentCore, CoreActor } from "./execute";
import type { AgentResolverPort, ResolvedAgent } from "./identity";
import type { MemoryService } from "./memory";

type Row = typeof agentTasks.$inferSelect;
/** Acontecimentos que merecem aviso ao usuário (notificações). */
export type CoreTaskEvent = { taskId: string; workspaceId: string; userId: string; projectId: string | null; title: string; agentSlug: string; status: "awaiting_approval" | "done" | "failed"; stage: "start" | "result" | null; detail: string };
type Logger = { error: (obj: unknown, msg?: string) => void };
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
const MAX_ATTEMPTS = 3;
const PRIORITY = { high: 0, medium: 1, low: 2 } as const;

export type CoreTaskInput = {
  agentSlug: string;
  title: string;
  objective: string;
  instructions: string;
  expectedOutput: string;
  priority: "high" | "medium" | "low";
  dueDate: string | null;
  dependsOn: string[];
  fileIds: string[];
  projectId: string | null;
  fallbackAgents: string[];
};

/**
 * Tarefas individuais delegadas a um agente (fora de um plano do Sigma), com
 * o mesmo núcleo de execução. Autonomia do agente:
 * - Manual (assisted): aprovação para iniciar e para aceitar o resultado;
 * - Assistido (semi): executa sozinho; o resultado aguarda aprovação;
 * - Automático (autonomous): executa e conclui dentro das permissões.
 * Execução assíncrona, durável (retoma após reinício) e idempotente por tentativa.
 */
export class CoreTaskService {
  private queue: string[] = [];
  private running = new Map<string, AbortController>();
  private loop: Promise<void> | null = null;
  private readonly comms: CommsBus;

  constructor(
    private readonly deps: { db: Database; core: AgentCore; resolver: AgentResolverPort; memory: MemoryService; names: (slug: string) => string; log?: Logger; concurrency?: number; onChange?: () => void; onEvent?: (e: CoreTaskEvent) => void },
  ) {
    this.comms = new CommsBus(deps.names);
  }

  private tx<T>(actor: CoreActor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  private emit(t: Row, status: CoreTaskEvent["status"], stage: CoreTaskEvent["stage"], detail: string) {
    try {
      this.deps.onEvent?.({ taskId: t.id, workspaceId: t.workspaceId, userId: t.createdBy, projectId: t.projectId, title: t.title, agentSlug: t.agentSlug, status, stage, detail });
    } catch (e) {
      this.deps.log?.error({ err: e }, "falha ao notificar evento de tarefa");
    }
  }

  private hist(row: Row, event: string, detail: string) {
    return [...((row.history as { at: string; event: string; detail: string }[]) ?? []), { at: new Date().toISOString(), event, detail }].slice(-60);
  }

  private async resolve(tx: Tx, actor: CoreActor, slug: string, projectId: string | null): Promise<ResolvedAgent> {
    const list = projectId ? await this.deps.resolver.forProject(tx, actor.workspaceId, projectId) : await this.deps.resolver.activeForWorkspace(tx, actor.workspaceId);
    const a = list.find((x) => x.def.slug === slug && x.def.available !== false);
    if (!a) throw new CoreError("agent_unavailable", projectId ? `O agente ${this.deps.names(slug)} não está contratado, ativo e autorizado neste projeto.` : `O agente ${this.deps.names(slug)} não está contratado e ativo.`);
    return a;
  }

  async create(actor: CoreActor, input: CoreTaskInput) {
    const id = await this.tx(actor, async (tx) => {
      const agent = await this.resolve(tx, actor, input.agentSlug, input.projectId);
      if (input.projectId) {
        const [p] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, actor.workspaceId)));
        if (!p) throw new CoreError("not_found", "Projeto não encontrado.");
      }
      if (input.dependsOn.length) {
        const deps = await tx.select({ id: agentTasks.id }).from(agentTasks).where(and(inArray(agentTasks.id, input.dependsOn), eq(agentTasks.workspaceId, actor.workspaceId)));
        if (deps.length !== new Set(input.dependsOn).size) throw new CoreError("validation_error", "Dependência inválida.");
      }
      if (input.fileIds.length) {
        const fs = await tx.select({ id: files.id }).from(files).where(and(inArray(files.id, input.fileIds), eq(files.workspaceId, actor.workspaceId)));
        if (fs.length !== new Set(input.fileIds).size) throw new CoreError("validation_error", "Arquivo inválido.");
      }
      for (const f of input.fallbackAgents) if (f === input.agentSlug) throw new CoreError("validation_error", "O agente alternativo deve ser diferente do principal.");
      const [r] = await tx
        .insert(agentTasks)
        .values({
          workspaceId: actor.workspaceId,
          agentSlug: input.agentSlug,
          hireId: agent.hireId,
          projectId: input.projectId,
          title: input.title,
          objective: input.objective,
          instructions: input.instructions,
          expectedOutput: input.expectedOutput,
          priority: input.priority,
          dueDate: input.dueDate,
          dependsOn: input.dependsOn,
          fileIds: input.fileIds,
          fallbackAgents: input.fallbackAgents,
          status: "waiting",
          createdBy: actor.userId,
          history: [{ at: new Date().toISOString(), event: "criada", detail: `Delegada a ${agent.def.name}.` }],
        })
        .returning();
      return r!.id;
    });
    await this.advance(actor);
    return this.get(actor, id);
  }

  /** Libera tarefas cujas dependências concluíram (respeitando a autonomia). */
  private async advance(actor: CoreActor) {
    const ready = await this.tx(actor, async (tx) => {
      const waiting = await tx.select().from(agentTasks).where(and(eq(agentTasks.workspaceId, actor.workspaceId), eq(agentTasks.status, "waiting")));
      const out: string[] = [];
      for (const t of waiting) {
        const deps = t.dependsOn.length ? await tx.select({ status: agentTasks.status }).from(agentTasks).where(inArray(agentTasks.id, t.dependsOn)) : [];
        if (deps.some((d) => d.status !== "done")) continue;
        let autonomy: "assisted" | "semi" | "autonomous" = "semi";
        try {
          autonomy = (await this.resolve(tx, actor, t.agentSlug, t.projectId)).def.autonomy ?? "semi";
        } catch {
          /* resolvido na execução */
        }
        if (autonomy === "assisted") {
          await tx.update(agentTasks).set({ status: "awaiting_approval", approvalStage: "start", updatedAt: new Date(), history: this.hist(t, "aguardando aprovação", "Autonomia manual: autorize para iniciar.") }).where(eq(agentTasks.id, t.id));
          this.emit(t, "awaiting_approval", "start", "Autorize para o agente começar.");
        } else {
          await tx.update(agentTasks).set({ status: "queued", updatedAt: new Date(), history: this.hist(t, "na fila", "Dependências concluídas.") }).where(eq(agentTasks.id, t.id));
          out.push(t.id);
        }
      }
      return out;
    });
    ready.forEach((id) => this.enqueue(id));
    this.deps.onChange?.();
  }

  enqueue(id: string) {
    if (!this.queue.includes(id)) this.queue.push(id);
    this.loop ??= this.drain().finally(() => (this.loop = null));
  }

  async idle() {
    while (this.loop) await this.loop;
  }

  /** Retoma após reinício: o que estava em execução volta à fila (a chave de idempotência evita cobrança dupla). */
  async resumeAll() {
    const rows = await asSystem(this.deps.db, async (tx) => {
      // Mesma tentativa (a chave de idempotência inclui o número): se já concluiu, é reaproveitada.
      await tx.update(agentTasks).set({ status: "queued", attempts: sql`greatest(${agentTasks.attempts} - 1, 0)`, updatedAt: new Date() }).where(eq(agentTasks.status, "running"));
      return tx.select({ id: agentTasks.id, priority: agentTasks.priority }).from(agentTasks).where(eq(agentTasks.status, "queued")).orderBy(asc(agentTasks.createdAt));
    });
    rows.sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority]).forEach((r) => this.enqueue(r.id));
    return rows.length;
  }

  private async drain() {
    const limit = this.deps.concurrency ?? 2;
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

  private async run(id: string) {
    const claimed = await asSystem(this.deps.db, async (tx) => {
      const [t] = await tx.select().from(agentTasks).where(eq(agentTasks.id, id));
      if (!t || t.status !== "queued") return null;
      const attempts = t.attempts + 1;
      const [up] = await tx.update(agentTasks).set({ status: "running", attempts, startedAt: new Date(), updatedAt: new Date(), history: this.hist(t, "em execução", `Tentativa ${attempts} com ${this.deps.names(t.agentSlug)}.`) }).where(and(eq(agentTasks.id, id), eq(agentTasks.status, "queued"))).returning();
      return up ?? null;
    });
    if (!claimed) return;
    const actor = { userId: claimed.createdBy, workspaceId: claimed.workspaceId };
    const ctrl = new AbortController();
    this.running.set(id, ctrl);
    this.deps.onChange?.();
    try {
      const { agent, ctx, inbox, allowed } = await this.tx(actor, async (tx) => {
        const agent = await this.resolve(tx, actor, claimed.agentSlug, claimed.projectId);
        const deps = claimed.dependsOn.length ? await tx.select().from(agentTasks).where(inArray(agentTasks.id, claimed.dependsOn)) : [];
        // Só arquivos liberados para IA (e para este agente), verificados e processados.
        const fileRows = claimed.fileIds.length ? await tx.select().from(files).where(and(inArray(files.id, claimed.fileIds), eq(files.workspaceId, actor.workspaceId), agentReadable(agent.def.slug))) : [];
        const [project] = claimed.projectId ? await tx.select().from(projects).where(eq(projects.id, claimed.projectId)) : [];
        const scopes = agent.def.contextScopes;
        const mem = await this.deps.memory.forAgent(tx, actor.workspaceId, { agentSlug: agent.def.slug, projectId: claimed.projectId, scopes: { agentMemory: scopes.includes("agent_memory"), shared: scopes.includes("shared_knowledge"), project: scopes.includes("project_directives") } });
        const inbox = await this.comms.inbox(tx, actor.workspaceId, agent.def.slug, claimed.projectId);
        const allowed = new Set((claimed.projectId ? await this.deps.resolver.forProject(tx, actor.workspaceId, claimed.projectId) : await this.deps.resolver.activeForWorkspace(tx, actor.workspaceId)).map((a) => a.def.slug));
        const feedback = ((claimed.history as { event: string; detail: string }[]) ?? []).filter((h) => h.event === "alterações pedidas").at(-1)?.detail;
        const prev = claimed.result as { summary?: string } | null;
        const channelGuidelines = await channelGuidelinesFor(tx, { workspaceId: actor.workspaceId, projectId: claimed.projectId, agentSlug: agent.def.slug, system: false });
        const knowledge = await knowledgeTextFor(tx, { workspaceId: actor.workspaceId, agentSlug: agent.def.slug, projectId: claimed.projectId, query: [claimed.title, claimed.objective, claimed.instructions, claimed.expectedOutput].filter(Boolean).join("\n"), userId: actor.userId });
        const analytics = await analyticsContextFor(tx, { workspaceId: actor.workspaceId, projectId: claimed.projectId, agentSlug: agent.def.slug });
        const ctx: TaskContext = {
          channelGuidelines,
          knowledge,
          analytics,
          projectName: project?.name ?? "Tarefa avulsa",
          objective: claimed.objective,
          briefing: null,
          task: { key: `T-${claimed.id.slice(0, 6)}`, title: claimed.title, description: [claimed.objective, claimed.instructions].filter(Boolean).join("\n\n"), expectedOutput: claimed.expectedOutput || "Entrega completa que cumpra o objetivo.", qualityCriteria: [] },
          dependencyOutputs: deps.flatMap((d) => {
            const r = d.result as { summary: string; deliverable: string } | null;
            return d.status === "done" && r ? [{ taskKey: `T-${d.id.slice(0, 6)}`, title: d.title, agentName: this.deps.names(d.agentSlug), summary: r.summary, deliverable: r.deliverable }] : [];
          }),
          directives: mem.directives,
          agentMemory: mem.agentMemory,
          sharedKnowledge: [...mem.shared, ...mem.team],
          files: scopes.includes("project_files") ? fileRows.map((f) => ({ name: f.name, excerpt: f.textExcerpt?.slice(0, 20_000) ?? "(arquivo sem texto legível)" })) : [],
          messages: inbox.map((m) => ({ from: m.fromKind === "agent" ? this.deps.names(m.fromSlug ?? "") : m.fromKind === "user" ? "Usuário" : "Sigma", type: m.type, body: m.body })),
          hireSettings: agent.settings,
          revision: feedback ? { attempt: claimed.attempts, previousSummary: prev?.summary ?? "(sem versão anterior)", feedback } : null,
        };
        return { agent, ctx, inbox, allowed };
      });
      const res = await this.deps.core.execute(actor, {
        agent: { kind: "hired", def: agent.def, hireId: agent.hireId, settings: agent.settings },
        module: "core",
        purpose: `agents.task.${agent.def.slug}`,
        ref: { type: "agent_task", id },
        system: TASK_NOTE,
        messages: [{ role: "user", content: renderTaskPrompt(ctx) }],
        schema: AgentTaskOutput,
        tools: ctx.files.length ? ["file_reading"] : [],
        idempotencyKey: `core-task:${id}:${claimed.attempts}`,
        signal: ctrl.signal,
      });
      await this.tx(actor, async (tx) => {
        const [cur] = await tx.select().from(agentTasks).where(eq(agentTasks.id, id));
        if (!cur || cur.status !== "running") return; // cancelada/pausada durante a execução
        await this.comms.markDelivered(tx, inbox.map((m) => m.id));
        await this.comms.fromAgentOutput(tx, actor, { fromSlug: agent.def.slug, projectId: claimed.projectId, coreTaskId: id, requests: res.data.requests, allowed });
        const autonomy = agent.def.autonomy ?? "semi";
        const result = { ...res.data, agentSlug: agent.def.slug };
        if (autonomy === "autonomous") {
          await tx.update(agentTasks).set({ status: "done", result, lastError: null, finishedAt: new Date(), updatedAt: new Date(), history: this.hist(cur, "concluída", `${res.data.summary}${res.reused ? " (resultado reaproveitado da execução já concluída)" : ""}`) }).where(eq(agentTasks.id, id));
          await this.comms.send(tx, actor, { projectId: claimed.projectId, coreTaskId: id, fromKind: "agent", fromSlug: agent.def.slug, toSlug: null, type: "share_result", subject: `Resultado: ${claimed.title}`, body: res.data.summary });
          this.emit(cur, "done", null, res.data.summary);
        } else {
          await tx.update(agentTasks).set({ status: "awaiting_approval", approvalStage: "result", result, lastError: null, updatedAt: new Date(), history: this.hist(cur, "resultado entregue", `${res.data.summary} — aguardando sua aprovação.`) }).where(eq(agentTasks.id, id));
          this.emit(cur, "awaiting_approval", "result", res.data.summary);
        }
      });
    } catch (e) {
      await this.failed(actor, id, e, ctrl.signal.aborted);
    } finally {
      this.running.delete(id);
    }
    await this.advance(actor);
  }

  /** Falha: tenta agente alternativo quando faz sentido; nunca inventa resultado. */
  private async failed(actor: CoreActor, id: string, e: unknown, aborted: boolean) {
    const err = e instanceof CoreError ? e : new CoreError("internal", (e as Error)?.message ?? "Falha inesperada.");
    let requeue = false;
    await this.tx(actor, async (tx) => {
      const [t] = await tx.select().from(agentTasks).where(eq(agentTasks.id, id));
      if (!t || t.status !== "running") return; // pausada/cancelada pelo usuário
      if (aborted || err.code === "cancelled") return;
      const next = err.reroutable ? t.fallbackAgents.find((s) => s !== t.agentSlug) : undefined;
      if (next) {
        let hireId: string | null = null;
        try {
          hireId = (await this.resolve(tx, actor, next, t.projectId)).hireId;
        } catch {
          /* alternativo também indisponível: segue para falha */
        }
        if (hireId) {
          await tx
            .update(agentTasks)
            .set({ status: "queued", agentSlug: next, hireId, fallbackAgents: t.fallbackAgents.filter((s) => s !== next), lastError: err.message, updatedAt: new Date(), history: this.hist(t, "redirecionada", `${err.message} Encaminhada para ${this.deps.names(next)}.`) })
            .where(eq(agentTasks.id, id));
          requeue = true;
          return;
        }
      }
      await tx.update(agentTasks).set({ status: "failed", lastError: err.message, updatedAt: new Date(), finishedAt: new Date(), history: this.hist(t, "falhou", err.message) }).where(eq(agentTasks.id, id));
      this.emit(t, "failed", null, err.message);
      await this.comms.send(tx, actor, { projectId: t.projectId, coreTaskId: id, fromKind: "system", toSlug: null, type: "report_problem", subject: `Falha: ${t.title}`, body: err.message });
    });
    if (requeue) this.enqueue(id);
  }

  /* ---------------- Ações do usuário ---------------- */

  private async load(tx: Tx, actor: CoreActor, id: string) {
    const [t] = await tx.select().from(agentTasks).where(and(eq(agentTasks.id, id), eq(agentTasks.workspaceId, actor.workspaceId)));
    if (!t) throw new CoreError("not_found", "Tarefa não encontrada.");
    return t;
  }

  /** Aprova: início (manual) ou resultado (manual/assistido). */
  async approve(actor: CoreActor, id: string) {
    let start = false;
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.status !== "awaiting_approval") throw new CoreError("conflict", "A tarefa não aguarda aprovação.");
      if (t.approvalStage === "start") {
        await tx.update(agentTasks).set({ status: "queued", approvalStage: null, updatedAt: new Date(), history: this.hist(t, "autorizada", "Início autorizado pelo usuário.") }).where(eq(agentTasks.id, id));
        start = true;
      } else {
        await tx.update(agentTasks).set({ status: "done", approvalStage: null, finishedAt: new Date(), updatedAt: new Date(), history: this.hist(t, "concluída", "Resultado aprovado pelo usuário.") }).where(eq(agentTasks.id, id));
        await this.comms.send(tx, actor, { projectId: t.projectId, coreTaskId: id, fromKind: "agent", fromSlug: t.agentSlug, toSlug: null, type: "share_result", subject: `Resultado aprovado: ${t.title}`, body: (t.result as { summary?: string } | null)?.summary ?? t.title });
      }
    });
    if (start) this.enqueue(id);
    await this.advance(actor);
    return this.get(actor, id);
  }

  /** Pede alterações no resultado: nova tentativa com o retorno do usuário. */
  async requestChanges(actor: CoreActor, id: string, feedback: string) {
    if (!feedback) throw new CoreError("validation_error", "Descreva o que deve mudar.");
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.status !== "awaiting_approval" || t.approvalStage !== "result") throw new CoreError("conflict", "Não há resultado aguardando aprovação.");
      await tx.update(agentTasks).set({ status: "queued", approvalStage: null, updatedAt: new Date(), history: this.hist(t, "alterações pedidas", feedback) }).where(eq(agentTasks.id, id));
    });
    this.enqueue(id);
    return this.get(actor, id);
  }

  async cancel(actor: CoreActor, id: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (["done", "cancelled"].includes(t.status)) throw new CoreError("conflict", "A tarefa já terminou.");
      await tx.update(agentTasks).set({ status: "cancelled", approvalStage: null, finishedAt: new Date(), updatedAt: new Date(), history: this.hist(t, "cancelada", "Cancelada pelo usuário.") }).where(eq(agentTasks.id, id));
    });
    this.queue = this.queue.filter((x) => x !== id);
    this.running.get(id)?.abort();
    return this.get(actor, id);
  }

  /** Pausa: sai da fila (ou interrompe a execução com segurança). */
  async pause(actor: CoreActor, id: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (!["waiting", "queued", "running"].includes(t.status)) throw new CoreError("conflict", "Só tarefas aguardando, na fila ou em execução podem ser pausadas.");
      await tx.update(agentTasks).set({ status: "paused", updatedAt: new Date(), history: this.hist(t, "pausada", t.status === "running" ? "Execução interrompida pelo usuário." : "Pausada pelo usuário.") }).where(eq(agentTasks.id, id));
    });
    this.queue = this.queue.filter((x) => x !== id);
    this.running.get(id)?.abort();
    return this.get(actor, id);
  }

  async resume(actor: CoreActor, id: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (!["paused", "failed", "cancelled"].includes(t.status)) throw new CoreError("conflict", "A tarefa não está pausada nem terminou com falha.");
      if (t.attempts >= MAX_ATTEMPTS * 3) throw new CoreError("conflict", "Limite de tentativas atingido; crie uma nova tarefa.");
      await tx.update(agentTasks).set({ status: "waiting", lastError: null, finishedAt: null, updatedAt: new Date(), history: this.hist(t, "retomada", "Retomada pelo usuário.") }).where(eq(agentTasks.id, id));
    });
    await this.advance(actor);
    return this.get(actor, id);
  }

  /* ---------------- Leitura ---------------- */

  async list(actor: CoreActor, f: { agentSlug?: string; status?: CoreTaskStatus } = {}): Promise<CoreTaskDTO[]> {
    const rows = await this.tx(actor, (tx) => {
      const conds = [eq(agentTasks.workspaceId, actor.workspaceId)];
      if (f.agentSlug) conds.push(eq(agentTasks.agentSlug, f.agentSlug));
      if (f.status) conds.push(eq(agentTasks.status, f.status));
      return tx.select().from(agentTasks).where(and(...conds)).orderBy(desc(agentTasks.updatedAt)).limit(200);
    });
    return this.dtos(actor, rows);
  }

  async get(actor: CoreActor, id: string) {
    const row = await this.tx(actor, (tx) => this.load(tx, actor, id));
    return (await this.dtos(actor, [row]))[0]!;
  }

  private async dtos(actor: CoreActor, rows: Row[]): Promise<CoreTaskDTO[]> {
    if (!rows.length) return [];
    return this.tx(actor, async (tx) => {
      const depIds = [...new Set(rows.flatMap((r) => r.dependsOn))];
      const deps = depIds.length ? await tx.select({ id: agentTasks.id, title: agentTasks.title, status: agentTasks.status }).from(agentTasks).where(inArray(agentTasks.id, depIds)) : [];
      const fileIds = [...new Set(rows.flatMap((r) => r.fileIds))];
      const fs = fileIds.length ? await tx.select({ id: files.id, name: files.name }).from(files).where(inArray(files.id, fileIds)) : [];
      const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
      const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
      const usage = await tx
        .select({ refId: agentRuns.refId, runs: sql<number>`count(*)::int`, credits: sql<number>`coalesce(sum(${agentRuns.credits}),0)::int`, inT: sql<number>`coalesce(sum(${agentRuns.inputTokens}),0)::int`, outT: sql<number>`coalesce(sum(${agentRuns.outputTokens}),0)::int` })
        .from(agentRuns)
        .where(and(eq(agentRuns.workspaceId, actor.workspaceId), eq(agentRuns.refType, "agent_task"), inArray(agentRuns.refId, rows.map((r) => r.id))))
        .groupBy(agentRuns.refId);
      const all = await this.deps.resolver.allForWorkspace(tx, actor.workspaceId);
      return rows.map((r) => {
        const u = usage.find((x) => x.refId === r.id);
        return {
          id: r.id,
          agentSlug: r.agentSlug,
          agentName: this.deps.names(r.agentSlug),
          hireId: r.hireId,
          projectId: r.projectId,
          projectName: ps.find((p) => p.id === r.projectId)?.name ?? null,
          title: r.title,
          objective: r.objective,
          instructions: r.instructions,
          expectedOutput: r.expectedOutput,
          priority: r.priority,
          status: r.status,
          approvalStage: r.approvalStage,
          autonomy: all.find((a) => a.def.slug === r.agentSlug)?.def.autonomy ?? "semi",
          dependsOn: r.dependsOn.map((d) => ({ id: d, title: deps.find((x) => x.id === d)?.title ?? d, status: deps.find((x) => x.id === d)?.status ?? "waiting" })),
          files: r.fileIds.map((f) => ({ id: f, name: fs.find((x) => x.id === f)?.name ?? f })),
          fallbackAgents: r.fallbackAgents,
          dueDate: r.dueDate,
          attempts: r.attempts,
          result: (r.result as CoreTaskDTO["result"]) ?? null,
          lastError: r.lastError,
          history: (r.history as CoreTaskDTO["history"]) ?? [],
          usage: { runs: u?.runs ?? 0, credits: u?.credits ?? 0, inputTokens: u?.inT ?? 0, outputTokens: u?.outT ?? 0 },
          createdAt: iso(r.createdAt)!,
          updatedAt: iso(r.updatedAt)!,
        };
      });
    });
  }
}
