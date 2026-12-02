import type { Recurrence } from "@seo-master/contracts";

/*
 * Datas no fuso horário do workspace (sem bibliotecas externas) e recorrência.
 * Prazos são datas locais "AAAA-MM-DD" (+ "HH:MM" opcional) no fuso do workspace;
 * eventos ficam em UTC e são exibidos no fuso configurado.
 */

const DAY = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export function validTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
/** Partes de data/hora de um instante no fuso indicado. */
export function partsIn(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === "24" ? "00" : p.hour}:${p.minute}` };
}
/** "Hoje" no fuso do workspace. */
export const todayIn = (tz: string, now = new Date()) => partsIn(now, tz).day;
function offsetMs(at: Date, tz: string) {
  const { day, time } = partsIn(at, tz);
  return Date.parse(`${day}T${time}:00Z`) - Math.floor(at.getTime() / 60_000) * 60_000;
}
/** Data e hora locais (no fuso) → instante UTC. Considera horário de verão. */
export function zoned(day: string, time: string | null, tz: string) {
  const guess = Date.parse(`${day}T${time ?? "00:00"}:00Z`);
  let t = guess - offsetMs(new Date(guess), tz);
  t = guess - offsetMs(new Date(t), tz);
  return new Date(t);
}

/**
 * Próxima data da série depois de `after` (exclusive).
 * `anchor` = primeira data da série (alinha "a cada N semanas/meses").
 */
export function nextDate(rule: Recurrence, anchor: string, after: string): string | null {
  const interval = Math.max(1, rule.interval);
  let next: string | null = null;
  if (rule.freq === "daily") {
    const k = Math.floor(daysBetween(anchor, after) / interval) + 1;
    next = addDays(anchor, Math.max(1, k) * interval);
    if (next <= after) next = addDays(next, interval);
  } else if (rule.freq === "weekly") {
    const days = rule.weekdays.length ? rule.weekdays : [weekday(anchor)];
    const anchorWeek = addDays(anchor, -weekday(anchor));
    for (let i = 1; i <= 7 * interval + 7; i++) {
      const d = addDays(after, i);
      const weekIdx = Math.floor(daysBetween(anchorWeek, d) / 7);
      if (weekIdx % interval === 0 && days.includes(weekday(d)) && d > anchor) {
        next = d;
        break;
      }
    }
  } else {
    const [ay, am, ad] = anchor.split("-").map(Number) as [number, number, number];
    for (let k = 1; k <= 400; k++) {
      const m0 = am - 1 + k * interval;
      const y = ay + Math.floor(m0 / 12), m = (m0 % 12) + 1;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const d = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(ad, last)).padStart(2, "0")}`;
      if (d > after) {
        next = d;
        break;
      }
    }
  }
  if (next && rule.until && next > rule.until) return null;
  return next;
}
/** Datas da série dentro do intervalo (inclui a âncora), com limite de segurança. */
export function occurrences(rule: Recurrence, anchor: string, from: string, to: string, max = 400) {
  const out: string[] = [];
  let d: string | null = anchor;
  while (d && d <= to && out.length < max) {
    if (d >= from) out.push(d);
    d = nextDate(rule, anchor, d);
  }
  return out;
}
export function describeRecurrence(r: Recurrence) {
  const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const base = r.freq === "daily" ? (r.interval === 1 ? "Todo dia" : `A cada ${r.interval} dias`) : r.freq === "weekly" ? (r.interval === 1 ? "Toda semana" : `A cada ${r.interval} semanas`) : r.interval === 1 ? "Todo mês" : `A cada ${r.interval} meses`;
  return `${base}${r.freq === "weekly" && r.weekdays.length ? ` (${r.weekdays.map((d) => WD[d]).join(", ")})` : ""}${r.until ? ` até ${r.until.split("-").reverse().join("/")}` : ""}`;
}
