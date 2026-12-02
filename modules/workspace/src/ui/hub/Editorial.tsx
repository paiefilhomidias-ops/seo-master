"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EDITORIAL_STAGES, EDITORIAL_STAGE_LABEL, PUBLISH_STATE_LABEL, type EditorialItemDTO } from "@seo-master/contracts";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Plus, RotateCw, Tv } from "@seo-master/ui/icons";
import { dmy, hubApi, useHubMutation, useRefs } from "./api";
import { NewTaskDialog, Sel } from "./TaskPanel";
import { AgendaView } from "./Agenda";

const FORMAT_LABEL = { video: "Vídeo", short: "Short", live: "Ao vivo" } as const;
const PUBLISH_TONE: Record<string, "success" | "warning" | "neutral" | "outline"> = { published: "success", scheduled: "success", planned: "outline", not_found: "warning", unverifiable: "neutral" };

export function PublishBadge({ s }: { s: string }) {
  const short: Record<string, string> = { planned: "Planejado", scheduled: "Agendado no YouTube ✓", published: "Publicado no YouTube ✓", not_found: "Não encontrado no canal", unverifiable: "Sem como confirmar" };
  return <span title={PUBLISH_STATE_LABEL[s]}><Badge tone={PUBLISH_TONE[s] ?? "neutral"}>{short[s] ?? s}</Badge></span>;
}

/** Calendário editorial: ideias → roteiro → produção → edição → revisão → pronto; publicação confirmada só pela API do YouTube. */
export function EditorialView({ onOpenTask, openId }: { onOpenTask: (id: string) => void; openId?: string | null }) {
  const refs = useRefs();
  const [channelId, setChannelId] = useState("");
  const [mode, setMode] = useState<"quadro" | "calendario" | "publicados">("quadro");
  const [edit, setEdit] = useState<EditorialItemDTO | "new" | null>(null);
  const list = useQuery({ queryKey: ["hub", "editorial", channelId], queryFn: () => hubApi.editorial({ channelId: channelId || undefined }) });
  const move = useHubMutation((p: { id: string; stage: string }) => hubApi.updateEditorial(p.id, { stage: p.stage }));
  useEffect(() => {
    if (openId && list.data) {
      const it = list.data.find((x) => x.id === openId);
      if (it) setEdit(it);
    }
  }, [openId, list.data]);
  const noChannels = (refs.channels.data ?? []).length === 0;
  const items = list.data ?? [];
  const published = items.filter((i) => i.publishState === "published");
  const active = items.filter((i) => i.publishState !== "published");
  return (
    <div className="flex flex-col gap-3" data-testid="editorial">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Field id="ed-ch" label="Canal" className="w-56"><Sel id="ed-ch" value={channelId} onChange={(e) => setChannelId(e.target.value)}><option value="">Todos os canais</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
          <div className="flex gap-1" role="tablist" aria-label="Modo do calendário editorial">{([["quadro", "Quadro por etapa"], ["calendario", "Calendário"], ["publicados", `Publicados (${published.length})`]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} type="button" className={cn("rounded-md px-3 py-1.5 text-sm", mode === k ? "bg-ink-700 text-fg" : "text-fg-muted hover:text-fg")} onClick={() => setMode(k)}>{l}</button>)}</div>
        </div>
        <Button variant="primary" leftIcon={<Plus size={15} />} disabled={noChannels} onClick={() => setEdit("new")}>Novo conteúdo</Button>
      </div>
      <p className="text-[11px] text-fg-subtle">Aqui é planejamento. Um conteúdo só aparece como “agendado” ou “publicado” no YouTube quando a YouTube Data API confirma — pelo vídeo vinculado e pela conexão do YouTube Analytics do mesmo canal.</p>
      {noChannels && <InlineAlert tone="warning">Crie um canal no Channel Architect para planejar conteúdos (cada conteúdo pertence a um canal).</InlineAlert>}
      {move.isError && <InlineAlert>{errorMessage(move.error)}</InlineAlert>}
      {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : mode === "calendario" ? (
        <AgendaView channelId={channelId || undefined} onOpenTask={onOpenTask} onOpenContent={(id) => { const it = items.find((x) => x.id === id); if (it) setEdit(it); }} />
      ) : mode === "publicados" ? (
        published.length === 0 ? <EmptyState icon={<Tv size={20} />} title="Nenhuma publicação confirmada" description="Vincule o ID do vídeo ao conteúdo; a confirmação vem da conexão do YouTube Analytics do canal." /> : (
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">{published.map((i) => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm"><button type="button" className="text-left hover:underline" onClick={() => setEdit(i)}>{i.title}</button><span className="text-xs text-fg-subtle">{i.channel.name} · {i.publishedAt ? new Date(i.publishedAt).toLocaleString("pt-BR") : ""}</span><PublishBadge s={i.publishState} /></li>)}</ul>
        )
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {EDITORIAL_STAGES.map((s) => {
            const col = active.filter((i) => i.stage === s);
            return (
              <section key={s} aria-label={EDITORIAL_STAGE_LABEL[s]} data-testid="editorial-col" className="flex w-64 shrink-0 flex-col gap-2 rounded-lg border border-line bg-ink-900 p-2"
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData("text/plain"); if (id) move.mutate({ id, stage: s }); }}>
                <header className="flex items-center justify-between px-1 text-xs"><span className="font-medium">{EDITORIAL_STAGE_LABEL[s]}</span><span className="text-fg-subtle">{col.length}</span></header>
                {col.map((i) => (
                  <article key={i.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", i.id)} data-testid="editorial-card" className="cursor-grab rounded-md border border-line bg-ink-850 p-2 text-sm">
                    <button type="button" className="text-left font-medium hover:underline" onClick={() => setEdit(i)}>{i.title}</button>
                    <div className="mt-1 flex flex-wrap gap-1 text-[11px]"><Badge tone="neutral">{FORMAT_LABEL[i.format]}</Badge>{!channelId && <Badge tone="outline">{i.channel.name}</Badge>}</div>
                    <p className="mt-1 text-[11px] text-fg-subtle">{i.plannedDate ? `Publicação planejada: ${dmy(i.plannedDate)}${i.plannedTime ? ` ${i.plannedTime}` : ""}` : "Sem data planejada"}{i.tasks.total ? ` · tarefas ${i.tasks.done}/${i.tasks.total}` : ""}</p>
                    {i.youtubeVideoId && <div className="mt-1"><PublishBadge s={i.publishState} /></div>}
                    <label className="mt-1 flex items-center gap-1 text-[11px] text-fg-subtle">Etapa<select aria-label={`Etapa de ${i.title}`} className="rounded border border-line bg-ink-800 px-1 py-0.5 text-[11px]" value={i.stage} onChange={(e) => move.mutate({ id: i.id, stage: e.target.value })}>{EDITORIAL_STAGES.map((x) => <option key={x} value={x}>{EDITORIAL_STAGE_LABEL[x]}</option>)}</select></label>
                  </article>
                ))}
              </section>
            );
          })}
        </div>
      )}
      {edit && <ContentDialog item={edit === "new" ? null : edit} defaultChannel={channelId} onClose={() => setEdit(null)} onOpenTask={onOpenTask} />}
    </div>
  );
}

function ContentDialog({ item, defaultChannel, onClose, onOpenTask }: { item: EditorialItemDTO | null; defaultChannel: string; onClose: () => void; onOpenTask: (id: string) => void }) {
  const refs = useRefs();
  const [f, setF] = useState({ channelId: item?.channel.id ?? defaultChannel, projectId: item?.project?.id ?? "", title: item?.title ?? "", notes: item?.notes ?? "", format: item?.format ?? "video", stage: item?.stage ?? "idea", plannedDate: item?.plannedDate ?? "", plannedTime: item?.plannedTime ?? "", youtubeVideoId: item?.youtubeVideoId ?? "" });
  const [confirm, setConfirm] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const payload = () => ({ ...f, projectId: f.projectId || null, plannedDate: f.plannedDate || null, plannedTime: f.plannedTime || null, youtubeVideoId: f.youtubeVideoId.trim() || null });
  const save = useHubMutation(() => (item ? hubApi.updateEditorial(item.id, payload()) : hubApi.createEditorial(payload())));
  const verify = useHubMutation(() => hubApi.verifyEditorial(item!.id));
  const del = useHubMutation(() => hubApi.removeEditorial(item!.id));
  const tasks = useQuery({ queryKey: ["hub", "content-tasks", item?.id], queryFn: async () => (await hubApi.tasks({ q: "" })).items.filter((t) => t.content?.id === item!.id), enabled: Boolean(item) });
  const cur = verify.data ?? item;
  return (
    <Dialog open onClose={onClose} title={item ? "Conteúdo" : "Novo conteúdo"} className="sm:max-w-2xl"
      footer={<>{item && <Button variant="ghost" onClick={() => setConfirm(true)}>Excluir</Button>}<Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!f.channelId || f.title.trim().length < 2} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Salvar</Button></>}>
      <div className="flex flex-col gap-3" data-testid="content-dialog">
        <Field id="ct-title" label="Título"><Input id="ct-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="ct-ch" label="Canal"><Sel id="ct-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Escolha…</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
          <Field id="ct-format" label="Formato"><Sel id="ct-format" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as "video" })}><option value="video">Vídeo</option><option value="short">Short</option><option value="live">Ao vivo</option></Sel></Field>
          <Field id="ct-stage" label="Etapa"><Sel id="ct-stage" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value as "idea" })}>{EDITORIAL_STAGES.map((s) => <option key={s} value={s}>{EDITORIAL_STAGE_LABEL[s]}</option>)}</Sel></Field>
          <Field id="ct-date" label="Publicação planejada"><Input id="ct-date" type="date" value={f.plannedDate} onChange={(e) => setF({ ...f, plannedDate: e.target.value })} /></Field>
          <Field id="ct-time" label="Horário"><Input id="ct-time" type="time" value={f.plannedTime} onChange={(e) => setF({ ...f, plannedTime: e.target.value })} /></Field>
          <Field id="ct-proj" label="Projeto"><Sel id="ct-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
        </div>
        <Field id="ct-notes" label="Notas"><Textarea id="ct-notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="rounded-lg border border-line p-3">
          <Field id="ct-vid" label="ID do vídeo no YouTube (opcional, para confirmar a publicação)"><Input id="ct-vid" placeholder="ex.: dQw4w9WgXcQ" value={f.youtubeVideoId} onChange={(e) => setF({ ...f, youtubeVideoId: e.target.value })} /></Field>
          {cur && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <PublishBadge s={cur.publishState} />
              <span className="text-fg-subtle">{PUBLISH_STATE_LABEL[cur.publishState]}{cur.publishCheckedAt ? ` · verificado em ${new Date(cur.publishCheckedAt).toLocaleString("pt-BR")}` : ""}</span>
              {cur.youtubeVideoId && <Button size="sm" variant="ghost" leftIcon={<RotateCw size={13} />} loading={verify.isPending} onClick={() => verify.mutate(undefined)}>Verificar no YouTube</Button>}
            </div>
          )}
        </div>
        {item && (
          <section aria-label="Tarefas do conteúdo">
            <div className="flex items-center justify-between"><p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Tarefas ligadas</p><Button size="sm" variant="ghost" leftIcon={<Plus size={13} />} onClick={() => setNewTask(true)}>Nova tarefa</Button></div>
            <ul className="mt-1 flex flex-col gap-1 text-sm">{(tasks.data ?? []).map((t) => <li key={t.id}><button type="button" className="hover:underline" onClick={() => { onClose(); onOpenTask(t.id); }}>{t.title}</button> <span className="text-xs text-fg-subtle">· {t.statusInfo.label}</span></li>)}</ul>
          </section>
        )}
        {(save.error ?? verify.error ?? del.error) && <InlineAlert>{errorMessage(save.error ?? verify.error ?? del.error)}</InlineAlert>}
      </div>
      {item && <NewTaskDialog open={newTask} onClose={() => setNewTask(false)} defaults={{ contentId: item.id, channelId: item.channel.id, projectId: item.project?.id ?? null, title: "", kind: item.format === "short" ? "shorts" : "script" }} />}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir conteúdo?" description="O conteúdo sai do calendário editorial. Tarefas ligadas continuam, sem o vínculo." confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => { setConfirm(false); onClose(); } })} />
    </Dialog>
  );
}
