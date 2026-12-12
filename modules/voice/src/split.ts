/**
 * Divisão do roteiro em frases/segmentos para narração. Determinística e sem
 * dependências (usada no servidor e na interface): respeita pontuação,
 * abreviações, números, aspas e parágrafos; junta frases curtas até o
 * tamanho-alvo e quebra frases longas em pausas naturais (; : — ,).
 */
import type { Segmentation } from "@seo-master/contracts";

export type Piece = { text: string; paragraphEnd: boolean };
/** Limite por pedido de áudio (segurança; os modelos aceitam mais). */
export const HARD_MAX = 2_500;

const ABBR = new Set([
  "sr", "sra", "srta", "dr", "dra", "prof", "profa", "eng", "av", "etc", "ex", "p", "pág", "pg", "pp", "nº", "n", "vs", "sto", "sta", "jr", "cap", "art", "fig", "obs", "aprox",
  "min", "máx", "mín", "tel", "mr", "mrs", "ms", "st", "vol", "ed", "co", "ltda", "cia", "dept", "depto", "adm", "gov", "séc", "a.c", "d.c", "i.e", "e.g", "ss",
]);
const LABEL = /^\s*(narra(ção|dor|dora)|locu(ção|tor|tora)|voz|off|vo)\s*:\s*/i;

/** Limpa Markdown e indicações de cena; preserva quebras de parágrafo. */
export function cleanScript(raw: string, opts: Pick<Segmentation, "stripMarkdown" | "dropBracketed">) {
  let s = raw.replace(/\r\n?/g, "\n");
  if (opts.stripMarkdown) {
    s = s.replace(/```[\s\S]*?```/g, "\n");
    s = s
      .split("\n")
      .filter((l) => !/^\s*#{1,6}\s/.test(l) && !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) && !/^\s*\|/.test(l))
      .map((l) =>
        l
          .replace(/^\s*>\s?/, "")
          .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
          .replace(/(\*\*|__)(.+?)\1/g, "$2")
          .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
          .replace(/`([^`]+)`/g, "$1"),
      )
      .join("\n");
  }
  if (opts.dropBracketed) s = s.replace(/\[[^\]\n]*\]/g, " ");
  return s;
}

export function paragraphs(s: string) {
  const out: string[] = [];
  for (const block of s.split(/\n\s*\n/)) {
    let cur: string[] = [];
    for (const raw of block.split("\n")) {
      const line = raw.replace(LABEL, "").trim();
      const bullet = /^([-*•]|\d+[.)])\s+/.test(line);
      if (bullet) {
        if (cur.length) out.push(cur.join(" "));
        cur = [];
        out.push(line.replace(/^([-*•]|\d+[.)])\s+/, ""));
      } else if (line) cur.push(line);
    }
    if (cur.length) out.push(cur.join(" "));
  }
  return out.map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => /[\p{L}\p{N}]/u.test(p));
}

/** Frases de um parágrafo. */
export function sentences(p: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?…]+["'”’»)\]]*(?=\s+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(p))) {
    const end = m.index + m[0].length;
    const before = p.slice(start, m.index);
    const word = (before.match(/([\p{L}.º]+)$/u)?.[1] ?? "").toLowerCase();
    const next = p.slice(end).trimStart()[0] ?? "";
    const isAbbr = m[0].startsWith(".") && m[0].length === 1 && (ABBR.has(word.replace(/\.$/, "")) || /^\p{Lu}$/u.test(before.slice(-1)) && /(^|\s)\p{Lu}$/u.test(before));
    const startsNew = /[\p{Lu}\p{N}"'“‘«(¿¡—–-]/u.test(next);
    if (!isAbbr && startsNew) {
      out.push(p.slice(start, end).trim());
      start = end;
    }
  }
  const rest = p.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** Quebra um trecho longo em pausas naturais, perto do tamanho-alvo. */
function splitLong(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const target = Math.min(max, Math.max(40, Math.round(s.length / Math.ceil(s.length / max))));
  const cands: { i: number; w: number }[] = [];
  const re = /([;:]|\s[—–-]\s|,)\s/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) cands.push({ i: m.index + m[0].length, w: m[1] === "," ? 1 : 0 });
  const ok = cands.filter((c) => c.i >= 20 && c.i <= max && s.length - c.i >= 10);
  let cut: number;
  if (ok.length) cut = ok.sort((a, b) => a.w - b.w || Math.abs(a.i - target) - Math.abs(b.i - target))[0]!.i;
  else {
    const sp = s.lastIndexOf(" ", target);
    cut = sp > 20 ? sp + 1 : target;
  }
  return [s.slice(0, cut).trim(), ...splitLong(s.slice(cut).trim(), max)];
}

export function splitScript(raw: string, seg: Segmentation): Piece[] {
  const max = Math.min(HARD_MAX, seg.mode === "target" ? Math.round(seg.targetChars * 1.5) : Math.max(seg.targetChars * 2, 120));
  const out: Piece[] = [];
  for (const p of paragraphs(cleanScript(raw, seg))) {
    const parts = sentences(p).flatMap((x) => splitLong(x, max));
    const merged: string[] = [];
    for (const x of parts) {
      const last = merged.at(-1);
      if (seg.mode === "target" && last && last.length + 1 + x.length <= seg.targetChars) merged[merged.length - 1] = `${last} ${x}`;
      else merged.push(x);
    }
    merged.forEach((t, i) => out.push({ text: t, paragraphEnd: i === merged.length - 1 }));
  }
  return out;
}

/** Normalização para comparar texto falado com a transcrição (pronúncia). */
export const normWords = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Taxa de erro por palavra (distância de edição) e palavras faltantes/sobrando. */
export function compareWords(expected: string, heard: string) {
  const a = normWords(expected), b = normWords(heard);
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  const count = (xs: string[]) => xs.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map<string, number>());
  const ca = count(a), cb = count(b);
  const missing = [...ca].flatMap(([w, n]) => Array(Math.max(0, n - (cb.get(w) ?? 0))).fill(w) as string[]);
  const extra = [...cb].flatMap(([w, n]) => Array(Math.max(0, n - (ca.get(w) ?? 0))).fill(w) as string[]);
  return { wer: a.length ? Math.round((d[a.length]![b.length]! / a.length) * 1000) / 1000 : 0, missing, extra };
}
