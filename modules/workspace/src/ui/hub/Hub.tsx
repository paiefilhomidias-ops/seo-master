"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORY_LABELS, STATUS_CATEGORIES, STATUS_CATEGORY_LABEL, type NotificationCategory, type StatusCategory } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Tabs, cn, errorMessage } from "@seo-master/ui";
import { AlertTriangle, Bell, CalendarDays, Clock, Folder, GanttChart, Kanban, LayoutGrid, List, ListChecks, Plus, Search, Settings, Sparkles, Tv } from "@seo-master/ui/icons";
import { dmy, hubApi, useHubMutation, useSettings, useStatuses, type TaskFilters } from "./api";
import { AgendaView } from "./Agenda";
import { EditorialView, PublishBadge } from "./Editorial";
import { NewTaskDialog, PriorityPill, Sel, StatusPill, TaskPanel } from "./TaskPanel";
import { GroupView, KanbanView, ListView, SigmaDistribution, TaskFiltersBar, TimelineView } from "./TaskViews";

export type HubParams = { view?: string | null; tarefa?: string | null; evento?: string | null; conteudo?: string | null; modo?: string | null };

function Stat({ label, value, tone, icon, onClick }: { label: string; value: number; tone?: string; icon: React.ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-lg border border-line bg-ink-850 p-3 text-left hover:bg-ink-800" data-testid="stat">
      <span className={cn("grid size-9 place-items-center rounded-md bg-ink-800", tone)}>{icon}</span>
      <span><span className="block text-xl font-semibold tabular-nums">{value}</span><span className="text-xs text-fg-muted">{label}</span></span>
    </button>
  );
}

/** Painel: prioridades sem abrir cada projeto. */
function Dashboard({ onOpen, go }: { onOpen: (id: string) => void; go: (view: string, extra?: Record<string, string>) => void }) {
  const q = useQuery({ queryKey: ["hub", "dashboard"], queryFn: hubApi.dashboard });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const d = q.data!;
  const taskLine = (t: (typeof d.upcoming)[number]) => (
    <li key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-sm"><button type="button" className="min-w-0 truncate text-left hover:underline" onClick={() => onOpen(t.id)}>{t.title}</button><span className="flex shrink-0 items-center gap-2"><PriorityPill p={t.priority} /><span className={cn("text-xs tabular-nums", t.overdue ? "text-danger" : "text-fg-subtle")}>{dmy(t.dueDate)}{t.dueTime ? ` ${t.dueTime}` : ""}</span></span></li>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="dashboard">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Resumo das tarefas">
        <Stat label="Pendentes" value={d.counts.pending} icon={<ListChecks size={18} />} onClick={() => go("tarefas")} />
        <Stat label="Em andamento" value={d.counts.inProgress} tone="text-[#338ced]" icon={<Clock size={18} />} onClick={() => go("tarefas", { modo: "kanban" })} />
        <Stat label="Aguardando aprovação" value={d.counts.awaitingApproval} tone="text-warning" icon={<Bell size={18} />} onClick={() => go("tarefas", { modo: "kanban" })} />
        <Stat label="Concluídas" value={d.counts.done} tone="text-success" icon={<ListChecks size={18} />} onClick={() => go("tarefas")} />
        <Stat label="Atrasadas" value={d.counts.overdue} tone="text-danger" icon={<AlertTriangle size={18} />} onClick={() => go("tarefas")} />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Card padding="md" className="lg:col-span-2">
          <p className="font-medium">Próximos prazos <span className="text-xs font-normal text-fg-subtle">(7 dias, fuso {d.timezone})</span></p>
          {d.overdue.length > 0 && <><p className="mt-2 text-xs font-medium uppercase tracking-wide text-danger">Atrasadas</p><ul className="divide-y divide-line" aria-label="Tarefas atrasadas">{d.overdue.map(taskLine)}</ul></>}
          {d.upcoming.length ? <ul className="mt-2 divide-y divide-line" aria-label="Próximos prazos">{d.upcoming.map(taskLine)}</ul> : <p className="mt-2 text-sm text-fg-muted">Nenhum prazo nos próximos 7 dias.</p>}
        </Card>
        <Card padding="md">
          <p className="font-medium">Notificações importantes</p>
          {d.notifications.length ? <ul className="mt-2 flex flex-col gap-1.5 text-sm" aria-label="Notificações não lidas">{d.notifications.map((n) => <li key={n.id}><a className="hover:underline" href={n.href ?? "#"}>{n.title}</a><span className="block text-[11px] text-fg-subtle">{new Date(n.createdAt).toLocaleString("pt-BR")}</span></li>)}</ul> : <p className="mt-2 text-sm text-fg-muted">Nada pendente.</p>}
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => go("notificacoes")}>Ver histórico</Button>
        </Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Card padding="md">
          <p className="font-medium">Projetos ativos</p>
          {d.activeProjects.length ? <ul className="mt-2 flex flex-col gap-2" aria-label="Projetos ativos">{d.activeProjects.map((p) => <li key={p.id}><a className="text-sm hover:underline" href={`/projetos/${p.id}?tab=tarefas`}>{p.name}</a><div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 rounded-full bg-ink-700"><div className="h-1.5 rounded-full bg-success" style={{ width: `${p.tasks.total ? (p.tasks.done / p.tasks.total) * 100 : 0}%` }} /></div><span className="text-[11px] tabular-nums text-fg-subtle">{p.tasks.done}/{p.tasks.total} tarefas</span></div></li>)}</ul> : <p className="mt-2 text-sm text-fg-muted">Nenhum projeto ativo.</p>}
        </Card>
        <Card padding="md">
          <p className="font-medium">Vídeos em produção <Badge tone="neutral">{d.production.count}</Badge></p>
          {d.production.items.length ? <ul className="mt-2 flex flex-col gap-1 text-sm" aria-label="Vídeos em produção">{d.production.items.map((i) => <li key={i.id} className="flex justify-between gap-2"><button type="button" className="truncate text-left hover:underline" onClick={() => go("editorial", { conteudo: i.id })}>{i.title}</button><span className="shrink-0 text-[11px] text-fg-subtle">{i.channel.name}</span></li>)}</ul> : <p className="mt-2 text-sm text-fg-muted">Nada em produção no calendário editorial.</p>}
          <p className="mt-3 font-medium">Publicações</p>
          {d.publications.items.length ? <ul className="mt-1 flex flex-col gap-1 text-sm" aria-label="Publicações">{d.publications.items.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-1"><span className="truncate">{i.title}</span><span className="flex items-center gap-1 text-[11px] text-fg-subtle">{i.publishState === "scheduled" && i.scheduledFor ? new Date(i.scheduledFor).toLocaleDateString("pt-BR") : dmy(i.plannedDate)}<PublishBadge s={i.youtubeVideoId ? i.publishState : "planned"} /></span></li>)}</ul> : <p className="mt-1 text-sm text-fg-muted">Nenhuma publicação planejada.</p>}
        </Card>
        <Card padding="md">
          <p className="font-medium">Atividades dos agentes</p>
          {d.agentActivity.length ? <ul className="mt-2 flex flex-col gap-1.5 text-sm" aria-label="Atividades dos agentes">{d.agentActivity.map((x) => <li key={x.id}><a className="hover:underline" href={x.href}>{x.agent}: {x.title}</a><span className={cn("block text-[11px]", x.status === "failed" ? "text-danger" : "text-fg-subtle")}>{x.statusLabel}{x.error ? ` — ${x.error.slice(0, 80)}` : ""} · {new Date(x.at).toLocaleString("pt-BR")}</span></li>)}</ul> : <p className="mt-2 text-sm text-fg-muted">Nenhuma tarefa com agentes ainda.</p>}
          <p className="mt-3 font-medium">Próximos eventos</p>
          {d.events.length ? <ul className="mt-1 flex flex-col gap-1 text-sm">{d.events.map((e) => <li key={e.id} className="flex justify-between gap-2"><span className="truncate">{e.title}</span><span className="shrink-0 text-[11px] text-fg-subtle">{dmy(e.date)} {e.time ?? ""}</span></li>)}</ul> : <p className="mt-1 text-sm text-fg-muted">Nenhum evento nos próximos 7 dias.</p>}
        </Card>
      </div>
    </div>
  );
}

/** Tarefas em várias visualizações sobre os mesmos dados. */
export function TasksArea({ onOpen, initialMode, projectId }: { onOpen: (id: string) => void; initialMode?: string | null; projectId?: string }) {
  const [mode, setMode] = useState(initialMode ?? "lista");
  const [f, setF] = useState<TaskFilters>(projectId ? { projectId } : {});
  const [newTask, setNewTask] = useState(false);
  const [sigma, setSigma] = useState(false);
  const modes: { k: string; l: string; icon: React.ReactNode }[] = [
    { k: "lista", l: "Lista", icon: <List size={14} /> }, { k: "kanban", l: "Kanban", icon: <Kanban size={14} /> }, { k: "calendario", l: "Calendário", icon: <CalendarDays size={14} /> },
    { k: "timeline", l: "Linha do tempo", icon: <GanttChart size={14} /> }, ...(projectId ? [] : [{ k: "projetos", l: "Por projeto", icon: <Folder size={14} /> }]), { k: "canais", l: "Por canal", icon: <Tv size={14} /> },
  ];
  return (
    <div className="flex flex-col gap-3" data-testid="tasks-area">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Visualização das tarefas">
          {modes.map(({ k, l, icon }) => <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm", mode === k ? "bg-ink-700 text-fg" : "text-fg-muted hover:text-fg")}>{icon}{l}</button>)}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" leftIcon={<Sparkles size={15} />} onClick={() => setSigma(true)}>Pedir ao Sigma para distribuir</Button>
          <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setNewTask(true)}>Nova tarefa</Button>
        </div>
      </div>
      {mode !== "calendario" && <TaskFiltersBar f={f} onChange={(x) => setF(projectId ? { ...x, projectId } : x)} hideProject={Boolean(projectId)} />}
      {mode === "lista" && <ListView f={f} onOpen={onOpen} />}
      {mode === "kanban" && <KanbanView f={f} onOpen={onOpen} />}
      {mode === "calendario" && <ProjectCalendar projectId={projectId} onOpen={onOpen} />}
      {mode === "timeline" && <TimelineView f={f} onOpen={onOpen} />}
      {mode === "projetos" && <GroupView f={f} by="project" onOpen={onOpen} />}
      {mode === "canais" && <GroupView f={f} by="channel" onOpen={onOpen} />}
      <NewTaskDialog open={newTask} onClose={() => setNewTask(false)} defaults={projectId ? { projectId } : undefined} onCreated={(t) => onOpen(t.id)} />
      <SigmaDistribution open={sigma} onClose={() => setSigma(false)} projectId={projectId} />
    </div>
  );
}
function ProjectCalendar({ projectId, onOpen }: { projectId?: string; onOpen: (id: string) => void }) {
  return <AgendaView projectId={projectId} onOpenTask={onOpen} onOpenContent={(id) => (window.location.href = `/workspace?view=editorial&conteudo=${id}`)} />;
}

/* ---------------- Notificações ---------------- */
function NotificationsView() {
  const [unread, setUnread] = useState(false);
  const [kind, setKind] = useState<NotificationCategory | "">("");
  const [limit, setLimit] = useState(50);
  const settings = useSettings();
  const q = useQuery({ queryKey: ["hub", "notifications", unread, kind, limit], queryFn: () => hubApi.notifications({ unread: unread ? "1" : undefined, category: kind || undefined, limit }) });
  const mark = useHubMutation((p: { ids?: string[]; all?: boolean }) => hubApi.markRead(p));
  const ch = settings.data?.notificationChannels;
  return (
    <div className="flex flex-col gap-3" data-testid="notifications">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Field id="nt-kind" label="Categoria" className="w-52"><Sel id="nt-kind" value={kind} onChange={(e) => setKind(e.target.value as NotificationCategory | "")}><option value="">Todas</option>{NOTIFICATION_CATEGORIES.map((c) => <option key={c} value={c}>{NOTIFICATION_CATEGORY_LABELS[c].label}</option>)}</Sel></Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />Só não lidas</label>
        </div>
        <div className="flex items-center gap-2">
          <a href="/conta?aba=preferencias#notificacoes" className="text-xs text-fg-muted underline-offset-2 hover:text-fg hover:underline">Preferências de notificação</a>
          <Button size="sm" variant="ghost" loading={mark.isPending} onClick={() => mark.mutate({ all: true })}>Marcar todas como lidas</Button>
        </div>
      </div>
      {ch && <p className="text-[11px] text-fg-subtle">Avisos aparecem aqui, na plataforma. Telegram: {ch.telegram.configured ? "ativo" : `não configurado (${ch.telegram.reason})`}. E-mail: {ch.email.configured ? "ativo" : `não configurado (${ch.email.reason})`}</p>}
      {q.isLoading ? <LoadingState /> : q.isError ? <ErrorState description={errorMessage(q.error)} /> : !q.data!.length ? <EmptyState icon={<Bell size={20} />} title="Nenhuma notificação" description="Prazos, lembretes, resultados de agentes e aprovações aparecem aqui." /> : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Histórico de notificações">
          {q.data!.map((n) => (
            <li key={n.id} className={cn("flex items-start gap-3 p-3", !n.read && "bg-ink-850")} data-testid="notification">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <a className="text-sm font-medium hover:underline" href={n.href ?? "#"} onClick={() => !n.read && mark.mutate({ ids: [n.id] })}>{n.title}</a>
                {n.body && <p className="text-xs text-fg-muted">{n.body}</p>}
                <p className="text-[11px] text-fg-subtle">{new Date(n.createdAt).toLocaleString("pt-BR")}{n.project ? ` · ${n.project.name}` : ""}</p>
              </div>
              {!n.read && <Button size="sm" variant="ghost" onClick={() => mark.mutate({ ids: [n.id] })}>Marcar como lida</Button>}
            </li>
          ))}
        </ul>
      )}
      {q.data && q.data.length >= limit && <Button variant="ghost" onClick={() => setLimit(limit + 50)}>Carregar mais</Button>}
    </div>
  );
}

/* ---------------- Ajustes ---------------- */
const TIMEZONES = ["America/Sao_Paulo", "America/Manaus", "America/Fortaleza", "America/Recife", "America/Belem", "America/Cuiaba", "America/Porto_Velho", "America/Rio_Branco", "America/Noronha", "Europe/Lisbon", "America/New_York", "America/Los_Angeles", "America/Mexico_City", "America/Argentina/Buenos_Aires", "Europe/London", "UTC"];
function SettingsView() {
  const st = useStatuses();
  const settings = useSettings();
  const [nw, setNw] = useState({ label: "", category: "in_progress" as StatusCategory, color: "#338ced" });
  const [rm, setRm] = useState<{ id: string; label: string } | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const create = useHubMutation(() => hubApi.createStatus(nw));
  const upd = useHubMutation((p: { id: string; label?: string; color?: string; category?: string }) => hubApi.updateStatus(p.id, p));
  const order = useHubMutation((ids: string[]) => hubApi.orderStatuses(ids));
  const remove = useHubMutation(() => hubApi.removeStatus(rm!.id, moveTo));
  const tz = useHubMutation((timezone: string) => hubApi.updateSettings({ timezone }));
  const list = st.data ?? [];
  const err = create.error ?? upd.error ?? order.error ?? remove.error ?? tz.error;
  const swap = (i: number, j: number) => { const ids = list.map((s) => s.id); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; order.mutate(ids); };
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]" data-testid="settings">
      <Card padding="md">
        <p className="font-medium">Status das tarefas</p>
        <p className="mt-1 text-xs text-fg-muted">A categoria dá o significado do status em todas as visualizações (concluir, cancelar, revisão…). Mudanças valem para todas as tarefas nesse status.</p>
        <ul className="mt-3 flex flex-col gap-2" aria-label="Status">
          {list.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2" data-testid="status-row">
              <input type="color" aria-label={`Cor de ${s.label}`} value={s.color} onChange={(e) => upd.mutate({ id: s.id, color: e.target.value })} className="h-8 w-10 rounded border border-line bg-transparent" />
              <Input aria-label={`Nome do status ${s.label}`} defaultValue={s.label} className="h-8 w-48" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.label && upd.mutate({ id: s.id, label: e.target.value.trim() })} />
              <Sel aria-label={`Categoria de ${s.label}`} className="h-8 w-44" value={s.category} onChange={(e) => upd.mutate({ id: s.id, category: e.target.value })}>{STATUS_CATEGORIES.map((c) => <option key={c} value={c}>{STATUS_CATEGORY_LABEL[c]}</option>)}</Sel>
              <span className="text-xs text-fg-subtle">{s.tasks} tarefa(s)</span>
              <span className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" aria-label={`Subir ${s.label}`} disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</Button>
                <Button size="sm" variant="ghost" aria-label={`Descer ${s.label}`} disabled={i === list.length - 1} onClick={() => swap(i, i + 1)}>↓</Button>
                <Button size="sm" variant="ghost" onClick={() => { setRm(s); setMoveTo(list.find((x) => x.id !== s.id && x.category === s.category)?.id ?? list.find((x) => x.id !== s.id)!.id); }}>Remover</Button>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field id="ns-label" label="Novo status" className="w-48"><Input id="ns-label" value={nw.label} onChange={(e) => setNw({ ...nw, label: e.target.value })} placeholder="Ex.: Gravação" /></Field>
          <Field id="ns-cat" label="Categoria" className="w-44"><Sel id="ns-cat" value={nw.category} onChange={(e) => setNw({ ...nw, category: e.target.value as StatusCategory })}>{STATUS_CATEGORIES.map((c) => <option key={c} value={c}>{STATUS_CATEGORY_LABEL[c]}</option>)}</Sel></Field>
          <input type="color" aria-label="Cor do novo status" value={nw.color} onChange={(e) => setNw({ ...nw, color: e.target.value })} className="h-9 w-12 rounded border border-line bg-transparent" />
          <Button disabled={!nw.label.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: () => setNw({ ...nw, label: "" }) })}>Adicionar status</Button>
        </div>
        {err && <InlineAlert className="mt-2">{errorMessage(err)}</InlineAlert>}
      </Card>
      <Card padding="md">
        <p className="font-medium">Fuso horário</p>
        <p className="mt-1 text-xs text-fg-muted">Define “hoje”, os atrasos, a agenda e o horário dos lembretes.</p>
        <Sel aria-label="Fuso horário" className="mt-2" value={settings.data?.timezone ?? ""} onChange={(e) => tz.mutate(e.target.value)}>{[...new Set([settings.data?.timezone, ...TIMEZONES].filter(Boolean))].map((z) => <option key={z} value={z!}>{z}</option>)}</Sel>
      </Card>
      <ConfirmDialog open={Boolean(rm)} onClose={() => setRm(null)} title={`Remover “${rm?.label}”?`} confirmLabel="Remover" loading={remove.isPending} onConfirm={() => remove.mutate(undefined, { onSuccess: () => setRm(null) })}
        description={rm ? <span className="flex flex-col gap-2"><span>As tarefas nesse status vão para o status escolhido; nada é excluído.</span><Field id="rm-to" label="Mover tarefas para"><Sel id="rm-to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>{list.filter((x) => x.id !== rm.id).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Sel></Field></span> : null} />
    </div>
  );
}

/** SEO Master Workspace: central de organização e produtividade. */
export function WorkspaceHub({ params, onNavigate }: { params: HubParams; onNavigate: (href: string) => void }) {
  const view = params.view ?? "painel";
  const [open, setOpen] = useState<string | null>(params.tarefa ?? null);
  useEffect(() => setOpen(params.tarefa ?? null), [params.tarefa]);
  const [search, setSearch] = useState("");
  const results = useQuery({ queryKey: ["hub", "search", search], queryFn: () => hubApi.search(search), enabled: search.trim().length >= 2 });
  const go = (v: string, extra: Record<string, string> = {}) => onNavigate(`/workspace?${new URLSearchParams({ view: v, ...extra })}`);
  const openTask = (id: string) => setOpen(id);
  const tabs = [{ id: "painel", label: "Painel" }, { id: "tarefas", label: "Tarefas" }, { id: "agenda", label: "Agenda" }, { id: "editorial", label: "Calendário editorial" }, { id: "notificacoes", label: "Notificações" }, { id: "ajustes", label: "Ajustes" }];
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><LayoutGrid size={20} className="text-brand" /><h1 className="text-2xl font-semibold tracking-tight">SEO Master Workspace</h1></div>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">Tarefas, agenda e calendário editorial dos seus canais, com os agentes executando o que você delegar.</p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search size={14} className="absolute left-2.5 top-3 text-fg-subtle" />
          <Input aria-label="Pesquisar no Workspace" placeholder="Pesquisar tarefas, eventos e conteúdos…" className="h-9 pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search.trim().length >= 2 && (
            <div className="absolute right-0 z-30 mt-1 w-full rounded-md border border-line bg-ink-850 p-2 shadow-lg" data-testid="hub-search">
              {results.isLoading ? <p className="text-xs text-fg-muted">Buscando…</p> : (
                <>
                  {[["Tarefas", results.data?.tasks.map((t) => ({ id: t.id, title: t.title, sub: t.dueDate ? dmy(t.dueDate) : "", act: () => { setSearch(""); openTask(t.id); } })) ?? []], ["Eventos", results.data?.events.map((e) => ({ id: e.id, title: e.title, sub: new Date(e.startAt).toLocaleDateString("pt-BR"), act: () => { setSearch(""); onNavigate(e.href); } })) ?? []], ["Conteúdos planejados", results.data?.contents.map((c) => ({ id: c.id, title: c.title, sub: dmy(c.plannedDate), act: () => { setSearch(""); onNavigate(c.href); } })) ?? []]].map(([label, xs]) => (xs as { id: string; title: string; sub: string; act: () => void }[]).length ? (
                    <div key={label as string} className="mb-1"><p className="text-[11px] uppercase tracking-wide text-fg-subtle">{label as string}</p><ul>{(xs as { id: string; title: string; sub: string; act: () => void }[]).map((x) => <li key={x.id}><button type="button" className="flex w-full justify-between gap-2 rounded px-1 py-1 text-left text-sm hover:bg-ink-700" onClick={x.act}><span className="truncate">{x.title}</span><span className="shrink-0 text-[11px] text-fg-subtle">{x.sub}</span></button></li>)}</ul></div>
                  ) : null)}
                  {!results.data?.tasks.length && !results.data?.events.length && !results.data?.contents.length && <p className="text-xs text-fg-muted">Nada encontrado.</p>}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <Tabs className="mt-4" items={tabs} value={view} onChange={(v) => go(v)} />
      <div className="mt-4">
        {view === "painel" && <Dashboard onOpen={openTask} go={go} />}
        {view === "tarefas" && <TasksArea onOpen={openTask} initialMode={params.modo} />}
        {view === "agenda" && <AgendaView onOpenTask={openTask} onOpenContent={(id) => go("editorial", { conteudo: id })} initialEvent={params.evento} />}
        {view === "editorial" && <EditorialView onOpenTask={openTask} openId={params.conteudo} />}
        {view === "notificacoes" && <NotificationsView />}
        {view === "ajustes" && <SettingsView />}
      </div>
      {open && <TaskPanel key={open} id={open} onOpen={openTask} onClose={() => { setOpen(null); if (params.tarefa) onNavigate(`/workspace?view=${view}`); }} />}
    </div>
  );
}

