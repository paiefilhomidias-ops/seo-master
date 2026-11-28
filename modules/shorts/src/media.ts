import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { MediaProbe } from "@seo-master/contracts";

/*
 * Processamento de mídia real com ffmpeg/ffprobe. Nada aqui é estimado: se o
 * binário não existir ou o arquivo não puder ser lido, a operação falha com
 * uma mensagem clara.
 */

export class MediaToolError extends Error {}

export type RunOptions = { signal?: AbortSignal; onProgress?: (seconds: number) => void; input?: string };

/** Executa um comando e devolve stdout. Com `onProgress`, lê `-progress pipe:2`. */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const abort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString();
      err = (err + s).slice(-8_000);
      if (opts.onProgress) for (const m of s.matchAll(/out_time_ms=(\d+)/g)) opts.onProgress(Number(m[1]) / 1e6);
    });
    child.on("error", (e) => reject(new MediaToolError(`${cmd} indisponível: ${e.message}`)));
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", abort);
      if (opts.signal?.aborted) return reject(new MediaToolError("Cancelado."));
      if (code === 0) resolve(out);
      else reject(new MediaToolError(`${cmd} falhou (código ${code}): ${err.split("\n").filter(Boolean).slice(-3).join(" | ")}`));
    });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

/** Ferramentas disponíveis neste servidor (verificado de verdade, uma vez). */
let toolsCache: Promise<boolean> | null = null;
export function mediaToolsAvailable() {
  toolsCache ??= Promise.all([run("ffmpeg", ["-hide_banner", "-version"]), run("ffprobe", ["-version"])]).then(
    () => true,
    () => false,
  );
  return toolsCache;
}

type FfStream = { codec_type: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] };

export async function probe(path: string): Promise<MediaProbe> {
  const json = JSON.parse(await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path])) as { streams: FfStream[]; format: { duration?: string } };
  const v = json.streams.find((s) => s.codec_type === "video" && s.codec_name !== "mjpeg" && s.codec_name !== "png");
  const img = json.streams.find((s) => s.codec_type === "video");
  const a = json.streams.find((s) => s.codec_type === "audio");
  const fpsRaw = v?.avg_frame_rate?.split("/").map(Number);
  const fps = fpsRaw && fpsRaw[1] ? Math.round((fpsRaw[0]! / fpsRaw[1]) * 100) / 100 : null;
  // Vídeos de celular gravados em pé vêm com rotação: as dimensões exibidas são as giradas.
  const rot = Math.abs(Number(v?.tags?.rotate ?? v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  const w = (v ?? img)?.width ?? null;
  const h = (v ?? img)?.height ?? null;
  return {
    duration: Number(json.format.duration ?? v?.duration ?? 0) || 0,
    width: rot ? h : w,
    height: rot ? w : h,
    fps,
    hasVideo: Boolean(v),
    hasAudio: Boolean(a),
    hasSubtitles: json.streams.some((s) => s.codec_type === "subtitle"),
    videoCodec: (v ?? img)?.codec_name ?? null,
    audioCodec: a?.codec_name ?? null,
  };
}

/* ---------------- Legendas / transcrições ---------------- */

export type Segment = { start: number; end: number; text: string };

const ts = (s: string) => {
  const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, "0")) / 1000;
};

/** Lê SRT ou WebVTT. Linhas sem tempo válido são ignoradas. */
export function parseSubtitles(text: string): Segment[] {
  const out: Segment[] = [];
  const blocks = text.replace(/\r/g, "").replace(/^﻿/, "").split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split("\n").filter((l) => l.trim());
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, z] = lines[i]!.split("-->");
    const start = ts(a!);
    const end = ts(z!.trim().split(/\s+/)[0]!);
    const body = lines
      .slice(i + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\{\\[^}]*\}/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && body) out.push({ start, end, text: body });
  }
  return out.sort((x, y) => x.start - y.start);
}

const srtTime = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
export function toSrt(segments: Segment[]) {
  return segments.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`).join("\n");
}

/** Extrai a primeira faixa de legenda embutida no vídeo (se houver). */
export async function extractEmbeddedSubtitles(path: string) {
  const srt = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:s:0", "-f", "srt", "-"]);
  return parseSubtitles(srt);
}

/** Quadros reais em intervalos regulares (JPEG reduzido) para análise visual. */
export async function extractFrames(path: string, duration: number, count: number, dir: string, signal?: AbortSignal) {
  const frames: { t: number; base64: string }[] = [];
  const n = Math.max(1, Math.min(count, Math.floor(duration / 2) || 1));
  for (let i = 0; i < n; i++) {
    const t = Math.min(duration - 0.1, ((i + 0.5) * duration) / n);
    const file = join(dir, `frame-${i}.jpg`);
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", t.toFixed(2), "-i", path, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", file], { signal });
    frames.push({ t: Math.round(t * 10) / 10, base64: (await readFile(file)).toString("base64") });
  }
  return frames;
}
