"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Badge, Button, Card, Dialog, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, cn, errorMessage } from "@seo-master/ui";
import { ChevronDown, ChevronUp, Copy, Eye, EyeOff, Lock, Pause, Play, Plus, Trash2, Unlock } from "@seo-master/ui/icons";
import { VISUAL_KIND_LABEL, type Camera, type CompositionDTO, type Layer, type VisualAssetDTO } from "@seo-master/contracts";
import { useAssets, useComposition, useJobs, useVMutation, vApi } from "./api";
import { JobsList, Thumb, type LinkComp } from "./VisualHome";

type Doc = { name: string; background: string; layers: Layer[]; camera: Camera };
type Src = CompositionDTO["sources"];
const PLANE_LABEL = { background: "Fundo", mid: "Intermediário", foreground: "Primeiro plano" } as const;
const PLANE_DEPTH = { background: 0.15, mid: 0.5, foreground: 1 } as const;
const checker = "bg-[repeating-conic-gradient(#1c1c1c_0_25%,#262626_0_50%)] bg-[length:16px_16px]";
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const newId = () => `l${Math.random().toString(36).slice(2, 10)}`;

/** Camada no palco: espelha a mesma matemática do render no servidor (recorte → escala → espelho → rotação → opacidade; posição pelo centro). */
function StageLayer({ l, src, selected, offset, onDown, onResize }: { l: Layer; src?: Src[string]; selected: boolean; offset: { x: number; y: number }; onDown: (e: RPointerEvent) => void; onResize: (e: RPointerEvent) => void }) {
  if (!l.visible || !src) return null;
  const k = l.crop;
  const iw = l.width / (1 - k.left - k.right);
  const ih = l.height / (1 - k.top - k.bottom);
  return (
    <div
      data-testid="stage-layer"
      onPointerDown={onDown}
      className={cn("absolute select-none", l.locked ? "cursor-default" : "cursor-move")}
      style={{ left: l.x + offset.x, top: l.y + offset.y, width: l.width, height: l.height, opacity: l.opacity, transform: `rotate(${l.rotation}deg)` }}
    >
      <div className="size-full overflow-hidden" style={{ transform: l.flipX ? "scaleX(-1)" : undefined }}>
        <img src={vApi.fileUrl(src.fileId)} alt={l.name} draggable={false} className="pointer-events-none max-w-none" style={{ width: iw, height: ih, marginLeft: -k.left * iw, marginTop: -k.top * ih }} />
      </div>
      {selected && (
        <>
          <div className="pointer-events-none absolute inset-0 outline outline-[3px] outline-brand" style={{ outlineOffset: 0 }} />
          {!l.locked && <div aria-label="Redimensionar" onPointerDown={onResize} className="absolute -bottom-3 -right-3 size-6 cursor-nwse-resize rounded-sm border-2 border-white bg-brand" />}
        </>
      )}
    </div>
  );
}

export function CompositionEditor({ compositionId, Link, onNavigate }: { compositionId: string; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useComposition(compositionId);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [sources, setSources] = useState<Src>({});
  const rev = useRef(0);
  const dirty = useRef(false);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error" | "conflict">("saved");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [fmt, setFmt] = useState<"png" | "jpeg" | "webp">("png");
  const [play, setPlay] = useState(false);
  const [p, setP] = useState(0);
  const stageBox = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const jobs = useJobs({ compositionId });
  const render = useVMutation(() => vApi.render(compositionId, fmt));
  const parallax = useVMutation(() => vApi.parallax(compositionId));
  const restore = useVMutation((r: number) => vApi.restore(compositionId, r));
  const dup = useVMutation(() => vApi.duplicateComposition(compositionId));
  const archive = useVMutation(() => vApi.archiveComposition(compositionId));

  const load = useCallback((c: CompositionDTO) => {
    setDoc({ name: c.name, background: c.background, layers: c.layers, camera: c.camera });
    setSources(c.sources);
    rev.current = c.revision;
    dirty.current = false;
    setSaveState("saved");
  }, []);
  useEffect(() => { if (q.data && !doc) load(q.data); }, [q.data, doc, load]);

  // Escala do palco: ocupa a largura disponível.
  useEffect(() => {
    const el = stageBox.current;
    if (!el || !q.data) return;
    const w = q.data.width;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [q.data, doc === null]);

  const save = useCallback(async (checkpoint?: string) => {
    if (!doc) return;
    setSaveState("saving");
    try {
      const r = await vApi.saveComposition(compositionId, { revision: rev.current, ...doc, checkpoint });
      rev.current = r.revision;
      setSources((s) => ({ ...s, ...r.sources }));
      dirty.current = false;
      setSaveState("saved");
      setSaveErr(null);
      if (checkpoint) void q.refetch();
    } catch (e) {
      const conflict = (e as { status?: number }).status === 409;
      setSaveState(conflict ? "conflict" : "error");
      setSaveErr(errorMessage(e));
    }
  }, [doc, compositionId, q]);

  // Salvamento automático (com debounce) após cada alteração.
  useEffect(() => {
    if (!doc || !dirty.current || saveState === "conflict") return;
    setSaveState("pending");
    const t = setTimeout(() => void save(), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const change = (fn: (d: Doc) => Doc) => { dirty.current = true; setDoc((d) => (d ? fn(d) : d)); };
  const setLayer = (id: string, patch: Partial<Layer>) => change((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const removeLayer = (id: string) => { change((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) })); setSelId(null); };
  const moveLayer = (id: string, dir: 1 | -1) => change((d) => {
    const i = d.layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= d.layers.length) return d;
    const ls = [...d.layers];
    [ls[i], ls[j]] = [ls[j]!, ls[i]!];
    return { ...d, layers: ls };
  });

  // Pré-visualização do parallax: anima p de 0 a 1 em durationSec.
  useEffect(() => {
    if (!play || !doc) return;
    let raf = 0;
    const D = doc.camera.durationSec * 1000;
    const start = performance.now() - p * D;
    const tick = (t: number) => {
      const np = ((t - start) % D) / D;
      setP(np);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play, doc?.camera.durationSec]);

  // Teclado: setas movem, Delete remove.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (!selId || !doc || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      const l = doc.layers.find((x) => x.id === selId);
      if (!l || l.locked) return;
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) { e.preventDefault(); setLayer(l.id, { x: l.x + d[0]!, y: l.y + d[1]! }); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeLayer(l.id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (q.isLoading || (!doc && !q.isError)) return <LoadingState />;
  if (q.isError) return <div className="p-8"><ErrorState title="Composição não encontrada" description={errorMessage(q.error)} onRetry={() => onNavigate("/visual?tab=composicoes")} /></div>;
  const c = q.data!;
  const d = doc!;
  const sel = d.layers.find((l) => l.id === selId) ?? null;

  const startDrag = (l: Layer, mode: "move" | "resize") => (e: RPointerEvent) => {
    e.stopPropagation();
    setSelId(l.id);
    if (l.locked) return;
    setPlay(false);
    setP(0);
    const sx = e.clientX, sy = e.clientY;
    const o = { x: l.x, y: l.y, w: l.width, h: l.height };
    const ratio = l.width / l.height;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
      if (mode === "move") setLayer(l.id, { x: Math.round(o.x + dx), y: Math.round(o.y + dy) });
      else {
        const w = Math.max(8, o.w + dx);
        const h = ev.altKey ? Math.max(8, o.h + dy) : w / ratio;
        setLayer(l.id, { width: Math.round(w), height: Math.round(h) });
      }
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const addAsset = (a: VisualAssetDTO) => {
    const fit = Math.min(1, (c.width * 0.6) / a.current.width, (c.height * 0.6) / a.current.height);
    const w = Math.round(a.current.width * fit), h = Math.round(a.current.height * fit);
    const plane = ["scene", "environment", "background", "texture"].includes(a.kind) ? "background" : "mid";
    const l: Layer = { id: newId(), assetId: a.id, version: null, name: a.name, x: Math.round((c.width - w) / 2), y: Math.round((c.height - h) / 2), width: w, height: h, rotation: 0, opacity: 1, flipX: false, crop: { top: 0, right: 0, bottom: 0, left: 0 }, plane, depth: PLANE_DEPTH[plane], visible: true, locked: false };
    setSources((s) => ({ ...s, [l.id]: { fileId: a.current.fileId, width: a.current.width, height: a.current.height, name: a.name } }));
    change((x) => ({ ...x, layers: plane === "background" ? [l, ...x.layers] : [...x.layers, l] }));
    setSelId(l.id);
    setAdding(false);
  };

  const offset = (l: Layer) => ({ x: d.camera.panX * l.depth * p, y: d.camera.panY * l.depth * p });
  const SAVE_LABEL = { saved: "Salvo", pending: "Alterações pendentes…", saving: "Salvando…", error: "Erro ao salvar", conflict: "Conflito de versão" };
  const err = render.error ?? parallax.error ?? restore.error ?? dup.error ?? archive.error;

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/visual?tab=composicoes" className="text-xs text-fg-subtle hover:text-fg">← Composições</Link>
        <Input aria-label="Nome da composição" className="h-9 max-w-xs font-medium" value={d.name} onChange={(e) => change((x) => ({ ...x, name: e.target.value }))} />
        <span className="text-xs text-fg-subtle">{c.width}×{c.height}</span>
        <Badge tone={saveState === "saved" ? "success" : saveState === "error" || saveState === "conflict" ? "warning" : "neutral"} data-testid="save-state">{SAVE_LABEL[saveState]}</Badge>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" leftIcon={<Copy size={13} />} loading={dup.isPending} onClick={() => dup.mutate(undefined, { onSuccess: (n) => onNavigate(`/visual/composicoes/${n.id}`) })}>Duplicar</Button>
        <Button size="sm" variant="ghost" loading={archive.isPending} onClick={() => archive.mutate(undefined, { onSuccess: () => onNavigate("/visual?tab=composicoes") })}>Arquivar</Button>
      </div>
      {saveState === "conflict" && <InlineAlert className="mt-3" tone="warning">Esta composição foi alterada em outro lugar. <Button size="sm" variant="secondary" onClick={() => void q.refetch().then((r) => r.data && load(r.data))}>Recarregar a versão mais recente</Button></InlineAlert>}
      {saveState === "error" && saveErr && <InlineAlert className="mt-3">{saveErr} <Button size="sm" variant="secondary" onClick={() => void save()}>Tentar de novo</Button></InlineAlert>}
      {err && <InlineAlert className="mt-3">{errorMessage(err)}</InlineAlert>}

      <div className="mt-4 grid gap-4 xl:grid-cols-[264px_minmax(0,1fr)_280px]">
        {/* Camadas */}
        <Card padding="sm" className="order-2 flex flex-col gap-2 xl:order-1">
          <div className="flex items-center justify-between"><h2 className="text-sm font-medium">Camadas</h2><Button size="sm" variant="secondary" leftIcon={<Plus size={13} />} onClick={() => setAdding(true)}>Adicionar</Button></div>
          {d.layers.length === 0 && <p className="text-xs text-fg-subtle">Adicione recursos da biblioteca.</p>}
          <ul className="flex flex-col gap-1" aria-label="Camadas">
            {[...d.layers].reverse().map((l) => (
              <li key={l.id} className={cn("flex items-center gap-1 rounded-md px-1.5 py-1 text-sm", selId === l.id ? "bg-ink-800" : "hover:bg-ink-850")}>
                <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setSelId(l.id)}>{l.name}<span className="block text-[11px] text-fg-subtle">{PLANE_LABEL[l.plane]} · prof. {l.depth.toFixed(2)}</span></button>
                <IconButton size="icon-sm" label={`Trazer ${l.name} para frente`} icon={<ChevronUp size={13} />} onClick={() => moveLayer(l.id, 1)} />
                <IconButton size="icon-sm" label={`Enviar ${l.name} para trás`} icon={<ChevronDown size={13} />} onClick={() => moveLayer(l.id, -1)} />
                <IconButton size="icon-sm" label={l.visible ? `Ocultar ${l.name}` : `Mostrar ${l.name}`} icon={l.visible ? <Eye size={13} /> : <EyeOff size={13} />} onClick={() => setLayer(l.id, { visible: !l.visible })} />
                <IconButton size="icon-sm" label={l.locked ? `Desbloquear ${l.name}` : `Bloquear ${l.name}`} icon={l.locked ? <Lock size={13} /> : <Unlock size={13} />} onClick={() => setLayer(l.id, { locked: !l.locked })} />
              </li>
            ))}
          </ul>
          <Field id="bgc" label="Cor de fundo"><input id="bgc" type="color" value={d.background} onChange={(e) => change((x) => ({ ...x, background: e.target.value.toUpperCase() }))} className="h-9 w-full rounded border border-line bg-transparent" /></Field>
        </Card>

        {/* Palco */}
        <div className="order-1 flex min-w-0 flex-col gap-3 xl:order-2">
          <div ref={stageBox} className={cn("relative w-full overflow-hidden rounded-lg border border-line", checker)} style={{ aspectRatio: `${c.width} / ${c.height}` }} onPointerDown={() => setSelId(null)} data-testid="stage">
            <div className="absolute left-0 top-0 origin-top-left" style={{ width: c.width, height: c.height, transform: `scale(${scale})`, background: d.background }}>
              {d.layers.map((l) => <StageLayer key={l.id} l={l} src={sources[l.id]} selected={selId === l.id} offset={offset(l)} onDown={startDrag(l, "move")} onResize={startDrag(l, "resize")} />)}
            </div>
          </div>
          {/* Profundidade / parallax */}
          <Card padding="sm" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-medium">Profundidade e parallax</h2>
              <IconButton size="icon-sm" label={play ? "Pausar pré-visualização" : "Reproduzir pré-visualização"} icon={play ? <Pause size={14} /> : <Play size={14} />} onClick={() => setPlay(!play)} />
              <input aria-label="Posição da câmera" type="range" min={0} max={1} step={0.001} value={p} onChange={(e) => { setPlay(false); setP(Number(e.target.value)); }} className="min-w-40 flex-1" />
              <span className="w-14 text-right text-xs tabular-nums text-fg-subtle">{(p * d.camera.durationSec).toFixed(1)}s</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Field id="cam-d" label="Duração (s)"><Input id="cam-d" type="number" min={1} max={20} value={d.camera.durationSec} onChange={(e) => change((x) => ({ ...x, camera: { ...x.camera, durationSec: clamp(Number(e.target.value) || 1, 1, 20) } }))} /></Field>
              <Field id="cam-x" label="Câmera X (px)"><Input id="cam-x" type="number" value={d.camera.panX} onChange={(e) => change((x) => ({ ...x, camera: { ...x.camera, panX: clamp(Number(e.target.value) || 0, -2000, 2000) } }))} /></Field>
              <Field id="cam-y" label="Câmera Y (px)"><Input id="cam-y" type="number" value={d.camera.panY} onChange={(e) => change((x) => ({ ...x, camera: { ...x.camera, panY: clamp(Number(e.target.value) || 0, -2000, 2000) } }))} /></Field>
            </div>
            <p className="text-xs text-fg-subtle">Cada camada desloca-se proporcionalmente à sua profundidade (0 = parada, 1 = acompanha toda a câmera). A pré-visualização usa o mesmo cálculo do clipe MP4 gerado no servidor.</p>
          </Card>
          {/* Exportação */}
          <Card padding="sm" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium">Exportar</h2>
              <select aria-label="Formato da imagem" value={fmt} onChange={(e) => setFmt(e.target.value as typeof fmt)} className="h-8 rounded-md border border-line-strong bg-ink-850 px-2 text-sm">{["png", "jpeg", "webp"].map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select>
              <Button size="sm" variant="primary" disabled={saveState !== "saved"} loading={render.isPending} onClick={() => render.mutate()}>Renderizar imagem</Button>
              <Button size="sm" variant="secondary" disabled={saveState !== "saved" || !d.layers.length} loading={parallax.isPending} onClick={() => parallax.mutate()}>Gerar clipe parallax (MP4)</Button>
              {saveState !== "saved" && <span className="text-xs text-fg-subtle">Aguardando salvar…</span>}
            </div>
            <p className="text-xs text-fg-subtle">A imagem renderizada é salva na biblioteca como nova versão do recurso desta composição. O clipe MP4 (H.264, 30 fps) move a câmera conforme a profundidade das camadas.</p>
            <JobsList jobs={jobs.data ?? []} compact />
          </Card>
        </div>

        {/* Propriedades + versões */}
        <div className="order-3 flex flex-col gap-4">
          <Card padding="sm" className="flex flex-col gap-2" data-testid="properties">
            <h2 className="text-sm font-medium">Propriedades</h2>
            {!sel ? <p className="text-xs text-fg-subtle">Selecione uma camada no palco ou na lista.</p> : (
              <>
                <Field id="pp-name" label="Nome"><Input id="pp-name" value={sel.name} onChange={(e) => setLayer(sel.id, { name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-2">
                  {(["x", "y", "width", "height"] as const).map((k) => <Field key={k} id={`pp-${k}`} label={{ x: "X", y: "Y", width: "Largura", height: "Altura" }[k]}><Input id={`pp-${k}`} type="number" disabled={sel.locked} value={Math.round(sel[k])} onChange={(e) => setLayer(sel.id, { [k]: k === "width" || k === "height" ? Math.max(1, Number(e.target.value)) : Number(e.target.value) })} /></Field>)}
                </div>
                <Field id="pp-rot" label={`Rotação (${sel.rotation}°)`}><input id="pp-rot" type="range" min={-180} max={180} step={1} disabled={sel.locked} value={sel.rotation} onChange={(e) => setLayer(sel.id, { rotation: Number(e.target.value) })} /></Field>
                <Field id="pp-op" label={`Opacidade (${Math.round(sel.opacity * 100)}%)`}><input id="pp-op" type="range" min={0} max={1} step={0.01} value={sel.opacity} onChange={(e) => setLayer(sel.id, { opacity: Number(e.target.value) })} /></Field>
                <Field id="pp-plane" label="Plano"><select id="pp-plane" value={sel.plane} onChange={(e) => { const pl = e.target.value as Layer["plane"]; setLayer(sel.id, { plane: pl, depth: PLANE_DEPTH[pl] }); }} className="h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm">{Object.entries(PLANE_LABEL).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
                <Field id="pp-depth" label={`Profundidade (${sel.depth.toFixed(2)})`}><input id="pp-depth" type="range" min={0} max={1} step={0.01} value={sel.depth} onChange={(e) => setLayer(sel.id, { depth: Number(e.target.value) })} /></Field>
                <fieldset className="grid grid-cols-2 gap-x-2">
                  <legend className="text-xs text-fg-subtle">Recorte (%)</legend>
                  {(["top", "right", "bottom", "left"] as const).map((k) => <label key={k} className="text-xs">{{ top: "Topo", right: "Direita", bottom: "Base", left: "Esquerda" }[k]}<input aria-label={`Recorte ${k}`} type="range" min={0} max={0.45} step={0.01} disabled={sel.locked} value={sel.crop[k]} onChange={(e) => setLayer(sel.id, { crop: { ...sel.crop, [k]: Number(e.target.value) } })} className="w-full" /></label>)}
                </fieldset>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sel.flipX} disabled={sel.locked} onChange={(e) => setLayer(sel.id, { flipX: e.target.checked })} /> Espelhar horizontalmente</label>
                <div className="flex gap-2">
                  <Link href={`/visual/recursos/${sel.assetId}`} className="text-xs text-fg-subtle underline hover:text-fg">Abrir recurso</Link>
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" leftIcon={<Trash2 size={13} />} onClick={() => removeLayer(sel.id)}>Remover camada</Button>
                </div>
              </>
            )}
          </Card>
          <Card padding="sm" className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">Histórico de versões</h2>
            <div className="flex gap-2">
              <Input aria-label="Descrição da versão" placeholder="Ex.: primeira montagem" value={note} onChange={(e) => setNote(e.target.value)} className="h-8" />
              <Button size="sm" variant="secondary" disabled={!note.trim() || saveState === "saving"} onClick={() => void save(note.trim()).then(() => setNote(""))}>Salvar versão</Button>
            </div>
            <ul className="flex max-h-64 flex-col gap-1 overflow-auto" aria-label="Versões da composição">
              {c.versions.map((v) => (
                <li key={v.revision} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{v.note || `Revisão ${v.revision}`}<span className="block text-[11px] text-fg-subtle">rev. {v.revision} · {new Date(v.createdAt).toLocaleString("pt-BR")}</span></span>
                  <Button size="sm" variant="ghost" loading={restore.isPending && restore.variables === v.revision} onClick={() => restore.mutate(v.revision, { onSuccess: (r) => load(r) })}>Restaurar</Button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <AddLayerDialog open={adding} onClose={() => setAdding(false)} onPick={addAsset} />
    </div>
  );
}

function AddLayerDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (a: VisualAssetDTO) => void }) {
  const [qs, setQs] = useState("");
  const list = useAssets({ q: qs || undefined });
  return (
    <Dialog open={open} onClose={onClose} title="Adicionar da biblioteca">
      <Input aria-label="Pesquisar na biblioteca" placeholder="Pesquisar…" value={qs} onChange={(e) => setQs(e.target.value)} />
      <ul className="mt-3 grid max-h-[60vh] grid-cols-2 gap-3 overflow-auto sm:grid-cols-3" aria-label="Recursos disponíveis">
        {(list.data ?? []).filter((a) => a.kind !== "composition").map((a) => (
          <li key={a.id}><button type="button" onClick={() => onPick(a)} className="block w-full text-left focus-visible:focus-ring"><Thumb a={a} /><span className="block truncate text-sm">{a.name}</span><span className="block text-xs text-fg-subtle">{VISUAL_KIND_LABEL[a.kind]}{a.current.hasAlpha ? " · transparente" : ""}</span></button></li>
        ))}
        {list.data?.length === 0 && <li className="text-sm text-fg-subtle">Nenhum recurso. Gere ou envie imagens primeiro.</li>}
      </ul>
    </Dialog>
  );
}
