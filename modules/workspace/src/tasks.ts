import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { CalendarItemDTO, WorkTaskDTO } from "@seo-master/contracts";
import { agentConversations, agentTasks, files, projectTasks, projects, workTasks, type Tx } from "@seo-master/db";
import { WorkspaceBase, iso, today, type Actor, type WorkspaceDeps } from "./deps";
import { WorkspaceError, toWorkspaceError } from "./errors";

type Row = typeof workTasks.$inferSelect;
type CoreRow = typeof agentTasks.$inferSelect;

/** Situação efetiva: com agente, acompanha a tarefa do Agent Core (sem duplicar o registro). */
export function effectiveStatus(t: Row, core: CoreRow | undefined): WorkTaskDTO["status"] {
  if (t.status === "done" || t.status === "cancelled") return t.status;
  if (!core) return t.status;
  if (core.status === "done") return "done";
  if (core.status === "cancelled") return t.status === "in_progress" ? "todo" : t.status;
  return "in_progress";
}

/**
 * Tarefas do SEO Master Workspace (projetos e avulsas): prazos, responsável,
 * progresso e agenda. Delegar a um agente cria a tarefa do Agent Core vinculada.
 */
export class WorkTaskService extends WorkspaceBase {
  constructor(d: WorkspaceDeps) {
    super(d);
  }

  private async dtos(tx: Tx, rows: Row[]): Promise<WorkTaskDTO[]> {
    if (!rows.length) return [];
    const coreIds = rows.map((r) => r.coreTaskId).filter((x): x is string => Boolean(x));
    const cores = coreIds.length ? await tx.select().from(agentTasks).where(inArray(agentTasks.id, coreIds)) : [];
    const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
    const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
    const cIds = [...new Set(rows.map((r) => r.conversationId).filter((x): x is string => Boolean(x)))];
    const cs = cIds.length ? await tx.select({ id: agentConversations.id, title: agentConversations.title }).from(agentConversations).where(inArray(agentConversations.id, cIds)) : [];
    const fIds = [...new Set(rows.flatMap((r) => r.fileIds))];
    const fs = fIds.length ? await tx.select({ id: files.id, name: files.name }).from(files).where(and(inArray(files.id, fIds), isNull(files.deletedAt))) : [];
    const now = today();
    return rows.map((t) => {
      const core = cores.find((c) => c.id === t.coreTaskId);
      const status = effectiveStatus(t, core);
      const coreProgress = core ? ({ waiting: 5, queued: 10, running: 50, awaiting_approval: 90, paused: 30, done: 100, failed: 30, cancelled: 0 } as const)[core.status] : null;
      return {
        id: t.id,
        project: ps.find((p) => p.id === t.projectId) ?? null,
        title: t.title,
        description: t.description,
        status,
        priority: t.priority,
        dueDate: t.dueDate,
        dueTime: t.dueTime,
        overdue: Boolean(t.dueDate && t.dueDate < now && !["done", "cancelled"].includes(status)),
        progress: status === "done" ? 100 : (coreProgress ?? t.progress),
        agent: t.agentSlug ? { slug: t.agentSlug, name: this.d.core.name(t.agentSlug) } : null,
        coreTask: core ? { id: core.id, status: core.status, approvalStage: core.approvalStage, summary: (core.result as { summary?: string } | null)?.summary ?? null } : null,
        conversation: cs.find((c) => c.id === t.conversationId) ?? null,
        files: t.fileIds.map((id) => fs.find((f) => f.id === id)).filter((f): f is { id: string; name: string } => Boolean(f)),
        createdAt: iso(t.createdAt)!,
        completedAt: iso(t.completedAt),
      };
    });
  }

  private async load(tx: Tx, actor: Actor, id: string) {
    const [t] = await tx.select().from(workTasks).where(and(eq(workTasks.id, id), eq(workTasks.workspaceId, actor.workspaceId)));
    if (!t) throw new WorkspaceError("not_found", "Tarefa não encontrada.");
    return t;
  }

  async list(actor: Actor, f: { projectId?: string; status?: "open" | "done" | "all"; from?: string; to?: string } = {}) {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      const conds = [eq(workTasks.workspaceId, actor.workspaceId)];
      if (f.projectId) conds.push(eq(workTasks.projectId, f.projectId));
      if (f.from) conds.push(gte(workTasks.dueDate, f.from));
      if (f.to) conds.push(lte(workTasks.dueDate, f.to));
      const rows = await tx.select().from(workTasks).where(and(...conds)).orderBy(sql`${workTasks.dueDate} asc nulls last`, asc(workTasks.createdAt)).limit(500);
      const list = await this.dtos(tx, rows);
      return f.status === "open" ? list.filter((t) => !["done", "cancelled"].includes(t.status)) : f.status === "done" ? list.filter((t) => t.status === "done") : list;
    });
  }

  async get(actor: Actor, id: string) {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => (await this.dtos(tx, [await this.load(tx, actor, id)]))[0]!);
  }

  private async validate(tx: Tx, actor: Actor, projectId: string | null, input: { agentSlug?: string | null; conversationId?: string | null; fileIds?: string[] }) {
    if (input.agentSlug) {
      const list = projectId ? await this.d.directory.forProject(tx, actor.workspaceId, projectId) : await this.d.directory.activeForWorkspace(tx, actor.workspaceId);
      if (!list.some((a) => a.def.slug === input.agentSlug)) throw new WorkspaceError("agent_unavailable", projectId ? "O agente precisa estar contratado, ativo e autorizado neste projeto." : "O agente precisa estar contratado e ativo.");
    }
    if (input.conversationId) {
      const [c] = await tx.select({ id: agentConversations.id }).from(agentConversations).where(and(eq(agentConversations.id, input.conversationId), eq(agentConversations.workspaceId, actor.workspaceId)));
      if (!c) throw new WorkspaceError("validation_error", "Conversa inválida.");
    }
    if (input.fileIds?.length) {
      const fs = await tx.select({ id: files.id }).from(files).where(and(inArray(files.id, input.fileIds), eq(files.workspaceId, actor.workspaceId), isNull(files.deletedAt)));
      if (fs.length !== new Set(input.fileIds).size) throw new WorkspaceError("validation_error", "Arquivo inválido.");
    }
  }

  async create(actor: Actor, input: { projectId: string | null; title: string; description: string; priority: "high" | "medium" | "low"; dueDate: string | null; dueTime: string | null; agentSlug: string | null; conversationId: string | null; fileIds: string[] }) {
    const id = await this.tx(actor, async (tx) => {
      if (input.projectId) await this.loadProject(tx, actor, input.projectId, { writable: true });
      await this.validate(tx, actor, input.projectId, input);
      const [t] = await tx.insert(workTasks).values({ workspaceId: actor.workspaceId, ...input, createdBy: actor.userId }).returning();
      if (input.projectId) await this.record(tx, actor, input.projectId, "task_created", `Tarefa criada: ${input.title}${input.dueDate ? ` (prazo ${input.dueDate})` : ""}.`, { workTaskId: t!.id });
      return t!.id;
    });
    return this.get(actor, id);
  }

  async update(actor: Actor, id: string, input: Partial<{ title: string; description: string; priority: "high" | "medium" | "low"; dueDate: string | null; dueTime: string | null; agentSlug: string | null; conversationId: string | null; fileIds: string[]; status: "todo" | "in_progress" | "done" | "cancelled"; progress: number }>) {
    const cancelCore = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.projectId) await this.loadProject(tx, actor, t.projectId, { writable: true });
      await this.validate(tx, actor, t.projectId, input);
      if (input.agentSlug !== undefined && input.agentSlug !== t.agentSlug && t.coreTaskId) throw new WorkspaceError("conflict", "A tarefa já foi delegada a um agente. Cancele a execução para trocar o responsável.");
      const set: Partial<typeof workTasks.$inferInsert> = { ...input, updatedAt: new Date() };
      if (input.status === "done") Object.assign(set, { completedAt: new Date(), progress: 100 });
      else if (input.status) set.completedAt = null;
      await tx.update(workTasks).set(set).where(eq(workTasks.id, id));
      if (t.projectId && input.status && input.status !== t.status)
        await this.record(tx, actor, t.projectId, "task_status", `Tarefa “${t.title}”: ${({ todo: "a fazer", in_progress: "em andamento", done: "concluída", cancelled: "cancelada" } as const)[input.status]}.`, { workTaskId: id });
      return input.status === "cancelled" && t.coreTaskId ? t.coreTaskId : null;
    });
    if (cancelCore) await this.d.core.tasks.cancel(actor, cancelCore).catch(() => {});
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string) {
    const core = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.projectId) await this.loadProject(tx, actor, t.projectId, { writable: true });
      await tx.delete(workTasks).where(eq(workTasks.id, id));
      if (t.projectId) await this.record(tx, actor, t.projectId, "task_removed", `Tarefa excluída: ${t.title}.`);
      return t.coreTaskId;
    });
    if (core) await this.d.core.tasks.cancel(actor, core).catch(() => {});
  }

  /** Delega ao agente responsável: a execução é uma tarefa do Agent Core vinculada (autonomia, aprovação, custos). */
  async delegate(actor: Actor, id: string) {
    const t = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (!t.agentSlug) throw new WorkspaceError("validation_error", "Defina o agente responsável antes de delegar.");
      if (["done", "cancelled"].includes(t.status)) throw new WorkspaceError("conflict", "A tarefa já terminou.");
      if (t.coreTaskId) {
        const [c] = await tx.select({ status: agentTasks.status }).from(agentTasks).where(eq(agentTasks.id, t.coreTaskId));
        if (c && !["failed", "cancelled"].includes(c.status)) throw new WorkspaceError("conflict", "A tarefa já está com o agente.");
      }
      if (t.projectId) await this.loadProject(tx, actor, t.projectId, { writable: true });
      return t;
    });
    await this.d.core.warm(actor);
    const core = await this.d.core.tasks
      .create(actor, { agentSlug: t.agentSlug!, title: t.title, objective: t.description || t.title, instructions: "", expectedOutput: "", priority: t.priority, dueDate: t.dueDate, dependsOn: [], fileIds: t.fileIds, projectId: t.projectId, fallbackAgents: [] })
      .catch((e) => {
        throw toWorkspaceError(e);
      });
    await this.tx(actor, async (tx) => {
      await tx.update(workTasks).set({ coreTaskId: core.id, status: "in_progress", updatedAt: new Date() }).where(eq(workTasks.id, id));
      if (t.projectId) await this.record(tx, actor, t.projectId, "task_delegated", `Tarefa “${t.title}” delegada a ${this.d.core.name(t.agentSlug!)}.`, { workTaskId: id, coreTaskId: core.id });
    });
    return this.get(actor, id);
  }

  /* ---------------- Agenda ---------------- */

  /** Compromissos e prazos: tarefas, tarefas de agentes, tarefas do plano do Sigma e prazos de projetos. */
  async calendar(actor: Actor, q: { from: string; to: string; projectId?: string }): Promise<CalendarItemDTO[]> {
    if (q.from > q.to) throw new WorkspaceError("validation_error", "Período inválido.");
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      const inRange = <C extends typeof workTasks.dueDate | typeof agentTasks.dueDate | typeof projectTasks.dueDate | typeof projects.dueDate>(c: C) => and(isNotNull(c), gte(c, q.from), lte(c, q.to));
      const ps = await tx.select({ id: projects.id, name: projects.name, dueDate: projects.dueDate, archivedAt: projects.archivedAt }).from(projects).where(eq(projects.workspaceId, actor.workspaceId));
      const pname = (id: string | null) => (id ? (ps.find((p) => p.id === id) ?? null) : null);
      const proj = (id: string | null) => {
        const p = pname(id);
        return p ? { id: p.id, name: p.name } : null;
      };
      const out: CalendarItemDTO[] = [];
      const wt = await tx.select().from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), inRange(workTasks.dueDate), q.projectId ? eq(workTasks.projectId, q.projectId) : undefined));
      for (const t of await this.dtos(tx, wt))
        out.push({ id: `task:${t.id}`, date: t.dueDate!, time: t.dueTime, kind: "task", title: t.title, status: t.status, done: t.status === "done" || t.status === "cancelled", project: t.project, href: t.project ? `/projetos/${t.project.id}?tab=tarefas` : "/projetos?view=agenda" });
      const linked = new Set(wt.map((t) => t.coreTaskId).filter(Boolean));
      const at = await tx.select().from(agentTasks).where(and(eq(agentTasks.workspaceId, actor.workspaceId), inRange(agentTasks.dueDate), q.projectId ? eq(agentTasks.projectId, q.projectId) : undefined));
      for (const t of at.filter((x) => !linked.has(x.id)))
        out.push({ id: `agent:${t.id}`, date: t.dueDate!, time: null, kind: "agent_task", title: `${t.title} · ${this.d.core.name(t.agentSlug)}`, status: t.status, done: ["done", "cancelled"].includes(t.status), project: proj(t.projectId), href: "/agentes/core?tab=tasks" });
      const st = await tx.select().from(projectTasks).where(and(eq(projectTasks.workspaceId, actor.workspaceId), inRange(projectTasks.dueDate), q.projectId ? eq(projectTasks.projectId, q.projectId) : undefined));
      for (const t of st)
        out.push({ id: `sigma:${t.id}`, date: t.dueDate!, time: null, kind: "sigma_task", title: `${t.title} · plano do Sigma`, status: t.status, done: ["done", "skipped", "cancelled"].includes(t.status), project: proj(t.projectId), href: `/sigma/${t.projectId}` });
      for (const p of ps.filter((x) => x.dueDate && x.dueDate >= q.from && x.dueDate <= q.to && !x.archivedAt && (!q.projectId || x.id === q.projectId)))
        out.push({ id: `project:${p.id}`, date: p.dueDate!, time: null, kind: "project_due", title: `Prazo final: ${p.name}`, status: "due", done: false, project: { id: p.id, name: p.name }, href: `/projetos/${p.id}` });
      return out.sort((a, b) => (a.date + (a.time ?? "99")).localeCompare(b.date + (b.time ?? "99")));
    });
  }

  /** Tarefas abertas com prazo até amanhã (para notificações). */
  async dueSoon(tx: Tx, actor: Actor) {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    return tx
      .select()
      .from(workTasks)
      .where(and(eq(workTasks.workspaceId, actor.workspaceId), eq(workTasks.createdBy, actor.userId), notInArray(workTasks.status, ["done", "cancelled"]), isNotNull(workTasks.dueDate), lte(workTasks.dueDate, tomorrow)));
  }
}
