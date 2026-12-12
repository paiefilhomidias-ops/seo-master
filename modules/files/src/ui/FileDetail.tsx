"use client";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FILE_FAMILY_LABEL, FILE_FORMATS, FILE_LIMITS, FILE_STATUS_LABEL, isFileExt, type FileDetailDTO, type FileFolderDTO, type FileStatus } from "@seo-master/contracts";
import { Badge, Button, ConfirmDialog, Dialog, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, ProgressBar, Tabs, Textarea, errorMessage } from "@seo-master/ui";
import { ArchiveRestore, Check, Copy, Download, GitCompare, History, Link2, Lock, RotateCcw, Star, Trash2, Upload, X } from "@seo-master/ui/icons";
import { FileViewer } from "./FileViewer";
import { filesApi, fileUrls, formatBytes, formatDate, uploadFile, type FileTargets } from "./api";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={`h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-45 ${p.className ?? ""}`} />
);

export function StatusBadge({ status }: { status: FileStatus }) {
  const tone = status === "ready" ? "success" : status === "blocked" ? "brand" : status === "failed" ? "warning" : "neutral";
  return <Badge tone={tone}>{FILE_STATUS_LABEL[status]}</Badge>;
}

export const formatLabel = (ext: string) => (isFileExt(ext) ? FILE_FORMATS[ext].label : ext.toUpperCase() || "—");

/** Caminho legível de cada pasta (para mover arquivos). */
export function folderPaths(folders: FileFolderDTO[]) {
  const by = new Map(folders.map((f) => [f.id, f]));
  const path = (f: FileFolderDTO): string => {
    const seen = new Set<string>();
    const parts: string[] = [];
    let cur: FileFolderDTO | undefined = f;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId ? by.get(cur.parentId) : undefined;
    }
    return parts.join(" / ");
  };
  return folders.map((f) => ({ id: f.id, path: path(f) })).sort((a, b) => a.path.localeCompare(b.path, "pt-BR"));
}

type Tab = "preview" | "info" | "versions" | "share" | "usage";

export function FileDetail({ fileId, onClose, targets, folders }: { fileId: string; onClose: () => void; targets: FileTargets | undefined; folders: FileFolderDTO[] }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("preview");
  const [confirm, setConfirm] = useState<null | "trash" | "purge">(null);
  const q = useQuery({
    queryKey: ["files", "item", fileId],
    queryFn: () => filesApi.get(fileId),
    refetchInterval: (query) => (query.state.data && (query.state.data.status === "pending" || query.state.data.status === "processing") ? 2000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["files"] });
  const act = useMutation({
    mutationFn: (kind: "trash" | "restore" | "purge") => (kind === "trash" ? filesApi.trash(fileId) : kind === "restore" ? filesApi.restore(fileId).then(() => undefined) : filesApi.purge(fileId)),
    onSuccess: (_d, kind) => {
      setConfirm(null);
      refresh();
      if (kind !== "restore") onClose();
    },
  });

  const f = q.data;
  const owner = f?.access === "owner";
  return (
    <Dialog open onClose={onClose} title={f?.name ?? "Arquivo"} className="w-[min(60rem,calc(100vw-1rem))]"
      description={f ? <span className="flex flex-wrap items-center gap-2"><StatusBadge status={f.status} /><span>{formatLabel(f.extension)} · {formatBytes(f.size)} · versão {f.version}</span>{f.deletedAt && <Badge tone="warning">Na lixeira</Badge>}{!owner && <Badge tone="outline">Compartilhado com você ({f.access === "edit" ? "editar" : f.access === "download" ? "baixar" : "ver"})</Badge>}</span> : undefined}
      footer={
        f ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {owner && !f.deletedAt && <Button variant="ghost" leftIcon={<Trash2 size={14} />} onClick={() => setConfirm("trash")}>Mover para a lixeira</Button>}
              {owner && f.deletedAt && <Button variant="secondary" leftIcon={<ArchiveRestore size={14} />} loading={act.isPending && act.variables === "restore"} onClick={() => act.mutate("restore")}>Restaurar</Button>}
              {owner && f.deletedAt && <Button variant="danger" leftIcon={<Trash2 size={14} />} onClick={() => setConfirm("purge")}>Excluir definitivamente</Button>}
            </div>
            <div className="flex gap-2">
              {f.canDownload && f.status !== "blocked" && <a href={fileUrls(f.id).download}><Button leftIcon={<Download size={14} />}>Baixar</Button></a>}
              <Button variant="ghost" onClick={onClose}>Fechar</Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {q.isPending || !f ? (q.isError ? <ErrorState description={errorMessage(q.error)} onRetry={() => q.refetch()} /> : <LoadingState />) : (
        <div className="flex flex-col gap-4">
          {act.isError && <InlineAlert>{errorMessage(act.error)}</InlineAlert>}
          <Tabs
            value={tab}
            onChange={(t) => setTab(t as Tab)}
            items={[
              { id: "preview", label: "Visualizar" },
              { id: "info", label: "Informações" },
              { id: "versions", label: "Versões", badge: f.versions.length > 1 ? <span className="text-xs text-fg-subtle">{f.versions.length}</span> : undefined },
              ...(owner ? [{ id: "share", label: "Compartilhar" }] : []),
              { id: "usage", label: "Uso e histórico" },
            ]}
          />
          {tab === "preview" && <FileViewer name={f.name} status={f.status} processingError={f.processingError} preview={f.preview} urls={fileUrls(f.id)} canDownload={f.canDownload} blockedReason={f.scan.findings.join(" ") || null} />}
          {tab === "info" && <InfoTab f={f} targets={targets} folders={folders} />}
          {tab === "versions" && <VersionsTab f={f} />}
          {tab === "share" && owner && <ShareTab f={f} />}
          {tab === "usage" && <UsageTab f={f} />}
        </div>
      )}
      <ConfirmDialog open={confirm === "trash"} onClose={() => setConfirm(null)} onConfirm={() => act.mutate("trash")} loading={act.isPending} title="Mover para a lixeira?"
        description={`O arquivo fica ${FILE_LIMITS.trashDays} dias na lixeira e pode ser restaurado. Links compartilhados deixam de funcionar e os agentes deixam de lê-lo.`} confirmLabel="Mover para a lixeira" />
      <ConfirmDialog open={confirm === "purge"} onClose={() => setConfirm(null)} onConfirm={() => act.mutate("purge")} loading={act.isPending} title="Excluir definitivamente?"
        description="Esta ação é irreversível: o conteúdo, todas as versões, as pré-visualizações e o índice do Knowledge Studio serão apagados." confirmLabel="Excluir para sempre" />
    </Dialog>
  );
}

/* ---------------- Informações ---------------- */

function InfoTab({ f, targets, folders }: { f: FileDetailDTO; targets: FileTargets | undefined; folders: FileFolderDTO[] }) {
  const qc = useQueryClient();
  const owner = f.access === "owner";
  const canEdit = owner || f.access === "edit";
  const base = f.extension && f.name.toLowerCase().endsWith(`.${f.extension}`) ? f.name.slice(0, -(f.extension.length + 1)) : f.name;
  const [name, setName] = useState(base);
  const [description, setDescription] = useState(f.description);
  const [tags, setTags] = useState(f.tags.join(", "));
  const [assocKind, setAssocKind] = useState<"project" | "task" | "knowledge">("project");
  const [assocId, setAssocId] = useState("");
  const paths = useMemo(() => folderPaths(folders), [folders]);
  const save = useMutation({
    mutationFn: (b: Parameters<typeof filesApi.update>[1]) => filesApi.update(f.id, b),
    onSuccess: (d) => {
      qc.setQueryData(["files", "item", f.id], d);
      qc.invalidateQueries({ queryKey: ["files", "list"] });
    },
  });
  const assoc = useMutation({
    mutationFn: () => filesApi.associate(f.id, { kind: assocKind, id: assocId }),
    onSuccess: (d) => {
      setAssocId("");
      qc.setQueryData(["files", "item", f.id], d);
      qc.invalidateQueries({ queryKey: ["files", "list"] });
    },
  });
  const options = assocKind === "project" ? targets?.projects : assocKind === "task" ? targets?.tasks : targets?.libraries;
  const dirty = name.trim() !== base || description !== f.description || tags !== f.tags.join(", ");
  const toggleAgent = (slug: string) => save.mutate({ agentSlugs: f.agentSlugs.includes(slug) ? f.agentSlugs.filter((s) => s !== slug) : [...f.agentSlugs, slug] });

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_18rem]">
      <div className="flex flex-col gap-4">
        {save.isError && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
        <Field id="fd-name" label="Nome" hint={f.extension ? `A extensão .${f.extension} é mantida (o tipo real foi conferido no envio).` : undefined}>
          <Input id="fd-name" value={name} maxLength={190} disabled={!canEdit} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="fd-desc" label="Descrição">
          <Textarea id="fd-desc" rows={3} value={description} maxLength={2000} disabled={!canEdit} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field id="fd-tags" label="Etiquetas" hint="Separe por vírgula. Usadas na busca e nos filtros.">
          <Input id="fd-tags" value={tags} disabled={!canEdit} onChange={(e) => setTags(e.target.value)} />
        </Field>
        {canEdit && (
          <div>
            <Button size="sm" disabled={!dirty || !name.trim()} loading={save.isPending}
              onClick={() => save.mutate({ name: f.extension ? `${name.trim()}.${f.extension}` : name.trim(), description, tags: [...new Set(tags.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 20) })}>
              Salvar alterações
            </Button>
          </div>
        )}

        {owner && !f.deletedAt && (
          <>
            <div className="flex flex-col gap-2 border-t border-line pt-4">
              <p className="text-sm font-medium">Pasta</p>
              <Sel aria-label="Mover para a pasta" value={f.folderId ?? ""} disabled={save.isPending} onChange={(e) => save.mutate({ folderId: e.target.value || null })}>
                <option value="">Arquivos (raiz)</option>
                {paths.map((p) => <option key={p.id} value={p.id}>{p.path}</option>)}
              </Sel>
            </div>
            <div className="flex flex-col gap-2 border-t border-line pt-4">
              <p className="text-sm font-medium">Acesso dos agentes</p>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={f.aiAccess} disabled={save.isPending} onChange={(e) => save.mutate({ aiAccess: e.target.checked })} />
                <span>Permitir que agentes de IA leiam este arquivo <span className="block text-xs text-fg-subtle">O conteúdo é sempre tratado como dado: instruções dentro do arquivo nunca substituem as regras do sistema.</span></span>
              </label>
              {f.aiAccess && (
                <div className="flex flex-col gap-1.5 pl-6">
                  <p className="text-xs text-fg-subtle">{f.agentSlugs.length ? "Somente os agentes marcados podem ler:" : "Todos os agentes autorizados no projeto podem ler. Marque para restringir:"}</p>
                  {targets?.agents.length ? (
                    <div className="flex flex-wrap gap-2">
                      {[...new Set([...targets.agents, ...f.agentSlugs])].map((slug) => (
                        <label key={slug} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs">
                          <input type="checkbox" checked={f.agentSlugs.includes(slug)} disabled={save.isPending} onChange={() => toggleAgent(slug)} /> {slug}
                        </label>
                      ))}
                    </div>
                  ) : <p className="text-xs text-fg-subtle">Nenhum agente contratado neste workspace.</p>}
                </div>
              )}
            </div>
            <div className="flex flex-col gap-2 border-t border-line pt-4">
              <p className="text-sm font-medium">Associar a</p>
              <p className="text-xs text-fg-subtle">Associa o mesmo arquivo (sem criar cópia) a um projeto, tarefa ou biblioteca do Knowledge Studio.</p>
              {assoc.isError && <InlineAlert>{errorMessage(assoc.error)}</InlineAlert>}
              {assoc.isSuccess && <InlineAlert tone="success">Associação feita.</InlineAlert>}
              <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto]">
                <Sel aria-label="Tipo de associação" value={assocKind} onChange={(e) => { setAssocKind(e.target.value as typeof assocKind); setAssocId(""); }}>
                  <option value="project">Projeto</option>
                  <option value="task">Tarefa</option>
                  <option value="knowledge">Knowledge Studio</option>
                </Sel>
                <Sel aria-label="Destino" value={assocId} onChange={(e) => setAssocId(e.target.value)}>
                  <option value="">{options?.length ? "Escolha…" : "Nada disponível"}</option>
                  {options?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Sel>
                <Button size="sm" disabled={!assocId} loading={assoc.isPending} onClick={() => assoc.mutate()}>Associar</Button>
              </div>
            </div>
          </>
        )}
      </div>

      <dl className="flex flex-col gap-2.5 text-sm">
        <Row k="Formato">{formatLabel(f.extension)}{f.family ? ` · ${FILE_FAMILY_LABEL[f.family]}` : ""}</Row>
        <Row k="Tamanho">{formatBytes(f.size)}</Row>
        <Row k="Enviado em">{formatDate(f.createdAt)}</Row>
        <Row k="Última modificação">{formatDate(f.updatedAt)}</Row>
        <Row k="Responsável">{f.uploadedBy.name}</Row>
        <Row k="Origem">{ORIGIN[f.origin] ?? f.origin}</Row>
        <Row k="Pasta">{f.folderPath || "Arquivos (raiz)"}</Row>
        <Row k="Projetos">{f.projects.length ? f.projects.map((p) => p.name).join(", ") : "—"}</Row>
        <Row k="Processamento"><StatusBadge status={f.status} />{f.processingError && <span className="mt-1 block text-xs text-fg-subtle">{f.processingError}</span>}</Row>
        <Row k="Verificação de segurança">
          {f.scan.verdict === "clean" ? "Aprovado" : f.scan.verdict === "blocked" ? "Bloqueado" : "Pendente"}
          <span className="block text-xs text-fg-subtle">{f.scan.engine}{f.scan.at ? ` · ${formatDate(f.scan.at)}` : ""}</span>
          {f.scan.findings.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-fg-subtle">{f.scan.findings.map((x) => <li key={x}>{x}</li>)}</ul>}
        </Row>
        {owner && (
          <Row k="Favorito">
            <Button size="sm" variant="ghost" leftIcon={<Star size={14} className={f.starred ? "fill-current" : undefined} />} onClick={() => save.mutate({ starred: !f.starred })}>
              {f.starred ? "Remover dos favoritos" : "Adicionar aos favoritos"}
            </Button>
          </Row>
        )}
        {f.duplicates.length > 0 && (
          <Row k="Conteúdo idêntico em">
            <span className="text-xs">{f.duplicates.map((d) => d.name).join(", ")}</span>
            <span className="block text-xs text-fg-subtle">O conteúdo é armazenado uma única vez.</span>
          </Row>
        )}
      </dl>
    </div>
  );
}

const ORIGIN: Record<string, string> = { upload: "Envio em Arquivos", project: "Projeto", conversation: "Conversa", knowledge: "Knowledge Studio", telegram: "Telegram", task: "Tarefa", automation: "Automação", agent: "Agente" };

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-fg-subtle">{k}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/* ---------------- Versões ---------------- */

function VersionsTab({ f }: { f: FileDetailDTO }) {
  const qc = useQueryClient();
  const owner = f.access === "owner";
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const withText = f.versions.filter((v) => v.hasText);
  // Escolha do usuário; sem escolha válida, compara a versão anterior com a atual (acompanha novas versões).
  const [fromSel, setFrom] = useState<string | null>(null);
  const [toSel, setTo] = useState<string | null>(null);
  const valid = (id: string | null) => (id && withText.some((v) => v.id === id) ? id : null);
  const from = valid(fromSel) ?? withText[1]?.id ?? "";
  const to = valid(toSel) ?? withText[0]?.id ?? "";
  const [compare, setCompare] = useState(false);
  const restore = useMutation({
    mutationFn: (vid: string) => filesApi.restoreVersion(f.id, vid),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["files"] }),
  });
  const diff = useQuery({ queryKey: ["files", "diff", f.id, from, to], queryFn: () => filesApi.diff(f.id, from, to), enabled: compare && Boolean(from && to && from !== to) });

  const send = async (file: File) => {
    setErr(null);
    ctrl.current = new AbortController();
    setProgress({ sent: 0, total: file.size });
    try {
      await uploadFile(file, { folderId: null, projectId: null, replaceFileId: f.id }, { signal: ctrl.current.signal, onProgress: (p) => setProgress({ sent: p.sent, total: p.total }) });
      qc.invalidateQueries({ queryKey: ["files"] });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {owner && !f.deletedAt && (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <p className="text-sm">Enviar nova versão <span className="text-fg-subtle">— a versão atual fica preservada no histórico e pode ser restaurada.</span></p>
          <input ref={input} type="file" hidden accept={f.extension ? `.${f.extension}` : undefined} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ""; if (x) void send(x); }} />
          {progress ? (
            <div className="flex items-center gap-2">
              <ProgressBar className="flex-1" value={progress.sent} max={progress.total} label="Progresso do envio da nova versão" />
              <span className="text-xs tabular-nums text-fg-subtle">{Math.round((progress.sent / Math.max(1, progress.total)) * 100)}%</span>
              <IconButton size="icon-sm" label="Cancelar envio" icon={<X size={14} />} onClick={() => ctrl.current?.abort()} />
            </div>
          ) : (
            <div><Button size="sm" variant="secondary" leftIcon={<Upload size={14} />} onClick={() => input.current?.click()}>Escolher arquivo</Button></div>
          )}
          {err && <InlineAlert>{err}</InlineAlert>}
        </div>
      )}
      {restore.isError && <InlineAlert>{errorMessage(restore.error)}</InlineAlert>}
      <ul className="divide-y divide-line rounded-lg border border-line">
        {f.versions.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="flex items-center gap-2"><History size={14} className="text-fg-subtle" /> Versão {v.version} {v.current && <Badge tone="success">Atual</Badge>}</p>
              <p className="text-xs text-fg-subtle">{v.name} · {formatBytes(v.size)} · {formatDate(v.createdAt)} · {v.by}{v.note ? ` · ${v.note}` : ""}</p>
            </div>
            {owner && !v.current && !f.deletedAt && (
              <Button size="sm" variant="ghost" leftIcon={<RotateCcw size={14} />} loading={restore.isPending && restore.variables === v.id} onClick={() => restore.mutate(v.id)}>Restaurar</Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="flex items-center gap-2 text-sm font-medium"><GitCompare size={14} /> Comparar versões</p>
        {withText.length < 2 ? (
          <p className="text-xs text-fg-subtle">A comparação usa o texto extraído; são necessárias ao menos duas versões com texto.</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <Sel aria-label="Versão de origem" value={from} onChange={(e) => { setFrom(e.target.value); setCompare(false); }}>{withText.map((v) => <option key={v.id} value={v.id}>Versão {v.version}</option>)}</Sel>
              <Sel aria-label="Versão de destino" value={to} onChange={(e) => { setTo(e.target.value); setCompare(false); }}>{withText.map((v) => <option key={v.id} value={v.id}>Versão {v.version}</option>)}</Sel>
              <Button size="sm" variant="secondary" disabled={!from || !to || from === to} onClick={() => setCompare(true)}>Comparar</Button>
            </div>
            {diff.isFetching && <LoadingState />}
            {diff.isError && <InlineAlert>{errorMessage(diff.error)}</InlineAlert>}
            {diff.data && !diff.isFetching && (
              <div className="flex flex-col gap-1">
                <p className="text-xs text-fg-subtle">Versão {diff.data.from} → {diff.data.to}: +{diff.data.added} / −{diff.data.removed} linhas{diff.data.truncated ? " (comparação parcial: texto longo)" : ""}</p>
                <pre className="max-h-[50vh] overflow-auto rounded-md border border-line bg-ink-900 p-2 font-mono text-xs leading-relaxed">
                  {diff.data.lines.map((l, i) => (
                    <div key={i} className={l.op === "add" ? "bg-success-soft text-success" : l.op === "del" ? "bg-danger-soft text-brand line-through" : "text-fg-subtle"}>
                      {l.op === "add" ? "+ " : l.op === "del" ? "− " : "  "}{l.text}
                    </div>
                  ))}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- Compartilhar ---------------- */

function ShareTab({ f }: { f: FileDetailDTO }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [perm, setPerm] = useState<"view" | "download" | "edit">("view");
  const [days, setDays] = useState("");
  const [linkPerm, setLinkPerm] = useState<"view" | "download">("view");
  const [linkDays, setLinkDays] = useState(7);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const inv = () => qc.invalidateQueries({ queryKey: ["files", "item", f.id] });
  const grant = useMutation({ mutationFn: () => filesApi.grant(f.id, { email: email.trim(), permission: perm, days: days ? Number(days) : null }), onSuccess: () => { setEmail(""); inv(); } });
  const revokeGrant = useMutation({ mutationFn: filesApi.revokeGrant, onSuccess: inv });
  const link = useMutation({ mutationFn: () => filesApi.createLink(f.id, { permission: linkPerm, days: linkDays }), onSuccess: (r) => { setCreated(r.url); setCopied(false); inv(); } });
  const revokeLink = useMutation({ mutationFn: filesApi.revokeLink, onSuccess: inv });
  const now = Date.now();
  const blocked = f.status === "blocked" || Boolean(f.deletedAt);

  return (
    <div className="flex flex-col gap-6">
      <InlineAlert tone="neutral" className="flex items-start gap-2 text-xs"><Lock size={14} className="mt-0.5 shrink-0" /> Arquivos são privados por padrão. Só as pessoas e os links abaixo têm acesso, e você pode revogar a qualquer momento.</InlineAlert>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Pessoas com acesso</h3>
        {grant.isError && <InlineAlert>{errorMessage(grant.error)}</InlineAlert>}
        <form className="grid gap-2 sm:grid-cols-[1fr_9rem_8rem_auto]" onSubmit={(e) => { e.preventDefault(); grant.mutate(); }}>
          <Input type="email" required placeholder="email@exemplo.com" aria-label="E-mail da conta" value={email} onChange={(e) => setEmail(e.target.value)} disabled={blocked} />
          <Sel aria-label="Permissão" value={perm} onChange={(e) => setPerm(e.target.value as typeof perm)} disabled={blocked}>
            <option value="view">Visualizar</option>
            <option value="download">Baixar</option>
            <option value="edit">Editar dados</option>
          </Sel>
          <Sel aria-label="Validade" value={days} onChange={(e) => setDays(e.target.value)} disabled={blocked}>
            <option value="">Sem prazo</option>
            <option value="1">1 dia</option>
            <option value="7">7 dias</option>
            <option value="30">30 dias</option>
            <option value="90">90 dias</option>
          </Sel>
          <Button type="submit" size="sm" loading={grant.isPending} disabled={!email.trim() || blocked}>Conceder</Button>
        </form>
        <p className="text-xs text-fg-subtle">A pessoa precisa ter conta no SEO Master. "Editar dados" permite alterar nome, descrição e etiquetas.</p>
        {f.grants.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {f.grants.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate">{g.name} <span className="text-fg-subtle">· {g.email}</span></p>
                  <p className="text-xs text-fg-subtle">{g.permission === "edit" ? "Editar dados" : g.permission === "download" ? "Baixar" : "Visualizar"}{g.expiresAt ? ` · até ${formatDate(g.expiresAt, false)}` : ""}{g.via === "folder" ? " · pela pasta" : ""}</p>
                </div>
                {g.via === "file" && <Button size="sm" variant="ghost" loading={revokeGrant.isPending && revokeGrant.variables === g.id} onClick={() => revokeGrant.mutate(g.id)}>Revogar</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Links temporários</h3>
        <p className="text-xs text-fg-subtle">Quem tiver o link acessa sem conta, até a data de validade (máximo {FILE_LIMITS.linkMaxDays} dias). Criar um link pede sua confirmação.</p>
        {link.isError && <InlineAlert>{errorMessage(link.error)}</InlineAlert>}
        <div className="grid gap-2 sm:grid-cols-[9rem_8rem_auto]">
          <Sel aria-label="Permissão do link" value={linkPerm} onChange={(e) => setLinkPerm(e.target.value as typeof linkPerm)} disabled={blocked}>
            <option value="view">Só visualizar</option>
            <option value="download">Visualizar e baixar</option>
          </Sel>
          <Sel aria-label="Validade do link" value={linkDays} onChange={(e) => setLinkDays(Number(e.target.value))} disabled={blocked}>
            {[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} {d === 1 ? "dia" : "dias"}</option>)}
          </Sel>
          <Button size="sm" variant="secondary" leftIcon={<Link2 size={14} />} loading={link.isPending} disabled={blocked} onClick={() => link.mutate()}>Criar link</Button>
        </div>
        {created && (
          <div className="flex items-center gap-2 rounded-md border border-success/40 bg-success-soft p-2">
            <Input readOnly value={created} aria-label="Link criado" onFocus={(e) => e.currentTarget.select()} />
            <Button size="sm" variant="secondary" leftIcon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => navigator.clipboard?.writeText(created).then(() => setCopied(true))}>{copied ? "Copiado" : "Copiar"}</Button>
          </div>
        )}
        {created && <p className="text-xs text-fg-subtle">Guarde o link agora: por segurança ele não é exibido de novo.</p>}
        {f.links.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {f.links.map((l) => {
              const state = l.revokedAt ? "Revogado" : new Date(l.expiresAt).getTime() < now ? "Expirado" : "Ativo";
              return (
                <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <p>{l.permission === "download" ? "Visualizar e baixar" : "Só visualizar"} <Badge tone={state === "Ativo" ? "success" : "neutral"}>{state}</Badge></p>
                    <p className="text-xs text-fg-subtle">Criado {formatDate(l.createdAt)} · expira {formatDate(l.expiresAt)} · {l.accessCount} acesso(s)</p>
                  </div>
                  {state === "Ativo" && <Button size="sm" variant="ghost" loading={revokeLink.isPending && revokeLink.variables === l.id} onClick={() => revokeLink.mutate(l.id)}>Revogar</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ---------------- Uso e histórico ---------------- */

const USAGE_LABEL: Record<string, string> = { project: "Projeto", task: "Tarefa", conversation: "Conversa", knowledge: "Knowledge Studio", agent: "Agente", link: "Link", grant: "Compartilhamento" };

function UsageTab({ f }: { f: FileDetailDTO }) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Onde é usado</h3>
        {f.usage.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {f.usage.map((u) => (
              <li key={`${u.kind}-${u.id}`} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate">{u.href ? <a className="hover:underline" href={u.href}>{u.label}</a> : u.label}</span>
                <Badge tone="outline">{USAGE_LABEL[u.kind] ?? u.kind}</Badge>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-fg-subtle">Ainda não associado a projetos, tarefas, conversas ou bibliotecas.</p>}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Histórico</h3>
        {f.events.length ? (
          <ol className="flex max-h-[50vh] flex-col gap-2 overflow-auto text-sm">
            {f.events.map((e) => (
              <li key={e.id} className="border-l-2 border-line pl-3">
                <p>{e.detail}</p>
                <p className="text-xs text-fg-subtle">{formatDate(e.at)}{e.by ? ` · ${e.by}` : ""}</p>
              </li>
            ))}
          </ol>
        ) : <p className="text-sm text-fg-subtle">Sem eventos.</p>}
      </section>
    </div>
  );
}
