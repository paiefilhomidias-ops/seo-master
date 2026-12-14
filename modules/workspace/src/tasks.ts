import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import {
  CATEGORY_TO_STATUS, DEFAULT_STATUSES, STATUS_CATEGORY_LABEL,
  type CalendarItemDTO, type Recurrence, type StatusCategory, type WorkStatusDTO, type WorkTaskDetailDTO, type WorkTaskDTO, type WorkTaskQuery,
} from "@seo-master/contracts";
import {
  agentConversations, agentTasks, agentTeams, channels, editorialItems, files, projectTasks, projects, users, workSettings, workStatuses, workTaskComments, workTaskHistory, workTasks, workspaceMembers, type Tx,
} from "@seo-master/db";
import { WorkspaceBase, iso, type Actor, type WorkspaceDeps } from "./deps";
import { WorkspaceError, toWorkspaceError } from "./errors";
import { addDays, describeRecurrence, nextDate, occurrences, todayIn, validTimezone, zoned } from "./schedule";

type Row = typeof workTasks.$inferSelect;
type CoreRow = typeof agentTasks.$inferSelect;
type StatusRow = typeof workStatuses.$inferSelect;
type Notify = (n: { workspaceId: string; userId: string; kind: string; title: string; body?: string; href?: string | null; projectId?: string | null; dedupeKey?: string | null }) => Promise<void>;
type StoredRecurrence = Recurrence & { anchor: string };
export type SpyExecutor = { available: (a: Actor) => Promise<boolean>; run: (a: Actor, t: { title: string; description: string; projectId: string | null }) => Promise<{ reportId: string; title: string; summary: string }> };
type Execution = { executor: "spyseo"; status: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; reportId: string | null; title: string | null; summary: string | null; error: string | null; history: { at: string; event: string; detail: string }[] };

const CORE_LABEL: Record<string, string> = { waiting: "Aguardando dependências", queued: "Na fila", running: "Em execução", awaiting_approval: "Aguardando aprovação", paused: "Pausada", done: "Concluída", failed: "Falhou", cancelled: "Cancelada" };
const OPEN = (c: StatusCategory) => c !== "done" && c !== "cancelled";
export const SPYSEO_SLUG = "spyseo";

/** Situação efetiva: com agente, acompanha a tarefa do Agent Core (sem duplicar o registro). */
export function effectiveStatus(t: Row, core: CoreRow | undefined): WorkTaskDTO["status"] {
  if (t.status === "done" || t.status === "cancelled") return t.status;
  if (!core) return t.status as WorkTaskDTO["status"];
  if (core.status === "done") return "done";
  if (core.status === "cancelled") return t.status === "in_progress" ? "todo" : (t.status as WorkTaskDTO["status"]);
  return "in_progress";
}

/**
 * Tarefas do SEO Master Workspace: status personalizáveis, subtarefas, comentários,
 * histórico, recorrência, lembretes e execução por agentes (Agent Core) ou módulos.
 */
export class WorkTaskService extends WorkspaceBase {
  /** Avisos são gravados fora da transação atual (no PGlite, uma transação dentro de outra trava). */
  notify: Notify = async () => {};
  spy: SpyExecutor | null = null;
  constructor(d: WorkspaceDeps) {
    super(d);
  }

  /* ---------------- Ajustes e status ---------------- */

  async settings(tx: Tx, workspaceId: string) {
    const [s] = await tx.select().from(workSettings).where(eq(workSettings.workspaceId, workspaceId));
    return { timezone: s?.timezone ?? "America/Sao_Paulo", weekStart: s?.weekStart ?? 1 };
  }
  async getSettings(actor: Actor) {
    return this.tx(actor, (tx) => this.settings(tx, actor.workspaceId));
  }
  async updateSettings(actor: Actor, p: { timezone?: string; weekStart?: number }) {
    if (p.timezone && !validTimezone(p.timezone)) throw new WorkspaceError("validation_error", "Fuso horário inválido.");
    return this.tx(actor, async (tx) => {
      await tx.insert(workSettings).values({ workspaceId: actor.workspaceId, ...p }).onConflictDoUpdate({ target: workSettings.workspaceId, set: { ...p, updatedAt: new Date() } });
      return this.settings(tx, actor.workspaceId);
    });
  }
  private async today(tx: Tx, ws: string) {
    return todayIn((await this.settings(tx, ws)).timezone);
  }

  /** Status do workspace; cria os iniciais na primeira vez. */
  async statuses(tx: Tx, workspaceId: string): Promise<StatusRow[]> {
    let rows = await tx.select().from(workStatuses).where(and(eq(workStatuses.workspaceId, workspaceId), isNull(workStatuses.archivedAt))).orderBy(asc(workStatuses.position));
    if (!rows.length) {
      const any = await tx.select({ id: workStatuses.id }).from(workStatuses).where(eq(workStatuses.workspaceId, workspaceId)).limit(1);
      if (!any.length) {
        rows = await tx.insert(workStatuses).values(DEFAULT_STATUSES.map((s, i) => ({ workspaceId, ...s, position: i }))).returning();
        // Tarefas criadas antes do Bloco 21 recebem o status da categoria equivalente.
        for (const [cat, label] of [["todo", "Não iniciado"], ["in_progress", "Em andamento"], ["done", "Concluído"], ["cancelled", "Cancelado"]] as const) {
          const st = rows.find((r) => r.label === label)!;
          await tx.update(workTasks).set({ statusId: st.id }).where(and(eq(workTasks.workspaceId, workspaceId), eq(workTasks.status, cat), isNull(workTasks.statusId)));
        }
      }
    }
    return rows;
  }
  async listStatuses(actor: Actor): Promise<WorkStatusDTO[]> {
    return this.tx(actor, async (tx) => {
      const rows = await this.statuses(tx, actor.workspaceId);
      const counts = await tx.select({ id: workTasks.statusId, n: sql<number>`count(*)` }).from(workTasks).where(eq(workTasks.workspaceId, actor.workspaceId)).groupBy(workTasks.statusId);
      return rows.map((r) => ({ id: r.id, label: r.label, category: r.category, color: r.color, position: r.position, tasks: Number(counts.find((c) => c.id === r.id)?.n ?? 0) }));
    });
  }
  async createStatus(actor: Actor, p: { label: string; category: StatusCategory; color: string }) {
    await this.tx(actor, async (tx) => {
      const rows = await this.statuses(tx, actor.workspaceId);
      if (rows.some((r) => r.label.toLowerCase() === p.label.toLowerCase())) throw new WorkspaceError("conflict", "Já existe um status com esse nome.");
      await tx.insert(workStatuses).values({ workspaceId: actor.workspaceId, ...p, position: rows.length });
    });
    return this.listStatuses(actor);
  }
  async updateStatus(actor: Actor, id: string, p: { label?: string; color?: string; category?: StatusCategory }) {
    await this.tx(actor, async (tx) => {
      const rows = await this.statuses(tx, actor.workspaceId);
      const st = rows.find((r) => r.id === id);
      if (!st) throw new WorkspaceError("not_found", "Status não encontrado.");
      if (p.label && rows.some((r) => r.id !== id && r.label.toLowerCase() === p.label!.toLowerCase())) throw new WorkspaceError("conflict", "Já existe um status com esse nome.");
      if (p.category && p.category !== st.category && !rows.some((r) => r.id !== id && r.category === st.category) && (st.category === "todo" || st.category === "done")) throw new WorkspaceError("validation_error", `É preciso manter ao menos um status “${STATUS_CATEGORY_LABEL[st.category]}”.`);
      await tx.update(workStatuses).set(p).where(eq(workStatuses.id, id));
      // A categoria define o significado em todas as visualizações: atualiza a situação das tarefas nesse status.
      if (p.category && p.category !== st.category) await tx.update(workTasks).set({ status: CATEGORY_TO_STATUS[p.category], updatedAt: new Date(), ...(p.category === "done" ? { completedAt: new Date() } : OPEN(p.category) ? { completedAt: null } : {}) }).where(eq(workTasks.statusId, id));
    });
    return this.listStatuses(actor);
  }
  async reorderStatuses(actor: Actor, ids: string[]) {
    await this.tx(actor, async (tx) => {
      const rows = await this.statuses(tx, actor.workspaceId);
      if (ids.length !== rows.length || rows.some((r) => !ids.includes(r.id))) throw new WorkspaceError("validation_error", "Envie a ordem de todos os status.");
      for (const [i, sid] of ids.entries()) await tx.update(workStatuses).set({ position: i }).where(eq(workStatuses.id, sid));
    });
    return this.listStatuses(actor);
  }
  /** Remove um status movendo as tarefas para outro (nada se perde). */
  async removeStatus(actor: Actor, id: string, moveTo: string) {
    await this.tx(actor, async (tx) => {
      const rows = await this.statuses(tx, actor.workspaceId);
      const st = rows.find((r) => r.id === id), target = rows.find((r) => r.id === moveTo);
      if (!st || !target || st.id === target.id) throw new WorkspaceError("validation_error", "Escolha outro status para receber as tarefas.");
      if (["todo", "done"].includes(st.category) && !rows.some((r) => r.id !== id && r.category === st.category)) throw new WorkspaceError("validation_error", `É preciso manter ao menos um status “${STATUS_CATEGORY_LABEL[st.category]}”.`);
      const moved = await tx.update(workTasks).set({ statusId: target.id, status: CATEGORY_TO_STATUS[target.category], updatedAt: new Date() }).where(eq(workTasks.statusId, id)).returning({ id: workTasks.id });
      for (const m of moved) await tx.insert(workTaskHistory).values({ workspaceId: actor.workspaceId, taskId: m.id, actorId: actor.userId, kind: "status", detail: `Status “${st.label}” removido; tarefa movida para “${target.label}”.` });
      await tx.update(workStatuses).set({ archivedAt: new Date() }).where(eq(workStatuses.id, id));
    });
    return this.listStatuses(actor);
  }

  /* ---------------- DTOs ---------------- */

  private async dtos(tx: Tx, actor: Actor, rows: Row[]): Promise<WorkTaskDTO[]> {
    if (!rows.length) return [];
    const statuses = await this.statuses(tx, actor.workspaceId);
    const allStatuses = await tx.select().from(workStatuses).where(eq(workStatuses.workspaceId, actor.workspaceId));
    const ids = rows.map((r) => r.id);
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))];
    const coreIds = uniq(rows.map((r) => r.coreTaskId));
    const cores = coreIds.length ? await tx.select().from(agentTasks).where(inArray(agentTasks.id, coreIds)) : [];
    const pIds = uniq(rows.map((r) => r.projectId));
    const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
    const cIds = uniq(rows.map((r) => r.conversationId));
    const cs = cIds.length ? await tx.select({ id: agentConversations.id, title: agentConversations.title }).from(agentConversations).where(inArray(agentConversations.id, cIds)) : [];
    const fIds = [...new Set(rows.flatMap((r) => r.fileIds))];
    const fs = fIds.length ? await tx.select({ id: files.id, name: files.name }).from(files).where(and(inArray(files.id, fIds), isNull(files.deletedAt))) : [];
    const chIds = uniq(rows.map((r) => r.channelId));
    const chs = chIds.length ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(inArray(channels.id, chIds)) : [];
    const uIds = uniq([...rows.map((r) => r.assigneeId), ...rows.map((r) => r.createdBy)]);
    const us = uIds.length ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uIds)) : [];
    const tIds = uniq(rows.map((r) => r.teamId));
    const ts = tIds.length ? await tx.select({ id: agentTeams.id, name: agentTeams.name }).from(agentTeams).where(inArray(agentTeams.id, tIds)) : [];
    const ctIds = uniq(rows.map((r) => r.contentId));
    const cts = ctIds.length ? await tx.select({ id: editorialItems.id, title: editorialItems.title }).from(editorialItems).where(inArray(editorialItems.id, ctIds)) : [];
    const subs = await tx.select({ parentId: workTasks.parentId, status: workTasks.status }).from(workTasks).where(inArray(workTasks.parentId, ids));
    const coms = await tx.select({ taskId: workTaskComments.taskId, n: sql<number>`count(*)` }).from(workTaskComments).where(inArray(workTaskComments.taskId, ids)).groupBy(workTaskComments.taskId);
    const now = await this.today(tx, actor.workspaceId);
    const fallback = (cat: StatusCategory) => statuses.find((s) => s.category === cat) ?? statuses[0]!;
    return rows.map((t) => {
      const core = cores.find((c) => c.id === t.coreTaskId);
      const status = effectiveStatus(t, core);
      // Com agente, a situação acompanha a execução; senão, o status escolhido.
      let st = allStatuses.find((s) => s.id === t.statusId) ?? fallback(t.status as StatusCategory);
      if (core && t.status !== status) st = status === "done" ? fallback("done") : core.status === "awaiting_approval" ? (statuses.find((s) => s.category === "approval") ?? fallback("in_progress")) : fallback("in_progress");
      const sub = subs.filter((s) => s.parentId === t.id);
      const subDone = sub.filter((s) => s.status === "done" || s.status === "cancelled").length;
      const agentRun = Boolean(core) || (t.execution as Execution | null)?.executor === "spyseo";
      const progressSource = agentRun ? "none" : sub.length ? "subtasks" : t.progress > 0 || status === "done" ? "manual" : "none";
      const progress = status === "done" ? 100 : progressSource === "subtasks" ? Math.round((subDone / sub.length) * 100) : progressSource === "manual" ? t.progress : null;
      const rec = t.recurrence as StoredRecurrence | null;
      return {
        id: t.id, project: ps.find((p) => p.id === t.projectId) ?? null, title: t.title, description: t.description, status,
        statusInfo: { id: st?.id ?? null, label: st?.label ?? STATUS_CATEGORY_LABEL[t.status as StatusCategory], color: st?.color ?? "#8f8f8f", category: st?.category ?? (t.status as StatusCategory) },
        priority: t.priority, kind: t.kind as WorkTaskDTO["kind"], startDate: t.startDate, dueDate: t.dueDate, dueTime: t.dueTime,
        overdue: Boolean(t.dueDate && t.dueDate < now && !["done", "cancelled"].includes(status)),
        progress, progressSource,
        agent: t.agentSlug ? { slug: t.agentSlug, name: t.agentSlug === SPYSEO_SLUG ? "SpySEO" : this.d.core.name(t.agentSlug) } : null,
        coreTask: core ? { id: core.id, status: core.status, approvalStage: core.approvalStage, summary: (core.result as { summary?: string } | null)?.summary ?? null } : null,
        conversation: cs.find((c) => c.id === t.conversationId) ?? null,
        files: t.fileIds.map((id) => fs.find((f) => f.id === id)).filter((f): f is { id: string; name: string } => Boolean(f)),
        channel: chs.find((c) => c.id === t.channelId) ?? null,
        assignee: us.find((u) => u.id === t.assigneeId) ?? null,
        team: ts.find((x) => x.id === t.teamId) ?? null,
        content: cts.find((x) => x.id === t.contentId) ?? null,
        parentId: t.parentId, subtasks: { total: sub.length, done: subDone }, comments: Number(coms.find((c) => c.taskId === t.id)?.n ?? 0),
        recurrence: rec ? { freq: rec.freq, interval: rec.interval, weekdays: rec.weekdays, until: rec.until } : null, seriesId: t.seriesId, reminderMinutes: t.reminderMinutes, position: t.position,
        createdBy: us.find((u) => u.id === t.createdBy) ?? { id: t.createdBy, name: "—" },
        createdAt: iso(t.createdAt)!, updatedAt: iso(t.updatedAt)!, completedAt: iso(t.completedAt),
      };
    });
  }

  private async load(tx: Tx, actor: Actor, id: string) {
    const [t] = await tx.select().from(workTasks).where(and(eq(workTasks.id, id), eq(workTasks.workspaceId, actor.workspaceId)));
    if (!t) throw new WorkspaceError("not_found", "Tarefa não encontrada.");
    return t;
  }

  /* ---------------- Consulta ---------------- */

  private async where(tx: Tx, actor: Actor, f: Partial<WorkTaskQuery>) {
    const conds: SQL[] = [eq(workTasks.workspaceId, actor.workspaceId)];
    if (f.projectId) conds.push(eq(workTasks.projectId, f.projectId));
    if (f.parentId) conds.push(eq(workTasks.parentId, f.parentId));
    else if (f.includeSubtasks !== "1") conds.push(isNull(workTasks.parentId));
    if (f.from) conds.push(gte(workTasks.dueDate, f.from));
    if (f.to) conds.push(lte(workTasks.dueDate, f.to));
    if (f.statusIds) conds.push(inArray(workTasks.statusId, f.statusIds.split(",").filter(Boolean)));
    if (f.priority) conds.push(eq(workTasks.priority, f.priority));
    if (f.channelId) conds.push(eq(workTasks.channelId, f.channelId));
    if (f.assigneeId) conds.push(eq(workTasks.assigneeId, f.assigneeId));
    if (f.agentSlug) conds.push(eq(workTasks.agentSlug, f.agentSlug));
    if (f.teamId) conds.push(eq(workTasks.teamId, f.teamId));
    if (f.kind) conds.push(eq(workTasks.kind, f.kind));
    if (f.createdFrom) conds.push(gte(workTasks.createdAt, new Date(`${f.createdFrom}T00:00:00Z`)));
    if (f.createdTo) conds.push(lte(workTasks.createdAt, new Date(`${f.createdTo}T23:59:59Z`)));
    if (f.q) {
      const like = `%${f.q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(workTasks.title, like), ilike(workTasks.description, like))!);
    }
    if (f.due) {
      const t0 = await this.today(tx, actor.workspaceId);
      const open = notInArray(workTasks.status, ["done", "cancelled"]);
      if (f.due === "overdue") conds.push(open, isNotNull(workTasks.dueDate), sql`${workTasks.dueDate} < ${t0}`);
      if (f.due === "today") conds.push(eq(workTasks.dueDate, t0));
      if (f.due === "week") conds.push(gte(workTasks.dueDate, t0), lte(workTasks.dueDate, addDays(t0, 7)));
      if (f.due === "none") conds.push(isNull(workTasks.dueDate));
    }
    if (f.status === "open") conds.push(notInArray(workTasks.status, ["done", "cancelled"]));
    if (f.status === "done") conds.push(eq(workTasks.status, "done"));
    return and(...conds)!;
  }
  private order(sort: WorkTaskQuery["sort"] = "due") {
    const pr = sql`case ${workTasks.priority} when 'high' then 0 when 'medium' then 1 else 2 end`;
    return sort === "priority" ? [pr, sql`${workTasks.dueDate} asc nulls last`] : sort === "created" ? [desc(workTasks.createdAt)] : sort === "updated" ? [desc(workTasks.updatedAt)] : sort === "title" ? [asc(workTasks.title)] : sort === "position" ? [asc(workTasks.position), asc(workTasks.createdAt)] : [sql`${workTasks.dueDate} asc nulls last`, pr, asc(workTasks.createdAt)];
  }

  /** Lista simples (compatível com o Bloco 20). */
  async list(actor: Actor, f: Partial<WorkTaskQuery> = {}) {
    return (await this.page(actor, { limit: 500, offset: 0, ...f })).items;
  }
  /** Lista paginada com filtros (todas as visualizações usam esta mesma consulta). */
  async page(actor: Actor, f: Partial<WorkTaskQuery>) {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      await this.statuses(tx, actor.workspaceId);
      const w = await this.where(tx, actor, f);
      const [{ n }] = (await tx.select({ n: sql<number>`count(*)` }).from(workTasks).where(w)) as [{ n: number }];
      const rows = await tx.select().from(workTasks).where(w).orderBy(...this.order(f.sort)).limit(f.limit ?? 200).offset(f.offset ?? 0);
      let items = await this.dtos(tx, actor, rows);
      if (f.status === "open") items = items.filter((t) => !["done", "cancelled"].includes(t.status));
      return { items, total: Number(n), limit: f.limit ?? 200, offset: f.offset ?? 0 };
    });
  }

  async get(actor: Actor, id: string): Promise<WorkTaskDetailDTO> {
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      const [base] = await this.dtos(tx, actor, [t]);
      const subRows = await tx.select().from(workTasks).where(eq(workTasks.parentId, id)).orderBy(asc(workTasks.position), asc(workTasks.createdAt));
      const coms = await tx.select({ c: workTaskComments, name: users.name }).from(workTaskComments).innerJoin(users, eq(users.id, workTaskComments.authorId)).where(eq(workTaskComments.taskId, id)).orderBy(asc(workTaskComments.createdAt));
      const hist = await tx.select({ h: workTaskHistory, name: users.name }).from(workTaskHistory).leftJoin(users, eq(users.id, workTaskHistory.actorId)).where(eq(workTaskHistory.taskId, id)).orderBy(desc(workTaskHistory.createdAt)).limit(200);
      const core = t.coreTaskId ? (await tx.select().from(agentTasks).where(eq(agentTasks.id, t.coreTaskId)))[0] : undefined;
      let execution: WorkTaskDetailDTO["execution"] = null;
      if (core) {
        const r = core.result as { summary?: string; deliverable?: string } | null;
        const fIds = core.fileIds ?? [];
        const fs = fIds.length ? await tx.select({ id: files.id, name: files.name }).from(files).where(inArray(files.id, fIds)) : [];
        execution = {
          executor: "agent", name: this.d.core.name(core.agentSlug), status: core.status, statusLabel: CORE_LABEL[core.status] ?? core.status,
          progress: null, progressNote: "O Agent Core não mede o andamento de uma execução: mostramos a etapa (fila, execução, aprovação), não uma porcentagem.",
          attempts: core.attempts, startedAt: iso(core.startedAt), finishedAt: iso(core.finishedAt), summary: r?.summary ?? null, deliverable: r?.deliverable ?? null,
          files: fs, error: core.lastError, awaitingApproval: core.status === "awaiting_approval" ? core.approvalStage : null,
          history: ((core.history as { at?: string; event?: string; detail?: string }[]) ?? []).map((h) => ({ at: h.at ?? "", event: h.event ?? "", detail: h.detail ?? "" })), href: "/agentes/core?tab=tasks",
        };
      } else if ((t.execution as Execution | null)?.executor === "spyseo") {
        const x = t.execution as Execution;
        execution = {
          executor: "spyseo", name: "SpySEO", status: x.status, statusLabel: x.status === "running" ? "Em execução" : x.status === "done" ? "Concluída" : "Falhou",
          progress: null, progressNote: "A análise do SpySEO roda de uma vez; o resultado aparece ao terminar.", attempts: x.history.filter((h) => h.event === "Início").length,
          startedAt: x.startedAt, finishedAt: x.finishedAt, summary: x.summary, deliverable: x.title, files: [], error: x.error, awaitingApproval: null, history: x.history, href: x.reportId ? `/spyseo?relatorio=${x.reportId}` : null,
        };
      }
      const rec = t.recurrence as StoredRecurrence | null;
      let series: WorkTaskDetailDTO["series"] = null;
      if (rec && t.seriesId && t.dueDate) {
        const next: string[] = [];
        let d: string | null = t.dueDate;
        while (next.length < 3 && (d = nextDate(rec, rec.anchor, d))) next.push(d);
        series = { id: t.seriesId, next };
      }
      return {
        ...base!,
        subtaskList: await this.dtos(tx, actor, subRows),
        commentList: coms.map(({ c, name }) => ({ id: c.id, author: { id: c.authorId, name }, body: c.body, createdAt: iso(c.createdAt)!, editedAt: iso(c.editedAt), mine: c.authorId === actor.userId })),
        history: hist.map(({ h, name }) => ({ id: h.id, actor: name ?? "Sistema", kind: h.kind, detail: h.detail, createdAt: iso(h.createdAt)! })),
        execution, series,
      };
    });
  }

  /* ---------------- Escrita ---------------- */

  private async log(tx: Tx, actor: Actor | null, ws: string, taskId: string, kind: string, detail: string, data: Record<string, unknown> = {}) {
    await tx.insert(workTaskHistory).values({ workspaceId: ws, taskId, actorId: actor?.userId ?? null, kind, detail, data });
  }

  private async validate(tx: Tx, actor: Actor, projectId: string | null, input: Partial<{ agentSlug: string | null; conversationId: string | null; fileIds: string[]; channelId: string | null; assigneeId: string | null; teamId: string | null; contentId: string | null; statusId: string | null }>) {
    if (input.agentSlug) {
      if (input.agentSlug === SPYSEO_SLUG) {
        if (!this.spy) throw new WorkspaceError("agent_unavailable", "O SpySEO não está disponível neste ambiente.");
      } else {
        const list = projectId ? await this.d.directory.forProject(tx, actor.workspaceId, projectId) : await this.d.directory.activeForWorkspace(tx, actor.workspaceId);
        if (!list.some((a) => a.def.slug === input.agentSlug)) throw new WorkspaceError("agent_unavailable", projectId ? "O agente precisa estar contratado, ativo e autorizado neste projeto." : "O agente precisa estar contratado e ativo.");
      }
    }
    const one = async (table: typeof agentConversations | typeof channels | typeof agentTeams | typeof editorialItems, id: string | null | undefined, msg: string) => {
      if (!id) return;
      const t = table as typeof channels;
      if (!(await tx.select({ id: t.id }).from(t).where(and(eq(t.id, id), eq(t.workspaceId, actor.workspaceId)))).length) throw new WorkspaceError("validation_error", msg);
    };
    await one(agentConversations, input.conversationId, "Conversa inválida.");
    await one(channels, input.channelId, "Canal inválido.");
    await one(agentTeams, input.teamId, "Equipe inválida.");
    await one(editorialItems, input.contentId, "Conteúdo do calendário editorial inválido.");
    if (input.assigneeId && !(await tx.select({ u: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, actor.workspaceId), eq(workspaceMembers.userId, input.assigneeId)))).length) throw new WorkspaceError("validation_error", "O responsável precisa ser membro do workspace.");
    if (input.statusId && !(await this.statuses(tx, actor.workspaceId)).some((s) => s.id === input.statusId)) throw new WorkspaceError("validation_error", "Status inválido.");
    if (input.fileIds?.length) {
      const fs = await tx.select({ id: files.id }).from(files).where(and(inArray(files.id, input.fileIds), eq(files.workspaceId, actor.workspaceId), isNull(files.deletedAt)));
      if (fs.length !== new Set(input.fileIds).size) throw new WorkspaceError("validation_error", "Arquivo inválido.");
    }
  }

  /** Disponibilidade do SpySEO (consulta própria: fora da transação). */
  private async checkSpy(slug: string | null | undefined, actor: Actor) {
    if (slug === SPYSEO_SLUG && (!this.spy || !(await this.spy.available(actor)))) throw new WorkspaceError("agent_unavailable", "O SpySEO precisa de ao menos um canal acompanhado e já coletado para receber tarefas.");
  }
  async create(actor: Actor, input: Partial<Parameters<WorkTaskService["insert"]>[2]> & { title: string }) {
    await this.checkSpy(input.agentSlug, actor);
    const id = await this.tx(actor, (tx) => this.insert(tx, actor, input as Parameters<WorkTaskService["insert"]>[2]));
    return this.get(actor, id);
  }
  /** Inserção (também usada por duplicar e pela recorrência). */
  async insert(tx: Tx, actor: Actor, i: { projectId?: string | null; title: string; description?: string; priority?: "high" | "medium" | "low"; startDate?: string | null; dueDate?: string | null; dueTime?: string | null; agentSlug?: string | null; conversationId?: string | null; fileIds?: string[]; statusId?: string | null; kind?: string; channelId?: string | null; assigneeId?: string | null; teamId?: string | null; parentId?: string | null; contentId?: string | null; recurrence?: Recurrence | null; reminderMinutes?: number | null }, opts: { history?: string } = {}) {
    let projectId = i.projectId ?? null, channelId = i.channelId ?? null;
    if (i.parentId) {
      const parent = await this.load(tx, actor, i.parentId);
      if (parent.parentId) throw new WorkspaceError("validation_error", "Subtarefas têm um nível só.");
      projectId = projectId ?? parent.projectId;
      channelId = channelId ?? parent.channelId;
    }
    if (projectId) await this.loadProject(tx, actor, projectId, { writable: true });
    await this.validate(tx, actor, projectId, { ...i, channelId });
    if (i.recurrence && !i.dueDate) throw new WorkspaceError("validation_error", "Tarefas recorrentes precisam de um prazo (primeira ocorrência).");
    if (i.recurrence && i.parentId) throw new WorkspaceError("validation_error", "Subtarefas não podem ser recorrentes.");
    if (i.startDate && i.dueDate && i.startDate > i.dueDate) throw new WorkspaceError("validation_error", "O início não pode ser depois do prazo.");
    const statuses = await this.statuses(tx, actor.workspaceId);
    const st = statuses.find((s) => s.id === i.statusId) ?? statuses.find((s) => s.category === "todo") ?? statuses[0]!;
    const [{ pos }] = (await tx.select({ pos: sql<number>`coalesce(max(${workTasks.position}), -1) + 1` }).from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), eq(workTasks.statusId, st.id)))) as [{ pos: number }];
    const [t] = await tx
      .insert(workTasks)
      .values({
        workspaceId: actor.workspaceId, projectId, channelId, title: i.title, description: i.description ?? "", priority: i.priority ?? "medium", startDate: i.startDate ?? null, dueDate: i.dueDate ?? null, dueTime: i.dueTime ?? null,
        agentSlug: i.agentSlug ?? null, conversationId: i.conversationId ?? null, fileIds: i.fileIds ?? [], statusId: st.id, status: CATEGORY_TO_STATUS[st.category], kind: i.kind ?? "general",
        assigneeId: i.assigneeId ?? null, teamId: i.teamId ?? null, parentId: i.parentId ?? null, contentId: i.contentId ?? null, reminderMinutes: i.reminderMinutes ?? null,
        recurrence: i.recurrence ? { ...i.recurrence, anchor: i.dueDate! } : null, position: Number(pos), createdBy: actor.userId, ...(st.category === "done" ? { completedAt: new Date(), progress: 100 } : {}),
      })
      .returning();
    if (i.recurrence) await tx.update(workTasks).set({ seriesId: t!.id }).where(eq(workTasks.id, t!.id));
    await this.log(tx, actor, actor.workspaceId, t!.id, "created", opts.history ?? `Tarefa criada${i.dueDate ? ` com prazo ${i.dueDate.split("-").reverse().join("/")}` : ""}${i.recurrence ? ` · ${describeRecurrence(i.recurrence)}` : ""}.`);
    if (i.parentId) await this.log(tx, actor, actor.workspaceId, i.parentId, "subtask", `Subtarefa adicionada: ${i.title}.`);
    if (projectId && !i.parentId) await this.record(tx, actor, projectId, "task_created", `Tarefa criada: ${i.title}${i.dueDate ? ` (prazo ${i.dueDate})` : ""}.`, { workTaskId: t!.id });
    if (i.assigneeId && i.assigneeId !== actor.userId) void this.notify({ workspaceId: actor.workspaceId, userId: i.assigneeId, kind: "task_assigned", title: `Nova tarefa para você: ${i.title}`, href: `/workspace?tarefa=${t!.id}`, projectId, dedupeKey: `assigned:${t!.id}:${i.assigneeId}` });
    return t!.id;
  }

  async update(actor: Actor, id: string, input: Partial<{ title: string; description: string; priority: "high" | "medium" | "low"; startDate: string | null; dueDate: string | null; dueTime: string | null; agentSlug: string | null; conversationId: string | null; fileIds: string[]; status: "todo" | "in_progress" | "done" | "cancelled"; statusId: string | null; progress: number; kind: string; channelId: string | null; assigneeId: string | null; teamId: string | null; contentId: string | null; recurrence: Recurrence | null; reminderMinutes: number | null; position: number; projectId: string | null }>) {
    await this.checkSpy(input.agentSlug, actor);
    const after = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      const projectId = input.projectId !== undefined ? input.projectId : t.projectId;
      if (projectId) await this.loadProject(tx, actor, projectId, { writable: true });
      await this.validate(tx, actor, projectId, input);
      if (input.agentSlug !== undefined && input.agentSlug !== t.agentSlug && t.coreTaskId) {
        const [c] = await tx.select({ status: agentTasks.status }).from(agentTasks).where(eq(agentTasks.id, t.coreTaskId));
        if (c && !["failed", "cancelled", "done"].includes(c.status)) throw new WorkspaceError("conflict", "A tarefa está com um agente. Cancele a execução para trocar o responsável.");
      }
      if (input.recurrence && !(input.dueDate ?? t.dueDate)) throw new WorkspaceError("validation_error", "Tarefas recorrentes precisam de um prazo.");
      const statuses = await this.statuses(tx, actor.workspaceId);
      let st: StatusRow | undefined;
      if (input.statusId) st = statuses.find((s) => s.id === input.statusId);
      else if (input.status) st = statuses.find((s) => s.id === t.statusId && CATEGORY_TO_STATUS[s.category] === input.status) ?? statuses.find((s) => CATEGORY_TO_STATUS[s.category] === input.status && (input.status !== "todo" || s.category === "todo"));
      const prevSt = statuses.find((s) => s.id === t.statusId);
      const { status: _s, statusId: _sid, recurrence, ...rest } = input;
      const set: Partial<typeof workTasks.$inferInsert> = { ...rest, updatedAt: new Date() };
      if (recurrence !== undefined) set.recurrence = recurrence ? { ...recurrence, anchor: (t.recurrence as StoredRecurrence | null)?.anchor ?? input.dueDate ?? t.dueDate! } : null;
      if (recurrence && !t.seriesId) set.seriesId = t.id;
      const changes: string[] = [];
      if (st && st.id !== t.statusId) {
        set.statusId = st.id;
        set.status = CATEGORY_TO_STATUS[st.category];
        if (st.category === "done") Object.assign(set, { completedAt: new Date(), progress: Math.max(t.progress, 100) });
        else if (st.category !== "cancelled") set.completedAt = null;
        changes.push(`status: ${prevSt?.label ?? t.status} → ${st.label}`);
      }
      const label: Record<string, string> = { title: "título", description: "descrição", priority: "prioridade", startDate: "início", dueDate: "prazo", dueTime: "horário", agentSlug: "agente", channelId: "canal", assigneeId: "responsável", teamId: "equipe", kind: "tipo", fileIds: "anexos", reminderMinutes: "lembrete", projectId: "projeto", contentId: "conteúdo", conversationId: "conversa", progress: "progresso" };
      for (const [k, v] of Object.entries(rest)) if (k !== "position" && label[k] && JSON.stringify(v) !== JSON.stringify((t as Record<string, unknown>)[k])) changes.push(k === "description" ? "descrição alterada" : `${label[k]}: ${fmt((t as Record<string, unknown>)[k])} → ${fmt(v)}`);
      if (recurrence !== undefined) changes.push(recurrence ? `recorrência: ${describeRecurrence(recurrence)}` : "recorrência removida");
      if (input.dueDate !== undefined && input.dueDate !== t.dueDate) set.dueDate = input.dueDate;
      const [u] = await tx.update(workTasks).set(set).where(eq(workTasks.id, id)).returning();
      if (changes.length) await this.log(tx, actor, actor.workspaceId, id, st && st.id !== t.statusId ? "status" : "updated", `${changes.join("; ")}.`);
      if (t.projectId && st && st.id !== t.statusId && !t.parentId) await this.record(tx, actor, t.projectId, "task_status", `Tarefa “${t.title}”: ${st.label}.`, { workTaskId: id });
      // Concluir ou cancelar uma ocorrência gera a próxima da série (uma só por data: índice único).
      if (st && (st.category === "done" || st.category === "cancelled") && OPEN(prevSt?.category ?? (t.status as StatusCategory))) await this.spawnNext(tx, actor, u!);
      if (input.assigneeId && input.assigneeId !== t.assigneeId && input.assigneeId !== actor.userId) void this.notify({ workspaceId: actor.workspaceId, userId: input.assigneeId, kind: "task_assigned", title: `Tarefa atribuída a você: ${u!.title}`, href: `/workspace?tarefa=${id}`, projectId: u!.projectId, dedupeKey: `assigned:${id}:${input.assigneeId}` });
      if (st?.category === "done" && t.createdBy !== actor.userId) void this.notify({ workspaceId: actor.workspaceId, userId: t.createdBy, kind: "task_done", title: `Tarefa concluída: ${u!.title}`, href: `/workspace?tarefa=${id}`, projectId: u!.projectId, dedupeKey: `done:${id}:${Date.now()}` });
      return { cancelCore: st?.category === "cancelled" && t.coreTaskId ? t.coreTaskId : null };
    });
    if (after.cancelCore) await this.d.core.tasks.cancel(actor, after.cancelCore).catch(() => {});
    return this.get(actor, id);
  }

  /** Próxima ocorrência de uma série recorrente (idempotente). */
  private async spawnNext(tx: Tx, actor: Actor, t: Row) {
    const rec = t.recurrence as StoredRecurrence | null;
    if (!rec || !t.dueDate || !t.seriesId) return null;
    const next = nextDate(rec, rec.anchor, t.dueDate);
    if (!next) return null;
    const shift = t.startDate ? Math.round((Date.parse(`${next}T00:00:00Z`) - Date.parse(`${t.dueDate}T00:00:00Z`)) / 86_400_000) : 0;
    const statuses = await this.statuses(tx, actor.workspaceId);
    const st = statuses.find((s) => s.category === "todo") ?? statuses[0]!;
    const [n] = await tx
      .insert(workTasks)
      .values({
        workspaceId: t.workspaceId, projectId: t.projectId, channelId: t.channelId, title: t.title, description: t.description, priority: t.priority, startDate: t.startDate ? addDays(t.startDate, shift) : null, dueDate: next, dueTime: t.dueTime,
        agentSlug: t.agentSlug, statusId: st.id, status: "todo", kind: t.kind, assigneeId: t.assigneeId, teamId: t.teamId, contentId: null, reminderMinutes: t.reminderMinutes, recurrence: t.recurrence, seriesId: t.seriesId, createdBy: t.createdBy, fileIds: t.fileIds,
      })
      .onConflictDoNothing()
      .returning();
    if (!n) return null;
    // Subtarefas da ocorrência anterior viram um checklist novo (sem herdar a conclusão).
    const subs = await tx.select().from(workTasks).where(eq(workTasks.parentId, t.id)).orderBy(asc(workTasks.position));
    for (const [k, s] of subs.entries()) await tx.insert(workTasks).values({ workspaceId: t.workspaceId, projectId: t.projectId, channelId: t.channelId, title: s.title, description: s.description, priority: s.priority, statusId: st.id, status: "todo", kind: s.kind, parentId: n.id, position: k, createdBy: t.createdBy });
    await this.log(tx, actor, t.workspaceId, n.id, "created", `Ocorrência criada pela recorrência (${describeRecurrence(rec)}), após a de ${t.dueDate.split("-").reverse().join("/")}.`);
    await this.log(tx, actor, t.workspaceId, t.id, "recurrence", `Próxima ocorrência criada para ${next.split("-").reverse().join("/")}.`);
    return n.id;
  }

  async duplicate(actor: Actor, id: string) {
    const nid = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      const nid = await this.insert(tx, actor, { projectId: t.projectId, title: `${t.title} (cópia)`.slice(0, 200), description: t.description, priority: t.priority, startDate: t.startDate, dueDate: t.dueDate, dueTime: t.dueTime, agentSlug: t.agentSlug === SPYSEO_SLUG && !this.spy ? null : t.agentSlug, conversationId: t.conversationId, fileIds: t.fileIds, statusId: null, kind: t.kind, channelId: t.channelId, assigneeId: t.assigneeId, teamId: t.teamId, parentId: t.parentId, contentId: t.contentId, reminderMinutes: t.reminderMinutes }, { history: `Tarefa duplicada de “${t.title}”.` });
      const subs = await tx.select().from(workTasks).where(eq(workTasks.parentId, id)).orderBy(asc(workTasks.position));
      for (const s of subs) await this.insert(tx, actor, { title: s.title, description: s.description, priority: s.priority, parentId: nid, kind: s.kind, assigneeId: s.assigneeId, dueDate: s.dueDate }, { history: "Subtarefa copiada na duplicação." });
      return nid;
    });
    return this.get(actor, nid);
  }

  async remove(actor: Actor, id: string) {
    const cores = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (t.projectId) await this.loadProject(tx, actor, t.projectId, { writable: true });
      const subs = await tx.select({ core: workTasks.coreTaskId }).from(workTasks).where(eq(workTasks.parentId, id));
      await tx.delete(workTasks).where(eq(workTasks.id, id));
      if (t.parentId) await this.log(tx, actor, actor.workspaceId, t.parentId, "subtask", `Subtarefa excluída: ${t.title}.`);
      if (t.projectId && !t.parentId) await this.record(tx, actor, t.projectId, "task_removed", `Tarefa excluída: ${t.title}.`);
      return [t.coreTaskId, ...subs.map((s) => s.core)].filter((x): x is string => Boolean(x));
    });
    for (const c of cores) await this.d.core.tasks.cancel(actor, c).catch(() => {});
  }

  /* ---------------- Comentários ---------------- */

  async addComment(actor: Actor, id: string, body: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      await tx.insert(workTaskComments).values({ workspaceId: actor.workspaceId, taskId: id, authorId: actor.userId, body });
      await this.log(tx, actor, actor.workspaceId, id, "comment", "Comentário adicionado.");
      await tx.update(workTasks).set({ updatedAt: new Date() }).where(eq(workTasks.id, id));
      for (const uid of new Set([t.createdBy, t.assigneeId].filter((u): u is string => Boolean(u) && u !== actor.userId)))
        void this.notify({ workspaceId: actor.workspaceId, userId: uid, kind: "task_comment", title: `Novo comentário em “${t.title}”`, body: body.slice(0, 200), href: `/workspace?tarefa=${id}`, projectId: t.projectId, dedupeKey: `comment:${id}:${Date.now()}` });
    });
    return this.get(actor, id);
  }
  async editComment(actor: Actor, commentId: string, body: string | null) {
    const taskId = await this.tx(actor, async (tx) => {
      const [c] = await tx.select().from(workTaskComments).where(and(eq(workTaskComments.id, commentId), eq(workTaskComments.workspaceId, actor.workspaceId)));
      if (!c) throw new WorkspaceError("not_found", "Comentário não encontrado.");
      if (c.authorId !== actor.userId) throw new WorkspaceError("forbidden", "Só quem escreveu pode alterar o comentário.");
      if (body === null) await tx.delete(workTaskComments).where(eq(workTaskComments.id, commentId));
      else await tx.update(workTaskComments).set({ body, editedAt: new Date() }).where(eq(workTaskComments.id, commentId));
      await this.log(tx, actor, actor.workspaceId, c.taskId, "comment", body === null ? "Comentário excluído." : "Comentário editado.");
      return c.taskId;
    });
    return this.get(actor, taskId);
  }

  /* ---------------- Execução ---------------- */

  /** Delega ao responsável: agente (tarefa do Agent Core vinculada) ou SpySEO (relatório estratégico real). */
  async delegate(actor: Actor, id: string) {
    const t = await this.tx(actor, async (tx) => {
      const t = await this.load(tx, actor, id);
      if (!t.agentSlug) throw new WorkspaceError("validation_error", "Defina o agente responsável antes de delegar.");
      if (["done", "cancelled"].includes(t.status)) throw new WorkspaceError("conflict", "A tarefa já terminou.");
      if (t.coreTaskId) {
        const [c] = await tx.select({ status: agentTasks.status }).from(agentTasks).where(eq(agentTasks.id, t.coreTaskId));
        if (c && !["failed", "cancelled"].includes(c.status)) throw new WorkspaceError("conflict", "A tarefa já está com o agente.");
      }
      if ((t.execution as Execution | null)?.status === "running") throw new WorkspaceError("conflict", "A análise já está em execução.");
      if (t.projectId) await this.loadProject(tx, actor, t.projectId, { writable: true });
      return t;
    });
    if (t.agentSlug === SPYSEO_SLUG) return this.runSpy(actor, t);
    await this.d.core.warm(actor);
    const core = await this.d.core.tasks
      .create(actor, { agentSlug: t.agentSlug!, title: t.title, objective: t.description || t.title, instructions: "", expectedOutput: "", priority: t.priority, dueDate: t.dueDate, dependsOn: [], fileIds: t.fileIds, projectId: t.projectId, fallbackAgents: [] })
      .catch((e) => {
        throw toWorkspaceError(e);
      });
    await this.tx(actor, async (tx) => {
      const sts = await this.statuses(tx, actor.workspaceId);
      const st = sts.find((s) => s.category === "in_progress")!;
      await tx.update(workTasks).set({ coreTaskId: core.id, status: "in_progress", statusId: st.id, updatedAt: new Date() }).where(eq(workTasks.id, id));
      await this.log(tx, actor, actor.workspaceId, id, "delegated", `Delegada a ${this.d.core.name(t.agentSlug!)} (tarefa do Agent Core).`);
      if (t.projectId) await this.record(tx, actor, t.projectId, "task_delegated", `Tarefa “${t.title}” delegada a ${this.d.core.name(t.agentSlug!)}.`, { workTaskId: id, coreTaskId: core.id });
    });
    return this.get(actor, id);
  }
  private runs = new Set<Promise<void>>();
  async idle() {
    while (this.runs.size) await Promise.all([...this.runs]);
  }
  private async runSpy(actor: Actor, t: Row) {
    if (!this.spy) throw new WorkspaceError("agent_unavailable", "SpySEO indisponível.");
    const start = new Date().toISOString();
    const exec: Execution = { executor: "spyseo", status: "running", startedAt: start, finishedAt: null, reportId: null, title: null, summary: null, error: null, history: [...((t.execution as Execution | null)?.history ?? []), { at: start, event: "Início", detail: "Relatório estratégico do SpySEO solicitado." }] };
    await this.tx(actor, async (tx) => {
      const st = (await this.statuses(tx, actor.workspaceId)).find((s) => s.category === "in_progress")!;
      await tx.update(workTasks).set({ execution: exec, status: "in_progress", statusId: st.id, updatedAt: new Date() }).where(eq(workTasks.id, t.id));
      await this.log(tx, actor, actor.workspaceId, t.id, "delegated", "Delegada ao SpySEO (relatório estratégico com os canais acompanhados).");
    });
    const p = (async () => {
      let next: Execution;
      try {
        const r = await this.spy!.run(actor, { title: t.title, description: t.description, projectId: t.projectId });
        const end = new Date().toISOString();
        next = { ...exec, status: "done", finishedAt: end, reportId: r.reportId, title: r.title, summary: r.summary, history: [...exec.history, { at: end, event: "Resultado", detail: `Relatório gerado: ${r.title}` }] };
      } catch (e) {
        const end = new Date().toISOString();
        next = { ...exec, status: "failed", finishedAt: end, error: (e as Error).message, history: [...exec.history, { at: end, event: "Falha", detail: (e as Error).message }] };
      }
      await this.tx(actor, async (tx) => {
        const sts = await this.statuses(tx, actor.workspaceId);
        const st = next.status === "done" ? sts.find((s) => s.category === "review") ?? sts.find((s) => s.category === "done")! : sts.find((s) => s.category === "todo")!;
        await tx.update(workTasks).set({ execution: next, statusId: st.id, status: CATEGORY_TO_STATUS[st.category], updatedAt: new Date() }).where(eq(workTasks.id, t.id));
        await this.log(tx, null, actor.workspaceId, t.id, next.status === "done" ? "result" : "failed", next.status === "done" ? `SpySEO entregou: ${next.title}. Revise e conclua.` : `SpySEO falhou: ${next.error}`);
      });
      await this.notify({ workspaceId: actor.workspaceId, userId: actor.userId, kind: next.status === "done" ? "agent_task_done" : "agent_task_failed", title: next.status === "done" ? `SpySEO entregou “${t.title}”` : `Falha na tarefa “${t.title}” (SpySEO)`, body: (next.summary ?? next.error ?? "").slice(0, 300), href: `/workspace?tarefa=${t.id}`, projectId: t.projectId, dedupeKey: `spy:${t.id}:${next.finishedAt}` });
    })().catch((e) => this.d.log?.error({ err: e }, "execução do SpySEO pelo Workspace"));
    this.runs.add(p);
    void p.finally(() => this.runs.delete(p));
    return this.get(actor, t.id);
  }

  /* ---------------- Agenda (itens de tarefas) ---------------- */

  /** Prazos de tarefas, previsões de recorrência, tarefas de agentes, plano do Sigma e prazos de projetos. */
  async calendar(actor: Actor, q: { from: string; to: string; projectId?: string; channelId?: string }): Promise<CalendarItemDTO[]> {
    if (q.from > q.to) throw new WorkspaceError("validation_error", "Período inválido.");
    await this.d.core.warm(actor);
    return this.tx(actor, async (tx) => {
      const inRange = <C extends typeof workTasks.dueDate | typeof agentTasks.dueDate | typeof projectTasks.dueDate | typeof projects.dueDate>(c: C) => and(isNotNull(c), gte(c, q.from), lte(c, q.to));
      const ps = await tx.select({ id: projects.id, name: projects.name, dueDate: projects.dueDate, archivedAt: projects.archivedAt, channelId: projects.channelId }).from(projects).where(eq(projects.workspaceId, actor.workspaceId));
      const proj = (id: string | null) => { const p = id ? ps.find((x) => x.id === id) : null; return p ? { id: p.id, name: p.name } : null; };
      const out: CalendarItemDTO[] = [];
      const base = { endDate: null, endTime: null, channel: null, sourceId: null, occurrenceDate: null, projected: false, movable: false, color: null };
      const wt = await tx.select().from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), inRange(workTasks.dueDate), q.projectId ? eq(workTasks.projectId, q.projectId) : undefined, q.channelId ? eq(workTasks.channelId, q.channelId) : undefined));
      for (const t of await this.dtos(tx, actor, wt))
        out.push({ ...base, id: `task:${t.id}`, date: t.dueDate!, time: t.dueTime, kind: "task", title: t.parentId ? `↳ ${t.title}` : t.title, status: t.statusInfo.label, done: t.status === "done" || t.status === "cancelled", project: t.project, channel: t.channel, href: `/workspace?tarefa=${t.id}`, sourceId: t.id, movable: true, color: t.statusInfo.color });
      // Previsões: próximas ocorrências das séries com ocorrência aberta (ainda não criadas).
      const open = await tx.select().from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), isNotNull(workTasks.seriesId), isNotNull(workTasks.recurrence), notInArray(workTasks.status, ["done", "cancelled"]), q.projectId ? eq(workTasks.projectId, q.projectId) : undefined, q.channelId ? eq(workTasks.channelId, q.channelId) : undefined));
      const latest = new Map<string, Row>();
      for (const t of open) if (!latest.has(t.seriesId!) || latest.get(t.seriesId!)!.dueDate! < t.dueDate!) latest.set(t.seriesId!, t);
      for (const t of latest.values()) {
        const rec = t.recurrence as StoredRecurrence;
        for (const d of occurrences(rec, rec.anchor, addDays(t.dueDate!, 1), q.to, 60).filter((d) => d >= q.from && d > t.dueDate!))
          out.push({ ...base, id: `rec:${t.seriesId}:${d}`, date: d, time: t.dueTime, kind: "recurring_task", title: `${t.title} (prevista)`, status: "Recorrência prevista", done: false, project: proj(t.projectId), href: `/workspace?tarefa=${t.id}`, sourceId: t.id, occurrenceDate: d, projected: true });
      }
      const linked = new Set(wt.map((t) => t.coreTaskId).filter(Boolean));
      if (!q.channelId) {
        const at = await tx.select().from(agentTasks).where(and(eq(agentTasks.workspaceId, actor.workspaceId), inRange(agentTasks.dueDate), q.projectId ? eq(agentTasks.projectId, q.projectId) : undefined));
        for (const t of at.filter((x) => !linked.has(x.id)))
          out.push({ ...base, id: `agent:${t.id}`, date: t.dueDate!, time: null, kind: "agent_task", title: `${t.title} · ${this.d.core.name(t.agentSlug)}`, status: CORE_LABEL[t.status] ?? t.status, done: ["done", "cancelled"].includes(t.status), project: proj(t.projectId), href: "/agentes/core?tab=tasks" });
        const st = await tx.select().from(projectTasks).where(and(eq(projectTasks.workspaceId, actor.workspaceId), inRange(projectTasks.dueDate), q.projectId ? eq(projectTasks.projectId, q.projectId) : undefined));
        for (const t of st) out.push({ ...base, id: `sigma:${t.id}`, date: t.dueDate!, time: null, kind: "sigma_task", title: `${t.title} · plano do Sigma`, status: t.status, done: ["done", "skipped", "cancelled"].includes(t.status), project: proj(t.projectId), href: `/sigma/${t.projectId}` });
      }
      for (const p of ps.filter((x) => x.dueDate && x.dueDate >= q.from && x.dueDate <= q.to && !x.archivedAt && (!q.projectId || x.id === q.projectId) && (!q.channelId || x.channelId === q.channelId)))
        out.push({ ...base, id: `project:${p.id}`, date: p.dueDate!, time: null, kind: "project_due", title: `Prazo final: ${p.name}`, status: "due", done: false, project: { id: p.id, name: p.name }, href: `/projetos/${p.id}` });
      return out;
    });
  }

  /** Tarefas abertas com prazo até amanhã (avisos de prazo), no fuso do workspace. */
  async dueSoon(tx: Tx, actor: Actor) {
    const t0 = await this.today(tx, actor.workspaceId);
    return tx.select().from(workTasks).where(and(eq(workTasks.workspaceId, actor.workspaceId), or(eq(workTasks.createdBy, actor.userId), eq(workTasks.assigneeId, actor.userId))!, notInArray(workTasks.status, ["done", "cancelled"]), isNotNull(workTasks.dueDate), lte(workTasks.dueDate, addDays(t0, 1))));
  }
  /** Lembretes vencidos de tarefas (X minutos antes do prazo, no fuso do workspace). */
  async dueReminders(tx: Tx, workspaceId: string, now = new Date()) {
    const { timezone } = await this.settings(tx, workspaceId);
    const rows = await tx.select().from(workTasks).where(and(eq(workTasks.workspaceId, workspaceId), isNotNull(workTasks.reminderMinutes), isNotNull(workTasks.dueDate), notInArray(workTasks.status, ["done", "cancelled"]), gte(workTasks.dueDate, addDays(todayIn(timezone, now), -2))));
    return rows
      .map((t) => ({ t, at: new Date(zoned(t.dueDate!, t.dueTime ?? "09:00", timezone).getTime() - t.reminderMinutes! * 60_000) }))
      .filter((x) => x.at <= now && now.getTime() - x.at.getTime() < 2 * 86_400_000);
  }

  /**
   * Visão geral para o painel (contagens por categoria e próximos prazos). Agregada no banco
   * (Bloco 32): antes carregava TODAS as tarefas do workspace para contar em memória.
   */
  async overview(actor: Actor) {
    return this.tx(actor, async (tx) => {
      await this.statuses(tx, actor.workspaceId);
      const t0 = await this.today(tx, actor.workspaceId);
      const cat = sql<string>`coalesce(${workStatuses.category}, ${workTasks.status})`;
      const open = sql`${cat} not in ('done', 'cancelled')`;
      const root = and(eq(workTasks.workspaceId, actor.workspaceId), isNull(workTasks.parentId));
      const agg = await tx
        .select({ cat, projectId: workTasks.projectId, n: sql<number>`count(*)::int`, overdue: sql<number>`(count(*) filter (where ${workTasks.dueDate} < ${t0}))::int` })
        .from(workTasks)
        .leftJoin(workStatuses, eq(workStatuses.id, workTasks.statusId))
        .where(root)
        .groupBy(cat, workTasks.projectId);
      const sum = (pred: (c: string) => boolean, field: "n" | "overdue" = "n") => agg.filter((r) => pred(r.cat)).reduce((a, r) => a + Number(r[field]), 0);
      const isOpen = (c: string) => OPEN(c as StatusCategory);
      const pick = (where: SQL, order: SQL[]) =>
        tx.select({ t: workTasks }).from(workTasks).leftJoin(workStatuses, eq(workStatuses.id, workTasks.statusId)).where(and(root, open, where)).orderBy(...order).limit(10).then((r) => r.map((x) => x.t));
      const upcomingRows = await pick(and(gte(workTasks.dueDate, t0), lte(workTasks.dueDate, addDays(t0, 7)))!, [sql`${workTasks.dueDate} asc`, sql`${workTasks.dueTime} asc nulls first`]);
      const overdueRows = await pick(sql`${workTasks.dueDate} < ${t0}`, [asc(workTasks.dueDate)]);
      const byProject = new Map<string, { total: number; done: number }>();
      for (const r of agg) {
        if (!r.projectId) continue;
        const m = byProject.get(r.projectId) ?? { total: 0, done: 0 };
        if (r.cat !== "cancelled") m.total += Number(r.n);
        if (r.cat === "done") m.done += Number(r.n);
        byProject.set(r.projectId, m);
      }
      return {
        today: t0,
        counts: {
          pending: sum((c) => ["todo", "planning"].includes(c)),
          inProgress: sum((c) => ["in_progress", "review", "approval"].includes(c)),
          done: sum((c) => c === "done"),
          overdue: sum(isOpen, "overdue"),
          awaitingApproval: sum((c) => c === "approval"),
        },
        upcoming: await this.dtos(tx, actor, upcomingRows),
        overdue: await this.dtos(tx, actor, overdueRows),
        byProject: [...byProject.entries()].map(([projectId, v]) => ({ projectId, ...v })),
      };
    });
  }
}

const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? `${v.length} item(ns)` : typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join("/") : String(v).slice(0, 60));

