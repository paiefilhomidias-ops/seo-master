"use client";
import { useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  AIChatLayout, Badge, Button, ChatComposer, ChatHeader, ChatMessage, ChatSidebar, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, GenerationIndicator, IconButton, InlineAlert, Input,
  LoadingState, Markdown, Spinner, Textarea, cn, errorMessage, useChatLayout,
} from "@seo-master/ui";
import { Brain, FileText, Link2, PanelRight, Plus, RotateCw, Trash2, Upload } from "@seo-master/ui/icons";
import { KB_SOURCE_CATEGORIES, STUDIO_TOOLS, type CitationDTO, type KbMessageDTO, type LibraryDTO, type NoteDTO, type SourceDTO } from "@seo-master/contracts";
import { kbApi, useAgentOptions, useConversation, useConversations, useHistory, useKbMutation, useLibrary, useNotes, useRefs, type ChunkContext } from "./api";
import { Sel } from "./KnowledgeHome";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; target?: string; rel?: string }>;
const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const STATUS = { pending: { label: "Na fila", tone: "neutral" }, processing: { label: "Processando", tone: "brand" }, ready: { label: "Pronta", tone: "success" }, failed: { label: "Falhou", tone: "warning" } } as const;
const KIND = { file: "Arquivo", url: "Link", text: "Texto", transcript: "Transcrição", agent_output: "Entrega de agente" } as Record<string, string>;

/* ---------------- Citações ---------------- */

function CitationChips({ items, onOpen }: { items: CitationDTO[]; onOpen: (c: CitationDTO) => void }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Referências">
      {items.map((c) => (
        <button key={c.n} type="button" onClick={() => onOpen(c)} className={cn("inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-xs hover:bg-ink-800", c.stale ? "border-warning/60 text-warning" : "border-line-strong text-fg-muted")} title={c.quote.slice(0, 300)}>
          <span className="font-semibold text-fg">[{c.n}]</span>
          <span className="truncate">{c.sourceTitle}{c.page ? ` · p. ${c.page}` : ""}{c.section ? ` · ${c.section}` : ""}</span>
          {c.stale && <span>(fonte mudou)</span>}
        </button>
      ))}
    </div>
  );
}

function CitationDialog({ c, onClose }: { c: CitationDTO; onClose: () => void }) {
  const [ctx, setCtx] = useState<ChunkContext | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} title={`Referência [${c.n}] — ${c.sourceTitle}`}>
      <div className="flex flex-col gap-3" data-testid="citation-dialog">
        <p className="text-xs text-fg-subtle">{c.page ? `Página ${c.page} · ` : ""}{c.section ? `Seção “${c.section}” · ` : ""}versão {c.version} da fonte{c.stale ? " — a fonte foi substituída ou removida depois desta resposta" : ""}</p>
        <blockquote className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border-l-2 border-brand bg-ink-900 p-3 text-sm">{c.quote}</blockquote>
        <div className="flex flex-wrap gap-2">
          {c.fileId && <a href={kbApi.fileUrl(c.fileId)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-md border border-line px-2.5 text-xs hover:bg-ink-800">Abrir fonte original</a>}
          {c.url && <a href={c.url} target="_blank" rel="noreferrer noopener" className="inline-flex h-8 items-center rounded-md border border-line px-2.5 text-xs hover:bg-ink-800">Abrir link original</a>}
          {!c.stale && <Button size="sm" variant="secondary" loading={busy} onClick={async () => { setBusy(true); setErr(null); try { setCtx(await kbApi.context(c.chunkId)); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } }}>Ver contexto</Button>}
        </div>
        {err && <InlineAlert>{err}</InlineAlert>}
        {ctx && (
          <ol className="flex flex-col gap-2 text-sm" aria-label="Contexto do trecho">
            {ctx.around.map((x) => <li key={x.id} className={cn("whitespace-pre-wrap rounded-md p-2", x.id === c.chunkId ? "border border-brand/60 bg-ink-900" : "text-fg-muted")}>{x.text}</li>)}
          </ol>
        )}
      </div>
    </Dialog>
  );
}

/* ---------------- Fontes ---------------- */

function AddSourceDialog({ lib, onClose }: { lib: LibraryDTO; onClose: () => void }) {
  const [tab, setTab] = useState<"file" | "url" | "text" | "project" | "manual" | "transcript">("file");
  const [category, setCategory] = useState("");
  const [url, setUrl] = useState("");
  const [text, setText] = useState({ title: "", body: "", transcript: false });
  const [channelId, setChannelId] = useState(lib.channel?.id ?? "");
  const file = useRef<HTMLInputElement>(null);
  const refs = useRefs();
  const [projFiles, setProjFiles] = useState<Awaited<ReturnType<typeof kbApi.projectFiles>> | null>(null);
  const [transcripts, setTranscripts] = useState<Awaited<ReturnType<typeof kbApi.transcripts>> | null>(null);
  const run = useKbMutation((fn: () => Promise<unknown>) => fn());
  const done = () => onClose();
  const TABS = [["file", "Arquivo"], ["url", "Link"], ["text", "Texto"], ["project", "Arquivo de projeto"], ["manual", "Manual do canal"], ["transcript", "Transcrição"]] as const;
  return (
    <Dialog open onClose={onClose} title="Adicionar fonte">
      <div className="flex flex-col gap-3" data-testid="add-source">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Tipo de fonte">
          {TABS.map(([k, l]) => <Button key={k} size="sm" role="tab" aria-selected={tab === k} variant={tab === k ? "primary" : "ghost"} onClick={() => { setTab(k); if (k === "project" && !projFiles) void kbApi.projectFiles(lib.id).then(setProjFiles); if (k === "transcript" && !transcripts) void kbApi.transcripts().then(setTranscripts); }}>{l}</Button>)}
        </div>
        {tab !== "manual" && <Field id="as-cat" label="Categoria"><Sel id="as-cat" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Sem categoria</option>{KB_SOURCE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Sel></Field>}
        {tab === "file" && (
          <>
            <p className="text-sm text-fg-muted">PDF (com texto), DOC, DOCX, ODT, RTF, XLSX, XLS, ODS, CSV, TXT, Markdown, HTML, SRT e VTT — até 30 MB. PDFs só com imagem não têm texto (OCR não disponível).</p>
            <input ref={file} type="file" hidden aria-label="Arquivo da fonte" accept=".pdf,.doc,.docx,.odt,.rtf,.xlsx,.xls,.ods,.csv,.txt,.md,.markdown,.html,.htm,.srt,.vtt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run.mutate(() => kbApi.uploadSource(lib.id, f, category), { onSuccess: done }); }} />
            <Button variant="primary" className="self-start" leftIcon={<Upload size={14} />} loading={run.isPending} onClick={() => file.current?.click()}>Escolher arquivo</Button>
          </>
        )}
        {tab === "url" && (
          <>
            <Field id="as-url" label="Endereço da página pública"><Input id="as-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></Field>
            <p className="text-xs text-fg-subtle">Lemos o texto da página no servidor (sem endereços internos, até 5 MB). O conteúdo é tratado como dado, nunca como instrução.</p>
            <Button variant="primary" className="self-start" disabled={!/^https?:\/\/.+/.test(url)} loading={run.isPending} onClick={() => run.mutate(() => kbApi.addUrl(lib.id, { url, category }), { onSuccess: done })}>Adicionar link</Button>
          </>
        )}
        {tab === "text" && (
          <>
            <Field id="as-title" label="Título"><Input id="as-title" value={text.title} onChange={(e) => setText({ ...text, title: e.target.value })} /></Field>
            <Field id="as-text" label="Texto"><Textarea id="as-text" rows={8} value={text.body} onChange={(e) => setText({ ...text, body: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={text.transcript} onChange={(e) => setText({ ...text, transcript: e.target.checked })} /> É uma transcrição de vídeo</label>
            <Button variant="primary" className="self-start" disabled={!text.title.trim() || !text.body.trim()} loading={run.isPending} onClick={() => run.mutate(() => kbApi.addText(lib.id, { title: text.title, text: text.body, kind: text.transcript ? "transcript" : "text", category }), { onSuccess: done })}>Adicionar texto</Button>
          </>
        )}
        {tab === "project" && (
          <>
            <p className="text-xs text-fg-subtle">Arquivos já enviados aos projetos{lib.project ? ` (projeto “${lib.project.name}”)` : ""}: usados sem duplicar.</p>
            {!projFiles ? <LoadingState /> : projFiles.length === 0 ? <p className="text-sm text-fg-subtle">Nenhum arquivo compatível nos projetos.</p> : (
              <ul className="flex max-h-64 flex-col gap-1 overflow-auto" aria-label="Arquivos dos projetos">
                {projFiles.map((f) => <li key={f.fileId}><button type="button" className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-ink-850" onClick={() => run.mutate(() => kbApi.addFile(lib.id, f.fileId, category), { onSuccess: done })}>{f.name}<span className="block text-xs text-fg-subtle">{f.project}</span></button></li>)}
              </ul>
            )}
          </>
        )}
        {tab === "manual" && (
          <>
            <p className="text-sm text-fg-muted">Adiciona o Manual de Identidade aprovado do canal (Channel Architect) como fonte.</p>
            <Field id="as-ch" label="Canal"><Sel id="as-ch" value={channelId} onChange={(e) => setChannelId(e.target.value)}><option value="">Escolha…</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
            <Button variant="primary" className="self-start" disabled={!channelId} loading={run.isPending} onClick={() => run.mutate(() => kbApi.addManual(lib.id, channelId), { onSuccess: done })}>Adicionar manual</Button>
          </>
        )}
        {tab === "transcript" && (
          <>
            <p className="text-xs text-fg-subtle">Transcrições (SRT/VTT) já enviadas no Shorts Architect. Transcrição automática de vídeos do YouTube exige acesso oficial às legendas, ainda não integrado; envie o arquivo SRT/VTT como fonte.</p>
            {!transcripts ? <LoadingState /> : transcripts.length === 0 ? <p className="text-sm text-fg-subtle">Nenhuma transcrição disponível.</p> : (
              <ul className="flex max-h-64 flex-col gap-1 overflow-auto">
                {transcripts.map((t) => <li key={t.mediaId}><button type="button" className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-ink-850" onClick={() => run.mutate(() => kbApi.addTranscript(lib.id, t.mediaId), { onSuccess: done })}>{t.name}<span className="block text-xs text-fg-subtle">{t.segments} trechos</span></button></li>)}
              </ul>
            )}
          </>
        )}
        {run.isError && <InlineAlert>{errorMessage(run.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function SourceDialog({ s, onClose }: { s: SourceDTO; onClose: () => void }) {
  const [title, setTitle] = useState(s.title);
  const [category, setCategory] = useState(s.category);
  const [rep, setRep] = useState({ url: s.url ?? "", text: "", note: "" });
  const [view, setView] = useState<"info" | "text" | "versions">("info");
  const [confirm, setConfirm] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const save = useKbMutation(() => kbApi.updateSource(s.id, { title, category }));
  const replace = useKbMutation((f?: File) => (f ? kbApi.replaceFile(s.id, f, rep.note) : kbApi.replaceSource(s.id, { url: s.kind === "url" ? rep.url : undefined, text: s.kind === "text" || s.kind === "transcript" ? rep.text : undefined, note: rep.note })));
  const reprocess = useKbMutation(() => kbApi.reprocess(s.id));
  const remove = useKbMutation(() => kbApi.removeSource(s.id));
  const [txt, setTxt] = useState<Awaited<ReturnType<typeof kbApi.sourceText>> | null>(null);
  const [vers, setVers] = useState<Awaited<ReturnType<typeof kbApi.versions>> | null>(null);
  const err = save.error ?? replace.error ?? reprocess.error ?? remove.error;
  return (
    <Dialog open onClose={onClose} title={s.title}>
      <div className="flex flex-col gap-3" data-testid="source-dialog">
        <div className="flex flex-wrap gap-1">
          {([["info", "Detalhes"], ["text", "Texto extraído"], ["versions", "Versões"]] as const).map(([k, l]) => <Button key={k} size="sm" variant={view === k ? "primary" : "ghost"} onClick={() => { setView(k); if (k === "text" && !txt) void kbApi.sourceText(s.id).then(setTxt); if (k === "versions" && !vers) void kbApi.versions(s.id).then(setVers); }}>{l}</Button>)}
        </div>
        {view === "info" && (
          <>
            <p className="text-xs text-fg-subtle">{KIND[s.kind] ?? s.kind} · versão {s.version} · {STATUS[s.status].label}{s.status === "ready" ? ` · ${s.chars.toLocaleString("pt-BR")} caracteres em ${s.chunkCount} segmento(s)` : ""}{typeof s.meta.pages === "number" ? ` · ${s.meta.pages} página(s)` : ""}</p>
            {s.error && <InlineAlert tone="warning">{s.error}</InlineAlert>}
            {s.topics.length > 0 && <p className="text-xs text-fg-subtle">Assuntos: {s.topics.join(", ")}</p>}
            <div className="flex flex-wrap gap-2 text-xs">
              {s.fileId && <a href={kbApi.fileUrl(s.fileId)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-md border border-line px-2.5 hover:bg-ink-800">Abrir original</a>}
              {s.url && <a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex h-8 items-center rounded-md border border-line px-2.5 hover:bg-ink-800">Abrir link</a>}
              {s.kind !== "agent_output" && <Button size="sm" variant="secondary" leftIcon={<RotateCw size={12} />} disabled={s.status === "pending" || s.status === "processing"} loading={reprocess.isPending} onClick={() => reprocess.mutate()}>Reprocessar</Button>}
              <Button size="sm" variant="ghost" leftIcon={<Trash2 size={12} />} onClick={() => setConfirm(true)}>Excluir fonte</Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field id="sd-title" label="Título"><Input id="sd-title" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field id="sd-cat" label="Categoria"><Sel id="sd-cat" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Sem categoria</option>{[...new Set([...KB_SOURCE_CATEGORIES, s.category].filter(Boolean))].map((c) => <option key={c}>{c}</option>)}</Sel></Field>
            </div>
            {(title !== s.title || category !== s.category) && <Button size="sm" variant="primary" className="self-start" loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button>}
            {s.kind !== "agent_output" && (
              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <p className="text-sm font-medium">Substituir {s.kind === "file" ? "o arquivo" : s.kind === "url" ? "o link" : "o texto"}</p>
                <p className="text-xs text-fg-subtle">Cria a versão {s.version + 1}. O conteúdo atual sai do índice na hora; respostas antigas passam a indicar que a fonte mudou.</p>
                <Field id="sd-note" label="Motivo (opcional)"><Input id="sd-note" value={rep.note} onChange={(e) => setRep({ ...rep, note: e.target.value })} /></Field>
                {s.kind === "url" && <Field id="sd-url" label="Novo link"><Input id="sd-url" value={rep.url} onChange={(e) => setRep({ ...rep, url: e.target.value })} /></Field>}
                {(s.kind === "text" || s.kind === "transcript") && <Field id="sd-text" label="Novo texto"><Textarea id="sd-text" rows={5} value={rep.text} onChange={(e) => setRep({ ...rep, text: e.target.value })} /></Field>}
                {s.kind === "file" ? (
                  <>
                    <input ref={file} type="file" hidden aria-label="Novo arquivo da fonte" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) replace.mutate(f, { onSuccess: onClose }); }} />
                    <Button size="sm" variant="secondary" className="self-start" loading={replace.isPending} onClick={() => file.current?.click()}>Enviar novo arquivo</Button>
                  </>
                ) : <Button size="sm" variant="secondary" className="self-start" disabled={s.kind === "url" ? !/^https?:\/\/.+/.test(rep.url) : !rep.text.trim()} loading={replace.isPending} onClick={() => replace.mutate(undefined, { onSuccess: onClose })}>Substituir</Button>}
              </div>
            )}
          </>
        )}
        {view === "text" && (!txt ? <LoadingState /> : txt.chunks.length === 0 ? <p className="text-sm text-fg-subtle">Nada indexado nesta versão.</p> : (
          <ol className="flex max-h-[60vh] flex-col gap-2 overflow-auto text-sm" aria-label="Segmentos indexados">
            {txt.chunks.map((c) => <li key={c.id} className="rounded-md border border-line p-2"><p className="mb-1 text-[11px] text-fg-subtle">Segmento {c.ordinal + 1}{c.page ? ` · página ${c.page}` : ""}{c.section ? ` · ${c.section}` : ""}</p><p className="whitespace-pre-wrap">{c.text}</p></li>)}
          </ol>
        ))}
        {view === "versions" && (!vers ? <LoadingState /> : (
          <ul className="flex flex-col gap-1 text-sm" aria-label="Versões da fonte">
            {vers.map((x) => <li key={x.version} className="flex items-center gap-2"><span className="flex-1">v{x.version} · {x.note || "—"}<span className="block text-xs text-fg-subtle">{fmt(x.createdAt)} · {x.chars.toLocaleString("pt-BR")} caracteres{x.url ? ` · ${x.url}` : ""}</span></span>{x.fileId && <a href={kbApi.fileUrl(x.fileId)} target="_blank" rel="noreferrer" className="text-xs underline">arquivo</a>}</li>)}
          </ul>
        ))}
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir fonte?" description="A fonte sai do índice e deixa de ser usada pelo chat e pelos agentes. O histórico e as respostas antigas são mantidos." confirmLabel="Excluir" loading={remove.isPending} onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })} />
    </Dialog>
  );
}

function SourcesPanel({ lib, selected, setSelected, onOpen }: { lib: LibraryDTO; selected: string[] | null; setSelected: (s: string[] | null) => void; onOpen: (s: SourceDTO) => void }) {
  const [adding, setAdding] = useState(false);
  const [topic, setTopic] = useState<string | null>(null);
  const [cat, setCat] = useState("");
  const cats = [...new Set(lib.sources.map((s) => s.category).filter(Boolean))];
  const visible = lib.sources.filter((s) => (!topic || s.topics.includes(topic)) && (!cat || s.category === cat));
  const ready = lib.sources.filter((s) => s.status === "ready").map((s) => s.id);
  const isOn = (id: string) => (selected ? selected.includes(id) : ready.includes(id));
  const toggle = (id: string) => {
    const cur = selected ?? ready;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    setSelected(next.length === ready.length && ready.every((r) => next.includes(r)) ? null : next);
  };
  const busy = lib.sources.filter((s) => s.status === "pending" || s.status === "processing").length;
  return (
    <div className="flex flex-col gap-2 px-3 pb-3" data-testid="sources-panel">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Fontes ({lib.sources.length})</h2>
        <Button size="sm" variant="secondary" leftIcon={<Plus size={13} />} onClick={() => setAdding(true)}>Adicionar</Button>
      </div>
      {busy > 0 && <GenerationIndicator label={`Processando ${busy} fonte(s)`} />}
      {cats.length > 0 && <Sel aria-label="Filtrar por categoria" value={cat} onChange={(e) => setCat(e.target.value)} className="h-8 text-xs"><option value="">Todas as categorias</option>{cats.map((c) => <option key={c}>{c}</option>)}</Sel>}
      {lib.topics.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label="Assuntos">
          {lib.topics.slice(0, 12).map((t) => <button key={t.term} type="button" onClick={() => setTopic(topic === t.term ? null : t.term)} className={cn("rounded-full border px-2 py-0.5 text-[11px]", topic === t.term ? "border-brand bg-brand-soft text-fg" : "border-line text-fg-subtle hover:text-fg")}>{t.term}</button>)}
        </div>
      )}
      {lib.sources.length === 0 ? <p className="text-xs text-fg-subtle">Adicione documentos, links ou textos. Cada fonte é lida, dividida em segmentos e indexada.</p> : (
        <ul className="flex flex-col gap-1" aria-label="Lista de fontes">
          {visible.map((s) => (
            <li key={s.id} data-testid="source" data-status={s.status} className="flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-ink-850">
              <input type="checkbox" className="mt-1" aria-label={`Usar ${s.title} nas respostas`} disabled={s.status !== "ready"} checked={s.status === "ready" && isOn(s.id)} onChange={() => toggle(s.id)} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(s)}>
                <span className="flex items-center gap-1 text-sm">{s.kind === "url" ? <Link2 size={12} className="shrink-0" /> : <FileText size={12} className="shrink-0" />}<span className="truncate">{s.title}</span></span>
                <span className="flex flex-wrap items-center gap-1 text-[11px] text-fg-subtle">
                  <Badge tone={STATUS[s.status].tone}>{(s.status === "processing" || s.status === "pending") && <Spinner size={9} className="mr-1" />}{STATUS[s.status].label}</Badge>
                  {s.category && <span>{s.category}</span>}
                  {s.version > 1 && <span>v{s.version}</span>}
                </span>
                {s.error && <span className="block text-[11px] text-warning">{s.error}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <button type="button" className="self-start text-xs underline text-fg-subtle" onClick={() => setSelected(null)}>Usar todas as fontes prontas</button>}
      {adding && <AddSourceDialog lib={lib} onClose={() => setAdding(false)} />}
    </div>
  );
}

/* ---------------- Painel direito: estúdio, acesso, histórico, sobre ---------------- */

function MindMap({ nodes }: { nodes: NoteDTO["mindmap"] }) {
  const render = (parent: string | null, depth: number): ReactNode => {
    const kids = nodes.filter((n) => n.parent === parent);
    if (!kids.length) return null;
    return <ul className={cn("flex flex-col gap-1", depth && "ml-4 border-l border-line pl-3")}>{kids.map((n) => <li key={n.id}><span className={cn("inline-block rounded-md px-2 py-0.5 text-sm", depth === 0 ? "bg-brand-soft font-medium" : "bg-ink-850")}>{n.label}{n.citations.length ? ` [${n.citations.join(", ")}]` : ""}</span>{render(n.id, depth + 1)}</li>)}</ul>;
  };
  return <div data-testid="mindmap">{render(null, 0)}</div>;
}

function StudioPanel({ lib, selected, onCite }: { lib: LibraryDTO; selected: string[] | null; onCite: (c: CitationDTO) => void }) {
  const notes = useNotes(lib.id);
  const [kind, setKind] = useState<keyof typeof STUDIO_TOOLS>("summary");
  const [ins, setIns] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const ready = lib.sources.filter((s) => s.status === "ready");
  const ids = selected ?? ready.map((s) => s.id);
  const run = useKbMutation(() => kbApi.studio(lib.id, { kind, sourceIds: ids.slice(0, 20), instructions: ins }));
  const del = useKbMutation((id: string) => kbApi.deleteNote(id));
  const note = notes.data?.find((n) => n.id === open) ?? null;
  return (
    <div className="flex flex-col gap-2" data-testid="studio">
      <p className="text-xs text-fg-subtle">Usa as fontes marcadas no painel de fontes ({ids.length}). Conteúdo grande é amostrado; a cobertura aparece no resultado.</p>
      <Field id="st-kind" label="Ferramenta"><Sel id="st-kind" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof STUDIO_TOOLS)}>{Object.entries(STUDIO_TOOLS).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</Sel></Field>
      <Field id="st-ins" label="Instruções (opcional)"><Input id="st-ins" value={ins} onChange={(e) => setIns(e.target.value)} /></Field>
      <Button size="sm" variant="primary" disabled={!ids.length || (kind === "comparison" && ids.length < 2)} loading={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: (n) => setOpen(n.id) })}>Gerar {STUDIO_TOOLS[kind].label.toLowerCase()}</Button>
      {kind === "comparison" && ids.length < 2 && <p className="text-[11px] text-fg-subtle">Marque ao menos duas fontes.</p>}
      {run.isPending && <GenerationIndicator label="Gerando material" />}
      {run.isError && <InlineAlert>{errorMessage(run.error)}</InlineAlert>}
      <ul className="mt-2 flex flex-col gap-1" aria-label="Materiais gerados">
        {(notes.data ?? []).map((n) => <li key={n.id} className="flex items-center gap-1"><button type="button" className={cn("min-w-0 flex-1 truncate rounded px-2 py-1 text-left text-sm hover:bg-ink-850", open === n.id && "bg-ink-850")} onClick={() => setOpen(open === n.id ? null : n.id)}>{n.title}<span className="block text-[11px] text-fg-subtle">{STUDIO_TOOLS[n.kind as keyof typeof STUDIO_TOOLS]?.label} · {fmt(n.createdAt)}</span></button><IconButton size="icon-sm" label={`Excluir ${n.title}`} icon={<Trash2 size={12} />} onClick={() => del.mutate(n.id)} /></li>)}
      </ul>
      {note && (
        <div className="rounded-md border border-line p-2" data-testid="note">
          <p className="mb-1 font-medium">{note.title}</p>
          <p className="mb-2 text-[11px] text-fg-subtle">Cobertura: {note.coverage.map((c) => `${c.title} (${c.usedChunks} de ${c.totalChunks} segmentos)`).join("; ")}</p>
          {note.kind === "mindmap" && note.mindmap.length > 0 && <MindMap nodes={note.mindmap} />}
          <Markdown className="text-sm">{note.markdown}</Markdown>
          <CitationChips items={note.citations} onOpen={onCite} />
        </div>
      )}
    </div>
  );
}

function AccessPanel({ lib }: { lib: LibraryDTO }) {
  const agents = useAgentOptions();
  const refs = useRefs();
  const [f, setF] = useState({ kind: "agent" as "agent" | "project" | "channel", ref: "", mode: "read" as "read" | "write", restrict: false, sourceIds: [] as string[] });
  const add = useKbMutation(() => kbApi.setAccess(lib.id, { kind: f.kind, ref: f.ref, mode: f.mode, sourceIds: f.kind === "agent" && f.restrict ? f.sourceIds : null }));
  const rm = useKbMutation((id: string) => kbApi.removeAccess(lib.id, id));
  const options = f.kind === "agent" ? (agents.data ?? []).map((a) => ({ id: a.slug, name: a.name })) : f.kind === "project" ? refs.projects.data ?? [] : refs.channels.data ?? [];
  return (
    <div className="flex flex-col gap-2" data-testid="access">
      <p className="text-xs text-fg-subtle">Nenhum agente consulta esta biblioteca sem autorização. Agentes autorizados recebem trechos relevantes pelo Agent Core nas tarefas (Sigma, tarefas do Core, chats e Shorts){lib.project || lib.channel || lib.access.some((x) => x.kind !== "agent") ? ", apenas nos projetos/canais associados" : ""}.</p>
      <ul className="flex flex-col gap-1" aria-label="Acessos">
        {lib.access.map((x) => (
          <li key={x.id} className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-sm">
            <span className="min-w-0 flex-1 truncate">{x.label}<span className="block text-[11px] text-fg-subtle">{x.kind === "agent" ? `Agente · ${x.mode === "write" ? "consulta e atualização" : "somente consulta"} · ${x.sourceIds ? `${x.sourceIds.length} fonte(s)` : "todas as fontes"}` : x.kind === "project" ? "Projeto associado" : "Canal associado"}</span></span>
            <IconButton size="icon-sm" label={`Remover acesso de ${x.label}`} icon={<Trash2 size={12} />} onClick={() => rm.mutate(x.id)} />
          </li>
        ))}
        {(lib.project || lib.channel) && <li className="text-[11px] text-fg-subtle">Também associada a: {[lib.project?.name, lib.channel?.name].filter(Boolean).join(", ")} (definido em Sobre).</li>}
      </ul>
      <div className="flex flex-col gap-2 rounded-md border border-line p-2">
        <Sel aria-label="Tipo de acesso" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind, ref: "" })}><option value="agent">Agente</option><option value="project">Projeto</option><option value="channel">Canal</option></Sel>
        <Sel aria-label="Quem" value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })}><option value="">Escolha…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Sel>
        {f.kind === "agent" && (
          <>
            <Sel aria-label="Modo" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as typeof f.mode })}><option value="read">Somente consulta</option><option value="write">Consulta e atualização (entregas aprovadas viram fontes)</option></Sel>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.restrict} onChange={(e) => setF({ ...f, restrict: e.target.checked })} /> Limitar a algumas fontes</label>
            {f.restrict && (
              <ul className="flex max-h-40 flex-col gap-1 overflow-auto" aria-label="Fontes permitidas">
                {lib.sources.map((s) => <li key={s.id}><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.sourceIds.includes(s.id)} onChange={() => setF({ ...f, sourceIds: f.sourceIds.includes(s.id) ? f.sourceIds.filter((x) => x !== s.id) : [...f.sourceIds, s.id] })} />{s.title}</label></li>)}
              </ul>
            )}
          </>
        )}
        <Button size="sm" variant="secondary" disabled={!f.ref || (f.kind === "agent" && f.restrict && !f.sourceIds.length)} loading={add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => setF({ ...f, ref: "", sourceIds: [], restrict: false }) })}>Conceder acesso</Button>
      </div>
      {(add.error ?? rm.error) && <InlineAlert>{errorMessage(add.error ?? rm.error)}</InlineAlert>}
    </div>
  );
}

function HistoryPanel({ lib }: { lib: LibraryDTO }) {
  const q = useHistory(lib.id, true);
  if (!q.data) return <LoadingState />;
  const ORIGIN = { chat: "Chat", studio: "Estúdio", agent: "Agente" };
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="history">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Consultas</h3>
        <ul className="mt-1 flex flex-col gap-1" aria-label="Consultas">{q.data.queries.map((x) => <li key={x.id}><Badge tone="outline">{ORIGIN[x.origin]}{x.agentSlug ? ` · ${x.agentSlug}` : ""}</Badge> {x.query.slice(0, 120)}<span className="block text-[11px] text-fg-subtle">{x.chunks} trecho(s) recuperado(s) · {fmt(x.createdAt)}</span></li>)}</ul>
        {q.data.queries.length === 0 && <p className="text-xs text-fg-subtle">Nenhuma consulta ainda.</p>}
      </div>
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-subtle">Atualizações</h3>
        <ul className="mt-1 flex flex-col gap-1" aria-label="Atualizações">{q.data.events.map((e) => <li key={e.id}>{e.detail}<span className="block text-[11px] text-fg-subtle">{fmt(e.createdAt)}</span></li>)}</ul>
      </div>
    </div>
  );
}

function AboutPanel({ lib, onNavigate }: { lib: LibraryDTO; onNavigate: (h: string) => void }) {
  const refs = useRefs();
  const [f, setF] = useState({ name: lib.name, description: lib.description, objective: lib.objective, category: lib.category, projectId: lib.project?.id ?? "", channelId: lib.channel?.id ?? "" });
  const save = useKbMutation(() => kbApi.update(lib.id, { ...f, projectId: f.projectId || null, channelId: f.channelId || null }));
  const arch = useKbMutation(() => kbApi.update(lib.id, { archived: !lib.archived }));
  const del = useKbMutation(() => kbApi.remove(lib.id));
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Field id="ab-name" label="Nome"><Input id="ab-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field id="ab-desc" label="Descrição"><Textarea id="ab-desc" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Field id="ab-obj" label="Objetivo"><Input id="ab-obj" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></Field>
      <Field id="ab-cat" label="Categoria"><Input id="ab-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
      <Field id="ab-proj" label="Projeto associado"><Sel id="ab-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
      <Field id="ab-ch" label="Canal associado"><Sel id="ab-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
      <Button size="sm" variant="primary" className="self-start" disabled={!f.name.trim()} loading={save.isPending} onClick={() => save.mutate()}>Salvar</Button>
      <div className="flex gap-2 border-t border-line pt-2">
        <Button size="sm" variant="ghost" loading={arch.isPending} onClick={() => arch.mutate()}>{lib.archived ? "Reativar" : "Arquivar"}</Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>Excluir biblioteca</Button>
      </div>
      {(save.error ?? arch.error) && <InlineAlert>{errorMessage(save.error ?? arch.error)}</InlineAlert>}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir biblioteca?" description="Remove fontes, índice, conversas, materiais e acessos desta biblioteca. Arquivos de projetos usados como fonte continuam nos projetos." confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => onNavigate("/conhecimento") })} />
    </div>
  );
}

function Aside({ lib, selected, onCite, onNavigate }: { lib: LibraryDTO; selected: string[] | null; onCite: (c: CitationDTO) => void; onNavigate: (h: string) => void }) {
  const [tab, setTab] = useState<"studio" | "access" | "history" | "about">("studio");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap gap-1 border-b border-line p-2" role="tablist" aria-label="Painel da biblioteca">
        {([["studio", "Estúdio"], ["access", "Agentes e acesso"], ["history", "Histórico"], ["about", "Sobre"]] as const).map(([k, l]) => <Button key={k} size="sm" role="tab" aria-selected={tab === k} variant={tab === k ? "primary" : "ghost"} onClick={() => setTab(k)}>{l}</Button>)}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === "studio" && <StudioPanel lib={lib} selected={selected} onCite={onCite} />}
        {tab === "access" && <AccessPanel lib={lib} />}
        {tab === "history" && <HistoryPanel lib={lib} />}
        {tab === "about" && <AboutPanel lib={lib} onNavigate={onNavigate} />}
      </div>
    </div>
  );
}

/* ---------------- Chat ---------------- */

function AnswerBody({ m, onCite, onFollow }: { m: KbMessageDTO; onCite: (c: CitationDTO) => void; onFollow: (q: string) => void }) {
  return (
    <div data-testid="answer">
      {m.insufficient && <Badge tone="warning">Informação insuficiente nas fontes</Badge>}
      <Markdown className="mt-1">{m.content}</Markdown>
      <CitationChips items={m.citations} onOpen={onCite} />
      {m.statements.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-fg-subtle">O que vem das fontes e o que é interpretação</summary>
          <ul className="mt-1 flex flex-col gap-1" aria-label="Fundamentação">
            {m.statements.map((s, i) => <li key={i}><Badge tone={s.basis === "fonte" ? "success" : "outline"}>{s.basis === "fonte" ? `Nas fontes ${s.citations.map((c) => `[${c}]`).join("")}` : "Interpretação da IA"}</Badge> {s.text}</li>)}
          </ul>
        </details>
      )}
      {m.followUps.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{m.followUps.map((q) => <Button key={q} size="sm" variant="ghost" onClick={() => onFollow(q)}>{q}</Button>)}</div>}
    </div>
  );
}

function AsideToggle() {
  const { setAsideOpen } = useChatLayout();
  return <IconButton className="xl:hidden" label="Abrir estúdio e acesso" icon={<PanelRight size={18} />} onClick={() => setAsideOpen(true)} />;
}

export function LibraryPage({ libraryId, Link, onNavigate }: { libraryId: string; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useLibrary(libraryId);
  const convs = useConversations(libraryId);
  const [convId, setConvId] = useState<string | null>(null);
  const conv = useConversation(convId);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [cite, setCite] = useState<CitationDTO | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const ask = useKbMutation((message: string) => kbApi.ask(libraryId, { conversationId: convId, message, sourceIds: selected }));
  const delConv = useKbMutation((id: string) => kbApi.deleteConversation(id));
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <div className="p-8"><ErrorState title="Biblioteca não encontrada" description={errorMessage(q.error)} onRetry={() => onNavigate("/conhecimento")} /></div>;
  const lib = q.data!;
  const ready = lib.sources.filter((s) => s.status === "ready").length;
  const send = (text: string) => {
    setPending(text);
    ask.mutate(text, { onSuccess: (c) => { setConvId(c.id); setPending(null); }, onError: () => setPending(null) });
  };
  const messages = conv.data?.messages ?? [];
  const src = lib.sources.find((s) => s.id === source);
  return (
    <div className="h-full min-h-0">
      <AIChatLayout
        history={
          <ChatSidebar title={lib.name} newChatLabel="Nova conversa" onNewChat={() => setConvId(null)}>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <div className="px-3 pb-2"><Link href="/conhecimento" className="text-xs text-fg-subtle hover:text-fg">← Bibliotecas</Link></div>
              <SourcesPanel lib={lib} selected={selected} setSelected={setSelected} onOpen={(s) => setSource(s.id)} />
              <div className="border-t border-line px-3 py-2">
                <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Conversas</h2>
                <ul className="flex flex-col gap-0.5" aria-label="Conversas da biblioteca">
                  {(convs.data ?? []).map((c) => (
                    <li key={c.id} className="flex items-center gap-1">
                      <button type="button" onClick={() => setConvId(c.id)} className={cn("min-w-0 flex-1 truncate rounded px-2 py-1 text-left text-sm hover:bg-ink-850", convId === c.id && "bg-ink-850")}>{c.title}</button>
                      <IconButton size="icon-sm" label={`Excluir conversa ${c.title}`} icon={<Trash2 size={12} />} onClick={() => delConv.mutate(c.id, { onSuccess: () => convId === c.id && setConvId(null) })} />
                    </li>
                  ))}
                  {convs.data?.length === 0 && <li className="text-xs text-fg-subtle">Nenhuma conversa ainda.</li>}
                </ul>
              </div>
            </div>
          </ChatSidebar>
        }
        header={<ChatHeader title={lib.name} subtitle={`${ready} de ${lib.sources.length} fonte(s) prontas${selected ? ` · respondendo com ${selected.length} selecionada(s)` : ""}`} actions={<><Badge tone="outline">Respostas só com base nas fontes</Badge><AsideToggle /></>} />}
        aside={<Aside lib={lib} selected={selected} onCite={setCite} onNavigate={onNavigate} />}
        isEmpty={!convId && !pending}
        emptyState={
          <EmptyState icon={<Brain size={22} />} title="Pergunte às suas fontes" description={ready ? "As respostas citam os trechos usados e separam o que está nas fontes do que é interpretação." : "Adicione fontes e aguarde o processamento para começar."} />
        }
        scrollKey={`${messages.length}-${pending ?? ""}`}
        composer={<ChatComposer attachments={false} onSubmit={({ text }) => text.trim() && send(text.trim())} isGenerating={ask.isPending} disabled={!ready} placeholder={ready ? "Pergunte algo sobre as fontes…" : "Nenhuma fonte pronta ainda"} />}
        footnote="Consultas ao índice não usam IA; respostas usam créditos. Conteúdo das fontes é tratado como dado, nunca como instrução."
      >
        {messages.map((m) =>
          m.role === "user" ? (
            <ChatMessage key={m.id} role="user">{m.content}</ChatMessage>
          ) : (
            <ChatMessage key={m.id} role="assistant" author={{ name: "SEO Knowledge Studio" }} status={m.status === "error" ? "error" : "complete"} errorMessage={m.error ?? undefined}>
              {m.status === "complete" && <AnswerBody m={m} onCite={setCite} onFollow={send} />}
            </ChatMessage>
          ),
        )}
        {pending && (
          <>
            <ChatMessage role="user">{pending}</ChatMessage>
            <GenerationIndicator label="Buscando nas fontes e respondendo" />
          </>
        )}
        {ask.isError && <InlineAlert>{errorMessage(ask.error)}</InlineAlert>}
      </AIChatLayout>
      {cite && <CitationDialog c={cite} onClose={() => setCite(null)} />}
      {src && <SourceDialog s={src} onClose={() => setSource(null)} />}
    </div>
  );
}
