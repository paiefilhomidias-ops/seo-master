"use client";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, errorMessage } from "@seo-master/ui";
import { Download, Eye, FileText, History, Pencil, Search, Trash2, Upload } from "@seo-master/ui/icons";
import { FILE_CATEGORIES, type FileVersionDTO, type ProjectFileDTO } from "@seo-master/contracts";
import { useFiles, useWsMutation, wsApi } from "./api";
import { Checkbox, NativeSelect, fmtBytes, fmtDate, type LinkComp } from "./shared";

const SOURCE: Record<ProjectFileDTO["source"], string> = { upload: "Enviado", conversation: "De uma conversa", sigma: "Do chat do Sigma", task: "De uma tarefa" };
const ACCEPT = ".pdf,.txt,.md,.csv,.json,.docx,.xlsx,image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/mp4";

function Preview({ f, onClose }: { f: ProjectFileDTO; onClose: () => void }) {
  const url = wsApi.fileUrl(f.fileId);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (f.preview !== "text") return;
    let alive = true;
    fetch(url).then((r) => r.text()).then((t) => alive && setText(t.slice(0, 200_000)), () => alive && setText("Não foi possível carregar o conteúdo."));
    return () => { alive = false; };
  }, [f.preview, url]);
  return (
    <Dialog open onClose={onClose} title={f.name} description={`${f.category} · ${fmtBytes(f.size)} · versão ${f.version}`} className="max-w-4xl" footer={<a href={wsApi.fileUrl(f.fileId, true)} className="inline-flex h-10 items-center gap-2 rounded-md border border-line px-4 text-sm hover:bg-ink-800"><Download size={14} /> Baixar</a>}>
      <div className="max-h-[70vh] overflow-auto">
        {f.preview === "image" && <img src={url} alt={f.name} className="mx-auto max-h-[65vh] rounded-md" />}
        {f.preview === "video" && <video src={url} controls className="mx-auto max-h-[65vh] w-full rounded-md" />}
        {f.preview === "audio" && <audio src={url} controls className="w-full" />}
        {f.preview === "pdf" && <iframe src={url} title={f.name} className="h-[65vh] w-full rounded-md border border-line bg-white" />}
        {f.preview === "text" && <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-ink-850 p-3 font-mono text-sm">{text ?? "Carregando…"}</pre>}
        {f.preview === "none" && <p className="text-sm text-fg-muted">Este formato não tem visualização no navegador. Baixe o arquivo para abri-lo.</p>}
      </div>
    </Dialog>
  );
}

function EditDialog({ projectId, f, onClose }: { projectId: string; f: ProjectFileDTO; onClose: () => void }) {
  const [name, setName] = useState(f.name);
  const [category, setCategory] = useState(f.category);
  const [shared, setShared] = useState(f.sharedWithAgents);
  const save = useWsMutation(() => wsApi.updateFile(projectId, f.id, { name: name.trim(), category, sharedWithAgents: shared }));
  return (
    <Dialog open onClose={onClose} title="Editar arquivo" footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>Salvar</Button></>}>
      <div className="flex flex-col gap-3">
        <Field id="f-name" label="Nome"><Input id="f-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></Field>
        <Field id="f-cat" label="Categoria">
          <NativeSelect id="f-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
            {[...new Set([...FILE_CATEGORIES, category])].map((c) => <option key={c} value={c}>{c}</option>)}
          </NativeSelect>
        </Field>
        <Checkbox id="f-shared" checked={shared} onChange={setShared} label="Compartilhar com os agentes autorizados no projeto" hint="O conteúdo de texto entra no contexto dos agentes que podem ler arquivos do projeto." />
        {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

function Versions({ projectId, f, onClose }: { projectId: string; f: ProjectFileDTO; onClose: () => void }) {
  const [list, setList] = useState<FileVersionDTO[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = useWsMutation((file: File) => wsApi.newVersion(projectId, f.id, file));
  useEffect(() => {
    wsApi.versions(projectId, f.id).then(setList, (e) => setErr(errorMessage(e)));
  }, [projectId, f.id, upload.data]);
  return (
    <Dialog open onClose={onClose} title={`Versões de ${f.name}`} footer={<><input ref={input} type="file" hidden accept={ACCEPT} onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ""; }} /><Button variant="primary" leftIcon={<Upload size={14} />} loading={upload.isPending} onClick={() => input.current?.click()}>Enviar nova versão</Button></>}>
      {err && <InlineAlert>{err}</InlineAlert>}
      {upload.isError && <InlineAlert>{errorMessage(upload.error)}</InlineAlert>}
      {!list ? <LoadingState /> : (
        <ul className="flex flex-col divide-y divide-line">
          {list.map((v) => (
            <li key={v.fileId} className="flex items-center gap-3 py-2 text-sm">
              <Badge tone={v.current ? "success" : "outline"}>v{v.version}{v.current ? " · atual" : ""}</Badge>
              <span className="min-w-0 flex-1 truncate">{fmtDate(v.createdAt)} · {fmtBytes(v.size)}</span>
              <a href={wsApi.fileUrl(v.fileId, true)} className="text-fg-subtle hover:text-fg">Baixar</a>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Arquivos do projeto: envio, visualização, categorias, busca, compartilhamento com agentes e versões. */
export function FilesPanel({ projectId, Link }: { projectId: string; Link: LinkComp }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [category, setCategory] = useState("");
  const [uploadCategory, setUploadCategory] = useState("");
  const [shared, setShared] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const files = useFiles(projectId, { q: debounced || undefined, category: category || undefined });
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const uploadOne = useWsMutation((file: File) => wsApi.upload(projectId, file, { category: uploadCategory || undefined, shared }));
  const [preview, setPreview] = useState<ProjectFileDTO | null>(null);
  const [edit, setEdit] = useState<ProjectFileDTO | null>(null);
  const [versions, setVersions] = useState<ProjectFileDTO | null>(null);
  const [removing, setRemoving] = useState<ProjectFileDTO | null>(null);
  const remove = useWsMutation((id: string) => wsApi.removeFile(projectId, id));

  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploadErr(null);
    const arr = [...list];
    setProgress({ done: 0, total: arr.length });
    const errors: string[] = [];
    for (const [i, f] of arr.entries()) {
      try {
        await uploadOne.mutateAsync(f);
      } catch (e) {
        errors.push(`${f.name}: ${errorMessage(e)}`);
      }
      setProgress({ done: i + 1, total: arr.length });
    }
    setProgress(null);
    if (errors.length) setUploadErr(errors.join(" · "));
  };

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="relative min-w-48 flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <Input aria-label="Pesquisar arquivos" placeholder="Pesquisar por nome ou conteúdo…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <NativeSelect aria-label="Filtrar por categoria" value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto">
          <option value="">Todas as categorias</option>
          {FILE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </NativeSelect>
      </div>
      <div
        className="mb-4 flex flex-col gap-3 rounded-lg border border-dashed border-line-strong p-4 sm:flex-row sm:items-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void onFiles(e.dataTransfer.files); }}
      >
        <div className="flex-1 text-sm">
          <p className="text-fg">Arraste arquivos aqui ou envie do computador</p>
          <p className="text-xs text-fg-subtle">Documentos, PDFs, planilhas, imagens, vídeos e áudios — até 500 MB por arquivo.</p>
        </div>
        <NativeSelect aria-label="Categoria do envio" value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value)} className="w-auto">
          <option value="">Categoria automática</option>
          {FILE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </NativeSelect>
        <Checkbox id="up-shared" checked={shared} onChange={setShared} label="Compartilhar com agentes" />
        <input ref={input} type="file" multiple hidden accept={ACCEPT} aria-label="Arquivos do projeto" onChange={(e) => { void onFiles(e.target.files); e.target.value = ""; }} />
        <Button variant="primary" leftIcon={<Upload size={14} />} loading={Boolean(progress)} onClick={() => input.current?.click()}>
          {progress ? `Enviando ${progress.done}/${progress.total}` : "Enviar arquivos"}
        </Button>
      </div>
      {uploadErr && <InlineAlert className="mb-3">{uploadErr}</InlineAlert>}
      {files.isLoading ? <LoadingState /> : files.isError ? <ErrorState description={errorMessage(files.error)} onRetry={() => void files.refetch()} /> : files.data!.length === 0 ? (
        <EmptyState icon={<FileText size={20} />} title={q || category ? "Nada encontrado" : "Nenhum arquivo ainda"} description="Arquivos enviados aqui, anexos das conversas do projeto e do chat do Sigma ficam reunidos nesta área." />
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Arquivos do projeto">
          {files.data!.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <FileText size={16} className="shrink-0 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => setPreview(f)} className="block max-w-full truncate text-left font-medium hover:underline focus-visible:focus-ring">{f.name}</button>
                <span className="text-xs text-fg-subtle">
                  {f.category} · {fmtBytes(f.size)}{f.version > 1 ? ` · v${f.version}` : ""} · {SOURCE[f.source]}{f.conversation ? <> (<Link href={`/chat/${f.conversation.id}`} className="underline-offset-2 hover:underline">{f.conversation.title}</Link>)</> : null} · {fmtDate(f.addedAt)}
                </span>
              </div>
              {f.sharedWithAgents ? <Badge tone="brand">Agentes</Badge> : <Badge tone="neutral">Privado</Badge>}
              <div className="flex gap-0.5">
                <IconButton size="icon-sm" label={`Visualizar ${f.name}`} icon={<Eye size={14} />} onClick={() => setPreview(f)} />
                <a href={wsApi.fileUrl(f.fileId, true)} aria-label={`Baixar ${f.name}`} title="Baixar" className="grid size-7 place-items-center rounded-sm text-fg-muted hover:bg-ink-800 hover:text-fg"><Download size={14} /></a>
                <IconButton size="icon-sm" label={`Versões de ${f.name}`} icon={<History size={14} />} onClick={() => setVersions(f)} />
                <IconButton size="icon-sm" label={`Editar ${f.name}`} icon={<Pencil size={14} />} onClick={() => setEdit(f)} />
                <IconButton size="icon-sm" label={`Excluir ${f.name}`} icon={<Trash2 size={14} />} onClick={() => setRemoving(f)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {preview && <Preview f={preview} onClose={() => setPreview(null)} />}
      {edit && <EditDialog projectId={projectId} f={edit} onClose={() => setEdit(null)} />}
      {versions && <Versions projectId={projectId} f={versions} onClose={() => setVersions(null)} />}
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Excluir ${removing?.name ?? "arquivo"}?`}
        description="O arquivo sai do projeto. Se não estiver em outro projeto, o conteúdo e as versões anteriores são excluídos."
        confirmLabel="Excluir"
        loading={remove.isPending}
        onConfirm={() => remove.mutate(removing!.id, { onSuccess: () => setRemoving(null) })}
      />
    </section>
  );
}
