"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EVENT_KINDS, EVENT_KIND_LABEL, type CalendarItemDTO, type Recurrence } from "@seo-master/contracts";
import { Button, ConfirmDialog, Dialog, ErrorState, Field, InlineAlert, Input, LoadingState, SegmentedControl, Textarea, cn, errorMessage } from "@seo-master/ui";
import { ChevronLeft, ChevronRight, Plus } from "@seo-master/ui/icons";
import { addDays, dmy, fmtTimeIn, hubApi, localToIso, monthGrid, useHubMutation, useRefs, useSettings, weekdayOf } from "./api";
import { RecurrenceFields, Sel } from "./TaskPanel";

const KIND_STYLE: Record<string, string> = {
  task: "border-l-[#338ced]", recurring_task: "border-l-[#338ced] border-dashed opacity-70", agent_task: "border-l-[#7c6cf0]", sigma_task: "border-l-[#7c6cf0]", project_due: "border-l-[#d9a23a]",
  event: "border-l-[#2fa36b]", editorial: "border-l-[#d71920] border-dashed", publication: "border-l-[#d71920]",
};
const KIND_LABEL: Record<string, string> = { task: "Tarefa", recurring_task: "Recorrência prevista", agent_task: "Tarefa de agente", sigma_task: "Plano do Sigma", project_due: "Prazo de projeto", event: "Evento", editorial: "Publicação planejada", publication: "Publicação confirmada" };
const WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function Item({ i, onOpen, compact }: { i: CalendarItemDTO; onOpen: (i: CalendarItemDTO) => void; compact?: boolean }) {
  return (
    <button type="button" draggable={i.movable} onDragStart={(e) => e.dataTransfer.setData("application/json", JSON.stringify(i))} onClick={() => onOpen(i)}
      title={`${KIND_LABEL[i.kind]} · ${i.title}${i.status ? ` · ${i.status}` : ""}`} data-testid="cal-item" data-kind={i.kind}
      className={cn("w-full truncate rounded border-l-[3px] bg-ink-800 px-1.5 py-0.5 text-left text-[11px] hover:bg-ink-700", KIND_STYLE[i.kind], i.done && "text-fg-subtle line-through")}>
      {i.time && <span className="mr-1 tabular-nums text-fg-subtle">{i.time}</span>}{compact ? i.title.slice(0, 40) : i.title}
    </button>
  );
}

/** Agenda: tarefas com prazo, recorrências previstas, eventos, calendário editorial e prazos de projetos. */
export function AgendaView({ onOpenTask, onOpenContent, channelId, projectId, initialEvent }: { onOpenTask: (id: string) => void; onOpenContent: (id: string) => void; channelId?: string; projectId?: string; initialEvent?: string | null }) {
  const settings = useSettings();
  const tz = settings.data?.timezone ?? "America/Sao_Paulo";
  const today = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()), [tz]);
  const [mode, setMode] = useState<"month" | "week" | "day">("month");
  const [anchor, setAnchor] = useState<string | null>(null);
  const a = anchor ?? today;
  const weekStart = settings.data?.weekStart ?? 1;
  const range = useMemo(() => {
    if (mode === "month") { const g = monthGrid(a.slice(0, 7), weekStart); return { from: g[0]!, to: g.at(-1)!, days: g }; }
    if (mode === "week") { const s = addDays(a, -((weekdayOf(a) - weekStart + 7) % 7)); const d = Array.from({ length: 7 }, (_, i) => addDays(s, i)); return { from: d[0]!, to: d[6]!, days: d }; }
    return { from: a, to: a, days: [a] };
  }, [a, mode, weekStart]);
  const q = useQuery({ queryKey: ["hub", "calendar", range.from, range.to, channelId ?? "", projectId ?? ""], queryFn: () => hubApi.calendar({ from: range.from, to: range.to, channelId, projectId }) });
  const [evt, setEvt] = useState<{ id?: string; occurrenceDate?: string | null; date: string } | null>(initialEvent ? { id: initialEvent, date: today } : null);
  const moveTask = useHubMutation((p: { id: string; date: string }) => hubApi.update(p.id, { dueDate: p.date }));
  const moveEditorial = useHubMutation((p: { id: string; date: string }) => hubApi.updateEditorial(p.id, { plannedDate: p.date }));
  const moveEvent = useHubMutation(async (p: { i: CalendarItemDTO; date: string }) => {
    const e = await hubApi.event(p.i.sourceId!);
    const delta = Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${p.i.date}T00:00:00Z`);
    const dur = Date.parse(e.endAt) - Date.parse(e.startAt);
    if (p.i.occurrenceDate) {
      const occStart = localToIso(p.date, p.i.time ?? "00:00", tz);
      return hubApi.updateEvent(e.id, { scope: "occurrence", occurrenceDate: p.i.occurrenceDate, startAt: occStart, endAt: new Date(Date.parse(occStart) + dur).toISOString() });
    }
    return hubApi.updateEvent(e.id, { scope: "series", startAt: new Date(Date.parse(e.startAt) + delta).toISOString(), endAt: new Date(Date.parse(e.endAt) + delta).toISOString() });
  });
  const drop = (date: string) => (e: React.DragEvent) => {
    e.preventDefault();
    const i = JSON.parse(e.dataTransfer.getData("application/json") || "null") as CalendarItemDTO | null;
    if (!i || !i.movable || i.date === date) return;
    if (i.kind === "task") moveTask.mutate({ id: i.sourceId!, date });
    else if (i.kind === "editorial") moveEditorial.mutate({ id: i.sourceId!, date });
    else if (i.kind === "event") moveEvent.mutate({ i, date });
  };
  const open = (i: CalendarItemDTO) => {
    if ((i.kind === "task" || i.kind === "recurring_task") && i.sourceId) onOpenTask(i.sourceId);
    else if ((i.kind === "editorial" || i.kind === "publication") && i.sourceId) onOpenContent(i.sourceId);
    else if (i.kind === "event") setEvt({ id: i.sourceId!, occurrenceDate: i.occurrenceDate, date: i.date });
    else window.location.href = i.href;
  };
  const items = q.data ?? [];
  const byDay = (d: string) => items.filter((i) => i.date === d || (i.endDate && i.date < d && i.endDate >= d && i.kind === "event"));
  const step = (n: number) => setAnchor(mode === "month" ? `${addDays(`${a.slice(0, 7)}-15`, n * 30).slice(0, 7)}-01` : addDays(a, n * (mode === "week" ? 7 : 1)));
  const title = mode === "month" ? new Date(`${a.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) : mode === "week" ? `${dmy(range.from)} – ${dmy(range.to)}` : new Date(`${a}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
  const err = moveTask.error ?? moveEditorial.error ?? moveEvent.error;
  return (
    <div className="flex flex-col gap-3" data-testid="agenda">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label="Anterior" onClick={() => step(-1)}><ChevronLeft size={16} /></Button>
          <Button size="sm" variant="ghost" onClick={() => setAnchor(null)}>Hoje</Button>
          <Button size="sm" variant="ghost" aria-label="Próximo" onClick={() => step(1)}><ChevronRight size={16} /></Button>
          <p className="ml-2 text-sm font-medium capitalize" data-testid="agenda-title">{title}</p>
        </div>
        <div className="flex items-end gap-2">
          <SegmentedControl label="Visualização" value={mode} onChange={setMode} options={[{ value: "day", label: "Dia" }, { value: "week", label: "Semana" }, { value: "month", label: "Mês" }]} />
          <Button variant="primary" leftIcon={<Plus size={15} />} onClick={() => setEvt({ date: mode === "day" ? a : today })}>Novo evento</Button>
        </div>
      </div>
      <p className="text-[11px] text-fg-subtle">Horários no fuso {tz}. Arraste tarefas, eventos e publicações planejadas para outro dia. Publicações confirmadas vêm do YouTube e não podem ser movidas aqui.</p>
      {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      {q.isLoading ? <LoadingState /> : q.isError ? <ErrorState description={errorMessage(q.error)} /> : mode === "month" ? (
        <div className="overflow-x-auto">
          <div className="grid min-w-[700px] grid-cols-7 overflow-hidden rounded-lg border border-line" role="grid" aria-label="Calendário mensal">
            {range.days.slice(0, 7).map((d) => <div key={`h${d}`} className="border-b border-line bg-ink-900 px-2 py-1 text-[11px] text-fg-subtle">{WD[weekdayOf(d)]}</div>)}
            {range.days.map((d) => {
              const list = byDay(d);
              return (
                <div key={d} role="gridcell" aria-label={dmy(d)} data-day={d} onDragOver={(e) => e.preventDefault()} onDrop={drop(d)} className={cn("min-h-24 border-b border-r border-line p-1", d.slice(0, 7) !== a.slice(0, 7) && "bg-ink-950/60", d === today && "bg-brand-soft")}>
                  <div className="flex items-center justify-between"><span className={cn("text-[11px]", d === today ? "font-semibold text-fg" : "text-fg-subtle")}>{Number(d.slice(8))}</span><button type="button" aria-label={`Novo evento em ${dmy(d)}`} className="rounded px-1 text-fg-subtle opacity-0 hover:bg-ink-700 hover:text-fg focus:opacity-100 [div:hover>&]:opacity-100" onClick={() => setEvt({ date: d })}>+</button></div>
                  <div className="mt-0.5 flex flex-col gap-0.5">{list.slice(0, 3).map((i) => <Item key={i.id} i={i} onOpen={open} compact />)}{list.length > 3 && <button type="button" className="text-left text-[11px] text-fg-subtle hover:underline" onClick={() => { setAnchor(d); setMode("day"); }}>+{list.length - 3} mais</button>}</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className={cn("grid gap-2", mode === "week" ? "md:grid-cols-7" : "grid-cols-1")}>
          {range.days.map((d) => (
            <section key={d} aria-label={dmy(d)} data-day={d} onDragOver={(e) => e.preventDefault()} onDrop={drop(d)} className={cn("flex min-h-32 flex-col gap-1 rounded-lg border p-2", d === today ? "border-brand-line" : "border-line")}>
              <header className="flex items-center justify-between text-xs"><span className="text-fg-muted">{WD[weekdayOf(d)]} {dmy(d).slice(0, 5)}</span><button type="button" aria-label={`Novo evento em ${dmy(d)}`} className="rounded px-1 text-fg-subtle hover:bg-ink-700" onClick={() => setEvt({ date: d })}>+</button></header>
              {byDay(d).map((i) => <Item key={i.id} i={i} onOpen={open} />)}
              {byDay(d).length === 0 && mode === "day" && <p className="text-sm text-fg-muted">Nada agendado.</p>}
            </section>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-[11px] text-fg-subtle" aria-label="Legenda">{Object.entries(KIND_LABEL).map(([k, l]) => <span key={k} className={cn("border-l-[3px] pl-1", KIND_STYLE[k])}>{l}</span>)}</div>
      {evt && <EventDialog key={`${evt.id ?? "new"}-${evt.occurrenceDate ?? ""}-${evt.date}`} tz={tz} init={evt} channelId={channelId} onClose={() => setEvt(null)} />}
    </div>
  );
}

function EventDialog({ tz, init, onClose, channelId }: { tz: string; init: { id?: string; occurrenceDate?: string | null; date: string }; onClose: () => void; channelId?: string }) {
  const refs = useRefs();
  const existing = useQuery({ queryKey: ["hub", "event", init.id], queryFn: () => hubApi.event(init.id!), enabled: Boolean(init.id) });
  const [f, setF] = useState({ title: "", description: "", kind: "event" as (typeof EVENT_KINDS)[number], date: init.date, start: "10:00", end: "11:00", allDay: false, projectId: "", channelId: channelId ?? "", recurrence: null as Recurrence | null, reminderMinutes: "" as string | number });
  const [scope, setScope] = useState<"series" | "occurrence">(init.occurrenceDate ? "occurrence" : "series");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const e = existing.data;
    if (!e) return;
    const s = new Date(e.startAt), en = new Date(e.endAt);
    const day = init.occurrenceDate ?? new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(s);
    setF({ title: e.title, description: e.description, kind: e.kind, date: init.occurrenceDate ? init.date : day, start: fmtTimeIn(e.startAt, tz), end: fmtTimeIn(e.endAt, tz), allDay: e.allDay, projectId: e.project?.id ?? "", channelId: e.channel?.id ?? "", recurrence: e.recurrence, reminderMinutes: e.reminderMinutes ?? "" });
    void en;
  }, [existing.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const payload = () => {
    const startAt = localToIso(f.date, f.allDay ? "00:00" : f.start, tz), endAt = localToIso(f.date, f.allDay ? "23:59" : f.end, tz);
    return { title: f.title.trim(), description: f.description, kind: f.kind, startAt, endAt, allDay: f.allDay, projectId: f.projectId || null, channelId: f.channelId || null, recurrence: f.recurrence, reminderMinutes: f.reminderMinutes === "" ? null : Number(f.reminderMinutes) };
  };
  const save = useHubMutation(() => {
    const p = payload();
    if (!init.id) return hubApi.createEvent(p);
    if (scope === "occurrence" && init.occurrenceDate) return hubApi.updateEvent(init.id, { scope, occurrenceDate: init.occurrenceDate, startAt: p.startAt, endAt: p.endAt });
    return hubApi.updateEvent(init.id, { ...p, scope: "series" });
  });
  const del = useHubMutation(() => hubApi.removeEvent(init.id!, scope === "occurrence" ? init.occurrenceDate ?? undefined : undefined));
  const recurring = Boolean(existing.data?.recurrence);
  return (
    <Dialog open onClose={onClose} title={init.id ? "Evento" : "Novo evento"} className="sm:max-w-xl"
      footer={<>{init.id && <Button variant="ghost" onClick={() => setConfirm(true)}>Excluir</Button>}<Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={f.title.trim().length < 2 || (!f.allDay && f.end < f.start)} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Salvar</Button></>}>
      {init.id && existing.isLoading ? <LoadingState /> : (
        <div className="flex flex-col gap-3" data-testid="event-dialog">
          {recurring && init.occurrenceDate && (
            <SegmentedControl label="Aplicar a" value={scope} onChange={setScope} options={[{ value: "occurrence", label: `Só ${dmy(init.occurrenceDate)}` }, { value: "series", label: "Toda a série" }]} />
          )}
          <Field id="ev-title" label="Título"><Input id="ev-title" value={f.title} disabled={scope === "occurrence"} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field id="ev-kind" label="Tipo" className="sm:col-span-2"><Sel id="ev-kind" value={f.kind} disabled={scope === "occurrence"} onChange={(e) => setF({ ...f, kind: e.target.value as "event" })}>{EVENT_KINDS.map((k) => <option key={k} value={k}>{EVENT_KIND_LABEL[k]}</option>)}</Sel></Field>
            <Field id="ev-date" label="Data" className="sm:col-span-2"><Input id="ev-date" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            {!f.allDay && <Field id="ev-start" label="Início" className="sm:col-span-2"><Input id="ev-start" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>}
            {!f.allDay && <Field id="ev-end" label="Fim" className="sm:col-span-2"><Input id="ev-end" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} />Dia inteiro</label>
          {scope === "series" && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field id="ev-proj" label="Projeto"><Sel id="ev-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
                <Field id="ev-ch" label="Canal"><Sel id="ev-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
                <Field id="ev-rem" label="Lembrete"><Sel id="ev-rem" value={f.reminderMinutes} onChange={(e) => setF({ ...f, reminderMinutes: e.target.value })}><option value="">Sem lembrete</option><option value={0}>Na hora</option><option value={15}>15 min antes</option><option value={60}>1 h antes</option><option value={1440}>1 dia antes</option></Sel></Field>
              </div>
              <RecurrenceFields value={f.recurrence} onChange={(r) => setF({ ...f, recurrence: r })} />
              <Field id="ev-desc" label="Descrição"><Textarea id="ev-desc" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            </>
          )}
          <p className="text-[11px] text-fg-subtle">Fuso: {tz}. Lembretes aparecem nas notificações da plataforma.</p>
          {(save.error ?? del.error) && <InlineAlert>{errorMessage(save.error ?? del.error)}</InlineAlert>}
        </div>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title={scope === "occurrence" ? "Excluir esta ocorrência?" : "Excluir evento?"} description={scope === "occurrence" ? "As outras ocorrências da série continuam." : recurring ? "Todas as ocorrências da série serão excluídas." : "O evento será excluído."} confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => { setConfirm(false); onClose(); } })} />
    </Dialog>
  );
}
