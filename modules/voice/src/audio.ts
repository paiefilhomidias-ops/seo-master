import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AudioMetrics } from "@seo-master/contracts";

const run = promisify(execFile);
const FF = { timeout: 600_000, maxBuffer: 50 * 1024 * 1024 };
const n = (v: number) => (Math.round(v * 10000) / 10000).toString();

export async function probeDuration(path: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", path], FF);
  const j = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type?: string }[] };
  const d = Number(j.format?.duration);
  if (!j.streams?.some((s) => s.codec_type === "audio") || !Number.isFinite(d) || d <= 0) throw new Error("Áudio ilegível.");
  return d;
}

/**
 * Medições reais de uma tomada (ffmpeg): duração, volume médio e de pico,
 * silêncio nas pontas, pausas internas e velocidade de fala.
 */
export async function analyzeAudio(path: string, text: string): Promise<AudioMetrics> {
  const duration = await probeDuration(path);
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", path, "-af", "silencedetect=noise=-40dB:d=0.12,volumedetect", "-f", "null", "-"], FF);
  const starts = [...stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])));
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const sil = starts.map((s, i) => ({ start: s, end: ends[i] ?? duration }));
  const lead = sil[0] && sil[0].start <= 0.02 ? sil[0].end : 0;
  const tailS = sil.at(-1);
  const trail = tailS && tailS.end >= duration - 0.05 && tailS.start > lead ? duration - tailS.start : 0;
  const pauses = sil.filter((x) => x.start > lead + 0.01 && x.end < duration - trail - 0.01 && x.end - x.start >= 0.4).map((x) => ({ start: Math.round(x.start * 1000) / 1000, end: Math.round(x.end * 1000) / 1000 }));
  const mean = stderr.match(/mean_volume: (-?[\d.]+) dB/);
  const peak = stderr.match(/max_volume: (-?[\d.]+) dB/);
  const spoken = Math.max(0.1, duration - lead - trail);
  return {
    durationMs: Math.round(duration * 1000),
    meanDb: mean ? Number(mean[1]) : null,
    peakDb: peak ? Number(peak[1]) : null,
    leadingSilenceMs: Math.round(lead * 1000),
    trailingSilenceMs: Math.round(trail * 1000),
    pauses,
    charsPerSec: Math.round((text.replace(/\s+/g, " ").trim().length / spoken) * 100) / 100,
  };
}

export type AssemblyPart = { path: string; durationMs: number; metrics: AudioMetrics | null; pauseAfterMs: number };
const KEEP = 0.04; // margem mantida ao aparar (s)

/**
 * Narração contínua: cada frase (aparada nas pontas, se pedido, com micro-fades
 * contra cliques) seguida da sua pausa, concatenadas sem reamostrar mais de uma
 * vez. Devolve os tempos de cada frase no arquivo final.
 */
export async function assembleNarration(parts: AssemblyPart[], opts: { trimSilence: boolean; format: "mp3" | "wav" | "m4a" }, out: string) {
  const inputs: string[] = [];
  const chains: string[] = [];
  const labels: string[] = [];
  const timings: { start: number; end: number }[] = [];
  let t = 0;
  parts.forEach((p, i) => {
    inputs.push("-i", p.path);
    const dur = p.durationMs / 1000;
    const a = opts.trimSilence && p.metrics ? Math.max(0, p.metrics.leadingSilenceMs / 1000 - KEEP) : 0;
    const b = opts.trimSilence && p.metrics ? Math.min(dur, dur - Math.max(0, p.metrics.trailingSilenceMs / 1000 - KEEP)) : dur;
    const len = Math.max(0.05, b - a);
    chains.push(`[${i}:a]atrim=start=${n(a)}:end=${n(a + len)},asetpts=PTS-STARTPTS,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono,afade=t=in:d=0.005,afade=t=out:st=${n(Math.max(0, len - 0.01))}:d=0.01[s${i}]`);
    labels.push(`[s${i}]`);
    timings.push({ start: Math.round(t * 1000) / 1000, end: Math.round((t + len) * 1000) / 1000 });
    t += len;
    if (i < parts.length - 1 && p.pauseAfterMs > 0) {
      chains.push(`anullsrc=r=44100:cl=mono,atrim=duration=${n(p.pauseAfterMs / 1000)},aformat=sample_fmts=fltp:channel_layouts=mono[p${i}]`);
      labels.push(`[p${i}]`);
      t += p.pauseAfterMs / 1000;
    }
  });
  chains.push(`${labels.join("")}concat=n=${labels.length}:v=0:a=1[out]`);
  const codec = opts.format === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "192k"] : opts.format === "wav" ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"];
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", chains.join(";"), "-map", "[out]", ...codec, out], FF);
  return { timings, durationMs: Math.round(t * 1000) };
}

const srtTime = (s: number) => {
  const ms = Math.round(s * 1000);
  const p = (v: number, l = 2) => String(v).padStart(l, "0");
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
/** Legendas SRT a partir dos tempos reais da montagem (uma legenda por frase). */
export const toSrt = (items: { text: string; start: number; end: number }[]) => items.map((x, i) => `${i + 1}\n${srtTime(x.start)} --> ${srtTime(x.end)}\n${x.text}\n`).join("\n");

/** Palavras com tempos a partir do alinhamento por caractere. */
export function wordsFromAlignment(al: { characters: string[]; starts: number[]; ends: number[] } | null) {
  if (!al) return [];
  const words: { text: string; start: number; end: number }[] = [];
  let cur: { text: string; start: number; end: number } | null = null;
  al.characters.forEach((c, i) => {
    if (/\s/.test(c)) {
      if (cur) words.push(cur);
      cur = null;
    } else if (!cur) cur = { text: c, start: al.starts[i] ?? 0, end: al.ends[i] ?? 0 };
    else {
      cur.text += c;
      cur.end = al.ends[i] ?? cur.end;
    }
  });
  if (cur) words.push(cur);
  return words;
}

/** Texto de documentos enviados: TXT, Markdown, SRT/VTT (sem tempos) e DOCX (XML do Word). */
export async function documentText(path: string, name: string, mime: string) {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "docx" || mime.includes("wordprocessingml")) {
    let xml: string;
    try {
      xml = (await run("unzip", ["-p", path, "word/document.xml"], FF)).stdout;
    } catch {
      throw new Error("Não foi possível ler o DOCX.");
    }
    return xml
      .replace(/<w:tab\/>/g, " ")
      .replace(/<\/w:p>/g, "\n\n")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  const { readFile } = await import("node:fs/promises");
  const txt = (await readFile(path)).toString("utf8");
  if (/�/.test(txt.slice(0, 2000)) || /\u0000/.test(txt.slice(0, 2000))) throw new Error("Formato não suportado. Envie TXT, MD, SRT, VTT ou DOCX.");
  if (ext === "srt" || ext === "vtt") {
    return txt
      .replace(/^WEBVTT.*$/m, "")
      .split(/\n\s*\n/)
      .map((b) => b.split("\n").filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !/-->/.test(l)).join(" "))
      .filter(Boolean)
      .join("\n");
  }
  return txt;
}
