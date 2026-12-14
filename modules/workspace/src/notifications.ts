import { and, desc, eq, inArray, isNull, like, sql, type SQL } from "drizzle-orm";
import type { CoreTaskEvent } from "@seo-master/agent-core";
import { NOTIFICATION_CATEGORY_LABELS, notificationCategory, type NotificationCategory, type NotificationDTO } from "@seo-master/contracts";
import { asSystem, notifications, projects, type Tx, userPreferences, workSettings, workTasks, workspaces } from "@seo-master/db";
import type { AgendaService } from "./events";
import { WorkspaceBase, iso, today, type Actor, type WorkspaceDeps } from "./deps";
import type { WorkTaskService } from "./tasks";

export type NotificationRef = { type: "core_task" | "sigma_project" | "work_task"; id: string };
type NewNotification = { workspaceId: string; userId: string; kind: string; title: string; body?: string; href?: string | null; projectId?: string | null; dedupeKey?: string | null; ref?: NotificationRef | null };
/** Situação de um canal externo de avisos para o usuário (ex.: Telegram vinculado). */
export type ExternalChannel = (actor: Actor) => Promise<{ configured: boolean; reason: string }>;

const SIGMA_STATUS: Record<string, { title: string; body: string }> = {
  awaiting_plan_approval: { title: "Plano aguardando sua aprovação", body: "O Sigma montou o plano do projeto." },
  needs_attention: { title: "Projeto precisa de atenção", body: "O Sigma pausou o trabalho e precisa de uma decisão sua." },
  awaiting_delivery_approval: { title: "Entrega pronta para revisão", body: "O Sigma consolidou a entrega do projeto." },
  delivered: { title: "Projeto entregue", body: "A entrega foi aprovada." },
};

type SysTx = Tx;
/**
 * Grava uma notificação respeitando as preferências do destinatário (Bloco 31):
 * categorias silenciadas não geram aviso; aprovações e segurança sempre chegam.
 */
export async function insertNotification(tx: SysTx, v: typeof notifications.$inferInsert) {
  const cat = notificationCategory(v.kind);
  if (NOTIFICATION_CATEGORY_LABELS[cat].mutable) {
    const [pref] = await tx.select({ data: userPreferences.data }).from(userPreferences).where(eq(userPreferences.userId, v.userId));
    const muted = (pref?.data as { notifications?: { muted?: string[] } } | undefined)?.notifications?.muted ?? [];
    if (muted.includes(cat)) return false;
  }
  await tx.insert(notifications).values(v).onConflictDoNothing();
  return true;
}

/** Mesmo mapeamento de `notificationCategory`, em SQL (filtro do histórico por categoria). */
function categoryCondition(c: NotificationCategory): SQL {
  const k = notifications.kind;
  const approval = sql`(${k} = 'automation' or ${k} like '%awaiting%' or ${k} like '%approval%')`;
  switch (c) {
    case "approvals": return approval;
    case "agents": return sql`(${k} like 'agent\_task%' and not ${approval})`;
    case "projects": return sql`(${k} like 'sigma\_%' and not ${approval})`;
    case "files": return sql`${k} like 'file\_%'`;
    case "integrations": return sql`${k} like 'integration\_%'`;
    case "reports": return sql`(${k} like 'report\_%' or ${k} = 'spy_report')`;
    case "tasks": return sql`((${k} like 'task\_%' or ${k} in ('reminder', 'project_due')) and not ${approval})`;
    default: return sql`not (${approval} or ${k} like 'agent\_task%' or ${k} like 'sigma\_%' or ${k} like 'file\_%' or ${k} like 'integration\_%' or ${k} like 'report\_%' or ${k} like 'task\_%' or ${k} in ('spy_report', 'reminder', 'project_due'))`;
  }
}

/** Notificações por usuário: tarefas de agentes, situação do Sigma e prazos próximos. */
export class NotificationService extends WorkspaceBase {
  agenda: AgendaService | null = null;
  /** Telegram (Bloco 22): injetado pelo app quando o módulo está presente. */
  telegram: ExternalChannel | null = null;
  constructor(d: WorkspaceDeps, private readonly tasks: WorkTaskService) {
    super(d);
  }

  /** Canais de aviso: dentro da plataforma sempre; externos só com integração configurada e vinculada. */
  async channels(actor: Actor) {
    const telegram = this.telegram ? await this.telegram(actor) : { configured: false, reason: "O módulo Telegram AI não está ativo neste servidor." };
    return { inApp: true, telegram, email: { configured: false, reason: "O envio de e-mails ainda não foi configurado no servidor." } };
  }

  /** Lembretes de tarefas e eventos que já venceram (uma notificação por ocorrência). */
  async checkReminders(workspaceId: string, now = new Date()) {
    await asSystem(this.d.db, async (tx) => {
      for (const { t, at } of await this.tasks.dueReminders(tx, workspaceId, now))
        for (const uid of new Set([t.createdBy, t.assigneeId].filter((u): u is string => Boolean(u))))
          await insertNotification(tx, { workspaceId, userId: uid, kind: "reminder", title: `Lembrete: ${t.title}`, body: `Prazo ${t.dueDate!.split("-").reverse().join("/")}${t.dueTime ? ` às ${t.dueTime}` : ""}.`, href: `/workspace?tarefa=${t.id}`, projectId: t.projectId, dedupeKey: `remind:task:${t.id}:${t.dueDate}:${at.toISOString()}`, ref: { type: "work_task", id: t.id } });
      if (this.agenda)
        for (const { e, date, start } of await this.agenda.dueEventReminders(tx, workspaceId, now))
          await insertNotification(tx, { workspaceId, userId: e.createdBy, kind: "reminder", title: `Lembrete: ${e.title}`, body: `Começa ${start.toISOString()}.`, href: `/workspace?view=agenda&evento=${e.id}`, projectId: e.projectId, dedupeKey: `remind:event:${e.id}:${date}` });
    });
  }
  /** Varredura periódica de todos os workspaces (lembretes no horário, mesmo sem ninguém na tela). */
  async tick(now = new Date()) {
    const ids = await asSystem(this.d.db, (tx) => tx.select({ id: workspaces.id }).from(workspaces));
    for (const w of ids) await this.checkReminders(w.id, now).catch((e) => this.d.log?.error({ err: e }, "lembretes do workspace"));
  }
  private timer: ReturnType<typeof setInterval> | null = null;
  startScheduler(ms = 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), ms);
    this.timer.unref?.();
  }
  stopScheduler() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Gravação de sistema (eventos de segundo plano não têm requisição do usuário). */
  async push(n: NewNotification) {
    try {
      // Referência ao objeto de origem (quando não informada, deduzida do link da tarefa).
      const task = n.href?.match(/[?&]tarefa=([0-9a-f-]{36})/)?.[1];
      const ref = n.ref ?? (task ? { type: "work_task" as const, id: task } : null);
      await asSystem(this.d.db, (tx) => insertNotification(tx, { ...n, ref, body: n.body ?? "" }));
    } catch (e) {
      this.d.log?.error({ err: e }, "falha ao gravar notificação");
    }
  }

  /** Tarefa do Agent Core mudou: avisa quem a criou (no projeto, aponta para a tarefa do projeto). */
  onCoreTask = async (e: CoreTaskEvent) => {
    const linked = await asSystem(this.d.db, async (tx) => (await tx.select({ id: workTasks.id, projectId: workTasks.projectId }).from(workTasks).where(eq(workTasks.coreTaskId, e.taskId)))[0]);
    const href = linked ? `/workspace?tarefa=${linked.id}` : "/agentes/core?tab=tasks";
    const who = this.d.core.name(e.agentSlug);
    const title =
      e.status === "failed" ? `Falha na tarefa “${e.title}”` : e.status === "done" ? `${who} concluiu “${e.title}”` : e.stage === "start" ? `Autorize ${who} a começar “${e.title}”` : `Resultado de “${e.title}” aguardando sua aprovação`;
    await this.push({ workspaceId: e.workspaceId, userId: e.userId, kind: `agent_task_${e.status}`, title, body: e.detail.slice(0, 300), href, projectId: e.projectId, ref: { type: "core_task", id: e.taskId } });
  };

  /** Situação do Sigma mudou para algo que pede atenção ou encerra o trabalho. */
  onSigmaStatus = async (projectId: string, status: string) => {
    const msg = SIGMA_STATUS[status];
    if (!msg) return;
    const p = await asSystem(this.d.db, async (tx) => (await tx.select().from(projects).where(eq(projects.id, projectId)))[0]);
    if (!p) return;
    await this.push({ workspaceId: p.workspaceId, userId: p.createdBy, kind: `sigma_${status}`, title: `${msg.title}: ${p.name}`, body: msg.body, href: `/sigma/${p.id}`, projectId, ref: { type: "sigma_project", id: p.id } });
  };

  /** Prazos de hoje e amanhã (uma notificação por tarefa e data). Também chamado pelo agendador do Telegram. */
  async checkDue(actor: Actor) {
    const due = await this.tx(actor, (tx) => this.tasks.dueSoon(tx, actor));
    const t0 = today();
    for (const t of due) {
      const late = t.dueDate! < t0;
      await this.push({
        workspaceId: actor.workspaceId, userId: actor.userId, kind: "task_due",
        title: late ? `Tarefa atrasada: ${t.title}` : t.dueDate === t0 ? `Prazo hoje: ${t.title}` : `Prazo amanhã: ${t.title}`,
        body: `Prazo ${t.dueDate}${t.dueTime ? ` às ${t.dueTime}` : ""}.`,
        href: `/workspace?tarefa=${t.id}`,
        projectId: t.projectId, dedupeKey: `due:${t.id}:${t.dueDate}:${late ? "late" : t.dueDate === t0 ? "today" : "soon"}`, ref: { type: "work_task", id: t.id },
      });
    }
  }

  async list(actor: Actor, opts: { unread?: boolean; limit?: number; offset?: number; kind?: string; category?: NotificationCategory } = {}): Promise<NotificationDTO[]> {
    await this.checkDue(actor);
    await this.checkReminders(actor.workspaceId);
    return this.tx(actor, async (tx) => {
      const conds = [eq(notifications.userId, actor.userId), eq(notifications.workspaceId, actor.workspaceId)];
      if (opts.unread) conds.push(isNull(notifications.readAt));
      if (opts.kind) conds.push(like(notifications.kind, `${opts.kind}%`));
      if (opts.category) conds.push(categoryCondition(opts.category));
      const rows = await tx.select().from(notifications).where(and(...conds)).orderBy(desc(notifications.createdAt)).limit(Math.min(opts.limit ?? 50, 200)).offset(opts.offset ?? 0);
      const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
      const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
      return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, href: r.href, project: ps.find((p) => p.id === r.projectId) ?? null, read: Boolean(r.readAt), createdAt: iso(r.createdAt)! }));
    });
  }

  async unreadCount(actor: Actor) {
    await this.checkDue(actor);
    // Contagem no banco (índice parcial de não lidas), sem transferir os IDs.
    return this.tx(actor, async (tx) => Number((await tx.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, actor.userId), eq(notifications.workspaceId, actor.workspaceId), isNull(notifications.readAt))))[0]?.n ?? 0));
  }

  async markRead(actor: Actor, ids: string[] | "all") {
    await this.tx(actor, (tx) =>
      tx
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readAt), ids === "all" ? undefined : inArray(notifications.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]))),
    );
  }
}
