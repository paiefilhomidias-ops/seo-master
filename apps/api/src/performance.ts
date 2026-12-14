import { statfs } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { asSystem, type Database, type QueryMonitor } from "@seo-master/db";
import type { AdminAuditLog, IntegrationMonitor } from "@seo-master/module-admin";
import type { PlatformAdmins } from "@seo-master/module-marketing";
import type { RuntimeMetrics } from "./perf";

/**
 * Admin → Desempenho (Bloco 32). Tudo aqui é MEDIDO: métricas do processo, consultas reais ao
 * banco, estado das filas lido das tabelas de trabalho, espaço em disco do sistema de arquivos,
 * custos registrados por chamada aos provedores. Nenhum valor é estimado ou simulado.
 */

/** Estados normalizados exibidos ao administrador. */
export type QueueState = "waiting" | "queued" | "running" | "done" | "failed" | "cancelled";
type QueueDef = { key: string; label: string; table: string; status: string; map: Record<string, QueueState>; activeWhere: string; ts: string };

const STD: Record<string, QueueState> = { queued: "queued", running: "running", done: "done", failed: "failed", cancelled: "cancelled" };
const QUEUES: QueueDef[] = [
  { key: "agent_tasks", label: "Tarefas do Agent Core (Sigma e agentes)", table: "agent_tasks", status: "status", map: { waiting: "waiting", queued: "queued", running: "running", awaiting_approval: "waiting", paused: "waiting", done: "done", failed: "failed", cancelled: "cancelled" }, activeWhere: "status in ('waiting','queued','running','awaiting_approval','paused')", ts: "updated_at" },
  { key: "chat", label: "Respostas de chat em geração", table: "agent_messages", status: "status", map: { generating: "running" }, activeWhere: "status = 'generating'", ts: "updated_at" },
  { key: "visual", label: "Imagens e vídeo (Visual Studio)", table: "visual_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "updated_at" },
  { key: "shorts", label: "Shorts (análise e renderização)", table: "shorts_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "created_at" },
  { key: "voice", label: "Narração (geração, montagem, transcrição)", table: "voice_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "updated_at" },
  { key: "voice_review", label: "Revisão de narração (análise de áudio)", table: "voice_reviews", status: "status", map: { ...STD, processing: "running" }, activeWhere: "status in ('queued','processing')", ts: "updated_at" },
  { key: "knowledge", label: "Documentos (Knowledge Studio)", table: "kb_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "updated_at" },
  { key: "files", label: "Processamento de arquivos enviados", table: "files", status: "status", map: { pending: "queued", processing: "running", failed: "failed" }, activeWhere: "status in ('pending','processing')", ts: "updated_at" },
  { key: "spyseo", label: "Coletas do SpySEO", table: "spy_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "updated_at" },
  { key: "analytics", label: "Sincronização de dados (YouTube Analytics)", table: "yta_jobs", status: "status", map: STD, activeWhere: "status in ('queued','running')", ts: "updated_at" },
  { key: "automation", label: "Automações", table: "auto_executions", status: "status", map: { planning: "queued", queued: "queued", awaiting_approval: "waiting", paused: "waiting", running: "running", completed: "done", failed: "failed", cancelled: "cancelled" }, activeWhere: "status in ('planning','queued','awaiting_approval','running','paused')", ts: "updated_at" },
  { key: "telegram", label: "Envios do Telegram", table: "telegram_outbox", status: "status", map: { pending: "queued", sent: "done", failed: "failed", skipped: "cancelled" }, activeWhere: "status = 'pending'", ts: "created_at" },
];

/** Trabalho em andamento há mais que isto aparece como "lento". */
const SLOW_RUNNING_SEC = 15 * 60;

export type PerformanceDeps = {
  db: Database;
  metrics: RuntimeMetrics;
  queries: QueryMonitor;
  pool: (() => { total: number; idle: number; waiting: number; max: number }) | null;
  dataDir: string;
  embeddedDb: boolean;
  integrations: IntegrationMonitor;
  admins: PlatformAdmins;
  audit: AdminAuditLog;
};

export class PerformanceService {
  constructor(private readonly d: PerformanceDeps) {}

  async queues() {
    return asSystem(this.d.db, async (tx) => {
      const out = [];
      for (const q of QUEUES) {
        // Nomes de tabela/coluna são constantes deste arquivo (nunca entrada do usuário).
        const active = (await tx.execute(
          sql.raw(`select ${q.status} as status, count(*)::int as n, coalesce(extract(epoch from now() - min(${q.ts}))::int, 0) as oldest_sec,
                   (count(*) filter (where now() - ${q.ts} > interval '${SLOW_RUNNING_SEC} seconds'))::int as slow
                   from ${q.table} where ${q.activeWhere} group by ${q.status}`),
        )) as unknown as { rows: { status: string; n: number; oldest_sec: number; slow: number }[] };
        const recent = (await tx.execute(
          sql.raw(`select ${q.status} as status, count(*)::int as n from ${q.table}
                   where ${q.ts} > now() - interval '24 hours' and not (${q.activeWhere}) group by ${q.status}`),
        )) as unknown as { rows: { status: string; n: number }[] };
        const counts: Record<QueueState, number> = { waiting: 0, queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
        let oldestSec = 0;
        let slow = 0;
        for (const r of active.rows) {
          counts[q.map[r.status] ?? "running"] += Number(r.n);
          oldestSec = Math.max(oldestSec, Number(r.oldest_sec));
          slow += Number(r.slow);
        }
        for (const r of recent.rows) counts[q.map[r.status] ?? "done"] += Number(r.n);
        out.push({ key: q.key, label: q.label, counts, oldestActiveSec: oldestSec, slow });
      }
      // Fila de eventos de domínio (outbox): ainda não publicados.
      const ev = (await tx.execute(sql`select count(*)::int as n, coalesce(extract(epoch from now() - min(created_at))::int, 0) as oldest_sec from domain_events where published_at is null`)) as unknown as { rows: { n: number; oldest_sec: number }[] };
      return { slowAfterSec: SLOW_RUNNING_SEC, queues: out, outbox: { pending: Number(ev.rows[0]?.n ?? 0), oldestSec: Number(ev.rows[0]?.oldest_sec ?? 0) } };
    });
  }

  async storage() {
    let disk: { totalGb: number; freeGb: number; usedPercent: number } | null = null;
    try {
      const s = await statfs(this.d.dataDir);
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      disk = { totalGb: Math.round((total / 1e9) * 10) / 10, freeGb: Math.round((free / 1e9) * 10) / 10, usedPercent: total ? Math.round(((total - free) / total) * 1000) / 10 : 0 };
    } catch {
      disk = null;
    }
    return asSystem(this.d.db, async (tx) => {
      const dbSize = (await tx.execute(sql`select pg_database_size(current_database())::bigint as b`)) as unknown as { rows: { b: string | number }[] };
      const files = (await tx.execute(sql`select count(*)::int as n, coalesce(sum(size), 0)::bigint as b,
          (count(*) filter (where deleted_at is not null))::int as trashed, coalesce(sum(size) filter (where deleted_at is not null), 0)::bigint as trashed_b from files`)) as unknown as { rows: { n: number; b: string; trashed: number; trashed_b: string }[] };
      const tables = (await tx.execute(sql`select relname as name, pg_total_relation_size(c.oid)::bigint as b from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' order by pg_total_relation_size(c.oid) desc limit 8`)) as unknown as { rows: { name: string; b: string }[] };
      const mb = (v: string | number) => Math.round((Number(v) / 1048576) * 10) / 10;
      const f = files.rows[0]!;
      return {
        dataDir: { disk },
        database: { kind: this.d.embeddedDb ? "embarcado (PGlite)" : "Postgres", sizeMb: mb(dbSize.rows[0]?.b ?? 0), largestTables: tables.rows.map((t) => ({ name: t.name, sizeMb: mb(t.b) })) },
        files: { count: Number(f.n), sizeMb: mb(f.b), inTrash: Number(f.trashed), inTrashMb: mb(f.trashed_b) },
      };
    });
  }

  /** Custos externos REGISTRADOS por chamada (usage_events) — separados dos créditos internos. */
  async costs() {
    return asSystem(this.d.db, async (tx) => {
      const rows = (await tx.execute(sql`select provider,
          coalesce(sum(cost_micro_usd) filter (where created_at > now() - interval '24 hours'), 0)::bigint as d1,
          coalesce(sum(cost_micro_usd), 0)::bigint as d30,
          coalesce(sum(cost_micro_usd) filter (where exempt), 0)::bigint as owner30,
          (count(*) filter (where created_at > now() - interval '24 hours'))::int as calls1,
          count(*)::int as calls30
        from usage_events where created_at > now() - interval '30 days' group by provider order by 3 desc`)) as unknown as { rows: { provider: string; d1: string; d30: string; owner30: string; calls1: number; calls30: number }[] };
      const usd = (v: string) => Math.round(Number(v) / 10_000) / 100;
      const failures = (await tx.execute(sql`select coalesce(provider, '—') as provider, coalesce(error_code, 'erro') as code, count(*)::int as n
          from agent_runs where status = 'failed' and created_at > now() - interval '24 hours' group by 1, 2 order by 3 desc limit 15`)) as unknown as { rows: { provider: string; code: string; n: number }[] };
      const runs = (await tx.execute(sql`select (count(*) filter (where status = 'running'))::int as running,
          (count(*) filter (where status = 'failed' and created_at > now() - interval '24 hours'))::int as failed24,
          (count(*) filter (where created_at > now() - interval '24 hours'))::int as total24,
          coalesce(percentile_cont(0.95) within group (order by duration_ms) filter (where created_at > now() - interval '24 hours' and duration_ms is not null), 0)::int as p95ms
          from agent_runs where status = 'running' or created_at > now() - interval '24 hours'`)) as unknown as { rows: { running: number; failed24: number; total24: number; p95ms: number }[] };
      return {
        byProvider: rows.rows.map((r) => ({ provider: r.provider, usd24h: usd(r.d1), usd30d: usd(r.d30), ownerUsd30d: usd(r.owner30), calls24h: Number(r.calls1), calls30d: Number(r.calls30) })),
        agentRuns: { running: Number(runs.rows[0]?.running ?? 0), last24h: Number(runs.rows[0]?.total24 ?? 0), failed24h: Number(runs.rows[0]?.failed24 ?? 0), p95Ms24h: Number(runs.rows[0]?.p95ms ?? 0) },
        failures24h: failures.rows.map((f) => ({ provider: f.provider, code: f.code, count: Number(f.n) })),
      };
    });
  }

  async integrations() {
    const list = await this.d.integrations.list();
    return list
      .filter((i) => i.state !== "not_integrated")
      .map((i) => ({ id: i.id, name: i.name, state: i.state, lastCheckAt: i.lastCheck?.at ?? null, latencyMs: i.lastCheck?.latencyMs ?? null, recentErrors: i.recentErrors.length, lastError: i.recentErrors[0]?.message ?? null, circuit: i.circuit ? { state: i.circuit.state, consecutiveFailures: i.circuit.consecutiveFailures } : null }));
  }

  async snapshot() {
    const [queues, storage, costs, integrations] = await Promise.all([this.queues(), this.storage(), this.costs(), this.integrations()]);
    return {
      at: new Date().toISOString(),
      startedAt: this.d.metrics.startedAt.toISOString(),
      process: this.d.metrics.process(),
      requests: this.d.metrics.requests(),
      database: { ...this.d.queries.snapshot(15), pool: this.d.pool ? this.d.pool() : null },
      queues,
      storage,
      costs,
      integrations,
    };
  }

  resetCounters() {
    this.d.queries.reset();
  }
}

export function registerPerformanceRoutes(app: FastifyInstance, deps: { service: PerformanceService; admins: PlatformAdmins; audit: AdminAuditLog; getUserId: (req: FastifyRequest) => string }) {
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      return await deps.admins.require(deps.getUserId(req), "recovery");
    } catch (e) {
      reply.code(403).send({ error: { code: "forbidden", message: (e as Error).message } });
      return null;
    }
  };
  app.get("/admin/performance", async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return deps.service.snapshot();
  });
  app.post("/admin/performance/reset", async (req, reply) => {
    const a = await guard(req, reply);
    if (!a) return reply;
    z.object({}).passthrough().parse(req.body ?? {});
    deps.service.resetCounters();
    await deps.audit.append({ actorUserId: a.userId, actorRole: a.role, action: "performance.reset", targetType: "platform", targetId: "query_monitor", summary: "Estatísticas de consultas zeradas para nova medição." });
    return { ok: true };
  });
}
