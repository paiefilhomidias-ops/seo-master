import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

/**
 * Voiceover Review (Bloco 15) — medições reais do sinal de áudio.
 *
 * Tudo aqui sai do arquivo: ffprobe (formato), ffmpeg ebur128 (loudness EBU R128 e true peak),
 * ffmpeg astats (clipping, ruído, DC) e o PCM decodificado (16 kHz mono) analisado em quadros:
 * energia, fala × silêncio, pausas, cortes e altura da voz (F0 por autocorrelação).
 * Nenhuma medida é estimada sem o áudio; o que não dá para medir não é reportado.
 */

const run = promisify(execFile);
const FF = { timeout: 900_000, maxBuffer: 64 * 1024 * 1024 };
export const SR = 16_000;
/** Quadro de energia: 20 ms. */
export const FRAME_S = 0.02;
const FRAME = SR * FRAME_S;
export const REVIEW_MAX_SECONDS = 30 * 60;

export type ProbeInfo = { durationSec: number; codec: string; format: string; sampleRate: number; channels: number; bitRate: number | null };

export async function probeAudio(path: string): Promise<ProbeInfo> {
  let stdout: string;
  try {
    ({ stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration,format_name,bit_rate:stream=codec_type,codec_name,sample_rate,channels,bit_rate", "-of", "json", path], FF));
  } catch {
    throw new Error("O arquivo não pôde ser lido como áudio.");
  }
  const j = JSON.parse(stdout) as { format?: { duration?: string; format_name?: string; bit_rate?: string }; streams?: { codec_type?: string; codec_name?: string; sample_rate?: string; channels?: number; bit_rate?: string }[] };
  const a = j.streams?.find((s) => s.codec_type === "audio");
  const d = Number(j.format?.duration);
  if (!a || !Number.isFinite(d) || d <= 0) throw new Error("O arquivo não contém uma faixa de áudio legível.");
  const br = Number(a.bit_rate ?? j.format?.bit_rate);
  return { durationSec: d, codec: a.codec_name ?? "?", format: j.format?.format_name ?? "?", sampleRate: Number(a.sample_rate) || 0, channels: a.channels ?? 0, bitRate: Number.isFinite(br) && br > 0 ? Math.round(br) : null };
}

/** Cópia para o reprodutor (MP3 192 kbps), sem alterar o arquivo original. */
export async function toPlayableMp3(path: string, out: string) {
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path, "-vn", "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k", out], FF);
}

/** PCM mono 16 kHz (float) do arquivo inteiro. */
export function decodePcm(path: string): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (c: Buffer) => chunks.push(c));
    p.stderr.on("data", (c: Buffer) => (err += c.toString()));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`Falha ao decodificar o áudio: ${err.slice(0, 200)}`));
      const buf = Buffer.concat(chunks);
      const out = new Float32Array(Math.floor(buf.length / 4));
      for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4);
      resolve(out);
    });
  });
}

export type Loudness = { integratedLufs: number | null; lraLu: number | null; truePeakDbtp: number | null };
/** Loudness integrado (EBU R128 / ITU-R BS.1770), faixa de loudness e true peak. */
export async function measureLoudness(path: string): Promise<Loudness> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", path, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], FF);
  const sum = stderr.slice(stderr.lastIndexOf("Summary:"));
  const num = (re: RegExp) => {
    const m = sum.match(re);
    return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null;
  };
  return { integratedLufs: num(/I:\s+(-?[\d.]+) LUFS/), lraLu: num(/LRA:\s+(-?[\d.]+) LU/), truePeakDbtp: num(/Peak:\s+(-?[\d.]+) dBFS/) };
}

export type Stats = { peakDb: number | null; peakCount: number | null; flatFactor: number | null; dcOffset: number | null; samples: number | null };
/** Estatísticas no arquivo original (antes de reamostrar): pico, amostras no pico (clipping), DC. */
export async function measureStats(path: string): Promise<Stats> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", path, "-vn", "-af", "astats=measure_perchannel=none", "-f", "null", "-"], FF);
  const o = stderr.slice(stderr.lastIndexOf("Overall"));
  const num = (k: string) => {
    const m = o.match(new RegExp(`${k}:\\s+(-?[\\d.]+|-?inf)`));
    if (!m) return null;
    const v = Number(m[1]);
    return Number.isFinite(v) ? v : null;
  };
  return { peakDb: num("Peak level dB"), peakCount: num("Peak count"), flatFactor: num("Flat factor"), dcOffset: num("DC offset"), samples: num("Number of samples") };
}

const db = (rms: number) => (rms > 1e-9 ? 20 * Math.log10(rms) : -120);
const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.floor((p / 100) * (v.length - 1))))]!;
};
export const median = (xs: number[]) => pct(xs, 50);

export type Region = { start: number; end: number };
export type Signal = {
  durationSec: number;
  /** dBFS de cada quadro de 20 ms. */
  frameDb: Float32Array;
  /** Limiar fala/silêncio usado (dBFS) e ruído de fundo estimado. */
  speechThresholdDb: number;
  noiseFloorDb: number | null;
  speechLevelDb: number | null;
  speech: Region[];
  silences: Region[];
  /** F0 (Hz) por quadro de 20 ms; 0 = sem voz detectada. */
  f0: Float32Array;
  /** Silêncio digital (≈ zero) — usado para detectar cortes e falhas. */
  digitalSilence: Region[];
  /** Envelope para a interface (~1 ponto a cada 100 ms, 0–1). */
  envelope: number[];
};

/** Altura da voz por autocorrelação normalizada (70–400 Hz) num quadro de 40 ms. */
function pitchAt(x: Float32Array, center: number): number {
  const N = 640; // 40 ms
  const s = Math.max(0, center - N / 2);
  if (s + N + 230 > x.length) return 0;
  const minLag = Math.floor(SR / 400), maxLag = Math.ceil(SR / 70);
  let e0 = 0;
  for (let i = 0; i < N; i++) e0 += x[s + i]! * x[s + i]!;
  if (e0 < 1e-6) return 0;
  let best = 0, bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0, e1 = 0;
    for (let i = 0; i < N; i++) {
      const b = x[s + i + lag]!;
      c += x[s + i]! * b;
      e1 += b * b;
    }
    const r = c / Math.sqrt(e0 * e1 + 1e-12);
    if (r > best) {
      best = r;
      bestLag = lag;
    }
  }
  if (best < 0.55 || !bestLag) return 0;
  // Evita erros de oitava: prefere o menor período com correlação quase tão alta.
  const half = Math.round(bestLag / 2);
  if (half >= minLag) {
    let c = 0, e1 = 0;
    for (let i = 0; i < N; i++) {
      const b = x[s + i + half]!;
      c += x[s + i]! * b;
      e1 += b * b;
    }
    if (c / Math.sqrt(e0 * e1 + 1e-12) > best * 0.9) return SR / half;
  }
  return SR / bestLag;
}

/** Análise em quadros: energia, fala/silêncio, pausas, silêncio digital, F0 e envelope. */
export function analyzeSignal(x: Float32Array): Signal {
  const n = Math.floor(x.length / FRAME);
  const durationSec = x.length / SR;
  const frameDb = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) s += x[i]! * x[i]!;
    frameDb[f] = db(Math.sqrt(s / FRAME));
  }
  const all = Array.from(frameDb).filter((v) => v > -110);
  const floorGuess = pct(all, 10) ?? -90;
  const loud = pct(all, 90) ?? -20;
  // Limiar adaptativo: entre o ruído e a fala, nunca acima de -45 dBFS se a fala for baixa.
  const thr = Math.max(-60, Math.min(loud - 18, floorGuess + Math.max(10, (loud - floorGuess) * 0.35)));
  const isSpeech = (f: number) => frameDb[f]! > thr;
  const regions = (pred: (f: number) => boolean, minFrames: number) => {
    const out: Region[] = [];
    let st = -1;
    for (let f = 0; f <= n; f++) {
      const on = f < n && pred(f);
      if (on && st < 0) st = f;
      if (!on && st >= 0) {
        if (f - st >= minFrames) out.push({ start: +(st * FRAME_S).toFixed(3), end: +(f * FRAME_S).toFixed(3) });
        st = -1;
      }
    }
    return out;
  };
  // Silêncios ≥ 120 ms; fala = o restante (une falas separadas por menos que isso).
  const silences = regions((f) => !isSpeech(f), 6);
  const speech: Region[] = [];
  let cur = 0;
  for (const s of silences) {
    if (s.start > cur + 0.001) speech.push({ start: +cur.toFixed(3), end: s.start });
    cur = s.end;
  }
  if (durationSec - cur > 0.04 && n && isSpeech(n - 1)) speech.push({ start: +cur.toFixed(3), end: +durationSec.toFixed(3) });
  const speechDb = speech.flatMap((r) => Array.from(frameDb.slice(Math.floor(r.start / FRAME_S), Math.floor(r.end / FRAME_S))));
  const silDb = silences.flatMap((r) => Array.from(frameDb.slice(Math.floor(r.start / FRAME_S), Math.floor(r.end / FRAME_S)))).filter((v) => v > -110);
  const digitalSilence = regions((f) => frameDb[f]! < -85, 1);
  const f0 = new Float32Array(n);
  for (let f = 0; f < n; f++) if (isSpeech(f) && frameDb[f]! > thr + 3) f0[f] = pitchAt(x, f * FRAME + FRAME / 2);
  const step = Math.max(1, Math.round(0.1 / FRAME_S));
  const envelope: number[] = [];
  for (let f = 0; f < n; f += step) {
    let m = -120;
    for (let k = f; k < Math.min(n, f + step); k++) m = Math.max(m, frameDb[k]!);
    envelope.push(Math.round(Math.max(0, Math.min(1, (m + 60) / 60)) * 1000) / 1000);
  }
  return {
    durationSec, frameDb, speechThresholdDb: Math.round(thr * 10) / 10,
    noiseFloorDb: silDb.length >= 10 ? Math.round(median(silDb)! * 10) / 10 : null,
    speechLevelDb: speechDb.length ? Math.round(median(speechDb)! * 10) / 10 : null,
    speech, silences, f0, digitalSilence, envelope,
  };
}

const semis = (hz: number, ref: number) => 12 * Math.log2(hz / ref);

/** Medidas de um intervalo: nível, fala efetiva, altura (mediana) e variação de altura em semitons. */
export function rangeStats(sig: Signal, start: number, end: number) {
  const a = Math.max(0, Math.floor(start / FRAME_S)), b = Math.min(sig.frameDb.length, Math.ceil(end / FRAME_S));
  const lv: number[] = [];
  const hz: number[] = [];
  for (let f = a; f < b; f++) {
    if (sig.frameDb[f]! > sig.speechThresholdDb) lv.push(sig.frameDb[f]!);
    if (sig.f0[f]! > 0) hz.push(sig.f0[f]!);
  }
  const med = median(hz);
  const st = med ? hz.map((h) => semis(h, med)) : [];
  const spread = st.length >= 15 ? (pct(st, 90)! - pct(st, 10)!) : null;
  // Final da frase (últimos 0,5 s com voz) × mediana: sobe ou desce?
  let finalSemis: number | null = null;
  if (med) {
    const tail: number[] = [];
    for (let f = b - 1; f >= a && tail.length < 25; f--) if (sig.f0[f]! > 0) tail.push(sig.f0[f]!);
    if (tail.length >= 6) finalSemis = Math.round(semis(median(tail.slice(0, Math.ceil(tail.length / 2)))!, med) * 10) / 10;
  }
  return {
    levelDb: lv.length ? Math.round(median(lv)! * 10) / 10 : null,
    voicedFrames: hz.length,
    f0Hz: med ? Math.round(med) : null,
    pitchSpreadSemis: spread === null ? null : Math.round(spread * 10) / 10,
    finalPitchSemis: finalSemis,
  };
}

/* ---------------- Transcrição × roteiro ---------------- */

export type Word = { text: string; start: number; end: number };
export const normToken = (w: string) => w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
const tokens = (t: string) => t.split(/\s+/).map(normToken).filter(Boolean);

/** Frases de um texto (pontuação final ou quebra de linha). */
export function sentencesOf(text: string) {
  return text
    .replace(/\r/g, "")
    .split(/\n+/)
    .flatMap((p) => p.match(/[^.!?…]+[.!?…]+["'”»)]*|[^.!?…]+$/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => tokens(s).length > 0);
}

export type AlignedSentence = {
  index: number; text: string; start: number | null; end: number | null;
  heard: string; missing: string[]; extra: string[]; substituted: { expected: string; heard: string }[];
  words: number; wer: number;
};

/**
 * Alinha o roteiro com a transcrição (distância de edição entre palavras, com recuperação do caminho):
 * cada frase do roteiro recebe o intervalo de tempo das palavras ouvidas correspondentes e as diferenças.
 */
export function alignScript(script: string[], words: Word[]): { sentences: AlignedSentence[]; extraRuns: { start: number; end: number; text: string }[] } {
  const exp: { tok: string; raw: string; s: number }[] = [];
  script.forEach((s, i) => s.split(/\s+/).forEach((raw) => { const tok = normToken(raw); if (tok) exp.push({ tok, raw: raw.replace(/[^\p{L}\p{N}'-]+/gu, ""), s: i }); }));
  const hrd = words.map((w) => ({ ...w, tok: normToken(w.text) })).filter((w) => w.tok);
  const n = exp.length, m = hrd.length;
  // DP O(n·m) com faixa: roteiros longos são limitados pelo serviço (≤ 6.000 palavras).
  const W = m + 1;
  const dp = new Uint32Array((n + 1) * W);
  for (let i = 0; i <= n; i++) dp[i * W] = i;
  for (let j = 0; j <= m; j++) dp[j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = dp[(i - 1) * W + j - 1]! + (exp[i - 1]!.tok === hrd[j - 1]!.tok ? 0 : 1);
      dp[i * W + j] = Math.min(sub, dp[(i - 1) * W + j]! + 1, dp[i * W + j - 1]! + 1);
    }
  }
  type Op = { k: "eq" | "sub" | "del" | "ins"; e?: number; h?: number };
  const ops: Op[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && dp[i * W + j] === dp[(i - 1) * W + j - 1]! + (exp[i - 1]!.tok === hrd[j - 1]!.tok ? 0 : 1)) {
      ops.push({ k: exp[i - 1]!.tok === hrd[j - 1]!.tok ? "eq" : "sub", e: i - 1, h: j - 1 });
      i--; j--;
    } else if (i > 0 && dp[i * W + j] === dp[(i - 1) * W + j]! + 1) {
      ops.push({ k: "del", e: i - 1 });
      i--;
    } else {
      ops.push({ k: "ins", h: j - 1 });
      j--;
    }
  }
  ops.reverse();
  const out: AlignedSentence[] = script.map((text, index) => ({ index, text, start: null, end: null, heard: "", missing: [], extra: [], substituted: [], words: tokens(text).length, wer: 0 }));
  const heardBy: string[][] = script.map(() => []);
  const errs = script.map(() => 0);
  const extraRuns: { start: number; end: number; text: string }[] = [];
  let last = 0;
  for (const op of ops) {
    if (op.e !== undefined) last = exp[op.e]!.s;
    const sIdx = op.e !== undefined ? exp[op.e]!.s : last;
    const o = out[sIdx];
    if (!o) {
      if (op.h !== undefined) extraRuns.push({ start: hrd[op.h]!.start, end: hrd[op.h]!.end, text: hrd[op.h]!.text });
      continue;
    }
    if (op.h !== undefined) {
      const w = hrd[op.h]!;
      if (op.k !== "ins" || o.start !== null) {
        o.start = o.start === null ? w.start : Math.min(o.start, w.start);
        o.end = o.end === null ? w.end : Math.max(o.end, w.end);
      }
      heardBy[sIdx]!.push(w.text);
    }
    if (op.k === "del") { o.missing.push(exp[op.e!]!.raw); errs[sIdx]!++; }
    if (op.k === "ins") { o.extra.push(hrd[op.h!]!.text); errs[sIdx]!++; }
    if (op.k === "sub") { o.substituted.push({ expected: exp[op.e!]!.raw, heard: hrd[op.h!]!.text }); errs[sIdx]!++; }
  }
  out.forEach((o, k) => {
    o.heard = heardBy[k]!.join(" ");
    o.wer = o.words ? Math.round((errs[k]! / o.words) * 1000) / 1000 : 0;
    if (o.start !== null) o.start = Math.round(o.start * 1000) / 1000;
    if (o.end !== null) o.end = Math.round(o.end * 1000) / 1000;
  });
  return { sentences: out, extraRuns };
}

/** Sem roteiro: frases a partir da própria transcrição (pontuação devolvida pelo STT). */
export function sentencesFromWords(words: Word[]): AlignedSentence[] {
  const out: AlignedSentence[] = [];
  let buf: Word[] = [];
  const flush = () => {
    if (!buf.length) return;
    const text = buf.map((w) => w.text).join(" ");
    out.push({ index: out.length, text, start: buf[0]!.start, end: buf.at(-1)!.end, heard: text, missing: [], extra: [], substituted: [], words: buf.length, wer: 0 });
    buf = [];
  };
  words.forEach((w, k) => {
    buf.push(w);
    const gap = (words[k + 1]?.start ?? Infinity) - w.end;
    if (/[.!?…]["'”»)]*$/.test(w.text) || gap > 1.0) flush();
  });
  flush();
  return out;
}

/** Repetições ouvidas (mesma palavra em sequência) que não estão no roteiro. */
export function repeatedWords(words: Word[], script: string | null) {
  const scriptPairs = new Set<string>();
  if (script) {
    const t = tokens(script);
    for (let k = 1; k < t.length; k++) if (t[k] === t[k - 1]) scriptPairs.add(t[k]!);
  }
  const out: { start: number; end: number; word: string }[] = [];
  for (let k = 1; k < words.length; k++) {
    const a = normToken(words[k - 1]!.text), b = normToken(words[k]!.text);
    if (a && a === b && !scriptPairs.has(a) && a.length > 1) out.push({ start: words[k - 1]!.start, end: words[k]!.end, word: words[k]!.text });
  }
  return out;
}
