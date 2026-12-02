"use client";
import { useMemo, useState } from "react";
import { TASK_KINDS, TASK_KIND_LABEL, type WorkTaskDTO } from "@seo-master/contracts";
import { Button, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, cn, errorMessage } from "@seo-master/ui";
import { ListChecks, Sparkles } from "@seo-master/ui/icons";
import { addDays, dmy, hubApi, useHubMutation, useRefs, useStatuses, useTasks, type TaskFilters } from "./api";
import { PriorityPill, Sel, StatusPill } from "./TaskPanel";

/** Filtros compartilhados por todas as visualizações (mesma consulta no servidor). */
export function TaskFiltersBar({ f, onChange, hideProject }: { f: TaskFilters; onChange: (f: TaskFilters) => void; hideProject?: boolean }) {
  const refs = useRefs();
  const st = useStatuses();
  const set = (p: TaskFilters) => onChange(Object.fromEntries(Object.entries({ ...f, ...p }).filter(([, v]) => v !== "" && v !== undefined)) as TaskFilters);
  const [more, setMore] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-ink-900 p-3" data-testid="task-filters">
      <div className="flex flex-wrap items-end gap-2">
        <Field id="tf-q" label="Pesquisar" className="min-w-48 flex-1"><Input id="tf-q" placeholder="Título ou descrição…" value={f.q ?? ""} onChange={(e) => set({ q: e.target.value })} /></Field>
        <Field id="tf-status" label="Status" className="w-44"><Sel id="tf-status" value={f.statusIds ?? ""} onChange={(e) => set({ statusIds: e.target.value })}><option value="">Todos</option>{(st.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Sel></Field>
        <Field id="tf-prio" label="Prioridade" className="w-32"><Sel id="tf-prio" value={f.priority ?? ""} onChange={(e) => set({ priority: e.target.value })}><option value="">Todas</option><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></Sel></Field>
        <Field id="tf-due" label="Prazo" className="w-40"><Sel id="tf-due" value={f.due ?? ""} onChange={(e) => set({ due: e.target.value })}><option value="">Qualquer</option><option value="overdue">Atrasadas</option><option value="today">Hoje</option><option value="week">Próximos 7 dias</option><option value="none">Sem prazo</option></Sel></Field>
        <Button size="sm" variant="ghost" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Menos filtros" : "Mais filtros"}</Button>
      </div>
      {more && (
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {!hideProject && <Field id="tf-proj" label="Projeto"><Sel id="tf-proj" value={f.projectId ?? ""} onChange={(e) => set({ projectId: e.target.value })}><option value="">Todos</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>}
          <Field id="tf-ch" label="Canal"><Sel id="tf-ch" value={f.channelId ?? ""} onChange={(e) => set({ channelId: e.target.value })}><option value="">Todos</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
          <Field id="tf-who" label="Responsável"><Sel id="tf-who" value={f.assigneeId ?? ""} onChange={(e) => set({ assigneeId: e.target.value })}><option value="">Todos</option>{(refs.members.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Sel></Field>
          <Field id="tf-agent" label="Agente"><Sel id="tf-agent" value={f.agentSlug ?? ""} onChange={(e) => set({ agentSlug: e.target.value })}><option value="">Todos</option>{(refs.agents.data ?? []).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Sel></Field>
          <Field id="tf-team" label="Equipe"><Sel id="tf-team" value={f.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value })}><option value="">Todas</option>{(refs.teams.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Sel></Field>
          <Field id="tf-kind" label="Tipo de atividade"><Sel id="tf-kind" value={f.kind ?? ""} onChange={(e) => set({ kind: e.target.value })}><option value="">Todos</option>{TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABEL[k]}</option>)}</Sel></Field>
          <Field id="tf-from" label="Prazo de"><Input id="tf-from" type="date" value={f.from ?? ""} onChange={(e) => set({ from: e.target.value })} /></Field>
          <Field id="tf-to" label="Prazo até"><Input id="tf-to" type="date" value={f.to ?? ""} onChange={(e) => set({ to: e.target.value })} /></Field>
          <Field id="tf-cfrom" label="Criadas de"><Input id="tf-cfrom" type="date" value={f.createdFrom ?? ""} onChange={(e) => set({ createdFrom: e.target.value })} /></Field>
          <Field id="tf-cto" label="Criadas até"><Input id="tf-cto" type="date" value={f.createdTo ?? ""} onChange={(e) => set({ createdTo: e.target.value })} /></Field>
          <Field id="tf-open" label="Situação"><Sel id="tf-open" value={f.status ?? ""} onChange={(e) => set({ status: e.target.value })}><option value="">Todas</option><option value="open">Abertas</option><option value="done">Concluídas</option></Sel></Field>
        </div>
      )}
    </div>
  );
}

const Meta = ({ t }: { t: WorkTaskDTO }) => (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-subtle">
    {t.dueDate && <span className={t.overdue ? "text-danger" : ""}>{t.overdue ? "Atrasada · " : ""}{dmy(t.dueDate)}{t.dueTime ? ` ${t.dueTime}` : ""}</span>}
    {t.agent && <span>🤖 {t.agent.name}</span>}
    {t.assignee && <span>👤 {t.assignee.name}</span>}
    {t.channel && <span>▶ {t.channel.name}</span>}
    {t.subtasks.total > 0 && <span>☑ {t.subtasks.done}/{t.subtasks.total}</span>}
    {t.comments > 0 && <span>💬 {t.comments}</span>}
    {t.seriesId && <span>↻</span>}
  </div>
);

/* ---------------- Lista ---------------- */
export function ListView({ f, onOpen }: { f: TaskFilters; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState("due");
  const [limit, setLimit] = useState(50);
  const q = useTasks({ ...f, sort }, limit);
  const toggle = useHubMutation((t: WorkTaskDTO) => hubApi.update(t.id, { status: t.status === "done" ? "todo" : "done" }));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const { items, total } = q.data!;
  if (!items.length) return <EmptyState icon={<ListChecks size={20} />} title="Nenhuma tarefa" description="Crie uma tarefa ou ajuste os filtros." />;
  return (
    <div className="flex flex-col gap-2" data-testid="list-view">
      <div className="flex items-center justify-between gap-2"><p className="text-xs text-fg-subtle">{total} tarefa(s)</p><Field id="lv-sort" label="Ordenar" className="w-44"><Sel id="lv-sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="due">Prazo</option><option value="priority">Prioridade</option><option value="updated">Atualização</option><option value="created">Criação</option><option value="title">Título</option></Sel></Field></div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-left text-sm" aria-label="Tarefas">
          <thead><tr className="text-xs text-fg-subtle">{["", "Tarefa", "Status", "Prioridade", "Prazo", "Projeto", "Responsável", "Progresso"].map((h, i) => <th key={i} className="whitespace-nowrap px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id} className="border-t border-line hover:bg-ink-850" data-testid="task-row">
                <td className="px-2"><input type="checkbox" aria-label={`Concluir ${t.title}`} checked={t.status === "done"} onChange={() => toggle.mutate(t)} /></td>
                <td className="max-w-80 px-2 py-1.5"><button type="button" className={cn("text-left hover:underline", t.status === "done" && "text-fg-subtle line-through")} onClick={() => onOpen(t.id)}>{t.title}</button><Meta t={t} /></td>
                <td className="px-2"><StatusPill s={t.statusInfo} /></td>
                <td className="px-2"><PriorityPill p={t.priority} /></td>
                <td className={cn("whitespace-nowrap px-2", t.overdue && "text-danger")}>{dmy(t.dueDate)}</td>
                <td className="px-2 text-xs">{t.project?.name ?? "—"}</td>
                <td className="px-2 text-xs">{t.assignee?.name ?? t.agent?.name ?? "—"}</td>
                <td className="px-2 text-xs tabular-nums">{t.progress === null ? (t.agent ? <span className="text-fg-subtle">não mensurável</span> : "—") : `${t.progress}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {items.length < total && <Button variant="ghost" onClick={() => setLimit(limit + 50)}>Carregar mais ({total - items.length})</Button>}
      {toggle.isError && <InlineAlert>{errorMessage(toggle.error)}</InlineAlert>}
    </div>
  );
}

/* ---------------- Kanban ---------------- */
export function KanbanView({ f, onOpen }: { f: TaskFilters; onOpen: (id: string) => void }) {
  const st = useStatuses();
  const q = useTasks({ ...f, sort: "position" }, 500);
  const move = useHubMutation((p: { id: string; statusId: string; position?: number }) => hubApi.update(p.id, { statusId: p.statusId, position: p.position }));
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (q.isLoading || st.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const cols = st.data ?? [];
  const items = q.data!.items;
  return (
    <div className="flex flex-col gap-2" data-testid="kanban">
      {move.isError && <InlineAlert>{errorMessage(move.error)}</InlineAlert>}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {cols.map((c) => {
          const list = items.filter((t) => t.statusInfo.id === c.id);
          return (
            <section key={c.id} aria-label={`Coluna ${c.label}`} data-testid="kanban-col"
              className={cn("flex w-72 shrink-0 flex-col gap-2 rounded-lg border bg-ink-900 p-2", over === c.id ? "border-brand-line" : "border-line")}
              onDragOver={(e) => { e.preventDefault(); setOver(c.id); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain") || drag; if (id) move.mutate({ id, statusId: c.id, position: list.length }); setDrag(null); }}>
              <header className="flex items-center justify-between px-1"><StatusPill s={c} /><span className="text-xs text-fg-subtle">{list.length}</span></header>
              {list.map((t) => (
                <article key={t.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); setDrag(t.id); }} data-testid="kanban-card"
                  className="cursor-grab rounded-md border border-line bg-ink-850 p-2 text-sm shadow-sm hover:border-line-strong active:cursor-grabbing">
                  <button type="button" className="text-left font-medium hover:underline" onClick={() => onOpen(t.id)}>{t.title}</button>
                  <div className="mt-1 flex items-center justify-between gap-2"><PriorityPill p={t.priority} />{t.progress !== null && t.status !== "done" && <span className="text-[11px] text-fg-subtle">{t.progress}%</span>}</div>
                  <Meta t={t} />
                  {/* Alternativa acessível ao arrastar */}
                  <label className="mt-1 flex items-center gap-1 text-[11px] text-fg-subtle">Mover para
                    <select aria-label={`Mover ${t.title} para`} className="rounded border border-line bg-ink-800 px-1 py-0.5 text-[11px]" value={c.id} onChange={(e) => move.mutate({ id: t.id, statusId: e.target.value })}>{cols.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
                  </label>
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- Linha do tempo ---------------- */
export function TimelineView({ f, onOpen }: { f: TaskFilters; onOpen: (id: string) => void }) {
  const q = useTasks({ ...f, sort: "due" }, 300);
  const [start, setStart] = useState<string | null>(null);
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  const items = q.data!.items.filter((t) => t.dueDate || t.startDate);
  const noDate = q.data!.items.length - items.length;
  const first = start ?? (items.length ? addDays(items.map((t) => t.startDate ?? t.dueDate!).sort()[0]!, -2) : new Date().toISOString().slice(0, 10));
  const DAYS = 42;
  const days = Array.from({ length: DAYS }, (_, i) => addDays(first, i));
  const pct = (d: string) => (Math.max(0, Math.min(DAYS, (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000)) / DAYS) * 100;
  return (
    <div className="flex flex-col gap-2" data-testid="timeline">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button size="sm" variant="ghost" onClick={() => setStart(addDays(first, -14))}>← 2 semanas</Button>
        <span className="text-xs text-fg-subtle">{dmy(days[0]!)} a {dmy(days.at(-1)!)}</span>
        <Button size="sm" variant="ghost" onClick={() => setStart(addDays(first, 14))}>2 semanas →</Button>
        {noDate > 0 && <span className="text-xs text-fg-subtle">{noDate} tarefa(s) sem datas não aparecem aqui.</span>}
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <div className="min-w-[760px]">
          <div className="grid grid-cols-[220px_1fr] border-b border-line text-[10px] text-fg-subtle">
            <div className="px-2 py-1">Tarefa</div>
            <div className="relative h-6">{days.filter((_, i) => i % 7 === 0).map((d) => <span key={d} className="absolute top-1" style={{ left: `${pct(d)}%` }}>{dmy(d).slice(0, 5)}</span>)}</div>
          </div>
          {items.length === 0 && <p className="p-4 text-sm text-fg-muted">Nenhuma tarefa com datas neste filtro.</p>}
          {items.map((t) => {
            const s = t.startDate ?? t.dueDate!, e = t.dueDate ?? t.startDate!;
            const left = pct(s), right = pct(addDays(e, 1));
            const visible = e >= days[0]! && s <= days.at(-1)!;
            return (
              <div key={t.id} className="grid grid-cols-[220px_1fr] border-b border-line last:border-0" data-testid="timeline-row">
                <button type="button" className="truncate px-2 py-1.5 text-left text-sm hover:underline" onClick={() => onOpen(t.id)} title={t.title}>{t.title}</button>
                <div className="relative h-8">
                  {visible && <div role="img" aria-label={`${t.title}: ${dmy(s)} a ${dmy(e)} · ${t.statusInfo.label}`} title={`${dmy(s)} → ${dmy(e)} · ${t.statusInfo.label}`} className="absolute top-2 h-4 rounded-[4px]" style={{ left: `${left}%`, width: `${Math.max(1.2, right - left)}%`, background: t.overdue ? "#d71920" : t.statusInfo.color, opacity: t.status === "done" ? 0.5 : 1 }} />}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Por projeto / por canal ---------------- */
export function GroupView({ f, by, onOpen }: { f: TaskFilters; by: "project" | "channel"; onOpen: (id: string) => void }) {
  const q = useTasks(f, 500);
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; items: WorkTaskDTO[] }>();
    for (const t of q.data?.items ?? []) {
      const ref = by === "project" ? t.project : t.channel;
      const k = ref?.id ?? "none";
      m.set(k, { name: ref?.name ?? (by === "project" ? "Sem projeto" : "Sem canal"), items: [...(m.get(k)?.items ?? []), t] });
    }
    return [...m.entries()].sort((a, b) => (a[0] === "none" ? 1 : b[0] === "none" ? -1 : a[1].name.localeCompare(b[1].name)));
  }, [q.data, by]);
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} />;
  if (!groups.length) return <EmptyState icon={<ListChecks size={20} />} title="Nenhuma tarefa" description="Crie uma tarefa ou ajuste os filtros." />;
  return (
    <div className="grid gap-3 lg:grid-cols-2" data-testid={`group-${by}`}>
      {groups.map(([k, g]) => {
        const done = g.items.filter((t) => t.status === "done").length, total = g.items.filter((t) => t.status !== "cancelled").length;
        return (
          <section key={k} className="rounded-lg border border-line bg-ink-900 p-3" aria-label={g.name}>
            <header className="flex items-center justify-between gap-2">
              <p className="font-medium">{k !== "none" && by === "project" ? <a className="hover:underline" href={`/projetos/${k}?tab=tarefas`}>{g.name}</a> : g.name}</p>
              <span className="text-xs text-fg-subtle">{done}/{total} concluídas</span>
            </header>
            <div className="mt-2 h-1.5 w-full rounded-full bg-ink-700"><div className="h-1.5 rounded-full bg-success" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
            <ul className="mt-2 flex flex-col divide-y divide-line">
              {g.items.slice(0, 12).map((t) => <li key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-sm"><button type="button" className={cn("truncate text-left hover:underline", t.status === "done" && "text-fg-subtle line-through")} onClick={() => onOpen(t.id)}>{t.title}</button><StatusPill s={t.statusInfo} /></li>)}
            </ul>
            {g.items.length > 12 && <p className="mt-1 text-xs text-fg-subtle">+ {g.items.length - 12} tarefa(s)</p>}
          </section>
        );
      })}
    </div>
  );
}

/* ---------------- Distribuição pelo Sigma ---------------- */
export function SigmaDistribution({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId?: string }) {
  const refs = useRefs();
  const propose = useHubMutation(() => hubApi.propose({ projectId }));
  const [pick, setPick] = useState<Record<string, string>>({});
  const [delegate, setDelegate] = useState(false);
  const apply = useHubMutation(() => hubApi.apply({ assignments: Object.entries(pick).filter(([, s]) => s).map(([taskId, agentSlug]) => ({ taskId, agentSlug })), delegate }));
  const data = propose.data;
  if (!open) return null;
  return (
    <Dialog open={open} onClose={() => { onClose(); propose.reset(); apply.reset(); }} title="Pedir ao Sigma para distribuir" className="sm:max-w-2xl"
      footer={data ? <><Button variant="ghost" onClick={onClose}>Fechar</Button><Button variant="primary" disabled={!Object.values(pick).some(Boolean)} loading={apply.isPending} onClick={() => apply.mutate(undefined)}>Aplicar distribuição</Button></> : undefined}>
      <div className="flex flex-col gap-3" data-testid="sigma-distribution">
        {!data && (
          <>
            <p className="text-sm text-fg-muted">O Sigma analisa as tarefas abertas sem agente{projectId ? " deste projeto" : ""} e sugere quem deve fazer cada uma, entre os agentes contratados. Você revisa antes de aplicar. Usa créditos de IA.</p>
            <Button variant="primary" leftIcon={<Sparkles size={15} />} loading={propose.isPending} onClick={() => propose.mutate(undefined, { onSuccess: (d) => setPick(Object.fromEntries(d.proposals.map((p) => [p.taskId, p.agentSlug ?? ""]))) })}>Gerar proposta</Button>
          </>
        )}
        {propose.isError && <InlineAlert>{errorMessage(propose.error)}</InlineAlert>}
        {data && (
          <>
            {data.notes && <p className="text-sm text-fg-muted">{data.notes}</p>}
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Proposta do Sigma">
              {data.proposals.map((p) => (
                <li key={p.taskId} className="flex flex-col gap-1 p-2 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium">{p.title}</p><p className="text-xs text-fg-subtle">{p.reason}</p></div>
                  <Sel aria-label={`Agente para ${p.title}`} className="sm:w-56" value={pick[p.taskId] ?? ""} onChange={(e) => setPick({ ...pick, [p.taskId]: e.target.value })}><option value="">Não atribuir</option>{(refs.agents.data ?? []).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Sel>
                </li>
              ))}
            </ul>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={delegate} onChange={(e) => setDelegate(e.target.checked)} />Enviar já para execução pelos agentes</label>
            {apply.data && <InlineAlert tone={apply.data.errors.length ? "warning" : "success"}>{apply.data.applied} tarefa(s) atribuída(s).{apply.data.errors.map((e) => ` ${e.message}`).join("")}</InlineAlert>}
            {apply.isError && <InlineAlert>{errorMessage(apply.error)}</InlineAlert>}
          </>
        )}
      </div>
    </Dialog>
  );
}

