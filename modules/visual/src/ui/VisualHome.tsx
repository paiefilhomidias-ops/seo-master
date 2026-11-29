"use client";
import { useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Field, GenerationIndicator, IconButton, InlineAlert, Input, LoadingState, SegmentedControl, TabPanel, Tabs, Textarea, cn, errorMessage } from "@seo-master/ui";
import { Film, ArrowRight, ChevronDown, ChevronUp, Copy, Download, Eye, Image, LayoutTemplate, Plus, RotateCw, Sparkles, Trash2, Upload, Wand2 } from "@seo-master/ui/icons";
import { ASPECTS, VISUAL_KINDS, VISUAL_KIND_LABEL, type DirectionReport, type ScenePlan, type VisualAssetDTO, type VisualJobDTO, type VisualKind } from "@seo-master/contracts";
import { useVideos, useAsset, useAssets, useCompositions, useDirections, useJobs, usePlans, useRefs, useReport, useVMutation, useVStatus, vApi, type AssetFilters } from "./api";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; target?: string; rel?: string }>;
const fmt = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-10 w-full rounded-md border border-line-strong bg-ink-850 px-3 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;
const checker = "bg-[repeating-conic-gradient(#1c1c1c_0_25%,#262626_0_50%)] bg-[length:16px_16px]";

export function Thumb({ a, className }: { a: VisualAssetDTO; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-md border border-line", checker, className)}>
      <img src={vApi.fileUrl(a.current.fileId)} alt={a.name} loading="lazy" className="aspect-video w-full object-contain" />
    </div>
  );
}

export type VisualTab = "gerar" | "biblioteca" | "cenas" | "composicoes" | "videos" | "direcao";
const TABS: { id: VisualTab; label: string }[] = [
  { id: "gerar", label: "Gerar" }, { id: "biblioteca", label: "Biblioteca" }, { id: "cenas", label: "Scene Architect" }, { id: "composicoes", label: "Composições" }, { id: "videos", label: "Vídeos" }, { id: "direcao", label: "Visual Director" },
];
export const VISUAL_TABS = TABS.map((t) => t.id);

/** Visual Production Studio: geração, biblioteca/Asset Creator, cenas, composições e direção visual. */
export function VisualHome({ tab, Link, onNavigate }: { tab: VisualTab; Link: LinkComp; onNavigate: (h: string) => void }) {
  const status = useVStatus();
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Visual Production Studio</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Gere cenas e elementos, prepare recursos no Asset Creator, transforme roteiros em cenas com o Scene Architect, monte composições em camadas com profundidade e mantenha a consistência com o Visual Director.</p>
      {status.data && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs" data-testid="visual-status">
          <Badge tone={status.data.image.available ? "success" : "warning"}>{status.data.image.model}: {status.data.image.available ? "disponível" : "não configurado"}</Badge>
          <Badge tone="success">Vetorial (Asset Creator): disponível</Badge>
          <Badge tone="success">Edição e composição (servidor): disponível</Badge>
          <Badge tone="success">Vídeo (linha do tempo, animações, transições, áudio): disponível</Badge>
        </div>
      )}
      <Tabs className="mt-4 px-0" items={TABS} value={tab} onChange={(id) => onNavigate(`/visual?tab=${id}`)} />
      <TabPanel id={tab} className="pt-5">
        {tab === "gerar" && <GenerateTab onNavigate={onNavigate} />}
        {tab === "biblioteca" && <LibraryTab onNavigate={onNavigate} />}
        {tab === "cenas" && <ScenesTab onNavigate={onNavigate} />}
        {tab === "composicoes" && <CompositionsTab onNavigate={onNavigate} />}
        {tab === "videos" && <VideosTab onNavigate={onNavigate} />}
        {tab === "direcao" && <DirectorTab />}
      </TabPanel>
      <span className="hidden"><Link href="/visual">.</Link></span>
    </div>
  );
}

/* ---------------- Trabalhos ---------------- */

export function JobsList({ jobs, compact }: { jobs: VisualJobDTO[]; compact?: boolean }) {
  const cancel = useVMutation((id: string) => vApi.cancelJob(id));
  const retry = useVMutation((id: string) => vApi.retryJob(id));
  if (!jobs.length) return null;
  const LABEL = { queued: "Na fila", running: "Processando", done: "Pronto", failed: "Falhou", cancelled: "Cancelado" } as const;
  return (
    <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Trabalhos">
      {jobs.slice(0, compact ? 5 : 20).map((j) => (
        <li key={j.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <Badge tone={j.status === "done" ? "success" : j.status === "failed" ? "warning" : j.status === "running" ? "brand" : "neutral"}>{LABEL[j.status]}</Badge>
          <span className="min-w-0 flex-1 truncate">{j.label}</span>
          {j.error && j.status !== "cancelled" && <span className="w-full text-xs text-warning">{j.error}</span>}
          {j.fileId && j.status === "done" && <a href={vApi.fileUrl(j.fileId, true)} className="inline-flex items-center gap-1 text-xs text-fg-subtle hover:text-fg"><Download size={12} />Baixar</a>}
          {["queued", "running"].includes(j.status) && <Button size="sm" variant="ghost" onClick={() => cancel.mutate(j.id)}>Cancelar</Button>}
          {["failed", "cancelled"].includes(j.status) && <Button size="sm" variant="ghost" leftIcon={<RotateCw size={12} />} onClick={() => retry.mutate(j.id)}>Tentar de novo</Button>}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- Gerar ---------------- */

const GEN_KINDS = VISUAL_KINDS.filter((k) => k !== "composition");

function GenerateTab({ onNavigate }: { onNavigate: (h: string) => void }) {
  const status = useVStatus();
  const refs = useRefs();
  const jobs = useJobs();
  const imageOk = Boolean(status.data?.image.available);
  const [f, setF] = useState({ engine: "vector" as "image" | "vector", kind: "character" as VisualKind, name: "", prompt: "", style: "", lighting: "", atmosphere: "", composition: "", aspect: "16:9" as (typeof ASPECTS)[number], transparent: true, variations: 2, projectId: "", channelId: "" });
  const gen = useVMutation(() => vApi.generate({ ...f, kind: f.kind as Exclude<VisualKind, "composition">, projectId: f.projectId || null, channelId: f.channelId || null, planId: null, planRef: null }));
  const generatedIds = useMemo(() => new Set((jobs.data ?? []).filter((j) => j.kind === "generate" && j.status === "done").flatMap((j) => j.assetIds)), [jobs.data]);
  const recent = useAssets({});
  const results = (recent.data ?? []).filter((a) => generatedIds.has(a.id)).slice(0, 8);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card padding="md" className="flex flex-col gap-3">
        <SegmentedControl label="Motor" value={f.engine} onChange={(v) => setF({ ...f, engine: v })} options={[{ value: "vector", label: "Ilustração vetorial" }, { value: "image", label: `Imagem (${status.data?.image.model ?? "Gemini"})` }]} />
        <p className="text-xs text-fg-subtle">{f.engine === "image" ? status.data?.image.note : status.data?.vector.note}</p>
        {f.engine === "image" && !imageOk && <InlineAlert tone="warning">Gemini não configurado neste ambiente (GEMINI_API_KEY). Use a ilustração vetorial ou envie imagens na Biblioteca.</InlineAlert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="g-kind" label="Tipo"><Sel id="g-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as VisualKind, transparent: !["scene", "environment", "background", "texture"].includes(e.target.value) })}>{GEN_KINDS.map((k) => <option key={k} value={k}>{VISUAL_KIND_LABEL[k]}</option>)}</Sel></Field>
          <Field id="g-name" label="Nome"><Input id="g-name" value={f.name} maxLength={120} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        </div>
        <Field id="g-prompt" label="Descrição"><Textarea id="g-prompt" rows={4} value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} placeholder="Ex.: um cofrinho em forma de porco, sorrindo, segurando uma moeda" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="g-style" label="Estilo artístico"><Input id="g-style" value={f.style} onChange={(e) => setF({ ...f, style: e.target.value })} placeholder="flat, 3D, aquarela…" /></Field>
          <Field id="g-light" label="Iluminação"><Input id="g-light" value={f.lighting} onChange={(e) => setF({ ...f, lighting: e.target.value })} /></Field>
          <Field id="g-atm" label="Atmosfera"><Input id="g-atm" value={f.atmosphere} onChange={(e) => setF({ ...f, atmosphere: e.target.value })} /></Field>
          <Field id="g-comp" label="Composição"><Input id="g-comp" value={f.composition} onChange={(e) => setF({ ...f, composition: e.target.value })} /></Field>
          <Field id="g-aspect" label="Proporção"><Sel id="g-aspect" value={f.aspect} onChange={(e) => setF({ ...f, aspect: e.target.value as typeof f.aspect })}>{ASPECTS.map((a) => <option key={a}>{a}</option>)}</Sel></Field>
          <Field id="g-var" label="Versões"><Sel id="g-var" value={f.variations} onChange={(e) => setF({ ...f, variations: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</Sel></Field>
          <Field id="g-proj" label="Projeto"><Sel id="g-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
          <Field id="g-ch" label="Canal (identidade visual)"><Sel id="g-ch" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.transparent} onChange={(e) => setF({ ...f, transparent: e.target.checked })} className="size-4" /> Fundo transparente {f.engine === "image" && <span className="text-xs text-fg-subtle">(gera em fundo verde e remove por cor; o original é preservado)</span>}</label>
        {gen.isError && <InlineAlert>{errorMessage(gen.error)}</InlineAlert>}
        <Button variant="primary" leftIcon={<Sparkles size={15} />} loading={gen.isPending} disabled={!f.name.trim() || f.prompt.trim().length < 3 || (f.engine === "image" && !imageOk)} onClick={() => gen.mutate()}>Gerar {f.variations > 1 ? `${f.variations} versões` : ""}</Button>
      </Card>
      <div className="flex flex-col gap-4">
        <JobsList jobs={jobs.data ?? []} compact />
        {(jobs.data ?? []).some((j) => j.status === "running") && <GenerationIndicator label="Gerando" />}
        <h2 className="text-sm font-medium">Resultados recentes</h2>
        {results.length === 0 ? <p className="text-sm text-fg-subtle">As versões geradas aparecem aqui para comparar.</p> : (
          <ul className="grid grid-cols-2 gap-3" aria-label="Resultados">
            {results.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => onNavigate(`/visual/recursos/${a.id}`)} className="block w-full text-left focus-visible:focus-ring">
                  <Thumb a={a} />
                  <span className="mt-1 block truncate text-sm">{a.name}</span>
                  <span className="block text-xs text-fg-subtle">{a.current.width}×{a.current.height}{a.current.hasAlpha ? " · transparente" : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ---------------- Biblioteca ---------------- */

function LibraryTab({ onNavigate }: { onNavigate: (h: string) => void }) {
  const refs = useRefs();
  const [f, setF] = useState<AssetFilters>({});
  const list = useAssets(f);
  const [kind, setKind] = useState<VisualKind>("reference");
  const input = useRef<HTMLInputElement>(null);
  const up = useVMutation((file: File) => vApi.upload(file, kind, f.projectId, f.channelId));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Input aria-label="Pesquisar recursos" placeholder="Pesquisar por nome, descrição ou etiqueta…" className="min-w-52 flex-1" value={f.q ?? ""} onChange={(e) => setF({ ...f, q: e.target.value || undefined })} />
        <Sel aria-label="Tipo" className="w-auto" value={f.kind ?? ""} onChange={(e) => setF({ ...f, kind: e.target.value || undefined })}><option value="">Todos os tipos</option>{VISUAL_KINDS.map((k) => <option key={k} value={k}>{VISUAL_KIND_LABEL[k]}</option>)}</Sel>
        <Sel aria-label="Projeto" className="w-auto" value={f.projectId ?? ""} onChange={(e) => setF({ ...f, projectId: e.target.value || undefined })}><option value="">Todos os projetos</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel>
        <Sel aria-label="Canal" className="w-auto" value={f.channelId ?? ""} onChange={(e) => setF({ ...f, channelId: e.target.value || undefined })}><option value="">Todos os canais</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel>
        <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(f.archived)} onChange={(e) => setF({ ...f, archived: e.target.checked })} /> Arquivados</label>
      </div>
      <Card padding="md" className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Enviar imagem (PNG, JPEG ou WebP)</span>
        <Sel aria-label="Tipo do envio" className="w-auto" value={kind} onChange={(e) => setKind(e.target.value as VisualKind)}>{VISUAL_KINDS.filter((k) => k !== "composition").map((k) => <option key={k} value={k}>{VISUAL_KIND_LABEL[k]}</option>)}</Sel>
        <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Imagem para a biblioteca" onChange={(e) => { const file = e.target.files?.[0]; if (file) up.mutate(file); e.target.value = ""; }} />
        <Button size="sm" variant="secondary" leftIcon={<Upload size={14} />} loading={up.isPending} onClick={() => input.current?.click()}>Enviar</Button>
        {up.isError && <span className="text-xs text-warning">{errorMessage(up.error)}</span>}
      </Card>
      {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : list.data!.length === 0 ? (
        <EmptyState icon={<Image size={20} />} title="Nenhum recurso" description="Gere, envie ou monte composições — tudo fica reunido aqui." />
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Biblioteca">
          {list.data!.map((a) => (
            <li key={a.id} data-testid="library-item">
              <button type="button" onClick={() => onNavigate(`/visual/recursos/${a.id}`)} className="block w-full text-left focus-visible:focus-ring">
                <Thumb a={a} />
                <span className="mt-1 block truncate text-sm font-medium">{a.name}</span>
                <span className="block truncate text-xs text-fg-subtle">{VISUAL_KIND_LABEL[a.kind]} · v{a.current.version}{a.versions > 1 ? ` de ${a.versions}` : ""}{a.project ? ` · ${a.project.name}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Asset Creator (página do recurso) ---------------- */

export function AssetPage({ assetId, Link, onNavigate }: { assetId: string; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useAsset(assetId);
  const refs = useRefs();
  const status = useVStatus();
  const edit = useVMutation((op: Parameters<typeof vApi.edit>[1]) => vApi.edit(assetId, op));
  const revise = useVMutation((t: string) => vApi.revise(assetId, t));
  const upd = useVMutation((p: Record<string, unknown>) => vApi.update(assetId, p));
  const ver = useVMutation((v: number) => vApi.setVersion(assetId, v));
  const dup = useVMutation(() => vApi.duplicate(assetId));
  const del = useVMutation(() => vApi.remove(assetId));
  const toProj = useVMutation((pid: string) => vApi.toProject(assetId, pid));
  const jobs = useJobs();
  const [tool, setTool] = useState<"bg" | "crop" | "scale" | null>(null);
  const [bg, setBg] = useState({ color: "#00FF00", similarity: 0.25 });
  const [crop, setCrop] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const [scale, setScale] = useState({ width: 0, height: 0, keep: true });
  const [instr, setInstr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [meta, setMeta] = useState<{ name: string; description: string; tags: string } | null>(null);
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <div className="p-8"><ErrorState title="Recurso não encontrado" description={errorMessage(q.error)} onRetry={() => onNavigate("/visual?tab=biblioteca")} /></div>;
  const a = q.data!;
  const v = a.current;
  const err = edit.error ?? revise.error ?? upd.error ?? ver.error ?? dup.error ?? del.error ?? toProj.error;
  const revising = (jobs.data ?? []).some((j) => j.kind === "edit" && ["queued", "running"].includes(j.status) && j.assetIds.includes(a.id));
  const canRevise = v.source === "vector" || (status.data?.image.available && status.data.image.capabilities.edit);
  const m = meta ?? { name: a.name, description: a.description, tags: a.tags.join(", ") };
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8">
      <Link href="/visual?tab=biblioteca" className="text-xs text-fg-subtle hover:text-fg">← Biblioteca</Link>
      <div className="mt-2 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{a.name}</h1>
          <p className="text-xs text-fg-subtle">{VISUAL_KIND_LABEL[a.kind]} · versão {v.version} de {a.versions} · {v.width}×{v.height}{v.hasAlpha ? " · fundo transparente" : ""} · criado em {fmt(a.createdAt)}</p>
        </div>
        <Button size="sm" variant="secondary" leftIcon={<Copy size={14} />} loading={dup.isPending} onClick={() => dup.mutate(undefined, { onSuccess: (d) => onNavigate(`/visual/recursos/${d.id}`) })}>Duplicar</Button>
        <Button size="sm" variant="ghost" onClick={() => upd.mutate({ archived: !a.archived })}>{a.archived ? "Desarquivar" : "Arquivar"}</Button>
        <IconButton label="Excluir recurso" icon={<Trash2 size={15} />} onClick={() => setConfirm(true)} />
      </div>
      {err && <InlineAlert className="mt-3">{errorMessage(err)}</InlineAlert>}
      <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-3">
          <div className={cn("overflow-hidden rounded-lg border border-line", checker)}>
            <img src={vApi.fileUrl(v.fileId)} alt={`${a.name} — versão ${v.version}`} className="mx-auto max-h-[60vh] object-contain" data-testid="asset-preview" />
          </div>
          <Card padding="md" className="flex flex-col gap-3">
            <h2 className="text-sm font-medium">Asset Creator</h2>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant={tool === "bg" ? "primary" : "secondary"} onClick={() => setTool(tool === "bg" ? null : "bg")}>Remover fundo (por cor)</Button>
              <Button size="sm" variant={tool === "crop" ? "primary" : "secondary"} onClick={() => { setTool(tool === "crop" ? null : "crop"); setCrop({ x: 0, y: 0, width: v.width, height: v.height }); }}>Recortar</Button>
              <Button size="sm" variant={tool === "scale" ? "primary" : "secondary"} onClick={() => { setTool(tool === "scale" ? null : "scale"); setScale({ width: v.width, height: v.height, keep: true }); }}>Ajustar escala</Button>
              <Button size="sm" variant="secondary" loading={edit.isPending && edit.variables?.op === "flip"} onClick={() => edit.mutate({ op: "flip", axis: "horizontal" })}>Espelhar</Button>
            </div>
            {tool === "bg" && (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="bg-color" label="Cor do fundo"><input id="bg-color" type="color" value={bg.color} onChange={(e) => setBg({ ...bg, color: e.target.value.toUpperCase() })} className="h-10 w-14 rounded border border-line bg-transparent" /></Field>
                <Field id="bg-sim" label={`Tolerância (${bg.similarity.toFixed(2)})`}><input id="bg-sim" type="range" min={0.05} max={0.6} step={0.01} value={bg.similarity} onChange={(e) => setBg({ ...bg, similarity: Number(e.target.value) })} /></Field>
                <Button size="sm" variant="primary" loading={edit.isPending} onClick={() => edit.mutate({ op: "remove_background", color: bg.color, similarity: bg.similarity, blend: 0.08 }, { onSuccess: () => setTool(null) })}>Aplicar</Button>
                <p className="w-full text-xs text-fg-subtle">Remove a cor escolhida (ideal para fundos lisos). Fundos complexos exigem recorte manual. A versão anterior é preservada.</p>
              </div>
            )}
            {tool === "crop" && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {(["x", "y", "width", "height"] as const).map((k) => <Field key={k} id={`crop-${k}`} label={{ x: "X", y: "Y", width: "Largura", height: "Altura" }[k]}><Input id={`crop-${k}`} type="number" value={crop[k]} onChange={(e) => setCrop({ ...crop, [k]: Number(e.target.value) })} /></Field>)}
                <Button size="sm" variant="primary" className="self-end" loading={edit.isPending} onClick={() => edit.mutate({ op: "crop", ...crop }, { onSuccess: () => setTool(null) })}>Recortar</Button>
              </div>
            )}
            {tool === "scale" && (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="sc-w" label="Largura"><Input id="sc-w" type="number" value={scale.width} onChange={(e) => { const w = Number(e.target.value); setScale({ ...scale, width: w, height: scale.keep ? Math.round((w * v.height) / v.width) : scale.height }); }} /></Field>
                <Field id="sc-h" label="Altura"><Input id="sc-h" type="number" value={scale.height} onChange={(e) => { const h = Number(e.target.value); setScale({ ...scale, height: h, width: scale.keep ? Math.round((h * v.width) / v.height) : scale.width }); }} /></Field>
                <label className="flex h-10 items-center gap-1 text-xs"><input type="checkbox" checked={scale.keep} onChange={(e) => setScale({ ...scale, keep: e.target.checked })} /> Manter proporção</label>
                <Button size="sm" variant="primary" loading={edit.isPending} onClick={() => edit.mutate({ op: "scale", width: scale.width, height: scale.height }, { onSuccess: () => setTool(null) })}>Aplicar</Button>
              </div>
            )}
            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <Field id="rev" label="Pedir alterações à IA" hint={canRevise ? "Gera uma nova versão a partir da atual." : "Disponível para recursos vetoriais ou com o Gemini configurado."}><Textarea id="rev" rows={2} value={instr} disabled={!canRevise} onChange={(e) => setInstr(e.target.value)} placeholder="Ex.: deixe o personagem sorrindo e com casaco vermelho" /></Field>
              <Button size="sm" variant="secondary" className="self-start" leftIcon={<Wand2 size={14} />} disabled={!canRevise || instr.trim().length < 3 || revising} loading={revise.isPending} onClick={() => revise.mutate(instr.trim(), { onSuccess: () => setInstr("") })}>Pedir alteração</Button>
              {revising && <GenerationIndicator label="Gerando nova versão" />}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
              <span>Exportar:</span>
              {(["png", "jpeg", "webp"] as const).map((x) => <a key={x} href={vApi.exportUrl(a.id, x)} className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs hover:bg-ink-800"><Download size={12} />{x.toUpperCase()}</a>)}
              {v.hasAlpha && <span className="text-xs text-fg-subtle">JPEG não tem transparência (fundo branco).</span>}
            </div>
          </Card>
        </div>
        <aside className="flex flex-col gap-4">
          <Card padding="md" className="flex flex-col gap-2">
            <Field id="m-name" label="Nome"><Input id="m-name" value={m.name} onChange={(e) => setMeta({ ...m, name: e.target.value })} /></Field>
            <Field id="m-desc" label="Descrição"><Textarea id="m-desc" rows={3} value={m.description} onChange={(e) => setMeta({ ...m, description: e.target.value })} /></Field>
            <Field id="m-tags" label="Etiquetas"><Input id="m-tags" value={m.tags} onChange={(e) => setMeta({ ...m, tags: e.target.value })} /></Field>
            <Field id="m-kind" label="Tipo"><Sel id="m-kind" value={a.kind} onChange={(e) => upd.mutate({ kind: e.target.value })}>{VISUAL_KINDS.map((k) => <option key={k} value={k}>{VISUAL_KIND_LABEL[k]}</option>)}</Sel></Field>
            <Field id="m-proj" label="Projeto"><Sel id="m-proj" value={a.project?.id ?? ""} onChange={(e) => upd.mutate({ projectId: e.target.value || null })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
            <Field id="m-ch" label="Canal"><Sel id="m-ch" value={a.channel?.id ?? ""} onChange={(e) => upd.mutate({ channelId: e.target.value || null })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
            {meta && <Button size="sm" variant="primary" className="self-start" loading={upd.isPending} onClick={() => upd.mutate({ name: m.name.trim(), description: m.description, tags: m.tags.split(",").map((t) => t.trim()).filter(Boolean) }, { onSuccess: () => setMeta(null) })}>Salvar dados</Button>}
            {a.project && <Button size="sm" variant="ghost" className="self-start" loading={toProj.isPending} onClick={() => toProj.mutate(a.project!.id)}>Enviar aos arquivos do projeto</Button>}
            {toProj.isSuccess && <span className="text-xs text-success">Enviado aos arquivos do projeto.</span>}
          </Card>
          <Card padding="md">
            <h2 className="text-sm font-medium">Histórico de versões</h2>
            <ul className="mt-2 flex flex-col gap-2" aria-label="Versões">
              {a.history.map((h) => (
                <li key={h.id} className={cn("flex items-center gap-2 rounded-md p-1.5 text-sm", h.version === v.version && "bg-ink-850")}>
                  <img src={vApi.fileUrl(h.fileId)} alt="" className={cn("size-10 rounded-sm object-contain", checker)} />
                  <span className="min-w-0 flex-1"><span className="block">v{h.version} · {{ gemini: "Gemini", vector: "Vetorial", upload: "Enviado", edit: "Editado", render: "Renderizado" }[h.source] ?? h.source}{h.operation ? ` (${h.operation})` : ""}</span><span className="block text-xs text-fg-subtle">{h.width}×{h.height} · {fmt(h.createdAt)}</span></span>
                  {h.version !== v.version && <Button size="sm" variant="ghost" onClick={() => ver.mutate(h.version)}>Usar</Button>}
                </li>
              ))}
            </ul>
          </Card>
        </aside>
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir recurso?" description="Todas as versões são removidas da biblioteca. Recursos em uso em composições não podem ser excluídos." confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => onNavigate("/visual?tab=biblioteca"), onError: () => setConfirm(false) })} />
    </div>
  );
}

/* ---------------- Scene Architect ---------------- */

function ScenesTab({ onNavigate }: { onNavigate: (h: string) => void }) {
  const refs = useRefs();
  const plans = usePlans();
  const status = useVStatus();
  const [sel, setSel] = useState<string | null>(null);
  const report = useReport(sel);
  const [f, setF] = useState({ source: "", mode: "scene" as "scene" | "script", projectId: "", channelId: "" });
  const create = useVMutation(() => vApi.plan({ source: f.source, mode: f.mode, projectId: f.projectId || null, channelId: f.channelId || null }));
  const reorder = useVMutation((order: number[]) => vApi.reorder(sel!, order));
  const gen = useVMutation((p: { n: number; what: "scene" | "elements" | "both"; engine: "image" | "vector" }) => vApi.generateScene(sel!, p.n, p));
  const compose = useVMutation((n: number) => vApi.compose(sel!, n));
  const toVideo = useVMutation(() => vApi.videoFromPlan(sel!));
  const assets = useAssets({});
  const jobs = useJobs();
  const plan = report.data?.data as ScenePlan | undefined;
  const move = (i: number, d: number) => {
    const o = plan!.scenes.map((_, k) => k);
    [o[i], o[i + d]] = [o[i + d]!, o[i]!];
    reorder.mutate(o);
  };
  const err = create.error ?? reorder.error ?? gen.error ?? compose.error ?? toVideo.error;
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className="flex flex-col gap-3">
        <Card padding="md" className="flex flex-col gap-3">
          <SegmentedControl label="Entrada" value={f.mode} onChange={(v) => setF({ ...f, mode: v })} options={[{ value: "scene", label: "Descrição de cena" }, { value: "script", label: "Roteiro" }]} />
          <Field id="sa-src" label={f.mode === "scene" ? "Descreva a cena" : "Cole o roteiro"}><Textarea id="sa-src" rows={6} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
          <Field id="sa-p" label="Projeto"><Sel id="sa-p" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
          <Field id="sa-c" label="Canal"><Sel id="sa-c" value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}><option value="">Nenhum</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
          <Button variant="primary" leftIcon={<LayoutTemplate size={15} />} loading={create.isPending} disabled={f.source.trim().length < 10} onClick={() => create.mutate(undefined, { onSuccess: (r) => setSel(r.id) })}>Criar proposta visual</Button>
          {create.isPending && <GenerationIndicator label="Scene Architect está decupando" />}
        </Card>
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Propostas">
          {(plans.data ?? []).map((p) => <li key={p.id}><button type="button" onClick={() => setSel(p.id)} className={cn("block w-full px-3 py-2 text-left text-sm hover:bg-ink-850", sel === p.id && "bg-ink-850")}>{p.title}<span className="block text-xs text-fg-subtle">{fmt(p.createdAt)}</span></button></li>)}
          {plans.data?.length === 0 && <li className="px-3 py-3 text-sm text-fg-subtle">Nenhuma proposta ainda.</li>}
        </ul>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {err && <InlineAlert>{errorMessage(err)}</InlineAlert>}
        <JobsList jobs={(jobs.data ?? []).filter((j) => ["queued", "running", "failed"].includes(j.status))} compact />
        {!sel ? <EmptyState icon={<LayoutTemplate size={20} />} title="Nenhuma proposta selecionada" description="O Scene Architect decupa a cena (ou o roteiro em cenas): elementos, planos, composição, enquadramento, atmosfera e instruções de geração." /> : report.isLoading ? <LoadingState /> : plan && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 text-lg font-medium">{plan.title}</h2>
              <Button size="sm" variant="primary" leftIcon={<Film size={14} />} loading={toVideo.isPending} onClick={() => toVideo.mutate(undefined, { onSuccess: (v) => onNavigate(`/visual/videos/${v.id}`) })}>Criar vídeo com as cenas</Button>
            </div>
            <p className="text-xs text-fg-subtle">O vídeo usa as composições montadas (e monta as que já têm recursos), na ordem e com a duração das cenas.</p>
            <ol className="flex flex-col gap-3" aria-label="Cenas">
              {plan.scenes.map((s, i) => {
                const made = (assets.data ?? []).filter((x) => x.planId === sel && x.planRef?.startsWith(`${i}:`));
                return (
                  <li key={`${s.title}-${i}`}>
                    <Card padding="md" className="flex flex-col gap-2" data-testid="scene-card">
                      <div className="flex items-center gap-2">
                        <Badge tone="brand">Cena {i + 1}</Badge>
                        <h3 className="min-w-0 flex-1 truncate font-medium">{s.title}</h3>
                        <span className="text-xs text-fg-subtle">{s.durationSec}s</span>
                        <IconButton size="icon-sm" label={`Subir cena ${i + 1}`} icon={<ChevronUp size={14} />} disabled={i === 0} onClick={() => move(i, -1)} />
                        <IconButton size="icon-sm" label={`Descer cena ${i + 1}`} icon={<ChevronDown size={14} />} disabled={i === plan.scenes.length - 1} onClick={() => move(i, 1)} />
                      </div>
                      <p className="text-sm text-fg-muted">{s.summary}</p>
                      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                        {[["Ambiente", s.environment], ["Atmosfera", s.atmosphere], ["Iluminação", s.lighting], ["Composição", s.composition], ["Enquadramento", s.framing], ["Estilo", s.style]].map(([k, val]) => <div key={k}><dt className="inline text-fg-subtle">{k}: </dt><dd className="inline">{val}</dd></div>)}
                      </dl>
                      <ul className="flex flex-col gap-1 text-sm" aria-label={`Elementos da cena ${i + 1}`}>
                        {s.elements.map((el) => <li key={el.name} className="flex flex-wrap gap-1.5"><Badge tone="outline">{{ background: "Fundo", mid: "Intermediário", foreground: "Primeiro plano" }[el.plane]}</Badge><span className="font-medium">{el.name}</span><span className="text-fg-subtle">— {el.description}</span>{el.separate && <Badge tone="neutral">separável</Badge>}</li>)}
                      </ul>
                      {s.alternatives.length > 0 && <p className="text-xs text-fg-subtle">Alternativas: {s.alternatives.map((x) => `${x.name} (${x.description})`).join(" · ")}</p>}
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" leftIcon={<Sparkles size={13} />} loading={gen.isPending && gen.variables?.n === i} onClick={() => gen.mutate({ n: i, what: "elements", engine: "vector" })}>Gerar elementos (vetorial)</Button>
                        <Button size="sm" variant="secondary" disabled={!status.data?.image.available} title={status.data?.image.available ? undefined : "Gemini não configurado"} onClick={() => gen.mutate({ n: i, what: "both", engine: "image" })}>Gerar cena e elementos (Gemini)</Button>
                        <Button size="sm" variant="primary" leftIcon={<ArrowRight size={13} />} disabled={!made.length} loading={compose.isPending && compose.variables === i} onClick={() => compose.mutate(i, { onSuccess: (c) => onNavigate(`/visual/composicoes/${c.id}`) })}>Montar composição</Button>
                      </div>
                      {made.length > 0 && <div className="flex flex-wrap gap-2">{made.map((x) => <img key={x.id} src={vApi.fileUrl(x.current.fileId)} alt={x.name} title={x.name} className={cn("h-14 rounded-sm border border-line object-contain", checker)} />)}</div>}
                    </Card>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------- Composições ---------------- */

const SIZES = [{ label: "YouTube 16:9 (1920×1080)", w: 1920, h: 1080 }, { label: "Shorts 9:16 (1080×1920)", w: 1080, h: 1920 }, { label: "Thumbnail (1280×720)", w: 1280, h: 720 }, { label: "4K (3840×2160)", w: 3840, h: 2160 }];

function CompositionsTab({ onNavigate }: { onNavigate: (h: string) => void }) {
  const list = useCompositions();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", size: 0 });
  const create = useVMutation(() => vApi.createComposition({ name: f.name.trim(), width: SIZES[f.size]!.w, height: SIZES[f.size]!.h, background: "#000000", projectId: null, channelId: null }));
  return (
    <div className="flex flex-col gap-4">
      <Button variant="primary" className="self-start" leftIcon={<Plus size={15} />} onClick={() => setOpen(true)}>Nova composição</Button>
      {list.isLoading ? <LoadingState /> : list.data!.length === 0 ? <EmptyState icon={<LayoutTemplate size={20} />} title="Nenhuma composição" description="Combine cenas e elementos em camadas, com profundidade e exportação real." /> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Composições">
          {list.data!.map((c) => <li key={c.id}><Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/visual/composicoes/${c.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/visual/composicoes/${c.id}`)}><p className="font-medium">{c.name}</p><p className="text-xs text-fg-subtle">{c.width}×{c.height} · {c.layers} camada(s) · {fmt(c.updatedAt)}</p></Card></li>)}
        </ul>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="Nova composição" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!f.name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (c) => onNavigate(`/visual/composicoes/${c.id}`) })}>Criar</Button></>}>
        <div className="flex flex-col gap-3">
          <Field id="nc-name" label="Nome"><Input id="nc-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field id="nc-size" label="Tamanho"><Sel id="nc-size" value={f.size} onChange={(e) => setF({ ...f, size: Number(e.target.value) })}>{SIZES.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}</Sel></Field>
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
        </div>
      </Dialog>
    </div>
  );
}

/* ---------------- Vídeos ---------------- */

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${Math.round(s % 60).toString().padStart(2, "0")}`;

function VideosTab({ onNavigate }: { onNavigate: (h: string) => void }) {
  const list = useVideos();
  const comps = useCompositions();
  const refs = useRefs();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", size: 0, projectId: "", picked: [] as string[] });
  const create = useVMutation(() => vApi.createVideo({ name: f.name.trim(), width: SIZES[f.size]!.w, height: SIZES[f.size]!.h, projectId: f.projectId || null, channelId: null, compositionIds: f.picked }));
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-sm text-fg-muted">Monte vídeos com as composições em sequência: duração por cena, animações por camada com quadros-chave, transições, narração e trilha, e exportação MP4 renderizada no servidor.</p>
      <Button variant="primary" className="self-start" leftIcon={<Plus size={15} />} onClick={() => setOpen(true)}>Novo vídeo</Button>
      {list.isLoading ? <LoadingState /> : list.data!.length === 0 ? <EmptyState icon={<Film size={20} />} title="Nenhum vídeo" description="Crie a partir de composições ou de uma proposta do Scene Architect." /> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Vídeos">
          {list.data!.map((v) => <li key={v.id}><Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/visual/videos/${v.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/visual/videos/${v.id}`)}><p className="font-medium">{v.name}</p><p className="text-xs text-fg-subtle">{v.width}×{v.height} · {v.scenes} cena(s) · {fmtDur(v.durationSec)} · {fmt(v.updatedAt)}</p></Card></li>)}
        </ul>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="Novo vídeo" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!f.name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (v) => onNavigate(`/visual/videos/${v.id}`) })}>Criar</Button></>}>
        <div className="flex flex-col gap-3">
          <Field id="nv-name" label="Nome"><Input id="nv-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field id="nv-size" label="Formato"><Sel id="nv-size" value={f.size} onChange={(e) => setF({ ...f, size: Number(e.target.value) })}>{SIZES.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}</Sel></Field>
          <Field id="nv-proj" label="Projeto"><Sel id="nv-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm">Cenas iniciais (na ordem em que marcar)</legend>
            <ul className="flex max-h-56 flex-col gap-1 overflow-auto" aria-label="Composições para o vídeo">
              {(comps.data ?? []).map((c) => {
                const k = f.picked.indexOf(c.id);
                return <li key={c.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={k >= 0} onChange={() => setF({ ...f, picked: k >= 0 ? f.picked.filter((x) => x !== c.id) : [...f.picked, c.id] })} />{k >= 0 && <Badge tone="brand">{k + 1}</Badge>}{c.name}</label></li>;
              })}
              {comps.data?.length === 0 && <li className="text-xs text-fg-subtle">Nenhuma composição ainda — dá para adicionar cenas depois.</li>}
            </ul>
          </fieldset>
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
        </div>
      </Dialog>
    </div>
  );
}

/* ---------------- Visual Director ---------------- */

function DirectorTab() {
  const assets = useAssets({});
  const refs = useRefs();
  const prev = useDirections();
  const [sel, setSel] = useState<string[]>([]);
  const [channelId, setChannelId] = useState("");
  const [notes, setNotes] = useState("");
  const [view, setView] = useState<string | null>(null);
  const report = useReport(view);
  const run = useVMutation(() => vApi.direction({ assetIds: sel, channelId: channelId || null, notes }));
  const r = report.data?.data as DirectionReport | undefined;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">Escolha até 6 recursos para avaliar a consistência entre eles e com a identidade visual do canal.</p>
        <ul className="grid grid-cols-3 gap-2" aria-label="Recursos para revisão">
          {(assets.data ?? []).slice(0, 30).map((a) => {
            const on = sel.includes(a.id);
            return (
              <li key={a.id}>
                <button type="button" aria-pressed={on} disabled={!on && sel.length >= 6} onClick={() => setSel(on ? sel.filter((x) => x !== a.id) : [...sel, a.id])} className={cn("block w-full rounded-md border p-1 text-left disabled:opacity-40", on ? "border-brand" : "border-transparent")}>
                  <Thumb a={a} />
                  <span className="block truncate text-xs">{a.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <Field id="vd-ch" label="Canal (identidade visual)"><Sel id="vd-ch" value={channelId} onChange={(e) => setChannelId(e.target.value)}><option value="">Usar o canal dos recursos (se houver)</option>{(refs.channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel></Field>
        <Field id="vd-notes" label="Observações (opcional)"><Textarea id="vd-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <Button variant="primary" leftIcon={<Eye size={15} />} disabled={!sel.length} loading={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: (x) => setView(x.id) })}>Analisar consistência</Button>
        {run.isPending && <GenerationIndicator label="Visual Director está analisando as imagens" />}
        {run.isError && <InlineAlert>{errorMessage(run.error)}</InlineAlert>}
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Revisões anteriores">
          {(prev.data ?? []).map((p) => <li key={p.id}><button type="button" onClick={() => setView(p.id)} className="block w-full px-3 py-2 text-left text-sm hover:bg-ink-850">{p.title}<span className="block text-xs text-fg-subtle">{fmt(p.createdAt)}</span></button></li>)}
        </ul>
      </div>
      <div>
        {!view ? <EmptyState icon={<Eye size={20} />} title="Nenhuma revisão aberta" description="Os relatórios apontam diferenças de cor, iluminação, atmosfera e estilo, com ajustes recomendados." /> : report.isLoading ? <LoadingState /> : r && (
          <Card padding="md" className="flex flex-col gap-3" data-testid="direction-report">
            <p className="text-sm">{r.summary}</p>
            <dl className="grid gap-2 text-sm">{[["Cores", r.colors], ["Iluminação", r.lighting], ["Atmosfera", r.atmosphere], ["Estilo", r.style]].map(([k, v]) => <div key={k}><dt className="text-xs uppercase tracking-wide text-fg-subtle">{k}</dt><dd>{v}</dd></div>)}</dl>
            {r.issues.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label="Ajustes recomendados">
                {r.issues.map((i, k) => <li key={k} className="rounded-md border border-line p-2 text-sm"><Badge tone={i.severity === "alta" ? "warning" : "neutral"}>{i.severity}</Badge> <span className="font-medium">{i.target}</span>: {i.problem}<span className="block text-fg-muted">→ {i.recommendation}</span></li>)}
              </ul>
            )}
            {r.compositionTips.length > 0 && <div><h3 className="text-xs uppercase tracking-wide text-fg-subtle">Composição</h3><ul className="list-disc pl-5 text-sm">{r.compositionTips.map((t) => <li key={t}>{t}</li>)}</ul></div>}
            {r.references.length > 0 && <div><h3 className="text-xs uppercase tracking-wide text-fg-subtle">Referências</h3>{r.references.map((g) => <p key={g.group} className="text-sm"><span className="font-medium">{g.group}:</span> {g.items.join(", ")}</p>)}</div>}
          </Card>
        )}
      </div>
    </div>
  );
}

