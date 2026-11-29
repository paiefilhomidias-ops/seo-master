import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { CoreTaskEvent } from "@seo-master/agent-core";
import type { NotificationDTO } from "@seo-master/contracts";
import { asSystem, notifications, projects, workTasks } from "@seo-master/db";
import { WorkspaceBase, iso, today, type Actor, type WorkspaceDeps } from "./deps";
import type { WorkTaskService } from "./tasks";

type NewNotification = { workspaceId: string; userId: string; kind: string; title: string; body?: string; href?: string | null; projectId?: string | null; dedupeKey?: string | null };

const SIGMA_STATUS: Record<string, { title: string; body: string }> = {
  awaiting_plan_approval: { title: "Plano aguardando sua aprovação", body: "O Sigma montou o plano do projeto." },
  needs_attention: { title: "Projeto precisa de atenção", body: "O Sigma pausou o trabalho e precisa de uma decisão sua." },
  awaiting_delivery_approval: { title: "Entrega pronta para revisão", body: "O Sigma consolidou a entrega do projeto." },
  delivered: { title: "Projeto entregue", body: "A entrega foi aprovada." },
};

/** Notificações por usuário: tarefas de agentes, situação do Sigma e prazos próximos. */
export class NotificationService extends WorkspaceBase {
  constructor(d: WorkspaceDeps, private readonly tasks: WorkTaskService) {
    super(d);
  }

  /** Gravação de sistema (eventos de segundo plano não têm requisição do usuário). */
  async push(n: NewNotification) {
    try {
      await asSystem(this.d.db, (tx) => tx.insert(notifications).values({ ...n, body: n.body ?? "" }).onConflictDoNothing());
    } catch (e) {
      this.d.log?.error({ err: e }, "falha ao gravar notificação");
    }
  }

  /** Tarefa do Agent Core mudou: avisa quem a criou (no projeto, aponta para a tarefa do projeto). */
  onCoreTask = async (e: CoreTaskEvent) => {
    const linked = await asSystem(this.d.db, async (tx) => (await tx.select({ id: workTasks.id, projectId: workTasks.projectId }).from(workTasks).where(eq(workTasks.coreTaskId, e.taskId)))[0]);
    const href = linked?.projectId ? `/projetos/${linked.projectId}?tab=tarefas` : "/agentes/core?tab=tasks";
    const who = this.d.core.name(e.agentSlug);
    const title =
      e.status === "failed" ? `Falha na tarefa “${e.title}”` : e.status === "done" ? `${who} concluiu “${e.title}”` : e.stage === "start" ? `Autorize ${who} a começar “${e.title}”` : `Resultado de “${e.title}” aguardando sua aprovação`;
    await this.push({ workspaceId: e.workspaceId, userId: e.userId, kind: `agent_task_${e.status}`, title, body: e.detail.slice(0, 300), href, projectId: e.projectId });
  };

  /** Situação do Sigma mudou para algo que pede atenção ou encerra o trabalho. */
  onSigmaStatus = async (projectId: string, status: string) => {
    const msg = SIGMA_STATUS[status];
    if (!msg) return;
    const p = await asSystem(this.d.db, async (tx) => (await tx.select().from(projects).where(eq(projects.id, projectId)))[0]);
    if (!p) return;
    await this.push({ workspaceId: p.workspaceId, userId: p.createdBy, kind: `sigma_${status}`, title: `${msg.title}: ${p.name}`, body: msg.body, href: `/sigma/${p.id}`, projectId });
  };

  /** Prazos de hoje e amanhã (uma notificação por tarefa e data). */
  private async checkDue(actor: Actor) {
    const due = await this.tx(actor, (tx) => this.tasks.dueSoon(tx, actor));
    const t0 = today();
    for (const t of due) {
      const late = t.dueDate! < t0;
      await this.push({
        workspaceId: actor.workspaceId, userId: actor.userId, kind: "task_due",
        title: late ? `Tarefa atrasada: ${t.title}` : t.dueDate === t0 ? `Prazo hoje: ${t.title}` : `Prazo amanhã: ${t.title}`,
        body: `Prazo ${t.dueDate}${t.dueTime ? ` às ${t.dueTime}` : ""}.`,
        href: t.projectId ? `/projetos/${t.projectId}?tab=tarefas` : "/projetos?view=agenda",
        projectId: t.projectId, dedupeKey: `due:${t.id}:${t.dueDate}:${late ? "late" : t.dueDate === t0 ? "today" : "soon"}`,
      });
    }
  }

  async list(actor: Actor, opts: { unread?: boolean; limit?: number } = {}): Promise<NotificationDTO[]> {
    await this.checkDue(actor);
    return this.tx(actor, async (tx) => {
      const conds = [eq(notifications.userId, actor.userId), eq(notifications.workspaceId, actor.workspaceId)];
      if (opts.unread) conds.push(isNull(notifications.readAt));
      const rows = await tx.select().from(notifications).where(and(...conds)).orderBy(desc(notifications.createdAt)).limit(Math.min(opts.limit ?? 50, 200));
      const pIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)))];
      const ps = pIds.length ? await tx.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, pIds)) : [];
      return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, href: r.href, project: ps.find((p) => p.id === r.projectId) ?? null, read: Boolean(r.readAt), createdAt: iso(r.createdAt)! }));
    });
  }

  async unreadCount(actor: Actor) {
    await this.checkDue(actor);
    return this.tx(actor, async (tx) => (await tx.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.userId, actor.userId), eq(notifications.workspaceId, actor.workspaceId), isNull(notifications.readAt)))).length);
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
