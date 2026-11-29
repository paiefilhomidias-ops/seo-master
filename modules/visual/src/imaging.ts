import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Camera, Layer } from "@seo-master/contracts";

const run = promisify(execFile);
const FF = { timeout: 300_000, maxBuffer: 20 * 1024 * 1024 };

/** Dimensões e canal alfa reais do arquivo (ffprobe). */
export async function probeImage(path: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,pix_fmt,codec_name", "-of", "json", path], FF);
  const s = (JSON.parse(stdout) as { streams?: { width?: number; height?: number; pix_fmt?: string; codec_name?: string }[] }).streams?.[0];
  if (!s?.width || !s.height) throw new Error("Imagem ilegível.");
  return { width: s.width, height: s.height, hasAlpha: /a|ya8|pal8/.test(s.pix_fmt ?? "") && /rgba|bgra|argb|abgr|ya|yuva|gbrap|pal8/.test(s.pix_fmt ?? ""), codec: s.codec_name ?? "" };
}

async function ff(args: string[]) {
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], FF);
}

/** SVG → PNG transparente (librsvg) nas dimensões pedidas. */
export const svgToPng = (svg: string, out: string, w: number, h: number) => ff(["-width", String(w), "-height", String(h), "-i", svg, "-frames:v", "1", "-pix_fmt", "rgba", out]);
/** Remoção de fundo por cor (chroma key em RGB) → PNG com alfa. */
export const keyColor = (src: string, out: string, hex: string, similarity: number, blend: number) =>
  ff(["-i", src, "-vf", `format=rgba,colorkey=0x${hex.replace("#", "")}:${similarity}:${blend}`, "-frames:v", "1", "-pix_fmt", "rgba", out]);
export const cropImage = (src: string, out: string, c: { x: number; y: number; width: number; height: number }) => ff(["-i", src, "-vf", `format=rgba,crop=${c.width}:${c.height}:${c.x}:${c.y}`, "-frames:v", "1", out]);
export const scaleImage = (src: string, out: string, w: number, h: number) => ff(["-i", src, "-vf", `format=rgba,scale=${w}:${h}:flags=lanczos`, "-frames:v", "1", out]);
export const flipImage = (src: string, out: string, axis: "horizontal" | "vertical") => ff(["-i", src, "-vf", `format=rgba,${axis === "horizontal" ? "hflip" : "vflip"}`, "-frames:v", "1", out]);
/** Conversão de formato (JPEG perde transparência: compõe sobre branco). */
export async function convertImage(src: string, out: string, format: "png" | "jpeg" | "webp") {
  if (format === "png") return ff(["-i", src, "-frames:v", "1", "-pix_fmt", "rgba", out]);
  if (format === "webp") return ff(["-i", src, "-frames:v", "1", "-c:v", "libwebp", "-quality", "90", out]);
  return ff(["-f", "lavfi", "-i", "color=c=white:s=16x16", "-i", src, "-filter_complex", "[0:v][1:v]scale2ref[bg][fg];[bg][fg]overlay=format=auto,format=yuvj420p", "-frames:v", "1", "-q:v", "2", out]);
}
/** Miniatura para análise (Visual Director): PNG de até 1024 px. */
export const thumbnail = (src: string, out: string) => ff(["-i", src, "-vf", "scale='min(1024,iw)':-2:flags=lanczos", "-frames:v", "1", out]);

/* ---------------- Composição ---------------- */

export type LayerSource = { path: string; width: number; height: number };
const hex = (c: string) => `0x${c.replace("#", "")}`;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Grafo de filtros da composição. A matemática é a mesma da pré-visualização
 * do editor: recorte em frações, escala para a caixa, espelho, rotação em torno
 * do centro (sentido horário), opacidade e posição pelo centro. No parallax, cada
 * camada desloca `pan * profundidade * progresso`.
 */
export function compositionGraph(c: { width: number; height: number; background: string; layers: Layer[]; camera?: Camera }, sources: Record<string, LayerSource>, motion: boolean) {
  const W = motion ? even(c.width) : c.width;
  const H = motion ? even(c.height) : c.height;
  const D = c.camera?.durationSec ?? 6;
  const inputs: string[] = [];
  const chains: string[] = [];
  let last = "base";
  const visible = c.layers.filter((l) => l.visible && sources[l.id]);
  visible.forEach((l, i) => {
    inputs.push(...(motion ? ["-loop", "1", "-t", String(D)] : []), "-i", sources[l.id]!.path);
    const k = l.crop;
    const steps = [
      "format=rgba",
      k.top || k.right || k.bottom || k.left ? `crop=iw*${(1 - k.left - k.right).toFixed(4)}:ih*${(1 - k.top - k.bottom).toFixed(4)}:iw*${k.left.toFixed(4)}:ih*${k.top.toFixed(4)}` : null,
      `scale=${Math.max(1, Math.round(l.width))}:${Math.max(1, Math.round(l.height))}`,
      l.flipX ? "hflip" : null,
      l.rotation ? `rotate=${((l.rotation * Math.PI) / 180).toFixed(6)}:c=none:ow=rotw(${((l.rotation * Math.PI) / 180).toFixed(6)}):oh=roth(${((l.rotation * Math.PI) / 180).toFixed(6)})` : null,
      l.opacity < 1 ? `colorchannelmixer=aa=${l.opacity.toFixed(3)}` : null,
    ].filter(Boolean);
    chains.push(`[${i}:v]${steps.join(",")}[l${i}]`);
    const cx = l.x + l.width / 2;
    const cy = l.y + l.height / 2;
    const dx = motion ? `+${(c.camera!.panX * l.depth).toFixed(3)}*t/${D}` : "";
    const dy = motion ? `+${(c.camera!.panY * l.depth).toFixed(3)}*t/${D}` : "";
    chains.push(`[${last}][l${i}]overlay=x='${cx.toFixed(2)}-w/2${dx}':y='${cy.toFixed(2)}-h/2${dy}':format=auto${motion ? ":eval=frame" : ""}[o${i}]`);
    last = `o${i}`;
  });
  const base = `color=c=${hex(c.background)}:s=${W}x${H}${motion ? `:d=${D}:r=30` : ""}`;
  const graph = [`${base}[base]`, ...chains, `[${last}]${motion ? "format=yuv420p" : "format=rgba"}[out]`].join(";");
  return { inputs, graph, W, H, D };
}

export async function renderStill(c: Parameters<typeof compositionGraph>[0], sources: Record<string, LayerSource>, out: string) {
  const g = compositionGraph(c, sources, false);
  await ff([...g.inputs, "-filter_complex", g.graph, "-map", "[out]", "-frames:v", "1", out]);
}

/** Clipe de profundidade: movimento de câmera com parallax por camada (MP4 H.264, 30 fps). */
export async function renderParallax(c: Parameters<typeof compositionGraph>[0], sources: Record<string, LayerSource>, out: string) {
  const g = compositionGraph(c, sources, true);
  await ff([...g.inputs, "-filter_complex", g.graph, "-map", "[out]", "-t", String(g.D), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", out]);
}
