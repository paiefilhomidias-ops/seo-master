/**
 * Análises determinísticas sobre os dados públicos coletados. Tudo que aparece
 * como “dados coletados” nos relatórios sai daqui — nunca da IA.
 */
import type { ChannelMetrics } from "@seo-master/contracts";

export type VideoRow = { youtubeVideoId: string; title: string; tags: string[]; publishedAt: Date | string | null; durationSec: number | null; liveBroadcast: string | null; views: number | null; likes: number | null; comments: number | null; thumbnailUrl: string | null };
export type SnapRow = { takenAt: Date | string; subscribers: number | null; views: number | null; videoCount: number | null };

const DAY = 86_400_000;
const ts = (d: Date | string | null) => (d ? new Date(d).getTime() : null);
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
};
const round = (n: number | null, d = 1) => (n === null ? null : Math.round(n * 10 ** d) / 10 ** d);

/** Formato observável pela duração pública (o YouTube não informa se é “Short”). */
export function formatOf(durationSec: number | null, live: string | null): "curto" | "médio" | "longo" | "ao vivo" | "desconhecido" {
  if (live === "live" || live === "upcoming") return "ao vivo";
  if (durationSec === null) return "desconhecido";
  if (durationSec <= 180) return "curto";
  if (durationSec <= 1_200) return "médio";
  return "longo";
}
export const viewsPerDay = (v: VideoRow, now: number) => {
  const p = ts(v.publishedAt);
  if (v.views === null || p === null) return null;
  return round(v.views / Math.max(1, (now - p) / DAY), 1);
};

const STOP = new Set(
  "a o as os um uma de da do das dos em na no nas nos por para pra com sem que se como e ou mas é eu você voce seu sua meu minha isso esse essa este esta mais menos muito já ja não nao sim ao aos à às the of and to in on for with is are how what why your you my this that it vs ep episodio episódio parte".split(" "),
);
export function words(s: string) {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
}
export function topTerms(texts: string[], n = 15) {
  const c = new Map<string, number>();
  for (const t of texts) for (const w of new Set(words(t))) c.set(w, (c.get(w) ?? 0) + 1);
  return [...c].filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1]).slice(0, n).map(([term, count]) => ({ term, count }));
}
export function topBigrams(texts: string[], n = 10) {
  const c = new Map<string, number>();
  for (const t of texts) {
    const w = words(t);
    const seen = new Set<string>();
    for (let i = 0; i < w.length - 1; i++) seen.add(`${w[i]} ${w[i + 1]}`);
    for (const b of seen) c.set(b, (c.get(b) ?? 0) + 1);
  }
  return [...c].filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1]).slice(0, n).map(([term, count]) => ({ term, count }));
}

export function channelMetrics(videos: VideoRow[], snap: SnapRow | null, now = Date.now()): ChannelMetrics {
  const pub = videos.map((v) => ts(v.publishedAt)).filter((x): x is number => x !== null).sort((a, b) => b - a);
  const last90 = pub.filter((p) => now - p <= 90 * DAY);
  const gaps = pub.slice(0, 30).slice(1).map((p, i) => (pub[i]! - p) / DAY);
  const recent = [...videos].sort((a, b) => (ts(b.publishedAt) ?? 0) - (ts(a.publishedAt) ?? 0)).slice(0, 30);
  const formats: Record<string, number> = {};
  for (const v of videos) formats[formatOf(v.durationSec, v.liveBroadcast)] = (formats[formatOf(v.durationSec, v.liveBroadcast)] ?? 0) + 1;
  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  for (const p of pub) weekdays[new Date(p).getUTCDay()]!++;
  const coverage90 = pub.length && now - pub[pub.length - 1]! >= 90 * DAY;
  return {
    subscribers: snap?.subscribers ?? null, views: snap?.views ?? null, videoCount: snap?.videoCount ?? null, collectedVideos: videos.length,
    // Só calcula o ritmo de 90 dias se os vídeos coletados cobrem o período inteiro.
    uploadsPerWeek90d: pub.length ? (coverage90 || pub.length < 100 ? round(last90.length / (90 / 7), 2) : null) : null,
    medianDaysBetweenUploads: round(median(gaps), 1), lastUploadAt: pub[0] ? new Date(pub[0]).toISOString() : null,
    medianViewsRecent: median(recent.map((v) => v.views).filter((x): x is number => x !== null)),
    medianViewsPerDayRecent: round(median(recent.map((v) => viewsPerDay(v, now)).filter((x): x is number => x !== null)), 1),
    formats, avgTitleChars: videos.length ? Math.round(videos.reduce((s, v) => s + v.title.length, 0) / videos.length) : null,
    topWords: topTerms(videos.map((v) => `${v.title} ${v.tags.join(" ")}`), 12), weekdays,
  };
}

/** Estatísticas objetivas dos títulos (base da análise de títulos). */
export function titleStats(videos: VideoRow[], now = Date.now()) {
  const t = videos.map((v) => v.title);
  const pct = (f: (s: string) => boolean) => (t.length ? Math.round((t.filter(f).length / t.length) * 100) : 0);
  const ranked = [...videos].map((v) => ({ title: v.title, views: v.views, viewsPerDay: viewsPerDay(v, now) })).filter((v) => v.viewsPerDay !== null).sort((a, b) => b.viewsPerDay! - a.viewsPerDay!);
  const top = ranked.slice(0, Math.max(5, Math.ceil(ranked.length * 0.2)));
  const bottom = ranked.slice(-Math.max(5, Math.ceil(ranked.length * 0.2)));
  const avg = (xs: { title: string }[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x.title.length, 0) / xs.length) : null);
  return {
    count: t.length,
    avgChars: avg(videos), avgWords: t.length ? Math.round((t.reduce((s, x) => s + x.split(/\s+/).length, 0) / t.length) * 10) / 10 : null,
    over70Chars: pct((s) => s.length > 70), withNumbers: pct((s) => /\d/.test(s)), questions: pct((s) => s.includes("?")),
    brackets: pct((s) => /[[(|]/.test(s)), allCapsWord: pct((s) => /\b[\p{Lu}]{4,}\b/u.test(s)), emoji: pct((s) => /\p{Extended_Pictographic}/u.test(s)),
    topWords: topTerms(t, 15), topBigrams: topBigrams(t, 10),
    mostViewedPerDay: top.slice(0, 10), avgCharsTop: avg(top), avgCharsBottom: avg(bottom),
  };
}

/** Comparação entre dois períodos iguais (últimos N dias × N anteriores), só com dados coletados. */
export function periodCompare(videos: VideoRow[], snaps: SnapRow[], days: number, now = Date.now()) {
  const inRange = (p: number | null, a: number, b: number) => p !== null && p > a && p <= b;
  const cur = videos.filter((v) => inRange(ts(v.publishedAt), now - days * DAY, now));
  const prev = videos.filter((v) => inRange(ts(v.publishedAt), now - 2 * days * DAY, now - days * DAY));
  const snapAt = (t: number) => [...snaps].filter((s) => ts(s.takenAt)! <= t).sort((a, b) => ts(b.takenAt)! - ts(a.takenAt)!)[0] ?? null;
  const a = snapAt(now - days * DAY), b = snapAt(now);
  const delta = (k: "subscribers" | "views" | "videoCount") => (a && b && a[k] !== null && b[k] !== null ? b[k]! - a[k]! : null);
  return {
    days,
    current: { uploads: cur.length, medianViews: median(cur.map((v) => v.views).filter((x): x is number => x !== null)) },
    previous: { uploads: prev.length, medianViews: median(prev.map((v) => v.views).filter((x): x is number => x !== null)) },
    growth: { subscribers: delta("subscribers"), views: delta("views"), videos: delta("videoCount"), from: a ? new Date(a.takenAt).toISOString() : null, to: b ? new Date(b.takenAt).toISOString() : null },
    note: a ? null : "Ainda não há coleta anterior ao início do período: o crescimento de inscritos e visualizações aparece quando houver histórico.",
  };
}

/** Mudança de ritmo de publicação (30 dias × 30 anteriores), para o histórico do monitoramento. */
export function cadenceChange(videos: VideoRow[], now = Date.now()) {
  const c = periodCompare(videos, [], 30, now);
  const { uploads: x } = c.current, { uploads: y } = c.previous;
  if (x + y < 4) return null;
  if (y > 0 && x >= y * 2) return { kind: "cadence_up", detail: `Ritmo de publicação aumentou: ${x} vídeos nos últimos 30 dias contra ${y} nos 30 anteriores.` };
  if (x <= y / 2) return { kind: "cadence_down", detail: `Ritmo de publicação caiu: ${x} vídeos nos últimos 30 dias contra ${y} nos 30 anteriores.` };
  return null;
}

/** Semelhança entre títulos (palavras em comum) — usada para descartar sugestões parecidas demais com títulos de concorrentes. */
export function titleSimilarity(a: string, b: string) {
  const x = new Set(words(a)), y = new Set(words(b));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}
