"use client";
import { useEffect, useRef, useState } from "react";
import { STATUS_CATEGORY_LABEL, TASK_KINDS, TASK_KIND_LABEL, type Recurrence, type WorkStatusDTO, type WorkTaskDetailDTO, type WorkTaskDTO } from "@seo-master/contracts";
import { Badge, Button, ConfirmDialog, Dialog, Field, InlineAlert, Input, LoadingState, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Copy, Paperclip, Send, Sparkles, Trash2, X } from "@seo-master/ui/icons";
import { PRIORITY_COLOR, PRIORITY_LABEL, dmy, hubApi, useHubMutation, useRefs, useStatuses, useTask, type TaskWrite } from "./api";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;
const WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export function StatusPill({ s }: { s: { label: string; color: string } }) {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2 py-0.5 text-xs"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.label}</span>;
}
export function PriorityPill({ p }: { p: WorkTaskDTO["priority"] }) {
  return <span className="inline-flex items-center gap-1 text-xs text-fg-muted"><span className="inline-block h-2.5 w-1 rounded-sm" style={{ background: PRIORITY_COLOR[p] }} />{PRIORITY_LABEL[p]}</span>;
}

/** Recorrência: diária, semanal (dias), mensal; "a cada N" = personalizada. */
export function RecurrenceFields({ value, onChange }: { value: Recurrence | null; onChange: (r: Recurrence | null) => void }) {
  const r = value;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-2" data-testid="recurrence">
      <div className="flex flex-wrap items-end gap-2">
        <Field id="rec-freq" label="Repetir" className="w-44">
          <Sel id="rec-freq" value={r ? r.freq : ""} onChange={(e) => onChange(e.target.value ? { freq: e.target.value as Recurrence["freq"], interval: r?.interval ?? 1, weekdays: r?.weekdays ?? [], until: r?.until ?? null } : null)}>
            <option value="">Não repete</option><option value="daily">Diariamente</option><option value="weekly">Semanalmente</option><option value="monthly">Mensalmente</option>
          </Sel>
        </Field>
        {r && (
          <>
            <Field id="rec-int" label="A cada" className="w-24"><Input id="rec-int" type="number" min={1} max={365} value={r.interval} onChange={(e) => onChange({ ...r, interval: Math.max(1, Number(e.target.value) || 1) })} /></Field>
            <Field id="rec-until" label="Até (opcional)" className="w-44"><Input id="rec-until" type="date" value={r.until ?? ""} onChange={(e) => onChange({ ...r, until: e.target.value || null })} /></Field>
          </>
        )}
      </div>
      {r?.freq === "weekly" && (
        <fieldset className="flex flex-wrap gap-1" aria-label="Dias da semana">
          {WD.map((d, i) => <label key={d} className={cn("cursor-pointer rounded-md border px-2 py-1 text-xs", r.weekdays.includes(i) ? "border-brand-line bg-brand-soft" : "border-line text-fg-muted")}><input type="checkbox" className="sr-only" checked={r.weekdays.includes(i)} onChange={(e) => onChange({ ...r, weekdays: e.target.checked ? [...r.weekdays, i].sort() : r.weekdays.filter((x) => x !== i) })} />{d}</label>)}
        </fieldset>
      )}
    </div>
  );
}

/** Criação de tarefa (também usada dentro de projetos e no calendário editorial). */
export function NewTaskDialog({ open, onClose, defaults, onCreated }: { open: boolean; onClose: () => void; defaults?: TaskWrite; onCreated?: (t: WorkTaskDetailDTO) => void }) {
  const refs = useRefs();
  const statuses = useStatuses();
  const [f, setF] = useState<TaskWrite>({ priority: "medium", kind: "general", ...defaults });
  // Bloco 33 (QA-010): o formulário é reiniciado durante a renderização em que o diálogo abre,
  // não num efeito posterior — antes, a primeira renderização mostrava os valores da tarefa
  // anterior e, em máquinas lentas, a primeira digitação os gravava (ex.: prioridade "Alta").
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setF({ priority: "medium", kind: "general", ...defaults });
  }
  const create = useHubMutation(() => hubApi.create({ ...f, title: f.title?.trim() }));
  const set = (p: TaskWrite) => setF((cur) => ({ ...cur, ...p }));
  if (!open) return null;
  return (
    <Dialog open={open} onClose={onClose} title="Nova tarefa" className="sm:max-w-2xl"
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={(f.title?.trim().length ?? 0) < 2} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (t) => { onClose(); onCreated?.(t); } })}>Criar tarefa</Button></>}>
      <div className="flex flex-col gap-3" data-testid="new-task">
        <Field id="nt-title" label="Título"><Input id="nt-title" value={f.title ?? ""} onChange={(e) => set({ title: e.target.value })} autoFocus /></Field>
        <Field id="nt-desc" label="Descrição"><Textarea id="nt-desc" rows={3} value={f.description ?? ""} onChange={(e) => set({ description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="nt-kind" label="Tipo"><Sel id="nt-kind" value={f.kind} onChange={(e) => set({ kind: e.target.value })}>{TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABEL[k]}</option>)}</Sel></Field>
          <Field id="nt-prio" label="Prioridade"><Sel id="nt-prio" value={f.priority} onChange={(e) => set({ priority: e.target.value as "high" })}><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></Sel></Field>
          <Field id="nt-status" label="Status"><Sel id="nt-status" value={f.statusId ?? ""} onChange={(e) => set({ statusId: e.target.value || null })}><option value="">Padrão</option>{(statuses.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Sel></Field>
          <Field id="nt-start" label="Início"><Input id="nt-start" type="date" value={f.startDate ?? ""} onChange={(e) => set({ startDate: e.target.value || null })} /></Field>
          <Field id="nt-due" label="Prazo"><Input id="nt-due" type="date" value={f.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value || null })} /></Field>
          <Field id="nt-time" label="Horário"><Input id="nt-time" type="time" value={f.dueTime ?? ""} onChange={(e) => set({ dueTime: e.target.value || null })} /></Field>
          {!f.parentId && <Field id="nt-proj" label="Projeto"><Sel id="nt-proj" value={f.projectId ?? ""} onChange={(e) => set({ projectId: e.target.value || null })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>}
          {!f.parentId && <Field id="nt-ch" label="Canal"><Sel id="nt-ch" value={f.channelId ?? ""} onChange={(e) => set({ channelId: e.target.value || null })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>}
          <Field id="nt-who" label="Responsável"><Sel id="nt-who" value={f.assigneeId ?? ""} onChange={(e) => set({ assigneeId: e.target.value || null })}><option value="">Ninguém</option>{(refs.members.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}{m.me ? " (você)" : ""}</option>)}</Sel></Field>
          <Field id="nt-agent" label="Agente responsável"><Sel id="nt-agent" value={f.agentSlug ?? ""} onChange={(e) => set({ agentSlug: e.target.value || null })}><option value="">Nenhum</option>{(refs.agents.data ?? []).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Sel></Field>
          <Field id="nt-team" label="Equipe"><Sel id="nt-team" value={f.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value || null })}><option value="">Nenhuma</option>{(refs.teams.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Sel></Field>
          <Field id="nt-rem" label="Lembrete"><Sel id="nt-rem" value={f.reminderMinutes ?? ""} onChange={(e) => set({ reminderMinutes: e.target.value === "" ? null : Number(e.target.value) })} disabled={!f.dueDate}><option value="">Sem lembrete</option><option value={0}>No horário do prazo</option><option value={30}>30 min antes</option><option value={60}>1 h antes</option><option value={1440}>1 dia antes</option><option value={2880}>2 dias antes</option></Sel></Field>
        </div>
        {!f.parentId && <RecurrenceFields value={f.recurrence ?? null} onChange={(r) => set({ recurrence: r })} />}
        {f.recurrence && !f.dueDate && <p className="text-xs text-warning">Defina o prazo da primeira ocorrência.</p>}
        {(refs.agents.data ?? []).length === 0 && <p className="text-xs text-fg-subtle">Para atribuir a agentes, contrate-os no Marketplace.</p>}
        {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function InlineText({ value, onSave, label, multiline }: { value: string; onSave: (v: string) => void; label: string; multiline?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const P = multiline ? Textarea : Input;
  return <P aria-label={label} value={v} rows={multiline ? 4 : undefined} onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setV(e.target.value)} onBlur={() => v.trim() !== value && (multiline || v.trim().length >= 2) && onSave(v.trim())} className={multiline ? "text-sm" : "h-10 text-base font-semibold"} />;
}

/** Painel da tarefa: todos os campos, subtarefas, comentários, anexos, execução e histórico. */
export function TaskPanel({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: (id: string) => void }) {
  const q = useTask(id);
  const refs = useRefs();
  const statuses = useStatuses();
  const [tab, setTab] = useState<"detalhes" | "comentarios" | "historico">("detalhes");
  const [confirm, setConfirm] = useState(false);
  const [sub, setSub] = useState("");
  const [comment, setComment] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const save = useHubMutation((p: TaskWrite) => hubApi.update(id, p));
  const addSub = useHubMutation((title: string) => hubApi.create({ title, parentId: id }));
  const toggleSub = useHubMutation((s: WorkTaskDTO) => hubApi.update(s.id, { status: s.status === "done" ? "todo" : "done" }));
  const dup = useHubMutation(() => hubApi.duplicate(id));
  const del = useHubMutation(() => hubApi.remove(id));
  const delegate = useHubMutation(() => hubApi.delegate(id));
  const [feedback, setFeedback] = useState("");
  const approve = useHubMutation(() => hubApi.approveCore(q.data!.coreTask!.id));
  const changes = useHubMutation(() => hubApi.changesCore(q.data!.coreTask!.id, feedback));
  const cancelRun = useHubMutation(() => hubApi.cancelCore(q.data!.coreTask!.id));
  const com = useHubMutation(() => hubApi.comment(id, comment));
  const attach = useHubMutation(async (file: File) => {
    const f = await hubApi.uploadAttachment(file);
    return hubApi.update(id, { fileIds: [...(q.data?.files ?? []).map((x) => x.id), f.id] });
  });
  const err = save.error ?? addSub.error ?? dup.error ?? del.error ?? delegate.error ?? com.error ?? attach.error ?? toggleSub.error ?? approve.error ?? changes.error ?? cancelRun.error;
  const t = q.data;
  return (
    <aside className="fixed bottom-0 right-0 top-14 z-30 flex w-full flex-col border-l border-line bg-ink-900 shadow-lg sm:w-[560px]" aria-label="Tarefa" data-testid="task-panel">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-fg-subtle">{t?.parentId ? <button type="button" className="hover:underline" onClick={() => onOpen(t.parentId!)}>↑ Tarefa principal</button> : "Tarefa"}{t?.seriesId && <Badge tone="outline">Recorrente</Badge>}</div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" leftIcon={<Copy size={14} />} loading={dup.isPending} onClick={() => dup.mutate(undefined, { onSuccess: (d) => onOpen(d.id) })}>Duplicar</Button>
          {t && <a className="rounded px-2 py-1 text-xs text-fg-muted hover:bg-ink-700 hover:text-fg" href={`/automacao?aba=visao-geral&tarefa=${t.id}`} data-testid="task-automate">Automatizar</a>}
          <Button size="sm" variant="ghost" leftIcon={<Trash2 size={14} />} onClick={() => setConfirm(true)}>Excluir</Button>
          <button type="button" aria-label="Fechar" className="rounded p-1 text-fg-muted hover:bg-ink-700" onClick={onClose}><X size={16} /></button>
        </div>
      </div>
      {!t ? <LoadingState /> : (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <InlineText label="Título da tarefa" value={t.title} onSave={(v) => save.mutate({ title: v })} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusPill s={t.statusInfo} />
            <PriorityPill p={t.priority} />
            {t.overdue && <Badge tone="warning">Atrasada</Badge>}
            {t.progress !== null && <span className="text-xs text-fg-muted">{t.progress}% {t.progressSource === "subtasks" ? "(subtarefas)" : ""}</span>}
            {t.status !== "done" ? <Button size="sm" onClick={() => save.mutate({ status: "done" })}>Marcar como concluída</Button> : <Button size="sm" variant="ghost" onClick={() => save.mutate({ status: "todo" })}>Reabrir</Button>}
          </div>
          {err && <InlineAlert className="mt-2">{errorMessage(err)}</InlineAlert>}
          <div className="mt-3 flex gap-1 border-b border-line" role="tablist">
            {([["detalhes", "Detalhes"], ["comentarios", `Comentários (${t.commentList.length})`], ["historico", "Histórico"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} type="button" className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === k ? "border-brand text-fg" : "border-transparent text-fg-muted")} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          {tab === "detalhes" && (
            <div className="mt-3 flex flex-col gap-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <Field id="tp-status" label="Status"><Sel id="tp-status" value={t.statusInfo.id ?? ""} onChange={(e) => save.mutate({ statusId: e.target.value })}>{(statuses.data ?? []).map((s: WorkStatusDTO) => <option key={s.id} value={s.id}>{s.label} · {STATUS_CATEGORY_LABEL[s.category]}</option>)}</Sel></Field>
                <Field id="tp-prio" label="Prioridade"><Sel id="tp-prio" value={t.priority} onChange={(e) => save.mutate({ priority: e.target.value as "high" })}><option value="high">Alta</option><option value="medium">Média</option><option value="low">Baixa</option></Sel></Field>
                <Field id="tp-kind" label="Tipo"><Sel id="tp-kind" value={t.kind} onChange={(e) => save.mutate({ kind: e.target.value })}>{TASK_KINDS.map((k) => <option key={k} value={k}>{TASK_KIND_LABEL[k]}</option>)}</Sel></Field>
                <Field id="tp-who" label="Responsável"><Sel id="tp-who" value={t.assignee?.id ?? ""} onChange={(e) => save.mutate({ assigneeId: e.target.value || null })}><option value="">Ninguém</option>{(refs.members.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Sel></Field>
                <Field id="tp-start" label="Início"><Input id="tp-start" type="date" value={t.startDate ?? ""} onChange={(e) => save.mutate({ startDate: e.target.value || null })} /></Field>
                <Field id="tp-due" label="Prazo"><div className="flex gap-1"><Input id="tp-due" type="date" value={t.dueDate ?? ""} onChange={(e) => save.mutate({ dueDate: e.target.value || null })} /><Input aria-label="Horário do prazo" type="time" className="w-28" value={t.dueTime ?? ""} onChange={(e) => save.mutate({ dueTime: e.target.value || null })} /></div></Field>
                {!t.parentId && <Field id="tp-proj" label="Projeto"><Sel id="tp-proj" value={t.project?.id ?? ""} onChange={(e) => save.mutate({ projectId: e.target.value || null })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>}
                {!t.parentId && <Field id="tp-ch" label="Canal"><Sel id="tp-ch" value={t.channel?.id ?? ""} onChange={(e) => save.mutate({ channelId: e.target.value || null })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>}
                <Field id="tp-team" label="Equipe"><Sel id="tp-team" value={t.team?.id ?? ""} onChange={(e) => save.mutate({ teamId: e.target.value || null })}><option value="">Nenhuma</option>{(refs.teams.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel></Field>
                <Field id="tp-rem" label="Lembrete"><Sel id="tp-rem" value={t.reminderMinutes ?? ""} disabled={!t.dueDate} onChange={(e) => save.mutate({ reminderMinutes: e.target.value === "" ? null : Number(e.target.value) })}><option value="">Sem lembrete</option><option value={0}>No horário do prazo</option><option value={30}>30 min antes</option><option value={60}>1 h antes</option><option value={1440}>1 dia antes</option><option value={2880}>2 dias antes</option></Sel></Field>
              </div>
              {t.content && <p className="text-xs text-fg-muted">Conteúdo do calendário editorial: <b>{t.content.title}</b></p>}
              {/* Ligações entre módulos (Bloco 31): tudo o que a tarefa envolve, a um clique. */}
              {(t.project || t.agent || t.team || t.channel || t.conversation) && (
                <nav aria-label="Relacionados" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted" data-testid="task-related">
                  {t.project && <span>Projeto: <a className="underline underline-offset-2 hover:text-fg" href={`/projetos/${t.project.id}?tab=tarefas`}>{t.project.name}</a></span>}
                  {t.agent && <span>Agente: <a className="underline underline-offset-2 hover:text-fg" href={t.agent.slug.startsWith("custom-") ? `/agentes/studio/${t.agent.slug.slice(7)}` : t.agent.slug === "sigma" ? "/sigma" : `/agentes/marketplace/${t.agent.slug}`}>{t.agent.name}</a></span>}
                  {t.team && <span>Equipe: <a className="underline underline-offset-2 hover:text-fg" href={`/equipes/${t.team.id}`}>{t.team.name}</a></span>}
                  {t.channel && <span>Canal: <a className="underline underline-offset-2 hover:text-fg" href={`/canais/${t.channel.id}`}>{t.channel.name}</a></span>}
                  {t.conversation && <span>Conversa: <a className="underline underline-offset-2 hover:text-fg" href={t.project ? `/projetos/${t.project.id}?tab=chats&c=${t.conversation.id}` : `/chat/${t.conversation.id}`}>{t.conversation.title}</a></span>}
                </nav>
              )}
              <Field id="tp-desc" label="Descrição"><InlineText label="Descrição" multiline value={t.description} onSave={(v) => save.mutate({ description: v })} /></Field>
              {!t.parentId && <RecurrenceFields value={t.recurrence} onChange={(r) => save.mutate({ recurrence: r })} />}
              {t.series && t.series.next.length > 0 && <p className="text-xs text-fg-subtle">Próximas ocorrências (criadas ao concluir esta): {t.series.next.map(dmy).join(", ")}</p>}

              {/* Agente */}
              <section className="rounded-lg border border-line p-3" aria-label="Agente responsável">
                <div className="flex flex-wrap items-end gap-2">
                  <Field id="tp-agent" label="Agente responsável" className="min-w-48 flex-1"><Sel id="tp-agent" value={t.agent?.slug ?? ""} disabled={Boolean(t.execution && ["running", "queued", "waiting", "awaiting_approval"].includes(t.execution.status))} onChange={(e) => save.mutate({ agentSlug: e.target.value || null })}><option value="">Nenhum</option>{(refs.agents.data ?? []).map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}{t.agent && !(refs.agents.data ?? []).some((a) => a.slug === t.agent!.slug) && <option value={t.agent.slug}>{t.agent.name}</option>}</Sel></Field>
                  {t.agent && t.status !== "done" && (!t.execution || ["failed", "cancelled"].includes(t.execution.status)) && <Button leftIcon={<Sparkles size={15} />} loading={delegate.isPending} onClick={() => delegate.mutate(undefined)}>{t.execution ? "Executar de novo" : `Enviar para ${t.agent.name}`}</Button>}
                </div>
                {t.execution && (
                  <div className="mt-3 flex flex-col gap-2 text-sm" data-testid="execution">
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={t.execution.status === "failed" ? "warning" : t.execution.status === "done" ? "success" : "neutral"}>{t.execution.statusLabel}</Badge><span className="text-xs text-fg-subtle">{t.execution.name} · tentativa(s): {t.execution.attempts}{t.execution.startedAt ? ` · início ${new Date(t.execution.startedAt).toLocaleString("pt-BR")}` : ""}</span></div>
                    <p className="text-xs text-fg-subtle">{t.execution.progressNote}</p>
                    {t.execution.awaitingApproval && t.coreTask && (
                      <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning-soft p-2" data-testid="approval">
                        <p className="text-xs">Aguardando sua aprovação {t.execution.awaitingApproval === "start" ? "para começar" : "do resultado"}.</p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="primary" loading={approve.isPending} onClick={() => approve.mutate(undefined)}>{t.execution.awaitingApproval === "start" ? "Autorizar início" : "Aprovar resultado"}</Button>
                          {t.execution.awaitingApproval === "result" && <Input aria-label="Alterações pedidas" placeholder="O que mudar?" className="h-8 min-w-40 flex-1" value={feedback} onChange={(e) => setFeedback(e.target.value)} />}
                          {t.execution.awaitingApproval === "result" && <Button size="sm" disabled={feedback.trim().length < 3} loading={changes.isPending} onClick={() => changes.mutate(undefined, { onSuccess: () => setFeedback("") })}>Pedir alterações</Button>}
                        </div>
                      </div>
                    )}
                    {t.coreTask && ["queued", "running", "waiting", "paused", "awaiting_approval"].includes(t.execution.status) && <div><Button size="sm" variant="ghost" loading={cancelRun.isPending} onClick={() => cancelRun.mutate(undefined)}>Cancelar execução</Button></div>}
                    {t.execution.error && <InlineAlert>{t.execution.error}</InlineAlert>}
                    {t.execution.summary && <p><b>Resultado:</b> {t.execution.summary}</p>}
                    {t.execution.deliverable && <details className="rounded-md border border-line p-2 text-xs"><summary className="cursor-pointer">Entrega completa</summary><pre className="mt-2 whitespace-pre-wrap">{t.execution.deliverable}</pre></details>}
                    {t.execution.href && <a className="text-xs underline" href={t.execution.href}>{t.execution.executor === "spyseo" ? "Abrir relatório no SpySEO" : "Abrir no Agent Core"}</a>}
                    {t.execution.files.length > 0 && <ul className="text-xs">{t.execution.files.map((f) => <li key={f.id}>📎 {f.name}</li>)}</ul>}
                    {t.execution.history.length > 0 && <details className="text-xs"><summary className="cursor-pointer text-fg-muted">Histórico da execução</summary><ul className="mt-1 flex flex-col gap-0.5">{t.execution.history.map((h, i) => <li key={i}><span className="text-fg-subtle">{h.at ? new Date(h.at).toLocaleString("pt-BR") : ""}</span> {h.event}{h.detail ? ` — ${h.detail}` : ""}</li>)}</ul></details>}
                  </div>
                )}
              </section>

              {/* Subtarefas */}
              {!t.parentId && (
                <section aria-label="Subtarefas">
                  <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Subtarefas ({t.subtasks.done}/{t.subtasks.total})</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {t.subtaskList.map((s) => (
                      <li key={s.id} className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-ink-800">
                        <input type="checkbox" aria-label={`Concluir ${s.title}`} checked={s.status === "done"} onChange={() => toggleSub.mutate(s)} />
                        <button type="button" className={cn("flex-1 text-left text-sm", s.status === "done" && "text-fg-subtle line-through")} onClick={() => onOpen(s.id)}>{s.title}</button>
                        {s.dueDate && <span className="text-xs text-fg-subtle">{dmy(s.dueDate)}</span>}
                      </li>
                    ))}
                  </ul>
                  <form className="mt-1 flex gap-1" onSubmit={(e) => { e.preventDefault(); if (sub.trim().length >= 2) addSub.mutate(sub.trim(), { onSuccess: () => setSub("") }); }}>
                    <Input aria-label="Nova subtarefa" placeholder="Adicionar subtarefa…" value={sub} onChange={(e) => setSub(e.target.value)} className="h-8" />
                    <Button size="sm" type="submit" disabled={sub.trim().length < 2} loading={addSub.isPending}>Adicionar</Button>
                  </form>
                </section>
              )}

              {/* Anexos */}
              <section aria-label="Anexos">
                <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Anexos</p>
                <ul className="mt-1 flex flex-col gap-1 text-sm">{t.files.map((f) => <li key={f.id} className="flex items-center gap-2"><Paperclip size={13} /><a className="hover:underline" href={`/api/workspace/files/${f.id}/content`} target="_blank" rel="noreferrer">{f.name}</a><button type="button" aria-label={`Remover ${f.name}`} className="text-fg-subtle hover:text-fg" onClick={() => save.mutate({ fileIds: t.files.filter((x) => x.id !== f.id).map((x) => x.id) })}><X size={12} /></button></li>)}</ul>
                <input ref={fileRef} type="file" className="hidden" aria-label="Anexar arquivo" onChange={(e) => { const f = e.target.files?.[0]; if (f) attach.mutate(f); e.target.value = ""; }} />
                <Button size="sm" variant="ghost" className="mt-1" leftIcon={<Paperclip size={14} />} loading={attach.isPending} onClick={() => fileRef.current?.click()}>Anexar documento</Button>
              </section>
              <p className="text-[11px] text-fg-subtle">Criada por {t.createdBy.name} em {new Date(t.createdAt).toLocaleString("pt-BR")}{t.completedAt ? ` · concluída em ${new Date(t.completedAt).toLocaleString("pt-BR")}` : ""}</p>
            </div>
          )}
          {tab === "comentarios" && (
            <div className="mt-3 flex flex-col gap-3" data-testid="comments">
              <ul className="flex flex-col gap-2">{t.commentList.map((c) => <CommentItem key={c.id} c={c} />)}</ul>
              {t.commentList.length === 0 && <p className="text-sm text-fg-muted">Nenhum comentário ainda.</p>}
              <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) com.mutate(undefined, { onSuccess: () => setComment("") }); }}>
                <Textarea aria-label="Novo comentário" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Escreva um comentário…" />
                <div><Button size="sm" type="submit" leftIcon={<Send size={14} />} disabled={!comment.trim()} loading={com.isPending}>Comentar</Button></div>
              </form>
            </div>
          )}
          {tab === "historico" && (
            <ul className="mt-3 flex flex-col divide-y divide-line text-sm" aria-label="Histórico de alterações">
              {t.history.map((h) => <li key={h.id} className="py-1.5"><span className="text-xs text-fg-subtle">{new Date(h.createdAt).toLocaleString("pt-BR")} · {h.actor}</span><p>{h.detail}</p></li>)}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir tarefa?" description={`A tarefa${t?.subtasks.total ? ` e ${t.subtasks.total} subtarefa(s)` : ""} serão excluídas, junto com comentários e histórico. Execuções em andamento com agentes são canceladas.`} confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => { setConfirm(false); onClose(); } })} />
    </aside>
  );
}

function CommentItem({ c }: { c: WorkTaskDetailDTO["commentList"][number] }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(c.body);
  const save = useHubMutation(() => hubApi.editComment(c.id, v));
  const del = useHubMutation(() => hubApi.deleteComment(c.id));
  return (
    <li className="rounded-md border border-line p-2 text-sm">
      <p className="text-xs text-fg-subtle">{c.author.name} · {new Date(c.createdAt).toLocaleString("pt-BR")}{c.editedAt ? " · editado" : ""}</p>
      {edit ? (
        <div className="mt-1 flex flex-col gap-1"><Textarea aria-label="Editar comentário" rows={2} value={v} onChange={(e) => setV(e.target.value)} /><div className="flex gap-1"><Button size="sm" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => setEdit(false) })}>Salvar</Button><Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancelar</Button></div></div>
      ) : <p className="mt-1 whitespace-pre-wrap">{c.body}</p>}
      {c.mine && !edit && <div className="mt-1 flex gap-2 text-xs text-fg-muted"><button type="button" className="hover:text-fg" onClick={() => setEdit(true)}>Editar</button><button type="button" className="hover:text-fg" onClick={() => del.mutate(undefined)}>Excluir</button></div>}
    </li>
  );
}
