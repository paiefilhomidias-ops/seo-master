import type { DailyMetrics, PeriodInput, Range } from "@seo-master/contracts";

/* Cálculos determinísticos sobre os dados oficiais. Nada aqui estima métricas que a API não forneceu. */

const DAY = 86_400_000;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY));
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;
export function eachDay(r: Range) {
  const out: string[] = [];
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Período analisado. Os presets terminam no último dia já processado pela
 * Analytics API (`dataThrough`, atraso de 48–72 h); sem ele, 3 dias atrás.
 * O período anterior tem o mesmo tamanho e termina na véspera do início.
 */
export function resolvePeriod(p: PeriodInput, dataThrough: string | null, today = isoDay(new Date())): { current: Range; previous: Range } {
  let current: Range;
  if (p.preset === "custom") current = { from: p.from!, to: p.to! };
  else {
    const end = dataThrough ?? addDays(today, -3);
    current = { from: addDays(end, -(Number(p.preset) - 1)), to: end };
  }
  const len = daysBetween(current.from, current.to);
  return { current, previous: { from: addDays(current.from, -len), to: addDays(current.from, -1) } };
}

export const delta = (cur: number | null, prev: number | null) => {
  if (cur === null || prev === null) return { abs: null, pct: null };
  return { abs: cur - prev, pct: prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100 };
};

/** Soma de métricas aditivas por dia (gráficos e quebras por tipo). */
export function sumDaily(rows: { metrics: Partial<DailyMetrics> }[], key: keyof DailyMetrics) {
  let s = 0;
  let any = false;
  for (const r of rows) {
    const v = r.metrics[key];
    if (typeof v === "number") {
      s += v;
      any = true;
    }
  }
  return any ? s : null;
}

/** CTR agregado exato: cliques totais ÷ impressões totais (cliques = impressões × CTR de cada linha). */
export function reachTotals(rows: { impressions: number; ctr: number }[]) {
  let impressions = 0;
  let clicks = 0;
  for (const r of rows) {
    impressions += r.impressions;
    clicks += r.impressions * r.ctr;
  }
  return { impressions, ctr: impressions ? clicks / impressions : null };
}
/** O relatório informa a CTR como porcentagem ou fração? Normaliza para fração 0–1 olhando o arquivo inteiro. */
export function normalizeCtr(values: number[]) {
  const percent = values.some((v) => v > 1);
  return (v: number) => (percent ? v / 100 : v);
}

/**
 * Inscritos ao fim de cada dia, reconstruídos a partir do total atual (Data API)
 * menos os ganhos líquidos diários posteriores (Analytics). É um valor DERIVADO.
 */
export function subscriberCurve(current: number | null, daily: { day: string; net: number }[], currentAt: string) {
  if (current === null) return [];
  const sorted = [...daily].filter((d) => d.day <= currentAt).sort((a, b) => b.day.localeCompare(a.day));
  const out: { day: string; value: number }[] = [];
  let v = current;
  for (const d of sorted) {
    out.push({ day: d.day, value: v });
    v -= d.net;
  }
  return out.reverse();
}

const THRESHOLDS = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000];
export function subscriberMilestones(curve: { day: string; value: number }[]) {
  const out: { day: string; value: number }[] = [];
  for (let i = 1; i < curve.length; i++) {
    for (const t of THRESHOLDS) if (curve[i - 1]!.value < t && curve[i]!.value >= t) out.push({ day: curve[i]!.day, value: t });
  }
  return out;
}

export function monthKey(day: string) {
  return day.slice(0, 7);
}
export function byMonth<T>(rows: T[], dayOf: (r: T) => string, value: (r: T) => number) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(monthKey(dayOf(r)), (m.get(monthKey(dayOf(r))) ?? 0) + value(r));
  return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([month, v]) => ({ month, value: v }));
}
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2]! : (v[v.length / 2 - 1]! + v[v.length / 2]!) / 2;
};
/** Semanas ISO simplificadas (segunda-feira) para frequência de publicação × resultado. */
export function weekOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return isoDay(new Date(d.getTime() - dow * DAY));
}
