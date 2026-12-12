/**
 * VoiceScript Architect: documento do roteiro (parágrafos → frases), aplicação
 * das alterações aceitas, verificação local e comparação. Funções puras e sem
 * dependências de Node — usadas no servidor e na interface.
 */
import { NARRATION_WPM, type LocalIssue, type ProposalAnnotations, type ProposalEdit, type ScriptDoc, type ScriptSentence } from "@seo-master/contracts";
import { cleanScript, normWords, paragraphs, sentences } from "./split";

export type Unit = { n: number; paragraph: number; sentence: number; text: string };

const sentence = (text: string, from?: Partial<ScriptSentence>): ScriptSentence => ({ text, pauseAfterMs: from?.pauseAfterMs ?? null, emphasis: from?.emphasis ?? [], intonation: from?.intonation ?? null });
const key = (s: string) => normWords(s).join(" ");

/** Remove marcações que não devem ser lidas e quebras de linha dentro de um trecho. */
export function cleanSpoken(s: string) {
  return s
    .replace(/<[^>\n]{1,200}>/g, " ")
    .replace(/\[[^\]\n]*\]/g, " ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/[*#`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Texto → documento. Limpa Markdown e indicações de cena entre colchetes (não são
 * narradas). Com `prev`, frases de texto idêntico mantêm pausas, ênfases e entonação.
 */
export function docFromText(text: string, prev?: ScriptDoc | null): { doc: ScriptDoc; removedCues: number } {
  const removedCues = (text.match(/\[[^\]\n]*\]/g) ?? []).length;
  const pool = new Map<string, ScriptSentence[]>();
  for (const p of prev?.paragraphs ?? []) for (const s of p.sentences) pool.set(key(s.text), [...(pool.get(key(s.text)) ?? []), s]);
  const paras = paragraphs(cleanScript(text, { stripMarkdown: true, dropBracketed: true }))
    .map((p) => ({ sentences: sentences(p).map((t) => sentence(t, pool.get(key(t))?.shift())) }))
    .filter((p) => p.sentences.length);
  return { doc: { paragraphs: paras, pronunciation: prev?.pronunciation ?? [] }, removedCues };
}

export const docText = (doc: ScriptDoc) => doc.paragraphs.map((p) => p.sentences.map((s) => s.text).join(" ")).join("\n\n");

export function unitsOf(doc: ScriptDoc): Unit[] {
  const out: Unit[] = [];
  doc.paragraphs.forEach((p, pi) => p.sentences.forEach((s, si) => out.push({ n: out.length + 1, paragraph: pi, sentence: si, text: s.text })));
  return out;
}

export const wordCount = (s: string) => (s.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) ?? []).length;
/** Duração estimada da narração (ritmo de referência; a real depende da voz e da velocidade). */
export const estimateSec = (words: number, wpm = NARRATION_WPM) => Math.round((words / wpm) * 60);

/**
 * Aplica à versão-base as alterações e indicações aceitas. Frases não tocadas
 * ficam idênticas; indicações cujo alvo deixou de existir são relatadas.
 */
export function applyProposal(base: ScriptDoc, edits: ProposalEdit[], ann: ProposalAnnotations, accepted: (id: string, d: ProposalEdit["decision"]) => boolean = (_id, d) => d === "accepted") {
  const units = unitsOf(base);
  const byStart = new Map(edits.filter((e) => accepted(e.id, e.decision)).map((e) => [e.from, e]));
  const where = new Map<number, { p: number; first: number; last: number }>(); // unidade-base → frases resultantes (índices no parágrafo novo)
  const skipped: string[] = [];
  const paras: { sentences: ScriptSentence[] }[] = [];
  let u = 0;
  base.paragraphs.forEach((para) => {
    const out: ScriptSentence[] = [];
    const pIndex = paras.length;
    while (u < units.length && units[u]!.paragraph === base.paragraphs.indexOf(para)) {
      const unit = units[u]!;
      const e = byStart.get(unit.n);
      if (e) {
        const covered = units.filter((x) => x.n >= e.from && x.n <= e.to);
        const srcFirst = para.sentences[covered[0]!.sentence]!, srcLast = para.sentences[covered.at(-1)!.sentence]!;
        const parts = sentences(cleanSpoken(e.text));
        const first = out.length;
        parts.forEach((t, i) => out.push(sentence(t, { intonation: i === 0 ? srcFirst.intonation : null, pauseAfterMs: i === parts.length - 1 ? srcLast.pauseAfterMs : null })));
        // ênfases anteriores continuam onde a expressão ainda existe
        for (const c of covered) for (const w of para.sentences[c.sentence]!.emphasis) {
          const t = out.slice(first).find((s) => s.text.toLowerCase().includes(w.toLowerCase()));
          if (t) t.emphasis = [...new Set([...t.emphasis, w])];
        }
        for (const c of covered) where.set(c.n, { p: pIndex, first, last: out.length - 1 });
        u += covered.length;
      } else {
        const s = para.sentences[unit.sentence]!;
        out.push({ ...s, emphasis: [...s.emphasis] });
        where.set(unit.n, { p: pIndex, first: out.length - 1, last: out.length - 1 });
        u++;
      }
    }
    paras.push({ sentences: out });
  });
  const at = (n: number, pick: "first" | "last") => {
    const w = where.get(n);
    if (!w || w.last < w.first) return null;
    return paras[w.p]!.sentences[w[pick]] ?? null;
  };
  for (const p of ann.pauses.filter((x) => accepted(x.id, x.decision))) {
    const s = at(p.after, "last");
    if (s) s.pauseAfterMs = p.ms;
    else skipped.push(`Pausa depois da frase ${p.after}: a frase foi removida.`);
  }
  for (const e of ann.emphasis.filter((x) => accepted(x.id, x.decision))) {
    const w = where.get(e.unit);
    const target = w ? paras[w.p]!.sentences.slice(w.first, w.last + 1).find((s) => s.text.toLowerCase().includes(e.words.toLowerCase())) : null;
    if (target) target.emphasis = [...new Set([...target.emphasis, e.words])];
    else skipped.push(`Ênfase em “${e.words}”: a expressão não está mais na frase ${e.unit}.`);
  }
  for (const t of ann.intonation.filter((x) => accepted(x.id, x.decision))) {
    const s = at(t.unit, "first");
    if (s) s.intonation = t.tone;
    else skipped.push(`Entonação da frase ${t.unit}: a frase foi removida.`);
  }
  const pron = [...base.pronunciation];
  for (const p of ann.pronunciation.filter((x) => accepted(x.id, x.decision))) {
    const i = pron.findIndex((x) => x.term.toLowerCase() === p.term.toLowerCase());
    const entry = { term: p.term, spoken: p.spoken, note: p.reason };
    if (i >= 0) pron[i] = entry;
    else pron.push(entry);
  }
  return { doc: { paragraphs: paras.filter((p) => p.sentences.length), pronunciation: pron }, skipped };
}

/* ---------------- Verificação local (sem IA, sem custo) ---------------- */

const STOP = new Set("que para como mais mas uma com por dos das nos nas não isso esse essa este esta quando onde porque também muito muita seus suas pelo pela entre sobre depois antes ainda então assim cada todo toda todos todas the and that with this from have will your there their what when which".split(" "));
const ABBR_RE = /\b(Sr|Sra|Dr|Dra|Prof|Profa|Eng|Av|etc|nº|Ltda|Cia|vs|aprox)\./i;

/** Pontos objetivos do texto: frases longas, repetições próximas e o que costuma ser mal pronunciado. */
export function localIssues(doc: ScriptDoc): LocalIssue[] {
  const units = unitsOf(doc);
  const out: LocalIssue[] = [];
  const push = (unit: number, aspect: LocalIssue["aspect"], note: string) => out.push({ unit, aspect, note, source: "verificação" });
  units.forEach((u, i) => {
    const w = wordCount(u.text);
    if (w > 32) push(u.n, "comprimento", `Frase longa (${w} palavras): difícil de narrar num fôlego só.`);
    const nums = u.text.match(/\d+(?:[.,:/]\d+)*\s?%?/g);
    if (nums) push(u.n, "pronúncia", `Números em algarismos (${[...new Set(nums.map((x) => x.trim()))].slice(0, 4).join(", ")}): confirme como devem ser falados.`);
    const sym = u.text.match(/R\$|US\$|€|£|\$|&|@|#|\//g);
    if (sym) push(u.n, "pronúncia", `Símbolos (${[...new Set(sym)].join(" ")}) podem ser lidos de forma inesperada.`);
    const acr = u.text.match(/\b\p{Lu}{2,6}\b/gu)?.filter((x) => x.length >= 2);
    if (acr?.length) push(u.n, "pronúncia", `Siglas (${[...new Set(acr)].slice(0, 5).join(", ")}): defina se são soletradas ou lidas como palavra.`);
    if (ABBR_RE.test(u.text)) push(u.n, "pronúncia", "Abreviação: escreva por extenso para a voz não ler a abreviação.");
    const prev = units[i - 1];
    if (prev && prev.paragraph === u.paragraph) {
      const a = new Set(normWords(prev.text).filter((x) => x.length >= 5 && !STOP.has(x)));
      const rep = [...new Set(normWords(u.text).filter((x) => a.has(x)))];
      if (rep.length) push(u.n, "repetição", `Repete “${rep.slice(0, 3).join("”, “")}” da frase anterior.`);
    }
  });
  doc.paragraphs.forEach((p) => {
    if (p.sentences.length >= 7 && p.sentences.every((s) => !s.pauseAfterMs)) {
      const first = units.find((u) => u.text === p.sentences[0]!.text);
      if (first) push(first.n, "pausa", `Parágrafo com ${p.sentences.length} frases sem nenhuma pausa marcada.`);
    }
  });
  return out;
}

/* ---------------- Comparação ---------------- */

export type DiffPart = { type: "same" | "add" | "del"; text: string };
function lcs<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean) {
  const m = a.length, n = b.length;
  const d: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) d[i]![j] = eq(a[i]!, b[j]!) ? d[i + 1]![j + 1]! + 1 : Math.max(d[i + 1]![j]!, d[i]![j + 1]!);
  const ops: { t: "same" | "add" | "del"; i: number; j: number }[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (eq(a[i]!, b[j]!)) ops.push({ t: "same", i: i++, j: j++ });
    else if (d[i + 1]![j]! >= d[i]![j + 1]!) ops.push({ t: "del", i: i++, j });
    else ops.push({ t: "add", i, j: j++ });
  }
  while (i < m) ops.push({ t: "del", i: i++, j });
  while (j < n) ops.push({ t: "add", i, j: j++ });
  return ops;
}

/** Diferença palavra a palavra entre dois trechos curtos. */
export function diffWords(a: string, b: string): DiffPart[] {
  const ta = a.split(/(\s+)/).filter(Boolean), tb = b.split(/(\s+)/).filter(Boolean);
  if (ta.length * tb.length > 250_000) return [{ type: "del", text: a }, { type: "add", text: b }];
  const out: DiffPart[] = [];
  for (const op of lcs(ta, tb, (x, y) => x === y)) {
    const text = op.t === "add" ? tb[op.j]! : ta[op.i]!;
    const last = out.at(-1);
    if (last && last.type === op.t) last.text += text;
    else out.push({ type: op.t, text });
  }
  return out;
}

export type DiffRow = { type: "same"; a: string; b: string } | { type: "changed"; a: string; b: string; parts: DiffPart[] } | { type: "add"; b: string } | { type: "del"; a: string };

/** Compara duas versões frase a frase; frases trocadas no mesmo lugar mostram a diferença por palavra. */
export function diffTexts(a: string, b: string): DiffRow[] {
  const sa = paragraphs(a).flatMap((p) => sentences(p)), sb = paragraphs(b).flatMap((p) => sentences(p));
  const ops = lcs(sa, sb, (x, y) => key(x) === key(y) && x === y);
  const rows: DiffRow[] = [];
  let k = 0;
  while (k < ops.length) {
    const op = ops[k]!;
    if (op.t === "same") {
      rows.push({ type: "same", a: sa[op.i]!, b: sb[op.j]! });
      k++;
      continue;
    }
    const dels: string[] = [], adds: string[] = [];
    while (k < ops.length && ops[k]!.t !== "same") {
      const o = ops[k++]!;
      if (o.t === "del") dels.push(sa[o.i]!);
      else adds.push(sb[o.j]!);
    }
    const pairs = Math.min(dels.length, adds.length);
    for (let x = 0; x < pairs; x++) rows.push({ type: "changed", a: dels[x]!, b: adds[x]!, parts: diffWords(dels[x]!, adds[x]!) });
    for (const d of dels.slice(pairs)) rows.push({ type: "del", a: d });
    for (const ad of adds.slice(pairs)) rows.push({ type: "add", b: ad });
  }
  return rows;
}

/** Roteiro do narrador (para leitura humana): texto com as indicações entre colchetes. Não é enviado à voz sintética. */
export function narratorScript(doc: ScriptDoc) {
  const lines = doc.paragraphs.map((p) =>
    p.sentences
      .map((s) => {
        let t = s.text;
        for (const w of s.emphasis) t = t.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), (m) => `*${m}*`);
        return `${s.intonation ? `[${s.intonation}] ` : ""}${t}${s.pauseAfterMs ? ` [pausa ${s.pauseAfterMs} ms]` : ""}`;
      })
      .join(" "),
  );
  const pron = doc.pronunciation.length ? `\n\n---\nPronúncia:\n${doc.pronunciation.map((p) => `- ${p.term} → ${p.spoken}${p.note ? ` (${p.note})` : ""}`).join("\n")}` : "";
  return lines.join("\n\n") + pron;
}
