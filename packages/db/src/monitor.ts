/**
 * Monitor de consultas do banco (Bloco 32). Mede o tempo real de cada consulta executada pelo
 * driver (Postgres ou PGlite), agrega por instrução e guarda as consultas lentas recentes.
 *
 * Privacidade: só o TEXTO parametrizado da instrução é registrado ($1, $2…); os valores dos
 * parâmetros (que podem conter dados de usuários) nunca são lidos nem guardados.
 */
export type SlowQuery = { sql: string; ms: number; rows: number | null; at: string };
export type StatementStat = { sql: string; count: number; totalMs: number; maxMs: number; slow: number };
export type QueryMonitorSnapshot = {
  thresholdMs: number;
  since: string;
  total: number;
  totalMs: number;
  slow: number;
  errors: number;
  /** Distribuição: consultas por faixa de duração (ms). */
  buckets: { le: number; count: number }[];
  recentSlow: SlowQuery[];
  topByTotal: StatementStat[];
  topByMax: StatementStat[];
};

const BUCKETS = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, Infinity];
const MAX_STATEMENTS = 400;
const MAX_SLOW = 50;

/** Reduz uma instrução para agrupar: espaços colapsados, listas de parâmetros longas encurtadas. */
export function normalizeSql(text: string) {
  return text
    .replace(/\s+/g, " ")
    .replace(/(\$\d+\s*,\s*){4,}\$\d+/g, "$n…")
    .replace(/\((\s*\(\$n…\)\s*,?)+\)/g, "($n…)")
    .trim()
    .slice(0, 400);
}

export class QueryMonitor {
  private since = new Date();
  private total = 0;
  private totalMs = 0;
  private slowCount = 0;
  private errors = 0;
  private buckets = BUCKETS.map(() => 0);
  private recent: SlowQuery[] = [];
  private stats = new Map<string, StatementStat>();

  constructor(public thresholdMs = 200) {}

  record(text: string, ms: number, rows: number | null, failed = false) {
    this.total++;
    this.totalMs += ms;
    if (failed) this.errors++;
    this.buckets[BUCKETS.findIndex((b) => ms <= b)]!++;
    // Controle de transação e contexto RLS não são "consultas" úteis de analisar.
    if (/^(begin|commit|rollback|savepoint|release|select set_config|set local)/i.test(text.trimStart())) return;
    const key = normalizeSql(text);
    let s = this.stats.get(key);
    if (!s) {
      if (this.stats.size >= MAX_STATEMENTS) this.evict();
      s = { sql: key, count: 0, totalMs: 0, maxMs: 0, slow: 0 };
      this.stats.set(key, s);
    }
    s.count++;
    s.totalMs += ms;
    if (ms > s.maxMs) s.maxMs = ms;
    if (ms >= this.thresholdMs) {
      s.slow++;
      this.slowCount++;
      this.recent.unshift({ sql: key, ms: Math.round(ms * 10) / 10, rows, at: new Date().toISOString() });
      if (this.recent.length > MAX_SLOW) this.recent.length = MAX_SLOW;
    }
  }

  /** Remove as instruções menos relevantes (menor tempo total) para manter memória limitada. */
  private evict() {
    const sorted = [...this.stats.values()].sort((a, b) => a.totalMs - b.totalMs);
    for (const s of sorted.slice(0, Math.ceil(MAX_STATEMENTS / 4))) this.stats.delete(s.sql);
  }

  reset() {
    this.since = new Date();
    this.total = this.totalMs = this.slowCount = this.errors = 0;
    this.buckets = BUCKETS.map(() => 0);
    this.recent = [];
    this.stats.clear();
  }

  snapshot(limit = 15): QueryMonitorSnapshot {
    const all = [...this.stats.values()].map((s) => ({ ...s, totalMs: Math.round(s.totalMs), maxMs: Math.round(s.maxMs * 10) / 10 }));
    return {
      thresholdMs: this.thresholdMs,
      since: this.since.toISOString(),
      total: this.total,
      totalMs: Math.round(this.totalMs),
      slow: this.slowCount,
      errors: this.errors,
      buckets: BUCKETS.map((le, i) => ({ le: Number.isFinite(le) ? le : -1, count: this.buckets[i]! })),
      recentSlow: [...this.recent],
      topByTotal: [...all].sort((a, b) => b.totalMs - a.totalMs).slice(0, limit),
      topByMax: [...all].sort((a, b) => b.maxMs - a.maxMs).slice(0, limit),
    };
  }
}

type Queryable = { query: (...args: never[]) => unknown };

/** Envolve `obj.query` (e `exec`, se houver) para medir cada chamada. Idempotente. */
export function instrumentQueryable<T extends object>(obj: T, monitor: QueryMonitor): T {
  const o = obj as T & { __smMonitored?: boolean } & Partial<Record<"query" | "exec", (...a: unknown[]) => unknown>>;
  if (o.__smMonitored) return obj;
  for (const name of ["query", "exec"] as const) {
    const orig = o[name];
    if (typeof orig !== "function") continue;
    o[name] = function (this: unknown, ...args: unknown[]) {
      const first = args[0];
      const text = typeof first === "string" ? first : typeof (first as { text?: unknown })?.text === "string" ? (first as { text: string }).text : "";
      // Variante com callback (driver pg legado): não instrumentada.
      if (typeof args[args.length - 1] === "function") return orig.apply(this, args);
      const t0 = performance.now();
      const done = (rows: number | null, failed: boolean) => monitor.record(text, performance.now() - t0, rows, failed);
      const p = orig.apply(this, args) as Promise<unknown>;
      if (!p || typeof (p as Promise<unknown>).then !== "function") return p;
      return p.then(
        (r) => {
          const res = Array.isArray(r) ? r[r.length - 1] : r;
          const rows = (res as { rows?: unknown[] })?.rows;
          done(Array.isArray(rows) ? rows.length : null, false);
          return r;
        },
        (e) => {
          done(null, true);
          throw e;
        },
      );
    } as never;
  }
  Object.defineProperty(o, "__smMonitored", { value: true, enumerable: false });
  return obj;
}

export type { Queryable };
