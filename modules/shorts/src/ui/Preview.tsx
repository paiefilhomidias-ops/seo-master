"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@seo-master/ui";
import { Pause, Play } from "@seo-master/ui/icons";
import type { CaptionStyle, ShortDoc, ShortMediaDTO } from "@seo-master/contracts";
import { fmtTime, starts, totalSeconds } from "./api";

const FADE = 0.35;

/** Estilo da legenda no navegador, proporcional ao que o libass desenha no render. */
export function captionCss(style: CaptionStyle, frameW: number, frameH: number): { box: CSSProperties; text: CSSProperties } {
  const k = frameW / 1080;
  const kv = frameH / 1920;
  const outline = style.outline * k;
  const pos: CSSProperties = style.position === "bottom" ? { bottom: style.marginV * kv } : style.position === "top" ? { top: style.marginV * kv } : { top: "50%", transform: "translateY(-50%)" };
  return {
    box: { position: "absolute", left: 60 * k, right: 60 * k, textAlign: "center", ...pos },
    text: {
      fontFamily: `"${style.font}", Inter, sans-serif`,
      fontWeight: style.bold ? 800 : 500,
      fontSize: style.size * k,
      lineHeight: 1.15,
      color: style.color,
      textTransform: style.uppercase ? "uppercase" : "none",
      ...(style.box
        ? { background: style.boxColor, padding: `${Math.max(6, style.outline) * k}px ${Math.max(6, style.outline) * k * 1.4}px`, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }
        : { WebkitTextStroke: `${outline * 2}px ${style.outlineColor}`, paintOrder: "stroke fill" }),
    },
  };
}

/**
 * Prévia vertical da montagem atual (antes do render): reproduz os trechos dos
 * arquivos originais na ordem da linha do tempo, com recorte 9:16, transições,
 * narração/música e legendas. O resultado final é o vídeo renderizado.
 */
export function Preview({ doc, media, width = 300 }: { doc: ShortDoc; media: ShortMediaDTO[]; width?: number }) {
  const height = Math.round((width * 16) / 9);
  const items = useMemo(() => starts(doc.timeline), [doc.timeline]);
  const total = totalSeconds(doc.timeline);
  const byId = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const tRef = useRef(0);
  tRef.current = t;

  const current = items.find((x) => t >= x.start && t < x.end) ?? items.at(-1);
  const clip = current?.clip;
  const m = clip ? byId.get(clip.mediaId) : undefined;

  // Relógio: durante vídeo, o próprio <video> dita o tempo; em imagens, o rAF.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const it = items.find((x) => tRef.current >= x.start && tRef.current < x.end);
      let next = tRef.current + dt;
      const v = videoRef.current;
      if (it?.clip.kind === "video" && v && !v.paused && v.readyState >= 2) next = it.start + (v.currentTime - it.clip.in);
      if (next >= total) {
        setT(0);
        setPlaying(false);
        return;
      }
      setT(Math.max(0, next));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, items, total]);

  // Vídeo do clipe atual: posição e reprodução sincronizadas.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !clip || clip.kind !== "video" || !m) return;
    const desired = clip.in + (t - (current?.start ?? 0));
    if (Math.abs(v.currentTime - desired) > 0.35) v.currentTime = desired;
    v.muted = !doc.timeline.sourceAudio.enabled;
    v.volume = Math.min(1, doc.timeline.sourceAudio.volume);
    if (playing && v.paused) void v.play().catch(() => {});
    if (!playing && !v.paused) v.pause();
  }, [t, clip, m, playing, current?.start, doc.timeline.sourceAudio]);

  // Narração e música.
  useEffect(() => {
    for (const a of doc.timeline.audio) {
      const el = audioRefs.current.get(a.id);
      if (!el) continue;
      const local = t - a.start;
      const inside = local >= 0 && (!el.duration || local < el.duration);
      el.volume = Math.min(1, a.volume);
      if (!inside || !playing) {
        if (!el.paused) el.pause();
        continue;
      }
      if (Math.abs(el.currentTime - local) > 0.35) el.currentTime = local;
      if (el.paused) void el.play().catch(() => {});
    }
  }, [t, playing, doc.timeline.audio]);

  const local = current ? t - current.start : 0;
  const dur = current ? current.end - current.start : 0;
  const opacity = clip?.transition === "fade" ? Math.min(1, local / FADE, (dur - local) / FADE) : 1;
  const objectPosition = `${(clip?.cropX ?? 0.5) * 100}% 50%`;
  const zoom = clip?.kind === "image" && clip.zoom ? Math.min(1.2, 1 + 0.027 * local) : 1;
  const caption = doc.captions.segments.find((s) => t >= s.start && t < s.end);
  const css = captionCss(doc.captions.style, width, height);

  return (
    <div className="flex flex-col items-center gap-2" data-testid="short-preview">
      <div className="relative overflow-hidden rounded-xl border border-line bg-black" style={{ width, height }} aria-label="Prévia vertical 9:16">
        {!items.length && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-fg-subtle">Adicione vídeos ou imagens à montagem para ver a prévia.</div>}
        {clip?.kind === "video" && m && <video key={m.id} ref={videoRef} src={m.url} playsInline preload="auto" className="absolute inset-0 size-full object-cover" style={{ objectPosition, opacity }} />}
        {clip?.kind === "image" && m && <img src={m.url} alt="" className="absolute inset-0 size-full object-cover" style={{ objectPosition, opacity, transform: `scale(${zoom})` }} />}
        {caption && (
          <div style={css.box} data-testid="preview-caption">
            <span style={css.text}>{caption.text}</span>
          </div>
        )}
        {doc.timeline.audio.map((a) => {
          const am = byId.get(a.mediaId);
          return am ? <audio key={a.id} ref={(el) => void (el ? audioRefs.current.set(a.id, el) : audioRefs.current.delete(a.id))} src={am.url} preload="auto" /> : null;
        })}
      </div>
      <div className="flex w-full items-center gap-2" style={{ maxWidth: width }}>
        <Button size="icon-sm" variant="secondary" aria-label={playing ? "Pausar prévia" : "Reproduzir prévia"} disabled={!items.length} onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </Button>
        <input type="range" min={0} max={Math.max(total, 0.1)} step={0.05} value={Math.min(t, total)} onChange={(e) => setT(Number(e.target.value))} aria-label="Posição da prévia" className="flex-1 accent-brand" />
        <span className="whitespace-nowrap text-right text-xs tabular-nums text-fg-subtle">{fmtTime(t)} / {fmtTime(total)}</span>
      </div>
      <p className="text-center text-[11px] text-fg-subtle" style={{ maxWidth: width }}>Prévia da montagem a partir dos originais. O arquivo final é gerado no render.</p>
    </div>
  );
}
