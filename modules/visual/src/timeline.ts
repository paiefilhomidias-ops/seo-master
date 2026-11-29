/**
 * Matemática da linha do tempo, compartilhada pela pré-visualização (navegador)
 * e pela renderização (ffmpeg). Sem dependências de Node.
 */
import type { Easing, Keyframe, TransitionType, VideoScene, VideoTimeline } from "@seo-master/contracts";

export type Pose = { dx: number; dy: number; scale: number; rotation: number; opacity: number };
export const IDENTITY: Pose = { dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1 };
export const POSE_KEYS = ["dx", "dy", "scale", "rotation", "opacity"] as const;
export const FPS = 30;

export function ease(e: Easing, p: number) {
  const x = Math.min(1, Math.max(0, p));
  if (e === "ease-in") return x * x;
  if (e === "ease-out") return x * (2 - x);
  if (e === "ease-in-out") return x * x * (3 - 2 * x);
  return x;
}

export const sortKf = (k: Keyframe[]) => [...k].sort((a, b) => a.t - b.t);

/** Pose da camada no instante `t` (s, relativo ao início da cena). */
export function sample(kfs: Keyframe[] | undefined, t: number): Pose {
  if (!kfs?.length) return IDENTITY;
  const k = sortKf(kfs);
  const pick = (f: Keyframe): Pose => ({ dx: f.dx, dy: f.dy, scale: f.scale, rotation: f.rotation, opacity: f.opacity });
  if (t <= k[0]!.t) return pick(k[0]!);
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[i]!, b = k[i + 1]!;
    if (t <= b.t) {
      const p = b.t === a.t ? 1 : ease(b.easing, (t - a.t) / (b.t - a.t));
      return { dx: a.dx + (b.dx - a.dx) * p, dy: a.dy + (b.dy - a.dy) * p, scale: a.scale + (b.scale - a.scale) * p, rotation: a.rotation + (b.rotation - a.rotation) * p, opacity: a.opacity + (b.opacity - a.opacity) * p };
    }
  }
  return pick(k[k.length - 1]!);
}

/** Transição efetiva de entrada da cena i (a primeira cena não tem transição). */
export function transitionOf(scenes: VideoScene[], i: number): { type: TransitionType; d: number } {
  const s = scenes[i];
  if (!s || i === 0 || s.transition.type === "cut") return { type: "cut", d: 0 };
  const d = Math.min(s.transition.durationSec, s.durationSec - 0.1, scenes[i - 1]!.durationSec - 0.1);
  return d > 0.05 ? { type: s.transition.type, d } : { type: "cut", d: 0 };
}

/** Início de cada cena no vídeo (as transições sobrepõem o fim da anterior). */
export function sceneStarts(scenes: VideoScene[]) {
  const starts: number[] = [];
  let t = 0;
  scenes.forEach((s, i) => {
    t -= transitionOf(scenes, i).d;
    starts.push(t);
    t += s.durationSec;
  });
  return { starts, total: Math.max(0, t) };
}

export const videoDuration = (tl: Pick<VideoTimeline, "scenes">) => sceneStarts(tl.scenes).total;

/** Cenas visíveis no instante `t`, com o progresso da transição de entrada (0–1) quando houver. */
export function activeAt(scenes: VideoScene[], t: number) {
  const { starts } = sceneStarts(scenes);
  const out: { index: number; local: number; enter: number | null }[] = [];
  scenes.forEach((s, i) => {
    const st = starts[i]!;
    const end = st + s.durationSec;
    const last = i === scenes.length - 1;
    if (t >= st && (t < end || (last && t <= end))) {
      const tr = transitionOf(scenes, i);
      out.push({ index: i, local: t - st, enter: tr.d && t < st + tr.d ? (t - st) / tr.d : null });
    }
  });
  return out;
}

/** Fim do áudio mais longo (para ajustar as cenas à narração). */
export const audioEnd = (tl: VideoTimeline, kind?: string) => Math.max(0, ...tl.audio.filter((c) => !kind || c.kind === kind).map((c) => c.start + c.duration));

/** Reescala as durações das cenas para que o vídeo termine em `target` segundos. */
export function fitScenes(scenes: VideoScene[], target: number): VideoScene[] {
  const total = videoDuration({ scenes });
  if (!scenes.length || total <= 0 || target <= 0) return scenes;
  const overlaps = total - scenes.reduce((s, x) => s + x.durationSec, 0); // negativo (transições)
  const sum = scenes.reduce((s, x) => s + x.durationSec, 0);
  const f = (target - overlaps) / sum;
  return scenes.map((s) => ({ ...s, durationSec: Math.min(60, Math.max(0.5, Math.round(s.durationSec * f * 10) / 10)) }));
}

/** Predefinições de animação (geram quadros-chave reais, editáveis). */
export const PRESETS: { id: string; label: string; make: (d: number, w: number) => Keyframe[] }[] = [
  { id: "fade-in", label: "Aparecer", make: () => [kf(0, { opacity: 0 }), kf(0.8, {})] },
  { id: "fade-out", label: "Desaparecer", make: (d) => [kf(Math.max(0, d - 0.8), {}), kf(d, { opacity: 0 })] },
  { id: "enter-left", label: "Entrar pela esquerda", make: (_d, w) => [kf(0, { dx: -w, opacity: 0 }), kf(1, { easing: "ease-out" })] },
  { id: "enter-right", label: "Entrar pela direita", make: (_d, w) => [kf(0, { dx: w, opacity: 0 }), kf(1, { easing: "ease-out" })] },
  { id: "zoom-slow", label: "Zoom lento", make: (d) => [kf(0, {}), kf(d, { scale: 1.15, easing: "linear" })] },
  { id: "pop", label: "Surgir com escala", make: () => [kf(0, { scale: 0.3, opacity: 0 }), kf(0.6, { scale: 1.08, easing: "ease-out" }), kf(0.9, {})] },
  { id: "float", label: "Flutuar", make: (d) => [kf(0, {}), kf(d / 2, { dy: -24 }), kf(d, {})] },
];
function kf(t: number, p: Partial<Keyframe>): Keyframe {
  return { t: Math.round(t * 100) / 100, dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1, easing: "ease-in-out", ...p };
}
export const makeKeyframe = kf;

/** Ajuste da composição ao quadro do vídeo: escala uniforme e centralização (igual no render). */
export function fitFrame(cw: number, ch: number, W: number, H: number) {
  const s = Math.min(W / cw, H / ch);
  return { s, ox: (W - cw * s) / 2, oy: (H - ch * s) / 2 };
}
