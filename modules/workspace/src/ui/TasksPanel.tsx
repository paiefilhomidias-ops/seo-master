"use client";
import { useMemo, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, ProgressBar, SegmentedControl, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Calendar, Check, ChevronLeft, ChevronRight, ListChecks, Pencil, Plus, Send, ShieldCheck, Trash2 } from "@seo-master/ui/icons";
import type { CalendarItemDTO, WorkTaskDTO } from "@seo-master/contracts";
import { useAgentOptions, useCalendar, useTasks, useWsMutation, wsApi, type TaskInput } from "./api";
import { CORE_STATUS, NativeSelect, PRIORITY, TASK_STATUS, fmtDay, todayISO, type LinkComp } from "./shared";

const STATUS_TONE: Record<string, "neutral" | "brand" | "success" | "outline"> = { todo: "outline", in_progress: "brand", done: "success", cancelled: "neutral" };

function TaskDialog({ projectId, task, open, onClose }: { projectId: string | null; task: WorkTaskDTO | null; open: boolean; onClose: () => void }) {
  const agents = useAgentOptions(projectId);
  const hired = (agents.data ?? []).filter((a) => (a.kind === "marketplace" || a.kind === "custom") && a.available);
  const [f, setF] = useState({ title: task?.title ?? "", description: task?.description ?? "", priority: task?.priority ?? "medium", dueDate: task?.dueDate ?? "", dueTime: task?.dueTime ?? "", agentSlug: task?.agent?.slug ?? "" });
  const save = useWsMutation(async () => {
    const base: Omit<TaskInput, "projectId"> = { title: f.title.trim(), description: f.description.trim(), priority: f.priority as TaskInput["priority"], dueDate: f.dueDate || null, dueTime: f.dueTime || null, agentSlug: f.agentSlug || null, conversationId: task?.conversation?.id ?? null, fileIds: task?.files.map((x) => x.id) ?? [] };
    return task ? wsApi.updateTask(task.id, base) : wsApi.createTask({ ...base, projectId });
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={task ? "Editar tarefa" : "Nova tarefa"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} disabled={f.title.trim().length < 2} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{task ? "Salvar" : "Criar tarefa"}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field id="t-title" label="Título"><Input id="t-title" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
        <Field id="t-desc" label="Descrição"><Textarea id="t-desc" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="t-prio" label="Prioridade">
            <NativeSelect id="t-prio" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as "high" })}>
              <option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option>
            </NativeSelect>
          </Field>
          <Field id="t-due" label="Prazo"><Input id="t-due" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          <Field id="t-time" label="Horário"><Input id="t-time" type="time" value={f.dueTime} disabled={!f.dueDate} onChange={(e) => setF({ ...f, dueTime: e.target.value })} /></Field>
        </div>
        <Field id="t-agent" label="Agente responsável" hint={projectId ? "Agentes autorizados neste projeto. Sem agente, a tarefa é sua." : "Sem agente, a tarefa é sua."}>
          <NativeSelect id="t-agent" value={f.agentSlug} disabled={Boolean(task?.coreTask && !["failed", "cancelled"].includes(task.coreTask.status))} onChange={(e) => setF({ ...f, agentSlug: e.target.value })}>
            <option value="">Nenhum (eu faço)</option>
            {hired.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
          </NativeSelect>
        </Field>
        {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function TaskRow({ t, Link }: { t: WorkTaskDTO; Link: LinkComp }) {
  const update = useWsMutation((p: Parameters<typeof wsApi.updateTask>[1]) => wsApi.updateTask(t.id, p));
  const delegate = useWsMutation(() => wsApi.delegate(t.id));
  const approve = useWsMutation(() => wsApi.approveCoreTask(t.coreTask!.id));
  const remove = useWsMutation(() => wsApi.removeTask(t.id));
  const [edit, setEdit] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const err = update.error ?? delegate.error ?? approve.error ?? remove.error;
  const done = t.status === "done";
  return (
    <li>
      <Card padding="md" className="flex flex-col gap-2" data-testid="work-task">
        <div className="flex flex-wrap items-start gap-2">
          <button
            type="button"
            aria-label={done ? `Reabrir ${t.title}` : `Concluir ${t.title}`}
            onClick={() => update.mutate({ status: done ? "todo" : "done" })}
            disabled={Boolean(t.coreTask && !["failed", "cancelled", "done"].includes(t.coreTask.status))}
            className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border focus-visible:focus-ring disabled:opacity-40", done ? "border-success bg-success text-ink-950" : "border-line-strong hover:border-fg")}
          >
            {done && <Check size={12} />}
          </button>
          <div className="min-w-0 flex-1">
            <p className={cn("font-medium", done && "text-fg-subtle line-through")}>{t.title}</p>
            {t.description && <p className="text-sm text-fg-muted">{t.description}</p>}
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <Badge tone={STATUS_TONE[t.status]}>{TASK_STATUS[t.status]}</Badge>
              <Badge tone="outline">Prioridade {PRIORITY[t.priority]!.toLowerCase()}</Badge>
              {t.dueDate && <Badge tone={t.overdue ? "warning" : "neutral"}><Calendar size={11} /> {fmtDay(t.dueDate)}{t.dueTime ? ` ${t.dueTime}` : ""}{t.overdue ? " · atrasada" : ""}</Badge>}
              {t.agent && <span className="text-fg-subtle">Responsável: {t.agent.name}</span>}
              {t.coreTask && <span className="text-fg-subtle">· execução: {CORE_STATUS[t.coreTask.status]}</span>}
              {!t.project && null}
              {t.conversation && <Link href={`/chat/${t.conversation.id}`} className="text-fg-subtle underline-offset-2 hover:underline">conversa: {t.conversation.title}</Link>}
            </div>
            {t.coreTask?.summary && <p className="mt-1 text-sm text-fg-muted">Resultado: {t.coreTask.summary}</p>}
          </div>
          <div className="flex items-center gap-1">
            <IconButton size="icon-sm" label={`Editar ${t.title}`} icon={<Pencil size={14} />} onClick={() => setEdit(true)} />
            <IconButton size="icon-sm" label={`Excluir ${t.title}`} icon={<Trash2 size={14} />} onClick={() => setConfirm(true)} />
          </div>
        </div>
        {t.status !== "done" && t.status !== "cancelled" && <ProgressBar value={t.progress} max={100} label={`Progresso de ${t.title}`} />}
        <div className="flex flex-wrap gap-2">
          {t.agent && (!t.coreTask || ["failed", "cancelled"].includes(t.coreTask.status)) && !done && (
            <Button size="sm" variant="secondary" leftIcon={<Send size={13} />} loading={delegate.isPending} onClick={() => delegate.mutate()}>Delegar a {t.agent.name}</Button>
          )}
          {t.coreTask?.status === "awaiting_approval" && (
            <Button size="sm" variant="primary" leftIcon={<ShieldCheck size={13} />} loading={approve.isPending} onClick={() => approve.mutate()}>{t.coreTask.approvalStage === "start" ? "Autorizar início" : "Aprovar resultado"}</Button>
          )}
          {t.coreTask && <Link href="/agentes/core?tab=tasks" className="inline-flex h-8 items-center text-sm text-fg-subtle hover:text-fg">Ver execução no Agent Core</Link>}
          {t.status === "todo" && !t.coreTask && <Button size="sm" variant="ghost" onClick={() => update.mutate({ status: "in_progress" })}>Iniciar</Button>}
          {t.status === "in_progress" && !t.coreTask && (
            <label className="inline-flex items-center gap-2 text-xs text-fg-subtle">
              Progresso
              <input type="range" min={0} max={100} step={10} defaultValue={t.progress} onMouseUp={(e) => update.mutate({ progress: Number((e.target as HTMLInputElement).value) })} onKeyUp={(e) => update.mutate({ progress: Number((e.target as HTMLInputElement).value) })} aria-label={`Progresso de ${t.title}`} />
            </label>
          )}
        </div>
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      </Card>
      {edit && <TaskDialog projectId={t.project?.id ?? null} task={t} open onClose={() => setEdit(false)} />}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir tarefa?" description={t.coreTask ? "A execução do agente vinculada também será cancelada." : undefined} confirmLabel="Excluir" loading={remove.isPending} onConfirm={() => remove.mutate(undefined, { onSuccess: () => setConfirm(false) })} />
    </li>
  );
}

/** Tarefas de um projeto (ou todas, sem projectId). */
export function TasksPanel({ projectId, Link }: { projectId: string | null; Link: LinkComp }) {
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const tasks = useTasks({ projectId: projectId ?? undefined, status });
  const [creating, setCreating] = useState(false);
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl label="Mostrar" value={status} onChange={setStatus} options={[{ value: "open", label: "Abertas" }, { value: "done", label: "Concluídas" }, { value: "all", label: "Todas" }]} />
        <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => setCreating(true)}>Nova tarefa</Button>
      </div>
      {tasks.isLoading ? <LoadingState /> : tasks.isError ? <ErrorState description={errorMessage(tasks.error)} onRetry={() => void tasks.refetch()} /> : tasks.data!.length === 0 ? (
        <EmptyState icon={<ListChecks size={20} />} title={status === "open" ? "Nenhuma tarefa aberta" : "Nenhuma tarefa"} description="Crie tarefas com prazo e, se quiser, um agente responsável para executá-las." />
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Tarefas">{tasks.data!.map((t) => <TaskRow key={t.id} t={t} Link={Link} />)}</ul>
      )}
      {creating && <TaskDialog projectId={projectId} task={null} open onClose={() => setCreating(false)} />}
    </section>
  );
}

/* ---------------- Agenda ---------------- */

const KIND_LABEL: Record<CalendarItemDTO["kind"], string> = { task: "Tarefa", agent_task: "Tarefa de agente", sigma_task: "Plano do Sigma", project_due: "Prazo do projeto" };
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** Calendário mensal com tarefas, execuções de agentes, plano do Sigma e prazos de projetos. */
export function CalendarView({ projectId, Link }: { projectId?: string; Link: LinkComp }) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const first = new Date(ym.y, ym.m, 1);
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const from = iso(ym.y, ym.m, 1);
  const to = iso(ym.y, ym.m, days);
  const cal = useCalendar(from, to, projectId);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItemDTO[]>();
    for (const i of cal.data ?? []) m.set(i.date, [...(m.get(i.date) ?? []), i]);
    return m;
  }, [cal.data]);
  const offset = (first.getDay() + 6) % 7; // semana começa na segunda
  const cells = [...Array(offset).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const t0 = todayISO();
  const move = (d: number) => setYm(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const month = first.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const list = cal.data ?? [];
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-medium capitalize">{month}</h2>
        <div className="flex gap-1">
          <IconButton label="Mês anterior" icon={<ChevronLeft size={16} />} onClick={() => move(-1)} />
          <Button size="sm" variant="ghost" onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })}>Hoje</Button>
          <IconButton label="Próximo mês" icon={<ChevronRight size={16} />} onClick={() => move(1)} />
        </div>
      </div>
      {cal.isError && <ErrorState description={errorMessage(cal.error)} onRetry={() => void cal.refetch()} />}
      <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid" role="grid" aria-label={`Calendário de ${month}`}>
        {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map((d) => <div key={d} className="bg-ink-900 px-2 py-1.5 text-xs text-fg-subtle">{d}</div>)}
        {cells.map((d, i) => {
          const key = d ? iso(ym.y, ym.m, d) : `x${i}`;
          const items = d ? (byDay.get(key) ?? []) : [];
          return (
            <div key={key} className={cn("min-h-24 bg-ink-950 p-1.5", !d && "bg-ink-900/60")} role="gridcell">
              {d && <div className={cn("mb-1 text-xs", key === t0 ? "font-semibold text-brand" : "text-fg-subtle")}>{d}</div>}
              <ul className="flex flex-col gap-1">
                {items.slice(0, 3).map((it) => (
                  <li key={it.id}>
                    <Link href={it.href} className={cn("block truncate rounded-sm border-l-2 bg-ink-850 px-1.5 py-0.5 text-xs hover:bg-ink-800", it.done ? "border-line text-fg-subtle line-through" : it.kind === "project_due" ? "border-brand" : it.kind === "task" ? "border-fg-muted" : "border-warning")}>
                      {it.time ? `${it.time} ` : ""}{it.title}
                    </Link>
                  </li>
                ))}
                {items.length > 3 && <li className="text-xs text-fg-subtle">+{items.length - 3}</li>}
              </ul>
            </div>
          );
        })}
      </div>
      {/* Celular e leitores de tela: lista do mês. */}
      <ul className="flex flex-col gap-2 md:mt-4" aria-label="Compromissos do mês">
        {cal.isLoading && <LoadingState />}
        {!cal.isLoading && !list.length && <EmptyState icon={<Calendar size={20} />} title="Nada neste mês" description="Prazos de tarefas, execuções de agentes, plano do Sigma e prazos de projetos aparecem aqui." />}
        {list.map((it) => (
          <li key={it.id} className="md:hidden">
            <Link href={it.href} className="flex items-center gap-3 rounded-md border border-line px-3 py-2 text-sm hover:bg-ink-850">
              <span className="w-20 shrink-0 text-xs text-fg-subtle">{fmtDay(it.date)}{it.time ? ` ${it.time}` : ""}</span>
              <span className={cn("min-w-0 flex-1 truncate", it.done && "text-fg-subtle line-through")}>{it.title}</span>
              <Badge tone="outline">{KIND_LABEL[it.kind]}</Badge>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
