import { createHash } from "node:crypto";
import type { CaptionSegment, CaptionStyle, ShortDoc, ShortScript, Timeline, TimelineClip } from "@seo-master/contracts";
import type { Segment } from "./media";

/* ---------------- Linha do tempo ---------------- */

export const clipSeconds = (c: TimelineClip) => (c.kind === "video" ? Math.max(0, c.out - c.in) : c.duration);
export const timelineSeconds = (t: Timeline) => Math.round(t.clips.reduce((n, c) => n + clipSeconds(c), 0) * 1000) / 1000;

/** Posição de cada clipe no Short. */
export function clipStarts(t: Timeline) {
  let at = 0;
  return t.clips.map((c) => {
    const start = at;
    at += clipSeconds(c);
    return { clip: c, start, end: at };
  });
}

/** Impressão digital do que afeta o vídeo renderizado (SEO não altera o vídeo). */
export function renderHash(doc: ShortDoc) {
  return createHash("sha256").update(JSON.stringify({ t: doc.timeline, c: doc.captions.segments, s: doc.captions.style, e: doc.export })).digest("hex").slice(0, 16);
}

let n = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

/* ---------------- Legendas ---------------- */

/** Quebra um texto em blocos de até `max` palavras (legendas curtas, estilo Shorts). */
function chunks(text: string, max: number) {
  const words = text.replace(/\[pausa\]/gi, "").replace(/\*/g, "").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += max) out.push(words.slice(i, i + max).join(" "));
  return out;
}

/**
 * Legendas a partir do roteiro: tempos ESTIMADOS pela duração de cada bloco
 * (proporcional ao número de palavras). Sincronia exata requer o áudio real.
 */
export function captionsFromScript(script: ShortScript, maxWords = 5): CaptionSegment[] {
  const out: CaptionSegment[] = [];
  let at = 0;
  script.beats.forEach((b, bi) => {
    const parts = chunks(bi === 0 && script.hooks[script.selectedHook] && !b.narration.trim() ? script.hooks[script.selectedHook]! : b.narration, maxWords);
    const total = parts.reduce((s, p) => s + p.split(" ").length, 0) || 1;
    let t = at;
    for (const p of parts) {
      const d = (b.seconds * p.split(" ").length) / total;
      out.push({ id: newId("c"), start: round(t), end: round(t + d), text: p });
      t += d;
    }
    at += b.seconds;
  });
  return out;
}

/**
 * Legendas a partir da transcrição do vídeo original, remapeadas pelos cortes
 * da linha do tempo — sincronia real com a fala do trecho usado.
 */
export function captionsFromTranscript(timeline: Timeline, transcripts: Map<string, Segment[]>, maxWords = 6): CaptionSegment[] {
  const out: CaptionSegment[] = [];
  for (const { clip, start } of clipStarts(timeline)) {
    if (clip.kind !== "video") continue;
    for (const s of transcripts.get(clip.mediaId) ?? []) {
      const a = Math.max(s.start, clip.in);
      const b = Math.min(s.end, clip.out);
      if (b - a < 0.2) continue;
      const parts = chunks(s.text, maxWords);
      const span = (b - a) / parts.length;
      parts.forEach((p, i) => out.push({ id: newId("c"), start: round(start + (a - clip.in) + i * span), end: round(start + (a - clip.in) + (i + 1) * span), text: p }));
    }
  }
  return out;
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/* ---------------- ASS (legendas queimadas pelo libass) ---------------- */

/** #RRGGBB → &H00BBGGRR (formato ASS). */
const assColor = (hex: string) => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();
const assTime = (t: number) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
const escapeAss = (s: string) => s.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\n/g, "\\N");

export function buildAss(segments: CaptionSegment[], style: CaptionStyle, width: number, height: number) {
  const k = width / 1080;
  const kv = height / 1920;
  const alignment = { bottom: 2, middle: 5, top: 8 }[style.position];
  const outlineColor = style.box ? style.boxColor : style.outlineColor;
  const fields = [
    "Default",
    style.font,
    Math.round(style.size * k),
    assColor(style.color),
    assColor(style.color),
    assColor(outlineColor),
    assColor(style.boxColor),
    style.bold ? -1 : 0,
    0,
    0,
    0,
    100,
    100,
    0,
    0,
    style.box ? 3 : 1,
    style.box ? Math.max(6, style.outline) * k : style.outline * k,
    0,
    alignment,
    Math.round(60 * k),
    Math.round(60 * k),
    style.position === "middle" ? 0 : Math.round(style.marginV * kv),
    1,
  ];
  const lines = segments
    .filter((s) => s.end > s.start && s.text.trim())
    .map((s) => `Dialogue: 0,${assTime(s.start)},${assTime(s.end)},Default,,0,0,0,,${escapeAss(style.uppercase ? s.text.toUpperCase() : s.text)}`);
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ${fields.join(",")}`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lines,
    "",
  ].join("\n");
}

/** Verificações do documento antes de renderizar (mensagens para o usuário). */
export function renderProblems(doc: ShortDoc, media: Map<string, { kind: string; status: string; duration: number }>) {
  const problems: string[] = [];
  const total = timelineSeconds(doc.timeline);
  if (!doc.timeline.clips.length) problems.push("A linha do tempo está vazia: adicione vídeos ou imagens.");
  if (total > 180) problems.push(`O Short tem ${total.toFixed(1)} s; o limite do YouTube Shorts é 180 s.`);
  doc.timeline.clips.forEach((c, i) => {
    const m = media.get(c.mediaId);
    if (!m) return problems.push(`Clipe ${i + 1}: mídia não encontrada.`);
    if (m.status !== "ready") problems.push(`Clipe ${i + 1}: a mídia ainda não está pronta.`);
    if (c.kind !== m.kind) problems.push(`Clipe ${i + 1}: tipo de mídia incompatível.`);
    if (c.kind === "video" && (c.out - c.in < 1 || c.out > m.duration + 0.05)) problems.push(`Clipe ${i + 1}: trecho inválido (${c.in.toFixed(1)}–${c.out.toFixed(1)} s de ${m.duration.toFixed(1)} s).`);
  });
  doc.timeline.audio.forEach((a, i) => {
    const m = media.get(a.mediaId);
    if (!m || m.kind !== "audio") problems.push(`Áudio ${i + 1}: arquivo de áudio não encontrado.`);
    else if (m.status !== "ready") problems.push(`Áudio ${i + 1}: o áudio ainda não está pronto.`);
  });
  return problems;
}
