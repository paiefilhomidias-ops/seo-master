"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { Badge, Button, Card, Dialog, ErrorState, Field, IconButton, InlineAlert, Input, LoadingState, cn, errorMessage } from "@seo-master/ui";
import { ChevronLeft, ChevronRight, Copy, Pause, Play, Plus, Trash2, Upload } from "@seo-master/ui/icons";
import { AUDIO_KINDS, EASINGS, TRANSITIONS, TRANSITION_LABEL, type AudioClip, type Keyframe, type VideoCompositionDTO, type VideoDTO, type VideoScene, type VideoTimeline } from "@seo-master/contracts";
import { PRESETS, activeAt, fitFrame, fitScenes, makeKeyframe, sample, sceneStarts, sortKf, transitionOf, videoDuration } from "../timeline";
import { useCompositions, useJobs, useVMutation, useVideo, vApi } from "./api";
import { JobsList, type LinkComp } from "./VisualHome";

type Doc = { name: string; timeline: VideoTimeline };
type Sel = { type: "scene"; id: string } | { type: "audio"; id: string } | null;
const AUDIO_LABEL = { narration: "Narração", music: "Música", effect: "Efeito" } as const;
const EASING_LABEL = { linear: "Linear", "ease-in": "Acelerar", "ease-out": "Desacelerar", "ease-in-out": "Suave" } as const;
const sid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r2 = (v: number) => Math.round(v * 100) / 100;
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const num = (v: string, d = 0) => (Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : d);

/** Uma cena no instante `local`, desenhada no tamanho do vídeo com as mesmas fórmulas do render. */
function SceneFrame({ comp, scene, local, W, H, style }: { comp: VideoCompositionDTO; scene: VideoScene; local: number; W: number; H: number; style?: CSSProperties }) {
  const { s, ox, oy } = fitFrame(comp.width, comp.height, W, H);
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: comp.background, ...style }}>
      {comp.layers.filter((l) => l.visible && comp.sources[l.id]).map((l) => {
        const src = comp.sources[l.id]!;
        const p = sample(scene.animations[l.id], local);
        const cam = scene.useCamera ? local / scene.durationSec : 0;
        const w = l.width * s, h = l.height * s;
        const k = l.crop;
        const iw = w / (1 - k.left - k.right), ih = h / (1 - k.top - k.bottom);
        const left = ox + l.x * s + p.dx * s + comp.camera.panX * l.depth * s * cam;
        const top = oy + l.y * s + p.dy * s + comp.camera.panY * l.depth * s * cam;
        return (
          <div key={l.id} data-testid="video-layer" className="absolute" style={{ left, top, width: w, height: h, opacity: l.opacity * p.opacity, transform: `rotate(${l.rotation + p.rotation}deg) scale(${p.scale})` }}>
            <div className="size-full overflow-hidden" style={{ transform: l.flipX ? "scaleX(-1)" : undefined }}>
              <img src={vApi.fileUrl(src.fileId)} alt="" draggable={false} className="pointer-events-none max-w-none" style={{ width: iw, height: ih, marginLeft: -k.left * iw, marginTop: -k.top * ih }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Estilos de transição da pré-visualização (mesma geometria do xfade do ffmpeg). */
function transitionStyles(type: string, p: number, W: number, H: number): { incoming: CSSProperties; outgoing: CSSProperties; veil?: CSSProperties } {
  switch (type) {
    case "fade": return { incoming: { opacity: p }, outgoing: {} };
    case "fadeblack":
    case "fadewhite": {
      const color = type === "fadeblack" ? "#000" : "#fff";
      return { incoming: { opacity: p < 0.5 ? 0 : 1 }, outgoing: {}, veil: { background: color, opacity: p < 0.5 ? p * 2 : (1 - p) * 2 } };
    }
    case "wipeleft": return { incoming: { clipPath: `inset(0 0 0 ${(1 - p) * 100}%)` }, outgoing: {} };
    case "wiperight": return { incoming: { clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` }, outgoing: {} };
    case "slideleft": return { incoming: { transform: `translateX(${(1 - p) * W}px)` }, outgoing: { transform: `translateX(${-p * W}px)` } };
    case "slideright": return { incoming: { transform: `translateX(${-(1 - p) * W}px)` }, outgoing: { transform: `translateX(${p * W}px)` } };
    case "circleopen": return { incoming: { clipPath: `circle(${p * Math.hypot(W, H) / 2}px at 50% 50%)` }, outgoing: {} };
    default: return { incoming: {}, outgoing: {} };
  }
}

function Preview({ video, timeline, t }: { video: VideoDTO; timeline: VideoTimeline; t: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / video.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [video.width]);
  const { scenes } = timeline;
  const act = activeAt(scenes, t);
  const entering = act.find((x) => x.enter !== null);
  const tr = entering ? transitionOf(scenes, entering.index) : null;
  const st = entering && tr ? transitionStyles(tr.type, entering.enter!, video.width, video.height) : null;
  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-lg border border-line bg-black" style={{ aspectRatio: `${video.width} / ${video.height}` }} data-testid="video-preview">
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: video.width, height: video.height, transform: `scale(${scale})` }}>
        {act.map((x) => {
          const sc = scenes[x.index]!;
          const comp = video.compositions[sc.compositionId];
          if (!comp) return null;
          const style = st ? (x.enter !== null ? st.incoming : entering && x.index === entering.index - 1 ? st.outgoing : {}) : {};
          return <SceneFrame key={sc.id} comp={comp} scene={sc} local={x.local} W={video.width} H={video.height} style={style} />;
        })}
        {st?.veil && <div className="absolute inset-0" style={st.veil} />}
        {!scenes.length && <div className="absolute inset-0 grid place-items-center text-4xl text-fg-subtle">Adicione cenas</div>}
      </div>
    </div>
  );
}

export function VideoEditor({ videoId, Link, onNavigate }: { videoId: string; Link: LinkComp; onNavigate: (h: string) => void }) {
  const q = useVideo(videoId);
  const [video, setVideo] = useState<VideoDTO | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const rev = useRef(0);
  const dirty = useRef(false);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error" | "conflict">("saved");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [layerId, setLayerId] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(60);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [audioKind, setAudioKind] = useState<AudioClip["kind"]>("narration");
  const fileIn = useRef<HTMLInputElement>(null);
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const jobs = useJobs({ videoId });
  const exp = useVMutation(() => vApi.exportVideo(videoId));
  const restore = useVMutation((r: number) => vApi.restoreVideo(videoId, r));
  const dup = useVMutation(() => vApi.duplicateVideo(videoId));
  const archive = useVMutation(() => vApi.archiveVideo(videoId));
  const toProj = useVMutation((fileId: string) => vApi.fileToProject(fileId, video!.project!.id));
  const upAudio = useVMutation((f: File) => vApi.uploadAudio(videoId, f, audioKind));

  const load = useCallback((v: VideoDTO) => {
    setVideo(v);
    setDoc({ name: v.name, timeline: v.timeline });
    rev.current = v.revision;
    dirty.current = false;
    setSaveState("saved");
  }, []);
  useEffect(() => { if (q.data && !doc) load(q.data); }, [q.data, doc, load]);

  const save = useCallback(async (checkpoint?: string) => {
    if (!doc) return;
    setSaveState("saving");
    try {
      const r = await vApi.saveVideo(videoId, { revision: rev.current, name: doc.name, timeline: doc.timeline, checkpoint });
      rev.current = r.revision;
      setVideo(r);
      dirty.current = false;
      setSaveState("saved");
      setSaveErr(null);
    } catch (e) {
      setSaveState((e as { status?: number }).status === 409 ? "conflict" : "error");
      setSaveErr(errorMessage(e));
    }
  }, [doc, videoId]);

  useEffect(() => {
    if (!doc || !dirty.current || saveState === "conflict") return;
    setSaveState("pending");
    const h = setTimeout(() => void save(), 900);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const change = (fn: (tl: VideoTimeline) => VideoTimeline) => { dirty.current = true; setDoc((d) => (d ? { ...d, timeline: fn(d.timeline) } : d)); };
  const setScene = (id: string, patch: Partial<VideoScene>) => change((tl) => ({ ...tl, scenes: tl.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const setClip = (id: string, patch: Partial<AudioClip>) => change((tl) => ({ ...tl, audio: tl.audio.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));

  const total = doc ? videoDuration(doc.timeline) : 0;

  // Reprodução: relógio por requestAnimationFrame.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const t0 = performance.now() - t * 1000;
    const tick = (now: number) => {
      const nt = (now - t0) / 1000;
      if (nt >= total) {
        setT(total);
        setPlaying(false);
        return;
      }
      setT(nt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, total]);

  // Áudio sincronizado com o relógio (posição, trecho, volume e fades).
  useEffect(() => {
    if (!doc) return;
    for (const c of doc.timeline.audio) {
      const el = audioEls.current.get(c.id);
      if (!el) continue;
      const local = t - c.start;
      const inside = local >= 0 && local < c.duration;
      if (playing && inside) {
        const want = c.trimStart + local;
        if (el.paused || Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
        const env = Math.min(1, c.fadeIn ? local / c.fadeIn : 1, c.fadeOut ? (c.duration - local) / c.fadeOut : 1);
        el.volume = clamp(c.volume * env, 0, 1);
        if (el.paused) void el.play().catch(() => setPlaying(false));
      } else if (!el.paused) el.pause();
    }
  }, [t, playing, doc]);

  if (q.isLoading || (!doc && !q.isError)) return <LoadingState />;
  if (q.isError) return <div className="p-8"><ErrorState title="Vídeo não encontrado" description={errorMessage(q.error)} onRetry={() => onNavigate("/visual?tab=videos")} /></div>;
  const v = video!;
  const d = doc!;
  const { scenes, audio } = d.timeline;
  const { starts } = sceneStarts(scenes);
  const scene = sel?.type === "scene" ? scenes.find((s) => s.id === sel.id) ?? null : null;
  const sceneIdx = scene ? scenes.indexOf(scene) : -1;
  const clip = sel?.type === "audio" ? audio.find((c) => c.id === sel.id) ?? null : null;
  const comp = scene ? v.compositions[scene.compositionId] : undefined;
  const layer = comp?.layers.find((l) => l.id === layerId) ?? null;
  const kfs = scene && layer ? sortKf(scene.animations[layer.id] ?? []) : [];
  const localT = scene ? clamp(t - starts[sceneIdx]!, 0, scene.durationSec) : 0;
  const setKfs = (list: Keyframe[]) => scene && layer && setScene(scene.id, { animations: { ...scene.animations, [layer.id]: sortKf(list) } });
  const seek = (x: number) => { setPlaying(false); setT(clamp(x, 0, total)); };
  const SAVE_LABEL = { saved: "Salvo", pending: "Alterações pendentes…", saving: "Salvando…", error: "Erro ao salvar", conflict: "Conflito de versão" };
  const err = exp.error ?? restore.error ?? dup.error ?? archive.error ?? upAudio.error ?? toProj.error;
  const width = Math.max(total, audio.reduce((m, c) => Math.max(m, c.start + c.duration), 0), 10) * pps + 40;

  const dragScene = (s: VideoScene) => (e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX, d0 = s.durationSec;
    const move = (ev: PointerEvent) => setScene(s.id, { durationSec: clamp(Math.round((d0 + (ev.clientX - x0) / pps) * 10) / 10, 0.5, 60) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const dragClip = (c: AudioClip) => (e: RPointerEvent) => {
    setSel({ type: "audio", id: c.id });
    const x0 = e.clientX, s0 = c.start;
    const move = (ev: PointerEvent) => setClip(c.id, { start: clamp(Math.round((s0 + (ev.clientX - x0) / pps) * 10) / 10, 0, 1200) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const moveScene = (dir: -1 | 1) => change((tl) => {
    const i = tl.scenes.findIndex((s) => s.id === scene!.id);
    const j = i + dir;
    if (j < 0 || j >= tl.scenes.length) return tl;
    const ss = [...tl.scenes];
    [ss[i], ss[j]] = [ss[j]!, ss[i]!];
    return { ...tl, scenes: ss };
  });

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/visual?tab=videos" className="text-xs text-fg-subtle hover:text-fg">← Vídeos</Link>
        <Input aria-label="Nome do vídeo" className="h-9 max-w-xs font-medium" value={d.name} onChange={(e) => { dirty.current = true; setDoc({ ...d, name: e.target.value }); }} />
        <span className="text-xs text-fg-subtle">{v.width}×{v.height} · {fmtTime(total)}</span>
        <Badge tone={saveState === "saved" ? "success" : saveState === "error" || saveState === "conflict" ? "warning" : "neutral"} data-testid="video-save-state">{SAVE_LABEL[saveState]}</Badge>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" leftIcon={<Copy size={13} />} loading={dup.isPending} onClick={() => dup.mutate(undefined, { onSuccess: (n) => onNavigate(`/visual/videos/${n.id}`) })}>Duplicar</Button>
        <Button size="sm" variant="ghost" loading={archive.isPending} onClick={() => archive.mutate(undefined, { onSuccess: () => onNavigate("/visual?tab=videos") })}>Arquivar</Button>
      </div>
      {saveState === "conflict" && <InlineAlert className="mt-3" tone="warning">Este vídeo foi alterado em outro lugar. <Button size="sm" variant="secondary" onClick={() => void q.refetch().then((r) => r.data && load(r.data))}>Recarregar a versão mais recente</Button></InlineAlert>}
      {saveState === "error" && saveErr && <InlineAlert className="mt-3">{saveErr} <Button size="sm" variant="secondary" onClick={() => void save()}>Tentar de novo</Button></InlineAlert>}
      {err && <InlineAlert className="mt-3">{errorMessage(err)}</InlineAlert>}

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-3">
          <Preview video={v} timeline={d.timeline} t={t} />
          <div className="flex flex-wrap items-center gap-2">
            <IconButton label={playing ? "Pausar" : "Reproduzir"} icon={playing ? <Pause size={15} /> : <Play size={15} />} disabled={!scenes.length} onClick={() => { if (!playing && t >= total) setT(0); setPlaying(!playing); }} />
            <span className="w-28 text-sm tabular-nums" data-testid="video-time">{fmtTime(t)} / {fmtTime(total)}</span>
            <input aria-label="Posição no vídeo" type="range" min={0} max={Math.max(0.1, total)} step={0.01} value={t} onChange={(e) => seek(Number(e.target.value))} className="min-w-40 flex-1" />
            <label className="flex items-center gap-1 text-xs text-fg-subtle">Zoom<input aria-label="Zoom da linha do tempo" type="range" min={20} max={200} value={pps} onChange={(e) => setPps(Number(e.target.value))} /></label>
          </div>

          {/* Linha do tempo */}
          <Card padding="sm" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium">Linha do tempo</h2>
              <Button size="sm" variant="secondary" leftIcon={<Plus size={13} />} onClick={() => setAdding(true)}>Adicionar cena</Button>
              <select aria-label="Tipo de áudio" value={audioKind} onChange={(e) => setAudioKind(e.target.value as AudioClip["kind"])} className="h-8 rounded-md border border-line-strong bg-ink-850 px-2 text-sm">{AUDIO_KINDS.map((k) => <option key={k} value={k}>{AUDIO_LABEL[k]}</option>)}</select>
              <input ref={fileIn} type="file" hidden accept="audio/*" aria-label="Arquivo de áudio" onChange={(e) => { const f = e.target.files?.[0]; if (f) upAudio.mutate(f, { onSuccess: (r) => { rev.current = r.revision; setVideo(r); setDoc((x) => (x ? { ...x, timeline: r.timeline } : x)); dirty.current = false; } }); e.target.value = ""; }} />
              <Button size="sm" variant="secondary" leftIcon={<Upload size={13} />} loading={upAudio.isPending} disabled={saveState !== "saved"} onClick={() => fileIn.current?.click()}>Enviar áudio</Button>
            </div>
            <div className="overflow-x-auto rounded-md border border-line bg-ink-900" data-testid="timeline">
              <div className="relative" style={{ width }}>
                <div className="relative h-6 cursor-pointer border-b border-line" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / pps); }} aria-label="Régua">
                  {Array.from({ length: Math.ceil(width / pps) }, (_, s) => <span key={s} className="absolute top-0 h-full border-l border-line pl-1 text-[10px] text-fg-subtle" style={{ left: s * pps }}>{s % 5 === 0 ? `${s}s` : ""}</span>)}
                </div>
                <div className="relative h-16" aria-label="Cenas">
                  {scenes.map((s, i) => {
                    const tr = transitionOf(scenes, i);
                    const c = v.compositions[s.compositionId];
                    const on = sel?.type === "scene" && sel.id === s.id;
                    const marks = on && layer ? sortKf(s.animations[layer.id] ?? []) : [];
                    return (
                      <div key={s.id} data-testid="timeline-scene" role="button" tabIndex={0} aria-label={`Cena ${i + 1}: ${c?.name ?? "?"}`} onClick={() => { setSel({ type: "scene", id: s.id }); setLayerId(null); seek(starts[i]! + 0.01); }} onKeyDown={(e) => e.key === "Enter" && setSel({ type: "scene", id: s.id })}
                        className={cn("absolute top-1.5 flex h-12 cursor-pointer flex-col justify-center overflow-hidden rounded-md border px-2 text-xs", on ? "border-brand bg-brand-soft" : "border-line-strong bg-ink-800 hover:bg-ink-700")}
                        style={{ left: starts[i]! * pps, width: s.durationSec * pps, zIndex: i }}>
                        {tr.d > 0 && <span className="absolute inset-y-0 left-0 bg-[repeating-linear-gradient(45deg,transparent_0_4px,rgba(255,255,255,.15)_4px_8px)]" style={{ width: tr.d * pps }} title={TRANSITION_LABEL[tr.type]} />}
                        <span className="truncate font-medium">{i + 1}. {c?.name ?? "Composição ausente"}</span>
                        <span className="text-fg-subtle">{s.durationSec.toFixed(1)}s{Object.values(s.animations).some((a) => a.length) ? " · animada" : ""}</span>
                        {marks.map((k, j) => <span key={j} className="absolute bottom-0.5 size-2 rotate-45 bg-warning" style={{ left: k.t * pps - 4 }} />)}
                        <span aria-label={`Ajustar duração da cena ${i + 1}`} onPointerDown={dragScene(s)} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/10 hover:bg-brand" />
                      </div>
                    );
                  })}
                </div>
                <div className="relative h-12 border-t border-line" aria-label="Áudio">
                  {audio.map((c) => (
                    <div key={c.id} data-testid="timeline-audio" role="button" tabIndex={0} aria-label={`Áudio: ${c.name}`} onPointerDown={dragClip(c)} onKeyDown={(e) => e.key === "Enter" && setSel({ type: "audio", id: c.id })}
                      className={cn("absolute top-1.5 h-9 cursor-grab truncate rounded-md border px-2 py-1 text-xs", sel?.type === "audio" && sel.id === c.id ? "border-brand bg-brand-soft" : c.kind === "music" ? "border-line-strong bg-ink-700" : "border-line-strong bg-ink-600")}
                      style={{ left: c.start * pps, width: Math.max(8, c.duration * pps)}}>
                      {AUDIO_LABEL[c.kind]} · {c.name}
                    </div>
                  ))}
                  {!audio.length && <span className="absolute left-2 top-3 text-xs text-fg-subtle">Sem áudio — envie narração, música ou efeitos.</span>}
                </div>
                <div className="pointer-events-none absolute inset-y-0 w-px bg-brand" style={{ left: t * pps }} />
              </div>
            </div>
          </Card>

          {/* Exportação e versões */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card padding="sm" className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium">Exportar</h2>
                <Button size="sm" variant="primary" disabled={!scenes.length || saveState !== "saved"} loading={exp.isPending} onClick={() => exp.mutate()}>Exportar vídeo (MP4)</Button>
              </div>
              <p className="text-xs text-fg-subtle">Renderização no servidor: H.264 + AAC, 30 fps, {v.width}×{v.height}, com as animações, transições e faixas de áudio desta revisão. Limite de 10 minutos.</p>
              <JobsList jobs={jobs.data ?? []} compact />
              {v.project && (jobs.data ?? []).some((j) => j.status === "done" && j.fileId) && (
                <Button size="sm" variant="ghost" className="self-start" loading={toProj.isPending} onClick={() => toProj.mutate((jobs.data ?? []).find((j) => j.status === "done" && j.fileId)!.fileId!)}>Enviar a última exportação ao projeto “{v.project.name}”</Button>
              )}
              {toProj.isSuccess && <span className="text-xs text-success">Enviado aos arquivos do projeto.</span>}
            </Card>
            <Card padding="sm" className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">Versões</h2>
              <div className="flex gap-2">
                <Input aria-label="Descrição da versão do vídeo" placeholder="Ex.: corte final" value={note} onChange={(e) => setNote(e.target.value)} className="h-8" />
                <Button size="sm" variant="secondary" disabled={!note.trim() || saveState === "saving"} onClick={() => void save(note.trim()).then(() => setNote(""))}>Salvar versão</Button>
              </div>
              <ul className="flex max-h-48 flex-col gap-1 overflow-auto" aria-label="Versões do vídeo">
                {v.versions.map((x) => (
                  <li key={x.revision} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{x.note || `Revisão ${x.revision}`}<span className="block text-[11px] text-fg-subtle">rev. {x.revision} · {new Date(x.createdAt).toLocaleString("pt-BR")}</span></span>
                    <Button size="sm" variant="ghost" loading={restore.isPending && restore.variables === x.revision} onClick={() => restore.mutate(x.revision, { onSuccess: (r) => load(r) })}>Restaurar</Button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>

        {/* Inspetor */}
        <div className="flex flex-col gap-4">
          {!sel && <Card padding="sm"><p className="text-sm text-fg-subtle">Selecione uma cena ou um áudio na linha do tempo para editar.</p></Card>}
          {scene && (
            <Card padding="sm" className="flex flex-col gap-2" data-testid="scene-inspector">
              <div className="flex items-center gap-1">
                <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Cena {sceneIdx + 1} · {comp?.name}</h2>
                <IconButton size="icon-sm" label="Mover cena para antes" icon={<ChevronLeft size={14} />} disabled={sceneIdx === 0} onClick={() => moveScene(-1)} />
                <IconButton size="icon-sm" label="Mover cena para depois" icon={<ChevronRight size={14} />} disabled={sceneIdx === scenes.length - 1} onClick={() => moveScene(1)} />
                <IconButton size="icon-sm" label="Remover cena" icon={<Trash2 size={14} />} onClick={() => { change((tl) => ({ ...tl, scenes: tl.scenes.filter((s) => s.id !== scene.id) })); setSel(null); }} />
              </div>
              {comp && <Link href={`/visual/composicoes/${comp.id}`} className="text-xs text-fg-subtle underline hover:text-fg">Editar composição</Link>}
              <div className="grid grid-cols-2 gap-2">
                <Field id="sc-dur" label="Duração (s)"><Input id="sc-dur" type="number" step={0.1} min={0.5} max={60} value={scene.durationSec} onChange={(e) => setScene(scene.id, { durationSec: clamp(num(e.target.value, 0.5), 0.5, 60) })} /></Field>
                <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={scene.useCamera} onChange={(e) => setScene(scene.id, { useCamera: e.target.checked })} /> Câmera (parallax)</label>
              </div>
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <Field id="sc-tr" label="Transição de entrada"><select id="sc-tr" disabled={sceneIdx === 0} value={scene.transition.type} onChange={(e) => setScene(scene.id, { transition: { ...scene.transition, type: e.target.value as VideoScene["transition"]["type"] } })} className="h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm disabled:opacity-50">{TRANSITIONS.map((x) => <option key={x} value={x}>{TRANSITION_LABEL[x]}</option>)}</select></Field>
                <Field id="sc-trd" label="Duração"><Input id="sc-trd" type="number" step={0.1} min={0.2} max={3} disabled={sceneIdx === 0 || scene.transition.type === "cut"} value={scene.transition.durationSec} onChange={(e) => setScene(scene.id, { transition: { ...scene.transition, durationSec: clamp(num(e.target.value, 0.6), 0.2, 3) } })} /></Field>
              </div>
              {sceneIdx === 0 && <p className="text-[11px] text-fg-subtle">A primeira cena não tem transição de entrada.</p>}
              <h3 className="mt-1 text-xs uppercase tracking-wide text-fg-subtle">Animação das camadas</h3>
              <ul className="flex flex-col gap-1" aria-label="Camadas da cena">
                {comp?.layers.filter((l) => l.visible).map((l) => (
                  <li key={l.id}><button type="button" onClick={() => setLayerId(l.id)} className={cn("flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-sm", layerId === l.id ? "bg-ink-800" : "hover:bg-ink-850")}>{l.name}<span className="text-[11px] text-fg-subtle">{(scene.animations[l.id] ?? []).length} quadro(s)-chave</span></button></li>
                ))}
              </ul>
              {layer && (
                <div className="flex flex-col gap-2 border-t border-line pt-2" data-testid="keyframes">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" leftIcon={<Plus size={13} />} onClick={() => { const p = sample(kfs, localT); setKfs([...kfs.filter((k) => Math.abs(k.t - localT) > 0.04), makeKeyframe(r2(localT), p)]); }}>Quadro-chave em {localT.toFixed(2)}s</Button>
                    <select aria-label="Predefinição de animação" value="" onChange={(e) => { const pr = PRESETS.find((x) => x.id === e.target.value); if (pr) setKfs(pr.make(scene.durationSec, v.width / 2)); }} className="h-8 rounded-md border border-line-strong bg-ink-850 px-2 text-sm"><option value="">Predefinição…</option>{PRESETS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
                    {kfs.length > 0 && <Button size="sm" variant="ghost" onClick={() => setKfs([])}>Limpar</Button>}
                  </div>
                  {kfs.length === 0 && <p className="text-xs text-fg-subtle">Sem animação: a camada fica como na composição. Posicione o cursor e adicione quadros-chave (deslocamento, escala, rotação e opacidade).</p>}
                  <ul className="flex max-h-80 flex-col gap-2 overflow-auto" aria-label="Quadros-chave">
                    {kfs.map((k, i) => {
                      const upd = (p: Partial<Keyframe>) => setKfs(kfs.map((x, j) => (j === i ? { ...x, ...p } : x)));
                      return (
                        <li key={`${i}-${k.t}`} className="rounded-md border border-line p-2">
                          <div className="mb-1 flex items-center gap-2">
                            <Input aria-label={`Tempo do quadro-chave ${i + 1}`} type="number" step={0.1} className="h-7 w-20" value={k.t} onChange={(e) => upd({ t: clamp(num(e.target.value), 0, scene.durationSec) })} />
                            <select aria-label={`Curva do quadro-chave ${i + 1}`} value={k.easing} onChange={(e) => upd({ easing: e.target.value as Keyframe["easing"] })} className="h-7 rounded-md border border-line-strong bg-ink-850 px-1 text-xs">{EASINGS.map((x) => <option key={x} value={x}>{EASING_LABEL[x]}</option>)}</select>
                            <span className="flex-1" />
                            <Button size="sm" variant="ghost" onClick={() => seek(starts[sceneIdx]! + k.t)}>Ir</Button>
                            <IconButton size="icon-sm" label={`Remover quadro-chave ${i + 1}`} icon={<Trash2 size={12} />} onClick={() => setKfs(kfs.filter((_, j) => j !== i))} />
                          </div>
                          <div className="grid grid-cols-5 gap-1 text-[10px] text-fg-subtle">
                            {(["dx", "dy", "scale", "rotation", "opacity"] as const).map((key) => (
                              <label key={key} className="flex flex-col">{{ dx: "X (px)", dy: "Y (px)", scale: "Escala", rotation: "Rotação", opacity: "Opac." }[key]}
                                <input aria-label={`${key} do quadro-chave ${i + 1}`} type="number" step={key === "scale" || key === "opacity" ? 0.05 : 1} value={k[key]} onChange={(e) => upd({ [key]: key === "opacity" ? clamp(num(e.target.value, 1), 0, 1) : key === "scale" ? clamp(num(e.target.value, 1), 0.05, 10) : num(e.target.value) })} className="h-7 w-full rounded border border-line-strong bg-ink-850 px-1 text-xs text-fg" />
                              </label>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Card>
          )}
          {clip && (
            <Card padding="sm" className="flex flex-col gap-2" data-testid="audio-inspector">
              <div className="flex items-center gap-1">
                <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{clip.name}</h2>
                <IconButton size="icon-sm" label="Remover áudio" icon={<Trash2 size={14} />} onClick={() => { change((tl) => ({ ...tl, audio: tl.audio.filter((c) => c.id !== clip.id) })); setSel(null); }} />
              </div>
              <p className="text-[11px] text-fg-subtle">Arquivo com {clip.sourceDuration.toFixed(1)} s.</p>
              <Field id="au-kind" label="Tipo"><select id="au-kind" value={clip.kind} onChange={(e) => setClip(clip.id, { kind: e.target.value as AudioClip["kind"] })} className="h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm">{AUDIO_KINDS.map((k) => <option key={k} value={k}>{AUDIO_LABEL[k]}</option>)}</select></Field>
              <div className="grid grid-cols-3 gap-2">
                <Field id="au-start" label="Início (s)"><Input id="au-start" type="number" step={0.1} value={clip.start} onChange={(e) => setClip(clip.id, { start: clamp(num(e.target.value), 0, 1200) })} /></Field>
                <Field id="au-trim" label="Corte inicial"><Input id="au-trim" type="number" step={0.1} value={clip.trimStart} onChange={(e) => { const ts = clamp(num(e.target.value), 0, clip.sourceDuration - 0.1); setClip(clip.id, { trimStart: ts, duration: Math.min(clip.duration, r2(clip.sourceDuration - ts)) }); }} /></Field>
                <Field id="au-dur" label="Duração"><Input id="au-dur" type="number" step={0.1} value={clip.duration} onChange={(e) => setClip(clip.id, { duration: clamp(num(e.target.value, 0.1), 0.1, r2(clip.sourceDuration - clip.trimStart)) })} /></Field>
              </div>
              <Field id="au-vol" label={`Volume (${Math.round(clip.volume * 100)}%)`}><input id="au-vol" type="range" min={0} max={2} step={0.05} value={clip.volume} onChange={(e) => setClip(clip.id, { volume: Number(e.target.value) })} /></Field>
              {clip.volume > 1 && <p className="text-[11px] text-fg-subtle">Acima de 100% o ganho só é aplicado na exportação (o navegador limita a prévia a 100%).</p>}
              <div className="grid grid-cols-2 gap-2">
                <Field id="au-fi" label="Fade de entrada (s)"><Input id="au-fi" type="number" step={0.1} min={0} max={10} value={clip.fadeIn} onChange={(e) => setClip(clip.id, { fadeIn: clamp(num(e.target.value), 0, 10) })} /></Field>
                <Field id="au-fo" label="Fade de saída (s)"><Input id="au-fo" type="number" step={0.1} min={0} max={10} value={clip.fadeOut} onChange={(e) => setClip(clip.id, { fadeOut: clamp(num(e.target.value), 0, 10) })} /></Field>
              </div>
              <Button size="sm" variant="secondary" disabled={!scenes.length} onClick={() => change((tl) => ({ ...tl, scenes: fitScenes(tl.scenes, clip.start + clip.duration) }))}>Ajustar as cenas ao fim deste áudio ({fmtTime(clip.start + clip.duration)})</Button>
            </Card>
          )}
        </div>
      </div>
      {audio.map((c) => <audio key={c.id} preload="auto" src={vApi.fileUrl(c.fileId)} ref={(el) => { if (el) audioEls.current.set(c.id, el); else audioEls.current.delete(c.id); }} />)}
      {/* A composição nova entra na prévia assim que o salvamento automático devolve o vídeo atualizado. */}
      <AddSceneDialog open={adding} onClose={() => setAdding(false)} onPick={(compositionId) => {
        change((tl) => ({ ...tl, scenes: [...tl.scenes, { id: sid(), compositionId, durationSec: 5, transition: { type: tl.scenes.length ? "fade" : "cut", durationSec: 0.6 }, useCamera: false, animations: {} }] }));
        setAdding(false);
      }} />
    </div>
  );
}

function AddSceneDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (compositionId: string) => void }) {
  const list = useCompositions();
  return (
    <Dialog open={open} onClose={onClose} title="Adicionar cena">
      <p className="mb-2 text-sm text-fg-muted">Cada cena usa uma composição. Alterações feitas depois na composição aparecem no vídeo.</p>
      <ul className="flex max-h-[60vh] flex-col gap-1 overflow-auto" aria-label="Composições disponíveis">
        {(list.data ?? []).map((c) => <li key={c.id}><button type="button" onClick={() => onPick(c.id)} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-ink-850">{c.name}<span className="block text-xs text-fg-subtle">{c.width}×{c.height} · {c.layers} camada(s)</span></button></li>)}
        {list.data?.length === 0 && <li className="text-sm text-fg-subtle">Nenhuma composição. Crie uma na aba Composições.</li>}
      </ul>
    </Dialog>
  );
}
