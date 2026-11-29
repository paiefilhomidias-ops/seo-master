import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AudioClip, Keyframe, VideoCompositionDTO, VideoScene } from "@seo-master/contracts";
import type { LayerSource } from "./imaging";
import { FPS, fitFrame, sample, sortKf, transitionOf, type Pose } from "./timeline";

const run = promisify(execFile);
const FF = { timeout: 1_800_000, maxBuffer: 20 * 1024 * 1024 };
const ff = (args: string[]) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], FF);
const n = (v: number) => (Math.round(v * 10000) / 10000).toString();
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** Duração real de um arquivo de áudio (ffprobe) e se ele tem faixa de áudio. */
export async function probeAudio(path: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", path], FF);
  const j = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type?: string }[] };
  const duration = Number(j.format?.duration);
  if (!j.streams?.some((s) => s.codec_type === "audio") || !Number.isFinite(duration) || duration <= 0) throw new Error("O arquivo não contém áudio legível.");
  return { duration };
}

/** Expressão ffmpeg (variável t) que interpola uma propriedade dos quadros-chave — mesma curva de `sample`. */
export function kfExpr(kfs: Keyframe[], key: keyof Pose, map: (v: number) => number = (v) => v): string {
  const k = sortKf(kfs);
  let e = n(map(k[k.length - 1]![key]));
  for (let i = k.length - 2; i >= 0; i--) {
    const a = k[i]!, b = k[i + 1]!;
    const va = map(a[key]), vb = map(b[key]);
    const span = Math.max(1e-4, b.t - a.t);
    const p = `clip((t-${n(a.t)})/${n(span)},0,1)`;
    const eased = b.easing === "ease-in" ? `(${p}*${p})` : b.easing === "ease-out" ? `(${p}*(2-${p}))` : b.easing === "ease-in-out" ? `(${p}*${p}*(3-2*${p}))` : p;
    const seg = va === vb ? n(va) : `(${n(va)}+${n(vb - va)}*${eased})`;
    e = `if(lt(t,${n(b.t)}),${seg},${e})`;
  }
  return e;
}

/**
 * Renderiza uma cena: a composição no tamanho do vídeo, com os quadros-chave de
 * cada camada (posição, escala, rotação, opacidade) e, opcionalmente, o movimento
 * de câmera com parallax pela profundidade. A pré-visualização usa as mesmas fórmulas.
 */
export async function renderScene(comp: VideoCompositionDTO, sources: Record<string, LayerSource>, scene: VideoScene, size: { W: number; H: number }, out: string, dir: string) {
  const W = even(size.W), H = even(size.H);
  const D = scene.durationSec;
  const { s, ox, oy } = fitFrame(comp.width, comp.height, W, H);
  const inputs: string[] = [];
  const chains: string[] = [];
  let last = "base";
  const visible = comp.layers.filter((l) => l.visible && sources[l.id]);
  for (const [i, l] of visible.entries()) {
    inputs.push("-loop", "1", "-t", n(D), "-i", sources[l.id]!.path);
    const kfs = scene.animations[l.id] ?? [];
    const has = (key: keyof Pose, id: number) => kfs.some((k) => k[key] !== id);
    const bw = Math.max(1, Math.round(l.width * s)), bh = Math.max(1, Math.round(l.height * s));
    const c = l.crop;
    const steps: string[] = ["format=rgba"];
    if (c.top || c.right || c.bottom || c.left) steps.push(`crop=iw*${n(1 - c.left - c.right)}:ih*${n(1 - c.top - c.bottom)}:iw*${n(c.left)}:ih*${n(c.top)}`);
    steps.push(`scale=${bw}:${bh}`);
    if (l.flipX) steps.push("hflip");
    let BW = bw, BH = bh;
    const rotAnim = has("rotation", 0);
    if (l.rotation || rotAnim) {
      const side = even(Math.ceil(Math.hypot(bw, bh)) + 2);
      const R = rotAnim ? `(${n(l.rotation)}+${kfExpr(kfs, "rotation")})` : n(l.rotation);
      steps.push(`rotate=a='${R}*PI/180':c=black@0:ow=${side}:oh=${side}`);
      BW = BH = side;
    }
    if (has("scale", 1)) {
      const S = kfExpr(kfs, "scale");
      steps.push(`scale=w='max(2,trunc(${BW}*${S}/2)*2)':h='max(2,trunc(${BH}*${S}/2)*2)':eval=frame`);
    }
    if (has("opacity", 1)) {
      // Opacidade animada: valores por quadro enviados ao filtro (sendcmd), calculados pela mesma função da prévia.
      const lines: string[] = [];
      let prev = -1;
      for (let f = 0; f <= Math.ceil(D * FPS); f++) {
        const v = Math.round(l.opacity * sample(kfs, f / FPS).opacity * 1000) / 1000;
        if (v !== prev) lines.push(`${n(f / FPS)} [enter] colorchannelmixer@op${i} aa ${v};`);
        prev = v;
      }
      const file = join(dir, `op${i}.cmd`);
      await writeFile(file, lines.join("\n"));
      steps.push(`sendcmd=f=${file}`, `colorchannelmixer@op${i}=aa=${n(l.opacity * sample(kfs, 0).opacity)}`);
    } else if (l.opacity < 1) steps.push(`colorchannelmixer=aa=${n(l.opacity)}`);
    chains.push(`[${i}:v]${steps.join(",")}[l${i}]`);
    const cx = ox + (l.x + l.width / 2) * s;
    const cy = oy + (l.y + l.height / 2) * s;
    const dx = has("dx", 0) ? `+${kfExpr(kfs, "dx", (v) => v * s)}` : "";
    const dy = has("dy", 0) ? `+${kfExpr(kfs, "dy", (v) => v * s)}` : "";
    const camX = scene.useCamera && comp.camera.panX ? `+${n(comp.camera.panX * l.depth * s)}*t/${n(D)}` : "";
    const camY = scene.useCamera && comp.camera.panY ? `+${n(comp.camera.panY * l.depth * s)}*t/${n(D)}` : "";
    chains.push(`[${last}][l${i}]overlay=x='${n(cx)}${dx}${camX}-w/2':y='${n(cy)}${dy}${camY}-h/2':format=auto:eval=frame[o${i}]`);
    last = `o${i}`;
  }
  const graph = [`color=c=0x${comp.background.replace("#", "")}:s=${W}x${H}:d=${n(D)}:r=${FPS}[base]`, ...chains, `[${last}]format=yuv420p[out]`].join(";");
  await ff([...inputs, "-filter_complex", graph, "-map", "[out]", "-t", n(D), "-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", out]);
}

/**
 * Monta o vídeo final: cenas em sequência com transições (xfade) ou corte seco,
 * e a mixagem das faixas de áudio (corte, volume, fade, posição na linha do tempo).
 */
export async function assembleVideo(sceneFiles: string[], scenes: VideoScene[], audio: { path: string; clip: AudioClip }[], total: number, out: string) {
  const inputs: string[] = [];
  const chains: string[] = [];
  sceneFiles.forEach((f, i) => {
    inputs.push("-i", f);
    chains.push(`[${i}:v]fps=${FPS},settb=AVTB,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
  });
  let acc = "v0";
  let L = scenes[0]!.durationSec;
  for (let i = 1; i < scenes.length; i++) {
    const tr = transitionOf(scenes, i);
    const nx = `x${i}`;
    if (tr.type === "cut") chains.push(`[${acc}][v${i}]concat=n=2:v=1:a=0[${nx}]`);
    else chains.push(`[${acc}][v${i}]xfade=transition=${tr.type}:duration=${n(tr.d)}:offset=${n(L - tr.d)}[${nx}]`);
    L = L - tr.d + scenes[i]!.durationSec;
    acc = nx;
  }
  const maps = ["-map", `[${acc}]`];
  if (audio.length) {
    const base = sceneFiles.length;
    audio.forEach(({ path, clip: c }, k) => {
      inputs.push("-i", path);
      const fx = [`atrim=start=${n(c.trimStart)}:duration=${n(c.duration)}`, "asetpts=PTS-STARTPTS", "aresample=48000", "aformat=channel_layouts=stereo", `volume=${n(c.volume)}`];
      if (c.fadeIn > 0) fx.push(`afade=t=in:st=0:d=${n(Math.min(c.fadeIn, c.duration))}`);
      if (c.fadeOut > 0) fx.push(`afade=t=out:st=${n(Math.max(0, c.duration - c.fadeOut))}:d=${n(Math.min(c.fadeOut, c.duration))}`);
      if (c.start > 0) fx.push(`adelay=${Math.round(c.start * 1000)}:all=1`);
      chains.push(`[${base + k}:a]${fx.join(",")}[a${k}]`);
    });
    chains.push(`${audio.map((_, k) => `[a${k}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest,apad=whole_dur=${n(total)},atrim=end=${n(total)}[aout]`);
    maps.push("-map", "[aout]", "-c:a", "aac", "-b:a", "192k");
  }
  await ff([...inputs, "-filter_complex", chains.join(";"), ...maps, "-t", n(total), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
}
