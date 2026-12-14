import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import type { FastifyInstance } from "fastify";

/**
 * Métricas de execução da API (Bloco 32): medidas reais deste processo, sem amostragem externa.
 *  - por rota (padrão da rota, nunca a URL com IDs/consulta): volume, erros, latência p50/p95/p99, máximo;
 *  - requisições lentas recentes (rota, status, duração — sem corpo, cabeçalhos ou parâmetros);
 *  - processo: memória, CPU (média desde a última leitura), atraso do event loop, tempo no ar;
 *  - série por minuto (últimos 60 min) de volume, erros e latência média.
 * Tudo em memória e limitado; reinicia com o processo (é telemetria operacional, não histórico).
 */
type RouteStat = { count: number; errors: number; clientErrors: number; totalMs: number; maxMs: number; samples: number[] };
type MinuteBucket = { minute: number; count: number; errors: number; totalMs: number };
export type SlowRequest = { method: string; route: string; status: number; ms: number; at: string };

const SAMPLE_SIZE = 512;
const MAX_ROUTES = 600;

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};

export class RuntimeMetrics {
  readonly startedAt = new Date();
  private routes = new Map<string, RouteStat>();
  private minutes: MinuteBucket[] = [];
  private slow: SlowRequest[] = [];
  private inFlight = 0;
  private loop: IntervalHistogram;
  private lastCpu = process.cpuUsage();
  private lastCpuAt = performance.now();

  constructor(private readonly slowRequestMs = 1000) {
    this.loop = monitorEventLoopDelay({ resolution: 20 });
    this.loop.enable();
  }

  begin() {
    this.inFlight++;
  }

  record(method: string, route: string, status: number, ms: number) {
    this.inFlight = Math.max(0, this.inFlight - 1);
    const key = `${method} ${route}`;
    let s = this.routes.get(key);
    if (!s) {
      if (this.routes.size >= MAX_ROUTES) return; // rotas são finitas; proteção contra explosão de chaves
      s = { count: 0, errors: 0, clientErrors: 0, totalMs: 0, maxMs: 0, samples: [] };
      this.routes.set(key, s);
    }
    s.count++;
    s.totalMs += ms;
    if (ms > s.maxMs) s.maxMs = ms;
    if (status >= 500) s.errors++;
    else if (status >= 400) s.clientErrors++;
    // Reservatório: mantém uma amostra uniforme das durações para percentis estáveis.
    if (s.samples.length < SAMPLE_SIZE) s.samples.push(ms);
    else {
      const j = Math.floor(Math.random() * s.count);
      if (j < SAMPLE_SIZE) s.samples[j] = ms;
    }
    const minute = Math.floor(Date.now() / 60_000);
    let b = this.minutes[this.minutes.length - 1];
    if (!b || b.minute !== minute) {
      b = { minute, count: 0, errors: 0, totalMs: 0 };
      this.minutes.push(b);
      if (this.minutes.length > 60) this.minutes.shift();
    }
    b.count++;
    b.totalMs += ms;
    if (status >= 500) b.errors++;
    if (ms >= this.slowRequestMs && !/^\/api\/(changes|events)/.test(route)) {
      this.slow.unshift({ method, route, status, ms: Math.round(ms), at: new Date().toISOString() });
      if (this.slow.length > 50) this.slow.length = 50;
    }
  }

  process() {
    const mem = process.memoryUsage();
    const now = performance.now();
    const cpu = process.cpuUsage(this.lastCpu);
    const elapsedMs = Math.max(1, now - this.lastCpuAt);
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = now;
    const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
    const ms = (ns: number) => Math.round((ns / 1e6) * 10) / 10;
    const out = {
      uptimeSec: Math.round(process.uptime()),
      memory: { rssMb: mb(mem.rss), heapUsedMb: mb(mem.heapUsed), heapTotalMb: mb(mem.heapTotal), externalMb: mb(mem.external), arrayBuffersMb: mb(mem.arrayBuffers) },
      // Percentual de um núcleo usado pelo processo desde a leitura anterior.
      cpuPercent: Math.round(((cpu.user + cpu.system) / 1000 / elapsedMs) * 1000) / 10,
      eventLoop: { meanMs: ms(this.loop.mean), p50Ms: ms(this.loop.percentile(50)), p99Ms: ms(this.loop.percentile(99)), maxMs: ms(this.loop.max) },
      inFlight: this.inFlight,
      node: process.version,
    };
    this.loop.reset();
    return out;
  }

  requests() {
    const routes = [...this.routes.entries()].map(([key, s]) => ({
      route: key,
      count: s.count,
      errors: s.errors,
      clientErrors: s.clientErrors,
      avgMs: Math.round((s.totalMs / s.count) * 10) / 10,
      p50Ms: pct(s.samples, 50),
      p95Ms: pct(s.samples, 95),
      p99Ms: pct(s.samples, 99),
      maxMs: Math.round(s.maxMs),
    }));
    const total = routes.reduce((a, r) => a + r.count, 0);
    const errors = routes.reduce((a, r) => a + r.errors, 0);
    return {
      total,
      errors,
      errorRate: total ? Math.round((errors / total) * 10_000) / 100 : 0,
      slowest: [...routes].sort((a, b) => b.p95Ms - a.p95Ms).slice(0, 15),
      busiest: [...routes].sort((a, b) => b.count - a.count).slice(0, 15),
      failing: routes.filter((r) => r.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 15),
      perMinute: this.minutes.map((m) => ({ at: new Date(m.minute * 60_000).toISOString(), count: m.count, errors: m.errors, avgMs: m.count ? Math.round(m.totalMs / m.count) : 0 })),
      recentSlow: [...this.slow],
      slowRequestMs: this.slowRequestMs,
    };
  }

  stop() {
    this.loop.disable();
  }
}

/** Liga a coleta aos ganchos do Fastify (todas as rotas, inclusive as públicas). */
export function instrumentApp(app: FastifyInstance, metrics: RuntimeMetrics) {
  app.addHook("onRequest", async (req) => {
    (req as { __t0?: number }).__t0 = performance.now();
    metrics.begin();
  });
  app.addHook("onResponse", async (req, reply) => {
    const t0 = (req as { __t0?: number }).__t0;
    if (t0 === undefined) return;
    // Padrão da rota (ex.: /api/workspace/conversations/:id): agrupa sem expor IDs ou consultas.
    const route = req.routeOptions?.url ?? "(sem rota)";
    metrics.record(req.method, route, reply.statusCode, performance.now() - t0);
  });
  app.addHook("onClose", async () => metrics.stop());
}
