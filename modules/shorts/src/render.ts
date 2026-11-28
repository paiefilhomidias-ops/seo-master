import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ShortDoc, TimelineClip } from "@seo-master/contracts";
import { buildAss, clipSeconds, timelineSeconds } from "./captions";
import { run } from "./media";

export type RenderMedia = { path: string; kind: "video" | "audio" | "image"; hasAudio: boolean; duration: number };
export type RenderStep = { label: string; args: string[]; seconds: number };

const FADE = 0.35;

/**
 * Monta os comandos ffmpeg de um Short vertical:
 * 1) cada clipe vira um segmento normalizado (corte, recorte 9:16, fps, áudio, transições);
 * 2) concatenação; 3) mixagem de narração/música e legendas queimadas (libass).
 * Função pura (testável); `executeRender` roda os passos.
 */
export function buildRenderPlan(doc: ShortDoc, media: Map<string, RenderMedia>, dir: string, outFile: string) {
  const [W, H] = doc.export.resolution.split("x").map(Number) as [number, number];
  const F = doc.export.fps;
  const crf = doc.export.quality === "high" ? "18" : "22";
  const enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", crf, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"];
  const steps: RenderStep[] = [];
  const parts: string[] = [];

  doc.timeline.clips.forEach((c: TimelineClip, i) => {
    const m = media.get(c.mediaId)!;
    const dur = clipSeconds(c);
    const fade = c.transition === "fade" ? [`fade=t=in:st=0:d=${FADE}`, `fade=t=out:st=${Math.max(0, dur - FADE).toFixed(3)}:d=${FADE}`] : [];
    const afade = c.transition === "fade" ? [`afade=t=in:st=0:d=${FADE}`, `afade=t=out:st=${Math.max(0, dur - FADE).toFixed(3)}:d=${FADE}`] : [];
    const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase`;
    const crop = `crop=${W}:${H}:(iw-${W})*${c.cropX.toFixed(3)}:(ih-${H})/2`;
    const file = join(dir, `seg-${i}.mp4`);
    parts.push(file);
    const useSourceAudio = c.kind === "video" && m.hasAudio && doc.timeline.sourceAudio.enabled;
    const inputs =
      c.kind === "video"
        ? ["-ss", c.in.toFixed(3), "-t", dur.toFixed(3), "-i", m.path]
        : ["-loop", "1", "-framerate", String(F), "-t", dur.toFixed(3), "-i", m.path];
    const silent = useSourceAudio ? [] : ["-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo"];
    const zoom =
      c.kind === "image" && c.zoom
        ? [`scale=${Math.round(W * 1.2)}:${Math.round(H * 1.2)}:force_original_aspect_ratio=increase`, `crop=${Math.round(W * 1.2)}:${Math.round(H * 1.2)}:(iw-ow)*${c.cropX.toFixed(3)}:(ih-oh)/2`, `zoompan=z='min(zoom+0.0009,1.2)':d=${Math.ceil(dur * F)}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${F}`]
        : [cover, crop];
    const vf = [...zoom, `fps=${F}`, "setsar=1", "format=yuv420p", ...fade].join(",");
    const af = ["aresample=48000", "aformat=channel_layouts=stereo", `volume=${useSourceAudio ? doc.timeline.sourceAudio.volume : 1}`, ...afade].join(",");
    steps.push({
      label: `Clipe ${i + 1} de ${doc.timeline.clips.length}`,
      seconds: dur,
      args: ["-hide_banner", "-y", "-progress", "pipe:2", "-nostats", ...inputs, ...silent, "-filter_complex", `[0:v]${vf}[v];[${useSourceAudio ? 0 : 1}:a]${af}[a]`, "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(3), ...enc, file],
    });
  });

  const total = timelineSeconds(doc.timeline);
  const list = join(dir, "list.txt");
  const joined = join(dir, "joined.mp4");
  steps.push({ label: "Unindo os clipes", seconds: total, args: ["-hide_banner", "-y", "-progress", "pipe:2", "-nostats", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined] });

  // Passo final: narração/música + legendas.
  const tracks = doc.timeline.audio.filter((a) => media.get(a.mediaId));
  const inputs = ["-i", joined, ...tracks.flatMap((a) => ["-i", media.get(a.mediaId)!.path])];
  const filters: string[] = [];
  let aOut = "0:a";
  if (tracks.length) {
    tracks.forEach((a, i) => filters.push(`[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${a.volume},adelay=${Math.round(a.start * 1000)}:all=1[t${i}]`));
    filters.push(`[0:a]${tracks.map((_, i) => `[t${i}]`).join("")}amix=inputs=${tracks.length + 1}:duration=first:normalize=0[aout]`);
    aOut = "[aout]";
  }
  const burn = doc.export.burnCaptions && doc.captions.segments.some((s) => s.text.trim());
  const assFile = join(dir, "captions.ass");
  if (burn) filters.push(`[0:v]ass=${assFile.replace(/([:\\'])/g, "\\$1")}:fontsdir=/usr/share/fonts[vout]`);
  steps.push({
    label: burn ? "Legendas e mixagem final" : "Mixagem final",
    seconds: total,
    args: [
      "-hide_banner",
      "-y",
      "-progress",
      "pipe:2",
      "-nostats",
      ...inputs,
      ...(filters.length ? ["-filter_complex", filters.join(";")] : []),
      "-map",
      burn ? "[vout]" : "0:v",
      "-map",
      aOut,
      ...(burn ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", crf, "-pix_fmt", "yuv420p"] : ["-c:v", "copy"]),
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-t",
      total.toFixed(3),
      "-movflags",
      "+faststart",
      outFile,
    ],
  });
  return {
    steps,
    total,
    width: W,
    height: H,
    files: { list: { path: list, content: parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n") }, ass: burn ? { path: assFile, content: buildAss(doc.captions.segments, doc.captions.style, W, H) } : null },
  };
}

/** Executa o plano com progresso agregado (0–100) e cancelamento. */
export async function executeRender(plan: ReturnType<typeof buildRenderPlan>, opts: { signal?: AbortSignal; onProgress?: (pct: number, step: string) => void }) {
  await writeFile(plan.files.list.path, plan.files.list.content);
  if (plan.files.ass) await writeFile(plan.files.ass.path, plan.files.ass.content);
  const weights = plan.steps.map((s) => Math.max(0.5, s.seconds));
  const sum = weights.reduce((a, b) => a + b, 0);
  let done = 0;
  for (const [i, step] of plan.steps.entries()) {
    opts.onProgress?.(Math.round((done / sum) * 100), step.label);
    await run("ffmpeg", step.args, {
      signal: opts.signal,
      onProgress: (sec) => opts.onProgress?.(Math.min(99, Math.round(((done + Math.min(sec, step.seconds) / Math.max(step.seconds, 0.01) * weights[i]!) / sum) * 100)), step.label),
    });
    done += weights[i]!;
  }
  opts.onProgress?.(100, "Concluído");
}
