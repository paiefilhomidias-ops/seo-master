"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FILE_ACCEPT, FILE_FAMILIES, FILE_FAMILY_LABEL, FILE_FORMATS, FILE_LIMITS, FILE_EXTS, type FileFamily, type FileFolderDTO, type FileListQuery, type StoredFileDTO,
} from "@seo-master/contracts";
import {
  ActionMenu, Badge, BarList, Button, Card, Columns, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, ProgressBar, Tabs, cn, errorMessage,
} from "@seo-master/ui";
import {
  ArchiveRestore, ChevronRight, Download, FileText, Film, Folder, FolderPlus, HardDrive, Image, LayoutGrid, List, Pencil, RotateCw, Search, Star, Trash2, Upload, UserPlus, Volume2, X,
} from "@seo-master/ui/icons";
import { FileDetail, Sel, StatusBadge, folderPaths, formatLabel } from "./FileDetail";
import { filesApi, fileUrls, formatBytes, formatDate, uploadFile, type UploadProgress } from "./api";

type View = "all" | "recent" | "starred" | "shared_with_me" | "trash" | "space";
type Sort = FileListQuery["sort"];
type Filters = { q: string; family: FileFamily | ""; ext: string; from: string; to: string; projectId: string; tag: string };
const EMPTY: Filters = { q: "", family: "", ext: "", from: "", to: "", projectId: "", tag: "" };

type UploadItem = {
  key: string;
  file: File;
  folderId: string | null;
  status: "waiting" | "sending" | "done" | "error" | "cancelled";
  progress: UploadProgress | null;
  error: string | null;
  sessionId: string | null;
  duplicates: { id: string; name: string }[];
  fileId: string | null;
  ctrl: AbortController | null;
};

const familyIcon = (f: StoredFileDTO["family"]) => (f === "image" ? Image : f === "video" ? Film : f === "audio" ? Volume2 : FileText);

/** Gerenciador de arquivos do SEO Master (Bloco 30). */
export function FilesHome({ initialFileId = null }: { initialFileId?: string | null }) {
  const qc = useQueryClient();
  const [view, setView] = useState<View>("all");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [debouncedQ, setDebouncedQ] = useState("");
  const [sort, setSort] = useState<Sort>("updated");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [limit, setLimit] = useState(60);
  const [open, setOpen] = useState<string | null>(initialFileId);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [folderDialog, setFolderDialog] = useState<null | { mode: "create" } | { mode: "rename" | "share"; folder: FileFolderDTO }>(null);
  const [confirmFolder, setConfirmFolder] = useState<FileFolderDTO | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const started = useRef(new Set<string>());

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(filters.q.trim()), 300);
    return () => clearTimeout(t);
  }, [filters.q]);
  useEffect(() => {
    try {
      const v = localStorage.getItem("files.layout");
      if (v === "grid" || v === "list") setLayout(v);
    } catch { /* preferências locais são opcionais */ }
  }, []);
  const changeLayout = (l: "list" | "grid") => {
    setLayout(l);
    try { localStorage.setItem("files.layout", l); } catch { /* idem */ }
  };

  const searching = Boolean(debouncedQ || filters.family || filters.ext || filters.from || filters.to || filters.projectId || filters.tag);
  const query: Partial<FileListQuery> = {
    view: view === "starred" || view === "space" ? "all" : view,
    sort, dir, limit,
    ...(view === "all" && !searching ? { folderId: folderId ?? "root" } : {}),
    ...(view === "starred" ? { starred: "1" as const } : {}),
    ...(debouncedQ ? { q: debouncedQ } : {}),
    ...(filters.family ? { family: filters.family } : {}),
    ...(filters.ext ? { ext: filters.ext } : {}),
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: filters.to } : {}),
    ...(filters.projectId ? { projectId: filters.projectId } : {}),
    ...(filters.tag.trim() ? { tag: filters.tag.trim() } : {}),
  };
  const list = useQuery({
    queryKey: ["files", "list", query],
    queryFn: () => filesApi.list(query),
    enabled: view !== "space",
    placeholderData: (prev) => prev,
    refetchInterval: (q) => (q.state.data?.files.some((f) => f.status === "pending" || f.status === "processing") ? 3000 : false),
  });
  const targets = useQuery({ queryKey: ["files", "targets"], queryFn: filesApi.targets, staleTime: 60_000 });
  const folders = useQuery({ queryKey: ["files", "folders"], queryFn: filesApi.folders, staleTime: 15_000 });

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["files"] }), [qc]);

  /* ---------- Envio ---------- */
  const patch = (key: string, p: Partial<UploadItem>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const run = async (item: UploadItem) => {
    const ctrl = new AbortController();
    patch(item.key, { status: "sending", error: null, ctrl, progress: { sent: 0, total: item.file.size, phase: "sending" } });
    try {
      const r = await uploadFile(item.file, { folderId: item.folderId, projectId: null }, {
        signal: ctrl.signal,
        sessionId: item.sessionId,
        onSession: (id) => patch(item.key, { sessionId: id }),
        onProgress: (p) => patch(item.key, { progress: p }),
      });
      patch(item.key, { status: "done", fileId: r.file.id, duplicates: r.duplicates, ctrl: null });
      refresh();
    } catch (e) {
      const aborted = (e as { code?: string }).code === "aborted";
      patch(item.key, { status: aborted ? "cancelled" : "error", error: aborted ? null : errorMessage(e), ctrl: null, ...(aborted ? { sessionId: null } : {}) });
    }
  };
  const enqueue = (list: FileList | File[]) => {
    const items: UploadItem[] = [...list].map((file) => ({
      key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
      file, folderId: view === "all" ? folderId : null, status: "waiting", progress: null, error: null, sessionId: null, duplicates: [], fileId: null, ctrl: null,
    }));
    const tooBig = items.filter((i) => i.file.size > FILE_LIMITS.maxFileMB * 1024 * 1024);
    for (const i of tooBig) Object.assign(i, { status: "error", error: `Maior que o limite de ${FILE_LIMITS.maxFileMB / 1024} GB por arquivo.` });
    setUploads((u) => [...items, ...u]);
  };
  // Até 3 envios simultâneos.
  useEffect(() => {
    const active = uploads.filter((u) => u.status === "sending").length;
    const next = uploads.filter((u) => u.status === "waiting").slice(0, Math.max(0, 3 - active));
    for (const n of next) {
      // Cada tentativa começa uma única vez (o efeito pode rodar de novo antes de o estado mudar).
      if (started.current.has(n.key + ":running")) continue;
      started.current.add(n.key + ":running");
      void run(n).finally(() => started.current.delete(n.key + ":running"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads]);

  /* ---------- Pastas ---------- */
  const trashFolder = useMutation({ mutationFn: (id: string) => filesApi.trashFolder(id), onSuccess: () => { setConfirmFolder(null); refresh(); } });
  const emptyTrash = useMutation({ mutationFn: filesApi.emptyTrash, onSuccess: () => { setConfirmEmpty(false); refresh(); } });
  const quick = useMutation({
    mutationFn: async (a: { kind: "star" | "trash" | "restore"; f: StoredFileDTO }) => {
      if (a.kind === "star") await filesApi.update(a.f.id, { starred: !a.f.starred });
      else if (a.kind === "trash") await filesApi.trash(a.f.id);
      else await filesApi.restore(a.f.id);
    },
    onSuccess: refresh,
  });

  const exts = useMemo(() => FILE_EXTS.filter((e) => !filters.family || FILE_FORMATS[e].family === filters.family), [filters.family]);
  const data = list.data;
  const goFolder = (id: string | null) => {
    setFolderId(id);
    setLimit(60);
  };

  return (
    <div
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-8 sm:py-8"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files") && view !== "trash" && view !== "shared_with_me") { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDragging(false); enqueue(e.dataTransfer.files); }}
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Arquivos</h1>
          <p className="text-sm text-fg-subtle">Documentos, planilhas, apresentações, imagens, áudios e vídeos do workspace. Todo envio tem o tipo real, o tamanho e o conteúdo verificados.</p>
        </div>
        <div className="flex gap-2">
          {view === "all" && <Button variant="secondary" leftIcon={<FolderPlus size={15} />} onClick={() => setFolderDialog({ mode: "create" })}>Nova pasta</Button>}
          <Button leftIcon={<Upload size={15} />} onClick={() => input.current?.click()}>Enviar arquivos</Button>
          <input ref={input} type="file" multiple hidden accept={FILE_ACCEPT} aria-label="Escolher arquivos para enviar" onChange={(e) => { if (e.target.files?.length) enqueue(e.target.files); e.target.value = ""; }} />
        </div>
      </header>

      <Tabs
        value={view}
        onChange={(v) => { setView(v as View); setLimit(60); }}
        items={[
          { id: "all", label: "Meus arquivos" },
          { id: "recent", label: "Recentes" },
          { id: "starred", label: "Favoritos" },
          { id: "shared_with_me", label: "Compartilhados comigo" },
          { id: "trash", label: "Lixeira" },
          { id: "space", label: "Espaço" },
        ]}
      />

      {uploads.length > 0 && <UploadPanel items={uploads} onCancel={(k) => { const u = uploads.find((x) => x.key === k); if (u?.ctrl) u.ctrl.abort(); else patch(k, { status: "cancelled" }); }} onRetry={(k) => patch(k, { status: "waiting", error: null })} onOpen={setOpen} onClear={() => setUploads((u) => u.filter((x) => x.status === "sending" || x.status === "waiting"))} />}
      {dragging && <div className="pointer-events-none rounded-lg border-2 border-dashed border-brand-line bg-brand-soft p-6 text-center text-sm">Solte os arquivos para enviar{view === "all" && folderId ? " para esta pasta" : ""}.</div>}

      {view === "space" ? <SpaceView /> : (
        <>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-52 flex-1">
                <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
                <Input className="h-9 pl-8" placeholder="Buscar por nome, descrição, etiqueta ou conteúdo" aria-label="Buscar arquivos" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
              </div>
              <Sel aria-label="Ordenar por" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="updated">Modificação</option>
                <option value="created">Envio</option>
                <option value="name">Nome</option>
                <option value="size">Tamanho</option>
              </Sel>
              <Button size="sm" variant="ghost" aria-label={dir === "asc" ? "Ordem crescente" : "Ordem decrescente"} onClick={() => setDir(dir === "asc" ? "desc" : "asc")}>{dir === "asc" ? "↑ Crescente" : "↓ Decrescente"}</Button>
              <div className="flex rounded-md border border-line">
                <IconButton size="icon-sm" label="Lista" aria-pressed={layout === "list"} className={layout === "list" ? "bg-ink-700" : undefined} icon={<List size={15} />} onClick={() => changeLayout("list")} />
                <IconButton size="icon-sm" label="Grade" aria-pressed={layout === "grid"} className={layout === "grid" ? "bg-ink-700" : undefined} icon={<LayoutGrid size={15} />} onClick={() => changeLayout("grid")} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Sel aria-label="Tipo" value={filters.family} onChange={(e) => setFilters({ ...filters, family: e.target.value as FileFamily | "", ext: "" })}>
                <option value="">Todos os tipos</option>
                {FILE_FAMILIES.map((f) => <option key={f} value={f}>{FILE_FAMILY_LABEL[f]}</option>)}
              </Sel>
              <Sel aria-label="Formato" value={filters.ext} onChange={(e) => setFilters({ ...filters, ext: e.target.value })}>
                <option value="">Todos os formatos</option>
                {exts.map((e) => <option key={e} value={e}>.{e} — {FILE_FORMATS[e].label}</option>)}
              </Sel>
              <Input type="date" className="h-9" aria-label="Enviado a partir de" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
              <Input type="date" className="h-9" aria-label="Enviado até" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
              <Sel aria-label="Projeto" value={filters.projectId} onChange={(e) => setFilters({ ...filters, projectId: e.target.value })}>
                <option value="">Todos os projetos</option>
                {targets.data?.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Sel>
              <Input className="h-9" placeholder="Etiqueta" aria-label="Etiqueta" value={filters.tag} onChange={(e) => setFilters({ ...filters, tag: e.target.value })} />
            </div>
            {searching && <div><Button size="sm" variant="ghost" leftIcon={<X size={14} />} onClick={() => setFilters(EMPTY)}>Limpar filtros</Button></div>}
          </div>

          {view === "all" && !searching && (
            <nav aria-label="Pastas" className="flex flex-wrap items-center gap-1 text-sm">
              <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-ink-800", !folderId && "font-medium")} onClick={() => goFolder(null)}>Arquivos</button>
              {data?.breadcrumb.map((b) => (
                <span key={b.id} className="flex items-center gap-1">
                  <ChevronRight size={14} className="text-fg-subtle" />
                  <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-ink-800", b.id === folderId && "font-medium")} onClick={() => goFolder(b.id)}>{b.name}</button>
                </span>
              ))}
            </nav>
          )}
          {view === "trash" && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-fg-subtle">Itens na lixeira são excluídos definitivamente após {FILE_LIMITS.trashDays} dias.</p>
              {Boolean(data?.files.length) && <Button size="sm" variant="danger" leftIcon={<Trash2 size={14} />} onClick={() => setConfirmEmpty(true)}>Esvaziar lixeira</Button>}
            </div>
          )}
          {quick.isError && <InlineAlert>{errorMessage(quick.error)}</InlineAlert>}

          {list.isPending ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} onRetry={() => list.refetch()} /> : (
            <>
              {view === "all" && !searching && data!.folders.length > 0 && (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" aria-label="Subpastas">
                  {data!.folders.map((f) => (
                    <li key={f.id}>
                      <Card variant="interactive" padding="none" className="flex items-center gap-2 px-3 py-2.5">
                        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => goFolder(f.id)}>
                          <Folder size={18} className="shrink-0 text-fg-subtle" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm">{f.name}</span>
                            <span className="block text-xs text-fg-subtle">{f.files} arquivo(s) · {formatBytes(f.bytes)}{f.project ? ` · ${f.project.name}` : ""}{f.shared ? " · compartilhada" : ""}</span>
                          </span>
                        </button>
                        <ActionMenu label={`Ações da pasta ${f.name}`} items={[
                          { label: "Renomear", icon: <Pencil size={14} />, onSelect: () => setFolderDialog({ mode: "rename", folder: f }) },
                          { label: "Compartilhar", icon: <UserPlus size={14} />, onSelect: () => setFolderDialog({ mode: "share", folder: f }) },
                          { label: "Mover para a lixeira", icon: <Trash2 size={14} />, danger: true, onSelect: () => setConfirmFolder(f) },
                        ]} />
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
              {data!.files.length === 0 ? (
                <EmptyState
                  icon={<HardDrive size={20} />}
                  title={view === "trash" ? "A lixeira está vazia" : view === "shared_with_me" ? "Nada compartilhado com você" : searching ? "Nenhum arquivo encontrado" : "Nenhum arquivo aqui"}
                  description={view === "all" && !searching ? "Envie arquivos ou arraste-os para esta página." : undefined}
                />
              ) : layout === "list" ? (
                <FileTable files={data!.files} view={view} onOpen={setOpen} onQuick={(kind, f) => quick.mutate({ kind, f })} />
              ) : (
                <FileGrid files={data!.files} onOpen={setOpen} />
              )}
              {data!.total > data!.files.length && (
                <div className="flex justify-center"><Button variant="secondary" size="sm" loading={list.isFetching} onClick={() => setLimit(Math.min(200, limit + 60))} disabled={limit >= 200}>Carregar mais ({data!.files.length} de {data!.total})</Button></div>
              )}
            </>
          )}
        </>
      )}

      {open && <FileDetail fileId={open} onClose={() => setOpen(null)} targets={targets.data} folders={folders.data ?? []} />}
      {folderDialog && <FolderDialog state={folderDialog} parentId={folderId} projects={targets.data?.projects ?? []} folders={folders.data ?? []} onClose={() => setFolderDialog(null)} onDone={refresh} />}
      <ConfirmDialog open={Boolean(confirmFolder)} onClose={() => setConfirmFolder(null)} onConfirm={() => confirmFolder && trashFolder.mutate(confirmFolder.id)} loading={trashFolder.isPending}
        title={`Mover "${confirmFolder?.name ?? ""}" para a lixeira?`} description={<>A pasta, as subpastas e os arquivos dentro dela vão para a lixeira e podem ser restaurados por {FILE_LIMITS.trashDays} dias.{trashFolder.isError && <span className="mt-2 block text-brand">{errorMessage(trashFolder.error)}</span>}</>} confirmLabel="Mover para a lixeira" />
      <ConfirmDialog open={confirmEmpty} onClose={() => setConfirmEmpty(false)} onConfirm={() => emptyTrash.mutate()} loading={emptyTrash.isPending}
        title="Esvaziar a lixeira?" description={<>Todos os arquivos da lixeira serão excluídos definitivamente, com versões, pré-visualizações e índices. Esta ação é irreversível.{emptyTrash.isError && <span className="mt-2 block text-brand">{errorMessage(emptyTrash.error)}</span>}</>} confirmLabel="Excluir tudo" />
    </div>
  );
}

/* ---------------- Lista e grade ---------------- */

function FileTable({ files, view, onOpen, onQuick }: { files: StoredFileDTO[]; view: View; onOpen: (id: string) => void; onQuick: (k: "star" | "trash" | "restore", f: StoredFileDTO) => void }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[46rem] text-left text-sm">
        <thead className="bg-ink-850 text-xs text-fg-subtle">
          <tr>
            <th className="px-3 py-2 font-medium">Nome</th>
            <th className="px-3 py-2 font-medium">Formato</th>
            <th className="px-3 py-2 text-right font-medium">Tamanho</th>
            <th className="px-3 py-2 font-medium">{view === "trash" ? "Excluído em" : "Modificado"}</th>
            <th className="px-3 py-2 font-medium">Projeto</th>
            <th className="px-3 py-2 font-medium">Responsável</th>
            <th className="px-3 py-2 font-medium">Estado</th>
            <th className="px-3 py-2"><span className="sr-only">Ações</span></th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => {
            const Icon = familyIcon(f.family);
            return (
              <tr key={f.id} className="border-t border-line hover:bg-ink-850">
                <td className="max-w-80 px-3 py-2">
                  <button type="button" className="flex min-w-0 items-center gap-2 text-left hover:underline" onClick={() => onOpen(f.id)}>
                    <Icon size={16} className="shrink-0 text-fg-subtle" />
                    <span className="truncate">{f.name}</span>
                    {f.starred && <Star size={12} className="shrink-0 fill-current text-warning" aria-label="Favorito" />}
                    {f.version > 1 && <span className="shrink-0 text-xs text-fg-subtle">v{f.version}</span>}
                  </button>
                  {(f.folderPath || f.tags.length > 0) && <p className="truncate pl-6 text-xs text-fg-subtle">{[f.folderPath, f.tags.map((t) => `#${t}`).join(" ")].filter(Boolean).join(" · ")}</p>}
                </td>
                <td className="px-3 py-2 text-fg-muted">{formatLabel(f.extension)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-fg-muted">{formatBytes(f.size)}</td>
                <td className="px-3 py-2 text-fg-muted">{formatDate(view === "trash" ? f.deletedAt : f.updatedAt)}{view === "trash" && f.purgeAt && <span className="block text-xs text-fg-subtle">some em {formatDate(f.purgeAt, false)}</span>}</td>
                <td className="max-w-40 truncate px-3 py-2 text-fg-muted">{f.projects.map((p) => p.name).join(", ") || "—"}</td>
                <td className="max-w-32 truncate px-3 py-2 text-fg-muted">{f.uploadedBy.name}</td>
                <td className="px-3 py-2"><StatusBadge status={f.status} />{f.shared && <Badge tone="outline" className="ml-1">Compartilhado</Badge>}</td>
                <td className="px-2 py-2">
                  {f.access === "owner" && (
                    <ActionMenu label={`Ações de ${f.name}`} items={view === "trash" ? [
                      { label: "Restaurar", icon: <ArchiveRestore size={14} />, onSelect: () => onQuick("restore", f) },
                      { label: "Detalhes e exclusão definitiva", icon: <FileText size={14} />, onSelect: () => onOpen(f.id) },
                    ] : [
                      { label: "Abrir", icon: <FileText size={14} />, onSelect: () => onOpen(f.id) },
                      { label: f.starred ? "Remover dos favoritos" : "Favoritar", icon: <Star size={14} />, onSelect: () => onQuick("star", f) },
                      ...(f.canDownload && f.status !== "blocked" ? [{ label: "Baixar", icon: <Download size={14} />, onSelect: () => { window.location.href = fileUrls(f.id).download; } }] : []),
                      { label: "Mover para a lixeira", icon: <Trash2 size={14} />, danger: true, onSelect: () => onQuick("trash", f) },
                    ]} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FileGrid({ files, onOpen }: { files: StoredFileDTO[]; onOpen: (id: string) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {files.map((f) => {
        const Icon = familyIcon(f.family);
        const thumb = f.status === "ready" && f.preview.hasThumb;
        return (
          <li key={f.id}>
            <button type="button" onClick={() => onOpen(f.id)} className="flex w-full flex-col overflow-hidden rounded-lg border border-line text-left hover:border-line-strong focus-visible:focus-ring">
              <div className="grid aspect-[4/3] place-items-center bg-ink-900">
                {thumb ? <img src={fileUrls(f.id).thumb} alt="" loading="lazy" className="size-full object-cover" /> : <Icon size={28} className="text-fg-subtle" />}
              </div>
              <div className="flex flex-col gap-1 p-2">
                <span className="truncate text-sm" title={f.name}>{f.name}</span>
                <span className="flex items-center justify-between gap-1 text-xs text-fg-subtle">
                  <span>{formatLabel(f.extension)} · {formatBytes(f.size)}</span>
                  {f.status !== "ready" && <StatusBadge status={f.status} />}
                </span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- Fila de envio ---------------- */

function UploadPanel({ items, onCancel, onRetry, onOpen, onClear }: { items: UploadItem[]; onCancel: (k: string) => void; onRetry: (k: string) => void; onOpen: (id: string) => void; onClear: () => void }) {
  const busy = items.filter((i) => i.status === "sending" || i.status === "waiting").length;
  return (
    <section aria-label="Envios" className="rounded-lg border border-line bg-ink-850">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <p className="text-sm font-medium">{busy ? `Enviando ${busy} arquivo(s)…` : "Envios concluídos"}</p>
        {items.length > busy && <Button size="sm" variant="ghost" onClick={onClear}>Limpar concluídos</Button>}
      </div>
      <ul className="max-h-72 divide-y divide-line overflow-auto">
        {items.map((i) => {
          const pct = i.progress ? Math.round((i.progress.sent / Math.max(1, i.progress.total)) * 100) : 0;
          return (
            <li key={i.key} className="flex flex-col gap-1 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">{i.file.name} <span className="text-xs text-fg-subtle">· {formatBytes(i.file.size)}{i.file.size > FILE_LIMITS.directMB * 1024 * 1024 ? " · em partes" : ""}</span></span>
                <span className="flex shrink-0 items-center gap-1">
                  {i.status === "sending" && <span className="text-xs tabular-nums text-fg-subtle">{i.progress?.phase === "hash" ? "verificando duplicados…" : i.progress?.phase === "finishing" ? "validando…" : `${pct}%`}</span>}
                  {i.status === "waiting" && <span className="text-xs text-fg-subtle">na fila</span>}
                  {i.status === "done" && i.fileId && <Button size="sm" variant="ghost" onClick={() => onOpen(i.fileId!)}>Abrir</Button>}
                  {i.status === "cancelled" && <span className="text-xs text-fg-subtle">cancelado</span>}
                  {(i.status === "error" || i.status === "cancelled") && i.file.size <= FILE_LIMITS.maxFileMB * 1024 * 1024 && (
                    <Button size="sm" variant="ghost" leftIcon={<RotateCw size={13} />} onClick={() => onRetry(i.key)}>{i.sessionId ? "Retomar" : "Tentar de novo"}</Button>
                  )}
                  {(i.status === "sending" || i.status === "waiting") && <IconButton size="icon-sm" label={`Cancelar envio de ${i.file.name}`} icon={<X size={14} />} onClick={() => onCancel(i.key)} />}
                </span>
              </div>
              {i.status === "sending" && <ProgressBar value={i.progress?.sent ?? 0} max={i.progress?.total ?? i.file.size} label={`Progresso de ${i.file.name}`} />}
              {i.status === "error" && <p className="text-xs text-brand" role="alert">{i.error}</p>}
              {i.status === "done" && i.duplicates.length > 0 && <p className="text-xs text-warning">Conteúdo idêntico a: {i.duplicates.map((d) => d.name).join(", ")}. O conteúdo foi armazenado uma única vez.</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------- Pastas ---------------- */

function FolderDialog({ state, parentId, projects, folders, onClose, onDone }: {
  state: { mode: "create" } | { mode: "rename" | "share"; folder: FileFolderDTO };
  parentId: string | null;
  projects: { id: string; name: string }[];
  folders: FileFolderDTO[];
  onClose: () => void;
  onDone: () => void;
}) {
  const folder = state.mode === "create" ? null : state.folder;
  const [name, setName] = useState(folder?.name ?? "");
  const [projectId, setProjectId] = useState("");
  const [parent, setParent] = useState<string>(folder?.parentId ?? "");
  const [email, setEmail] = useState("");
  const [perm, setPerm] = useState<"view" | "download" | "edit">("view");
  const paths = useMemo(() => folderPaths(folders).filter((p) => p.id !== folder?.id), [folders, folder]);
  const m = useMutation({
    mutationFn: async () => {
      if (state.mode === "create") await filesApi.createFolder({ name: name.trim(), parentId, kind: projectId ? "project" : "personal", projectId: projectId || null });
      else if (state.mode === "rename") await filesApi.updateFolder(state.folder.id, { name: name.trim(), parentId: parent || null });
      else await filesApi.shareFolder(state.folder.id, { email: email.trim(), permission: perm, days: null });
    },
    onSuccess: () => { onDone(); onClose(); },
  });
  const title = state.mode === "create" ? "Nova pasta" : state.mode === "rename" ? "Renomear ou mover pasta" : `Compartilhar "${folder!.name}"`;
  return (
    <Dialog open onClose={onClose} title={title}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button loading={m.isPending} disabled={state.mode === "share" ? !email.trim() : !name.trim()} onClick={() => m.mutate()}>{state.mode === "create" ? "Criar" : state.mode === "rename" ? "Salvar" : "Conceder acesso"}</Button></>}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        {m.isError && <InlineAlert>{errorMessage(m.error)}</InlineAlert>}
        {state.mode !== "share" ? (
          <>
            <Field id="fo-name" label="Nome"><Input id="fo-name" autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
            {state.mode === "create" && (
              <Field id="fo-proj" label="Projeto (opcional)" hint="Pastas de projeto aparecem também no projeto.">
                <Sel id="fo-proj" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Pasta pessoal</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Sel>
              </Field>
            )}
            {state.mode === "rename" && (
              <Field id="fo-parent" label="Dentro de">
                <Sel id="fo-parent" value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">Arquivos (raiz)</option>
                  {paths.map((p) => <option key={p.id} value={p.id}>{p.path}</option>)}
                </Sel>
              </Field>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-fg-subtle">A pessoa passa a ver os arquivos desta pasta e das subpastas, com a permissão escolhida. Você pode revogar no detalhe de cada arquivo.</p>
            <Field id="fo-email" label="E-mail da conta"><Input id="fo-email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field id="fo-perm" label="Permissão">
              <Sel id="fo-perm" value={perm} onChange={(e) => setPerm(e.target.value as typeof perm)}>
                <option value="view">Visualizar</option>
                <option value="download">Baixar</option>
                <option value="edit">Editar dados</option>
              </Sel>
            </Field>
          </>
        )}
      </form>
    </Dialog>
  );
}

/* ---------------- Espaço ---------------- */

function SpaceView() {
  const q = useQuery({ queryKey: ["files", "usage"], queryFn: filesApi.usage });
  if (q.isPending) return <LoadingState />;
  if (q.isError) return <ErrorState description={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const u = q.data;
  const pct = u.limitBytes ? Math.min(100, (u.usedBytes / u.limitBytes) * 100) : 0;
  const saved = Math.max(0, u.usedBytes + u.trashBytes - u.storedBytes);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card padding="md" className="flex flex-col gap-2 sm:col-span-2">
          <p className="text-xs text-fg-subtle">Espaço usado</p>
          <p className="text-2xl font-semibold tabular-nums">{formatBytes(u.usedBytes)}<span className="text-sm font-normal text-fg-subtle">{u.limitBytes ? ` de ${formatBytes(u.limitBytes)}` : ""}</span></p>
          {u.limitBytes ? (
            <>
              <ProgressBar value={u.usedBytes} max={u.limitBytes} label="Uso do espaço do plano" />
              <p className="text-xs text-fg-subtle">{Math.round(pct)}% do plano {u.planName} · disponível {formatBytes(Math.max(0, u.limitBytes - u.usedBytes))}</p>
              {pct >= 90 && <InlineAlert tone="warning" className="text-xs">O espaço está quase no limite: novos envios serão recusados ao atingir 100%. Esvazie a lixeira ou mude de plano.</InlineAlert>}
            </>
          ) : (
            <p className="text-xs text-fg-subtle">
              {u.exempt
                ? "Sem limite de plano nem cobrança de créditos (conta do proprietário). Custos reais de armazenamento e tráfego são acompanhados no painel administrativo; a capacidade física do servidor continua valendo."
                : `Sem limite de espaço no plano ${u.planName}.`}
            </p>
          )}
        </Card>
        <Stat label="Arquivos" value={String(u.files)} />
        <Stat label="Na lixeira" value={formatBytes(u.trashBytes)} />
        <Stat label="Gravado de fato" value={formatBytes(u.storedBytes)} hint={saved > 0 ? `${formatBytes(saved)} economizados com arquivos idênticos` : "Arquivos idênticos são gravados uma única vez"} />
        <Stat label="Livre no servidor" value={formatBytes(u.serverFreeBytes)} hint="Capacidade física da infraestrutura" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {u.byFamily.length ? (
          <BarList title="Distribuição por tipo" subtitle="Espaço ocupado" rows={u.byFamily.map((b) => ({ label: `${b.label} (${b.files})`, value: b.bytes }))} format={(n) => formatBytes(n)} />
        ) : <EmptyState title="Sem arquivos ainda" />}
        {u.history.length > 0 && (
          <Columns title="Envios por dia" subtitle="MB enviados nos últimos dias" data={u.history.slice(-14).map((h) => ({ label: h.day.slice(8, 10) + "/" + h.day.slice(5, 7), value: Math.round((h.bytes / 1024 / 1024) * 10) / 10 }))} />
        )}
      </div>
      {u.largest.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Arquivos mais pesados</h2>
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {u.largest.map((f) => (
              <li key={f.id} className="flex justify-between gap-2 px-3 py-2">
                <span className="truncate">{f.name}</span>
                <span className="shrink-0 tabular-nums text-fg-subtle">{formatLabel(f.extension)} · {formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card padding="md" className="flex flex-col gap-1">
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-fg-subtle">{hint}</p>}
    </Card>
  );
}
