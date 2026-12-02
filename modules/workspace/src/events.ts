import { and, eq, gte, inArray, lte, or, isNotNull, ne, sql } from "drizzle-orm";
import { EDITORIAL_STAGE_LABEL, PUBLISH_STATE_LABEL, type CalendarItemDTO, type EditorialItemDTO, type Recurrence, type WorkEventDTO } from "@seo-master/contracts";
import { channels, editorialItems, projects, workEvents, workTasks, ytaConnections, ytaVideos, type Tx } from "@seo-master/db";
import { WorkspaceBase, iso, type Actor, type WorkspaceDeps } from "./deps";
import { WorkspaceError } from "./errors";
import { addDays, occurrences, partsIn, todayIn } from "./schedule";
import type { WorkTaskService } from "./tasks";

type EventRow = typeof workEvents.$inferSelect;
type ItemRow = typeof editorialItems.$inferSelect;
type Exceptions = Record<string, { startAt: string; endAt: string } | "deleted">;
const DAY = 86_400_000;

/** Agenda (eventos com recorrência) e calendário editorial do YouTube. */
export class AgendaService extends WorkspaceBase {
  constructor(d: WorkspaceDeps, private readonly tasks: WorkTaskService) {
    super(d);
  }

  private async refs(tx: Tx, actor: Actor, p: { projectId?: string | null; channelId?: string | null; contentId?: string | null }) {
    if (p.projectId) await this.loadProject(tx, actor, p.projectId);
    if (p.channelId && !(await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.id, p.channelId), eq(channels.workspaceId, actor.workspaceId)))).length) throw new WorkspaceError("validation_error", "Canal inválido.");
    if (p.contentId && !(await tx.select({ id: editorialItems.id }).from(editorialItems).where(and(eq(editorialItems.id, p.contentId), eq(editorialItems.workspaceId, actor.workspaceId)))).length) throw new WorkspaceError("validation_error", "Conteúdo inválido.");
  }

  /* ---------------- Eventos ---------------- */

  private async eventDTO(tx: Tx, e: EventRow): Promise<WorkEventDTO> {
    const [p] = e.projectId ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, e.projectId)) : [];
    const [c] = e.channelId ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, e.channelId)) : [];
    const [ct] = e.contentId ? await tx.select({ id: editorialItems.id, title: editorialItems.title }).from(editorialItems).where(eq(editorialItems.id, e.contentId)) : [];
    return { id: e.id, title: e.title, description: e.description, kind: e.kind, startAt: iso(e.startAt)!, endAt: iso(e.endAt)!, allDay: e.allDay, project: p ?? null, channel: c ?? null, content: ct ?? null, recurrence: e.recurrence as Recurrence | null, reminderMinutes: e.reminderMinutes, createdAt: iso(e.createdAt)! };
  }
  private async loadEvent(tx: Tx, actor: Actor, id: string) {
    const [e] = await tx.select().from(workEvents).where(and(eq(workEvents.id, id), eq(workEvents.workspaceId, actor.workspaceId)));
    if (!e) throw new WorkspaceError("not_found", "Evento não encontrado.");
    return e;
  }
  async getEvent(actor: Actor, id: string) {
    return this.tx(actor, async (tx) => this.eventDTO(tx, await this.loadEvent(tx, actor, id)));
  }
  async createEvent(actor: Actor, i: { title: string; description: string; kind: EventRow["kind"]; startAt: string; endAt: string; allDay: boolean; projectId: string | null; channelId: string | null; contentId: string | null; recurrence: Recurrence | null; reminderMinutes: number | null }) {
    if (new Date(i.endAt) < new Date(i.startAt)) throw new WorkspaceError("validation_error", "O fim do evento deve ser depois do início.");
    return this.tx(actor, async (tx) => {
      await this.refs(tx, actor, i);
      const [e] = await tx.insert(workEvents).values({ workspaceId: actor.workspaceId, ...i, startAt: new Date(i.startAt), endAt: new Date(i.endAt), createdBy: actor.userId }).returning();
      if (i.projectId) await this.record(tx, actor, i.projectId, "event_created", `Evento na agenda: ${i.title}.`);
      return this.eventDTO(tx, e!);
    });
  }
  /** Editar/mover: na série inteira ou só numa ocorrência (exceção pela data original). */
  async updateEvent(actor: Actor, id: string, p: { scope: "series" | "occurrence"; occurrenceDate?: string; title?: string; description?: string; kind?: EventRow["kind"]; startAt?: string; endAt?: string; allDay?: boolean; projectId?: string | null; channelId?: string | null; recurrence?: Recurrence | null; reminderMinutes?: number | null }) {
    return this.tx(actor, async (tx) => {
      const e = await this.loadEvent(tx, actor, id);
      await this.refs(tx, actor, p);
      if (p.scope === "occurrence") {
        if (!e.recurrence || !p.occurrenceDate) throw new WorkspaceError("validation_error", "Informe a ocorrência a alterar.");
        const dur = new Date(e.endAt).getTime() - new Date(e.startAt).getTime();
        const start = p.startAt ?? this.occurrenceStart(e, p.occurrenceDate).toISOString();
        const end = p.endAt ?? new Date(new Date(start).getTime() + dur).toISOString();
        if (end < start) throw new WorkspaceError("validation_error", "O fim do evento deve ser depois do início.");
        const ex = { ...(e.exceptions as Exceptions), [p.occurrenceDate]: { startAt: start, endAt: end } };
        const [u] = await tx.update(workEvents).set({ exceptions: ex, updatedAt: new Date() }).where(eq(workEvents.id, id)).returning();
        return this.eventDTO(tx, u!);
      }
      const { scope: _s, occurrenceDate: _o, ...rest } = p;
      const set: Partial<typeof workEvents.$inferInsert> = { ...rest, startAt: p.startAt ? new Date(p.startAt) : undefined, endAt: p.endAt ? new Date(p.endAt) : undefined, updatedAt: new Date() };
      // Mover a série muda as datas: exceções antigas deixam de corresponder.
      if (p.startAt && e.recurrence) set.exceptions = {};
      const start = set.startAt ?? e.startAt, end = set.endAt ?? e.endAt;
      if (new Date(end) < new Date(start)) throw new WorkspaceError("validation_error", "O fim do evento deve ser depois do início.");
      const [u] = await tx.update(workEvents).set(set).where(eq(workEvents.id, id)).returning();
      return this.eventDTO(tx, u!);
    });
  }
  async removeEvent(actor: Actor, id: string, occurrenceDate?: string) {
    await this.tx(actor, async (tx) => {
      const e = await this.loadEvent(tx, actor, id);
      if (occurrenceDate && e.recurrence) await tx.update(workEvents).set({ exceptions: { ...(e.exceptions as Exceptions), [occurrenceDate]: "deleted" } }).where(eq(workEvents.id, id));
      else await tx.delete(workEvents).where(eq(workEvents.id, id));
    });
  }
  private occurrenceStart(e: EventRow, day: string) {
    const first = new Date(e.startAt);
    const firstDay = first.toISOString().slice(0, 10);
    return new Date(first.getTime() + (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)));
  }
  /** Ocorrências do evento no intervalo (com exceções aplicadas). */
  expand(e: EventRow, from: string, to: string) {
    const startDay = new Date(e.startAt).toISOString().slice(0, 10);
    const dur = new Date(e.endAt).getTime() - new Date(e.startAt).getTime();
    const ex = e.exceptions as Exceptions;
    const days = e.recurrence ? occurrences(e.recurrence as Recurrence, startDay, addDays(from, -1), addDays(to, 1)) : [startDay];
    const out: { date: string; start: Date; end: Date }[] = [];
    for (const d of days) {
      const x = ex[d];
      if (x === "deleted") continue;
      const start = x ? new Date(x.startAt) : this.occurrenceStart(e, d);
      out.push({ date: d, start, end: x ? new Date(x.endAt) : new Date(start.getTime() + dur) });
    }
    return out;
  }
  async eventItems(tx: Tx, actor: Actor, q: { from: string; to: string; projectId?: string; channelId?: string }, tz: string): Promise<CalendarItemDTO[]> {
    const rows = await tx.select().from(workEvents).where(and(eq(workEvents.workspaceId, actor.workspaceId), lte(workEvents.startAt, new Date(`${addDays(q.to, 1)}T23:59:59Z`)), q.projectId ? eq(workEvents.projectId, q.projectId) : undefined, q.channelId ? eq(workEvents.channelId, q.channelId) : undefined));
    const ps = await tx.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.workspaceId, actor.workspaceId));
    const cs = await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.workspaceId, actor.workspaceId));
    const out: CalendarItemDTO[] = [];
    for (const e of rows) {
      if (!e.recurrence && new Date(e.endAt).getTime() < Date.parse(`${q.from}T00:00:00Z`) - DAY) continue;
      for (const o of this.expand(e, q.from, q.to)) {
        const s = partsIn(o.start, tz), en = partsIn(o.end, tz);
        if (s.day > q.to || en.day < q.from) continue;
        out.push({ id: `event:${e.id}:${o.date}`, date: s.day, time: e.allDay ? null : s.time, endDate: en.day, endTime: e.allDay ? null : en.time, kind: "event", title: e.title, status: e.kind, done: false, project: ps.find((p) => p.id === e.projectId) ?? null, channel: cs.find((c) => c.id === e.channelId) ?? null, href: `/workspace?view=agenda&evento=${e.id}`, sourceId: e.id, occurrenceDate: e.recurrence ? o.date : null, projected: false, movable: true, color: null });
      }
    }
    return out;
  }
  /** Lembretes de eventos vencidos (X minutos antes do início). */
  async dueEventReminders(tx: Tx, workspaceId: string, now = new Date()) {
    const rows = await tx.select().from(workEvents).where(and(eq(workEvents.workspaceId, workspaceId), isNotNull(workEvents.reminderMinutes)));
    const from = new Date(now.getTime() - 2 * DAY).toISOString().slice(0, 10), to = new Date(now.getTime() + 15 * DAY).toISOString().slice(0, 10);
    const out: { e: EventRow; date: string; at: Date; start: Date }[] = [];
    for (const e of rows) for (const o of this.expand(e, from, to)) {
      const at = new Date(o.start.getTime() - e.reminderMinutes! * 60_000);
      if (at <= now && o.start.getTime() > now.getTime() - 3_600_000) out.push({ e, date: o.date, at, start: o.start });
    }
    return out;
  }

  /** Agenda completa: tarefas + eventos + calendário editorial. */
  async calendar(actor: Actor, q: { from: string; to: string; projectId?: string; channelId?: string; kinds?: string }) {
    if (q.from > q.to) throw new WorkspaceError("validation_error", "Período inválido.");
    if ((Date.parse(q.to) - Date.parse(q.from)) / DAY > 400) throw new WorkspaceError("validation_error", "Consulte no máximo cerca de um ano por vez.");
    const tasks = await this.tasks.calendar(actor, q);
    const rest = await this.tx(actor, async (tx) => {
      const { timezone } = await this.tasks.settings(tx, actor.workspaceId);
      return [...(await this.eventItems(tx, actor, q, timezone)), ...(await this.editorialItemsInRange(tx, actor, q))];
    });
    const kinds = q.kinds?.split(",").filter(Boolean);
    return [...tasks, ...rest].filter((i) => !kinds || kinds.includes(i.kind)).sort((a, b) => (a.date + (a.time ?? "99")).localeCompare(b.date + (b.time ?? "99")));
  }

  /* ---------------- Calendário editorial ---------------- */

  private async itemDTOs(tx: Tx, rows: ItemRow[]): Promise<EditorialItemDTO[]> {
    if (!rows.length) return [];
    const cs = await tx.select({ id: channels.id, name: channels.name }).from(channels).where(inArray(channels.id, [...new Set(rows.map((r) => r.channelId))]));
    const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
    const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
    const ts = await tx.select({ c: workTasks.contentId, status: workTasks.status }).from(workTasks).where(inArray(workTasks.contentId, rows.map((r) => r.id)));
    return rows.map((r) => ({
      id: r.id, channel: cs.find((c) => c.id === r.channelId)!, project: ps.find((p) => p.id === r.projectId) ?? null, title: r.title, notes: r.notes, format: r.format, stage: r.stage, plannedDate: r.plannedDate, plannedTime: r.plannedTime,
      youtubeVideoId: r.youtubeVideoId, publishState: r.publishState, publishCheckedAt: iso(r.publishCheckedAt), publishedAt: iso(r.publishedAt), scheduledFor: iso(r.scheduledFor),
      tasks: { total: ts.filter((t) => t.c === r.id).length, done: ts.filter((t) => t.c === r.id && t.status === "done").length }, position: r.position, createdAt: iso(r.createdAt)!, updatedAt: iso(r.updatedAt)!,
    }));
  }
  private async loadItem(tx: Tx, actor: Actor, id: string) {
    const [r] = await tx.select().from(editorialItems).where(and(eq(editorialItems.id, id), eq(editorialItems.workspaceId, actor.workspaceId)));
    if (!r) throw new WorkspaceError("not_found", "Conteúdo não encontrado.");
    return r;
  }
  async listEditorial(actor: Actor, q: { channelId?: string; from?: string; to?: string; stage?: string; q?: string }) {
    await this.verifyStale(actor);
    return this.tx(actor, async (tx) => {
      const conds = [eq(editorialItems.workspaceId, actor.workspaceId)];
      if (q.channelId) conds.push(eq(editorialItems.channelId, q.channelId));
      if (q.stage) conds.push(eq(editorialItems.stage, q.stage as ItemRow["stage"]));
      if (q.from) conds.push(or(gte(editorialItems.plannedDate, q.from), sql`${editorialItems.plannedDate} is null`)!);
      if (q.to) conds.push(or(lte(editorialItems.plannedDate, q.to), sql`${editorialItems.plannedDate} is null`)!);
      if (q.q) conds.push(sql`${editorialItems.title} ilike ${`%${q.q.replace(/[%_]/g, (m) => `\\${m}`)}%`}`);
      return this.itemDTOs(tx, await tx.select().from(editorialItems).where(and(...conds)).orderBy(sql`${editorialItems.plannedDate} asc nulls last`, editorialItems.position).limit(500));
    });
  }
  async getEditorial(actor: Actor, id: string) {
    return this.tx(actor, async (tx) => (await this.itemDTOs(tx, [await this.loadItem(tx, actor, id)]))[0]!);
  }
  async createEditorial(actor: Actor, i: { channelId: string; projectId: string | null; title: string; notes: string; format: ItemRow["format"]; stage: ItemRow["stage"]; plannedDate: string | null; plannedTime: string | null; youtubeVideoId: string | null }) {
    const id = await this.tx(actor, async (tx) => {
      await this.refs(tx, actor, i);
      const [r] = await tx.insert(editorialItems).values({ workspaceId: actor.workspaceId, ...i, createdBy: actor.userId }).returning();
      if (i.projectId) await this.record(tx, actor, i.projectId, "editorial_created", `Conteúdo no calendário editorial: ${i.title}.`);
      return r!.id;
    });
    if (i.youtubeVideoId) await this.verifyPublication(actor, id);
    return this.getEditorial(actor, id);
  }
  async updateEditorial(actor: Actor, id: string, p: Partial<{ channelId: string; projectId: string | null; title: string; notes: string; format: ItemRow["format"]; stage: ItemRow["stage"]; plannedDate: string | null; plannedTime: string | null; youtubeVideoId: string | null; position: number }>) {
    const relink = await this.tx(actor, async (tx) => {
      const r = await this.loadItem(tx, actor, id);
      await this.refs(tx, actor, p);
      const linkChanged = p.youtubeVideoId !== undefined && p.youtubeVideoId !== r.youtubeVideoId;
      await tx.update(editorialItems).set({ ...p, updatedAt: new Date(), ...(linkChanged || (p.channelId && p.channelId !== r.channelId) ? { publishState: "planned", publishCheckedAt: null, publishedAt: null, scheduledFor: null } : {}) }).where(eq(editorialItems.id, id));
      if (r.projectId && p.stage && p.stage !== r.stage) await this.record(tx, actor, r.projectId, "editorial_stage", `“${r.title}”: ${EDITORIAL_STAGE_LABEL[p.stage]}.`);
      return linkChanged && Boolean(p.youtubeVideoId);
    });
    if (relink) await this.verifyPublication(actor, id);
    return this.getEditorial(actor, id);
  }
  async removeEditorial(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      await this.loadItem(tx, actor, id);
      await tx.delete(editorialItems).where(eq(editorialItems.id, id));
    });
  }
  /**
   * Confirma no YouTube (dados da YouTube Data API sincronizados pela conexão do
   * YouTube Analytics do MESMO canal): publicado (público, já no ar) ou agendado
   * (privado com publishAt futuro). Sem conexão, não há como confirmar.
   */
  async verifyPublication(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      const r = await this.loadItem(tx, actor, id);
      let state = "planned", publishedAt: Date | null = null, scheduledFor: Date | null = null;
      if (r.youtubeVideoId) {
        const conns = await tx.select({ id: ytaConnections.id }).from(ytaConnections).where(and(eq(ytaConnections.workspaceId, actor.workspaceId), eq(ytaConnections.channelId, r.channelId), ne(ytaConnections.status, "disconnected")));
        if (!conns.length) state = "unverifiable";
        else {
          const [v] = await tx.select().from(ytaVideos).where(and(inArray(ytaVideos.connectionId, conns.map((c) => c.id)), eq(ytaVideos.youtubeVideoId, r.youtubeVideoId)));
          if (!v) state = "not_found";
          else if (v.privacyStatus === "private" && v.publishAt && new Date(v.publishAt) > new Date()) [state, scheduledFor] = ["scheduled", new Date(v.publishAt)];
          else if (v.privacyStatus !== "private" && v.publishedAt && new Date(v.publishedAt) <= new Date()) [state, publishedAt] = ["published", new Date(v.publishedAt)];
        }
      }
      await tx.update(editorialItems).set({ publishState: state, publishCheckedAt: new Date(), publishedAt, scheduledFor }).where(eq(editorialItems.id, id));
    });
    return this.getEditorial(actor, id);
  }
  private async verifyStale(actor: Actor) {
    const stale = await this.tx(actor, (tx) => tx.select({ id: editorialItems.id }).from(editorialItems).where(and(eq(editorialItems.workspaceId, actor.workspaceId), isNotNull(editorialItems.youtubeVideoId), or(sql`${editorialItems.publishCheckedAt} is null`, lte(editorialItems.publishCheckedAt, new Date(Date.now() - 3_600_000)))!)).limit(50));
    for (const s of stale) await this.verifyPublication(actor, s.id).catch(() => {});
  }
  private async editorialItemsInRange(tx: Tx, actor: Actor, q: { from: string; to: string; projectId?: string; channelId?: string }): Promise<CalendarItemDTO[]> {
    const conds = [eq(editorialItems.workspaceId, actor.workspaceId)];
    if (q.channelId) conds.push(eq(editorialItems.channelId, q.channelId));
    if (q.projectId) conds.push(eq(editorialItems.projectId, q.projectId));
    const rows = await this.itemDTOs(tx, await tx.select().from(editorialItems).where(and(...conds)));
    const tz = (await this.tasks.settings(tx, actor.workspaceId)).timezone;
    const out: CalendarItemDTO[] = [];
    for (const r of rows) {
      const fmtLabel = r.format === "short" ? "Short" : r.format === "live" ? "Ao vivo" : "Vídeo";
      if (r.publishState === "published" || r.publishState === "scheduled") {
        const at = partsIn(new Date((r.publishState === "published" ? r.publishedAt : r.scheduledFor)!), tz);
        if (at.day >= q.from && at.day <= q.to) out.push({ id: `pub:${r.id}`, date: at.day, time: at.time, endDate: null, endTime: null, kind: "publication", title: `${fmtLabel}: ${r.title}`, status: PUBLISH_STATE_LABEL[r.publishState]!, done: r.publishState === "published", project: r.project, channel: r.channel, href: `/workspace?view=editorial&conteudo=${r.id}`, sourceId: r.id, occurrenceDate: null, projected: false, movable: false, color: null });
      } else if (r.plannedDate && r.plannedDate >= q.from && r.plannedDate <= q.to)
        out.push({ id: `ed:${r.id}`, date: r.plannedDate, time: r.plannedTime, endDate: null, endTime: null, kind: "editorial", title: `${fmtLabel} planejado: ${r.title}`, status: EDITORIAL_STAGE_LABEL[r.stage], done: false, project: r.project, channel: r.channel, href: `/workspace?view=editorial&conteudo=${r.id}`, sourceId: r.id, occurrenceDate: null, projected: false, movable: true, color: null });
    }
    return out;
  }
  /** Contagens para o painel. */
  async editorialOverview(actor: Actor) {
    return this.tx(actor, async (tx) => {
      const t0 = todayIn((await this.tasks.settings(tx, actor.workspaceId)).timezone);
      const rows = await this.itemDTOs(tx, await tx.select().from(editorialItems).where(eq(editorialItems.workspaceId, actor.workspaceId)));
      const inProduction = rows.filter((r) => ["script", "production", "editing", "review"].includes(r.stage) && r.publishState !== "published");
      const upcoming = rows.filter((r) => r.publishState !== "published" && ((r.plannedDate && r.plannedDate >= t0) || r.publishState === "scheduled")).sort((a, b) => (a.scheduledFor ?? a.plannedDate ?? "").localeCompare(b.scheduledFor ?? b.plannedDate ?? "")).slice(0, 8);
      return { inProduction: inProduction.slice(0, 8), inProductionCount: inProduction.length, upcoming, confirmedScheduled: rows.filter((r) => r.publishState === "scheduled").length };
    });
  }
}
