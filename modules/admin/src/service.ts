import { eq, isNull, and, sql } from "drizzle-orm";
import { asSystem, users, type Database, type Tx } from "@seo-master/db";
import { MARKETPLACE_AGENTS, SYSTEM_AGENTS } from "@seo-master/agents";
import { DEFAULT_MODEL } from "@seo-master/ai";
import {
  ADMIN_LEVELS, COST_PROVIDER_LABEL, INTEGRATIONS, TOGGLEABLE_INTEGRATIONS, PlatformSettings, TOGGLEABLE_MODULES,
  type AdminAgentDTO, type AdminAgentsDTO, type AdminFinanceDTO, type AdminOverviewDTO, type AdminRole, type AdminRunDTO,
  type AdminUserDetailDTO, type AdminUserQuery, type AdminUserRowDTO, type IntegrationId, type MktPermission,
} from "@seo-master/contracts";
import type { PlatformAdmins, VerifiedAdmin } from "@seo-master/module-marketing";
import type { PlansService } from "@seo-master/module-plans";
import type { AdminAuditLog } from "./audit";
import { AdminError } from "./errors";
import type { Incidents, SecurityLog } from "./incidents";
import type { IntegrationMonitor } from "./integrations";
import type { Recovery } from "./recovery";
import type { SettingsService, SuspensionCache } from "./settings";

export type AdminServiceDeps = {
  db: Database;
  admins: PlatformAdmins;
  audit: AdminAuditLog;
  incidents: Incidents;
  security: SecurityLog;
  settings: SettingsService;
  suspensions: SuspensionCache;
  integrations: IntegrationMonitor;
  recovery: Recovery;
  plans: PlansService;
  /** Proprietário da plataforma (PLATFORM_OWNER_USER_ID): isento de planos, créditos e limites. */
  ownerUserId: string | null;
  startedAt: Date;
  /** Invalida o cache de sessão de um usuário (suspensão vale na próxima requisição). */
  dropSessions?: (userId: string) => void;
};

type Row = Record<string, unknown>;
const rowsOf = <T = Row>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const ACTIVE_DAYS = 30;

/** Fornecedores de serviços (custo por uso) × infraestrutura (hospedagem, armazenamento). */
const INFRA_PROVIDERS = new Set(["storage", "hosting"]);

/**
 * Painel administrativo. Toda operação verifica no backend o nível e a permissão do
 * administrador; números vêm só do banco (ou das APIs oficiais via monitor de integrações);
 * dados privados dos usuários aparecem apenas como contagens.
 */
export class AdminService {
  constructor(readonly d: AdminServiceDeps) {}

  private sys<T>(fn: (tx: Tx) => Promise<T>) {
    return asSystem(this.d.db, fn);
  }

  /* ---------------- autorização e auditoria ---------------- */

  async require(userId: string, perm?: MktPermission): Promise<VerifiedAdmin> {
    try {
      return await this.d.admins.require(userId, perm);
    } catch (e) {
      if ((e as { code?: string }).code === "forbidden") throw new AdminError("forbidden", (e as Error).message);
      throw e;
    }
  }
  requireOwner(a: VerifiedAdmin) {
    if (a.role !== "owner") throw new AdminError("forbidden", "Somente o proprietário pode fazer isto.");
  }

  async log(a: VerifiedAdmin | null, action: string, target: { type: string; id: string } | null, summary: string, before?: unknown, after?: unknown, ipHash?: string | null) {
    await this.d.audit.append({ actorUserId: a?.userId ?? null, actorRole: a?.role ?? null, action, targetType: target?.type ?? null, targetId: target?.id ?? null, summary, before, after, ipHash: ipHash ?? null });
  }

  /** Política de segurança: motivo obrigatório em ações sensíveis. */
  private reason(r: string, what: string) {
    if (this.d.settings.current.security.requireReason && r.trim().length < 3) throw new AdminError("validation_error", `Informe o motivo para ${what} (exigido pela política de segurança).`);
    return r.trim();
  }

  /* ---------------- visão geral ---------------- */

  async overview(a: VerifiedAdmin, days = 30): Promise<AdminOverviewDTO> {
    const fin = a.permissions.financial;
    const since = new Date(Date.now() - days * 86_400_000);
    const activeSince = new Date(Date.now() - ACTIVE_DAYS * 86_400_000);
    const data = await this.sys(async (tx) => {
      const [u] = rowsOf(await tx.execute(sql`
        select count(*)::int as total,
               count(*) filter (where suspended_at is null and last_seen_at >= ${activeSince.toISOString()})::int as active,
               count(*) filter (where suspended_at is not null)::int as suspended,
               count(*) filter (where created_at >= ${since.toISOString()})::int as new
          from users`));
      const signups = rowsOf(await tx.execute(sql`select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as d, count(*)::int as c from users where created_at >= ${since.toISOString()} group by 1 order by 1`));
      const subs = rowsOf(await tx.execute(sql`select status, count(*)::int as c from billing_subscriptions s join workspaces w on w.id = s.workspace_id where w.kind = 'customer' group by status`));
      const byPlan = rowsOf(await tx.execute(sql`
        select coalesce(ps.name, pw.name, w.plan) as plan, count(*)::int as c
          from workspaces w
          left join billing_subscriptions s on s.workspace_id = w.id and s.status in ('active','past_due')
          left join billing_plans ps on ps.id = s.plan_id
          left join billing_plans pw on pw.slug = w.plan
         where w.kind = 'customer'
         group by 1 order by 2 desc`));
      const credits = rowsOf(await tx.execute(sql`select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as d, coalesce(sum(credits),0)::int as c from usage_events where created_at >= ${since.toISOString()} group by 1 order by 1`));
      const [runs] = rowsOf(await tx.execute(sql`select count(*)::int as runs, count(distinct agent_slug)::int as agents, count(*) filter (where status = 'failed')::int as failed from agent_runs where created_at >= ${since.toISOString()}`));
      const [work] = rowsOf(await tx.execute(sql`
        select (select count(*)::int from projects p join workspaces w on w.id = p.workspace_id where w.kind = 'customer') as projects,
               (select count(*)::int from work_tasks t join workspaces w on w.id = t.workspace_id where w.kind = 'customer') as tasks,
               (select count(*)::int from work_tasks t join workspaces w on w.id = t.workspace_id where w.kind = 'customer' and t.status in ('todo','in_progress')) as open`));
      const [cost] = rowsOf(await tx.execute(sql`select coalesce(sum(cost_micro_usd),0)::float8 as micro from usage_events where created_at >= ${since.toISOString()} and provider <> 'seo-master'`));
      const [conf] = rowsOf(await tx.execute(sql`select count(*)::int as c from provider_cost_entries where deleted_at is null`));
      return { u: u!, signups, subs, byPlan, credits, runs: runs!, work: work!, cost: cost!, conf: conf! };
    });
    const t0 = Date.now();
    let dbOk = true;
    try {
      await this.sys((tx) => tx.execute(sql`select 1`));
    } catch {
      dbOk = false;
    }
    const latency = Date.now() - t0;
    const revenue = await this.d.plans.revenue({ from: dayStr(since), to: dayStr(new Date()) });
    const payments = this.d.plans.d.stripe.configured;
    const sub = (s: string) => n(data.subs.find((x) => x.status === s)?.c);
    const counts = await this.d.incidents.counts();
    return {
      generatedAt: new Date().toISOString(),
      users: { total: n(data.u.total), active30d: n(data.u.active), inactive: n(data.u.total) - n(data.u.active) - n(data.u.suspended), suspended: n(data.u.suspended), newInPeriod: n(data.u.new), signupsByDay: data.signups.map((r) => ({ date: String(r.d), count: n(r.c) })) },
      subscriptions: { active: sub("active"), pastDue: sub("past_due"), canceled: sub("canceled") + sub("expired"), byPlan: data.byPlan.map((r) => ({ plan: String(r.plan), workspaces: n(r.c) })) },
      revenue: !fin
        ? { available: false, paidCents: null, currency: revenue.currency, reason: "Seu nível administrativo não inclui a permissão financeira." }
        : { available: payments || revenue.paidCents > 0, paidCents: revenue.paidCents, currency: revenue.currency, reason: payments ? null : "Pagamentos não configurados (STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET). Sem integração real, nenhuma receita é exibida." },
      credits: { consumed30d: data.credits.reduce((s, r) => s + n(r.c), 0), byDay: data.credits.map((r) => ({ date: String(r.d), credits: n(r.c) })) },
      agents: { distinctUsed30d: n(data.runs.agents), runs30d: n(data.runs.runs), failedRuns30d: n(data.runs.failed) },
      work: { projects: n(data.work.projects), tasks: n(data.work.tasks), openTasks: n(data.work.open) },
      costs: { estimatedUsd30d: fin ? Math.round((n(data.cost.micro) / 1e6) * 10_000) / 10_000 : null, confirmedEntries: n(data.conf.c), note: "Custo ESTIMADO pelo consumo medido × tabela de preços. Valores confirmados vêm das faturas lançadas em Financeiro." },
      integrations: await this.d.integrations.summary(),
      incidents: { ...counts, recent: (await this.d.incidents.list({ status: "open", limit: 5 })) },
      availability: { api: "ok", database: { ok: dbOk, latencyMs: latency }, uptimeSeconds: Math.floor((Date.now() - this.d.startedAt.getTime()) / 1000), lastRecovery: await this.d.recovery.lastRun(), lastBackupAt: await this.d.recovery.lastBackupAt() },
    };
  }

  /* ---------------- usuários ---------------- */

  private userRowsSql(where: ReturnType<typeof sql>, order: ReturnType<typeof sql>, limit: number, offset: number) {
    const activeSince = new Date(Date.now() - ACTIVE_DAYS * 86_400_000).toISOString();
    const since30 = activeSince;
    return sql`
      with base as (
        select u.id, u.name, u.email, u.created_at, u.last_seen_at, u.suspended_at, u.suspended_reason,
               (select w.id from workspaces w where w.created_by = u.id and w.kind = 'customer' order by w.created_at limit 1) as ws_id
          from users u)
      select b.*, w.name as ws_name,
             coalesce(ps.name, pw.name, w.plan, '—') as plan, s.status as sub_status,
             (select coalesce(sum(e.credits),0)::int from usage_events e where e.user_id = b.id and e.created_at >= ${since30}) as credits30,
             (select a.role from mkt_admins a where a.user_id = b.id and a.revoked_at is null) as admin_role,
             case when b.ws_id is null then false else app.billing_exempt(b.ws_id, ${this.d.ownerUserId}::uuid) end as exempt,
             case when b.suspended_at is not null then 'suspended' when b.last_seen_at >= ${activeSince} then 'active' else 'inactive' end as status,
             count(*) over() as total
        from base b
        left join workspaces w on w.id = b.ws_id
        left join billing_subscriptions s on s.workspace_id = b.ws_id
        left join billing_plans ps on ps.id = s.plan_id and s.status in ('active','past_due')
        left join billing_plans pw on pw.slug = w.plan
       where ${where}
       ${order}
       limit ${limit} offset ${offset}`;
  }

  private toRow(r: Row): AdminUserRowDTO {
    return {
      id: String(r.id), name: String(r.name), email: String(r.email), createdAt: iso(r.created_at)!, lastSeenAt: iso(r.last_seen_at),
      status: r.status as AdminUserRowDTO["status"], workspaceId: (r.ws_id as string | null) ?? null, workspaceName: (r.ws_name as string | null) ?? null,
      plan: String(r.plan), subscriptionStatus: (r.sub_status as string | null) ?? null, creditsConsumed30d: n(r.credits30),
      adminRole: (r.admin_role as AdminRole | null) ?? null, exempt: Boolean(r.exempt),
    };
  }

  async users(a: VerifiedAdmin, q: AdminUserQuery) {
    void a;
    const activeSince = new Date(Date.now() - ACTIVE_DAYS * 86_400_000).toISOString();
    const conds = [sql`true`];
    if (q.q) conds.push(sql`(b.email ilike ${`%${q.q}%`} or b.name ilike ${`%${q.q}%`} or b.id::text = ${q.q})`);
    if (q.status === "suspended") conds.push(sql`b.suspended_at is not null`);
    if (q.status === "active") conds.push(sql`b.suspended_at is null and b.last_seen_at >= ${activeSince}`);
    if (q.status === "inactive") conds.push(sql`b.suspended_at is null and (b.last_seen_at is null or b.last_seen_at < ${activeSince})`);
    if (q.plan) conds.push(sql`(w.plan = ${q.plan} or ps.slug = ${q.plan})`);
    const where = sql.join(conds, sql` and `);
    const rows = rowsOf(await this.sys((tx) => tx.execute(this.userRowsSql(where, sql`order by b.created_at desc`, q.pageSize, (q.page - 1) * q.pageSize))));
    return { total: n(rows[0]?.total), page: q.page, pageSize: q.pageSize, items: rows.map((r) => this.toRow(r)) };
  }

  async user(a: VerifiedAdmin, userId: string, ipHash?: string | null): Promise<AdminUserDetailDTO> {
    const [r] = rowsOf(await this.sys((tx) => tx.execute(this.userRowsSql(sql`b.id = ${userId}`, sql``, 1, 0))));
    if (!r) throw new AdminError("not_found", "Usuário não encontrado.");
    const row = this.toRow(r);
    const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
    // Só contagens, nos workspaces de cliente que o usuário criou. Nenhum título, conteúdo ou arquivo.
    const detail = await this.sys(async (tx) => {
      const [c] = rowsOf(await tx.execute(sql`
        with ws as (select id from workspaces where created_by = ${userId} and kind = 'customer')
        select (select count(*)::int from projects where workspace_id in (select id from ws)) as projects,
               (select count(*)::int from work_tasks where workspace_id in (select id from ws)) as tasks,
               (select count(*)::int from agent_hires where workspace_id in (select id from ws) and status = 'active') as hires,
               (select count(*)::int from custom_agents where workspace_id in (select id from ws) and deleted_at is null) as custom,
               (select count(*)::int from agent_teams where workspace_id in (select id from ws) and status <> 'archived') as teams,
               (select count(*)::int from files where workspace_id in (select id from ws) and deleted_at is null) as files,
               (select coalesce(sum(size),0)::float8 from files where workspace_id in (select id from ws) and deleted_at is null) as bytes,
               (select count(*)::int from agent_runs where user_id = ${userId} and created_at >= ${since30}) as runs,
               (select coalesce(sum(balance),0)::int from credit_wallets where workspace_id in (select id from ws)) as balance`));
      const used = rowsOf(await tx.execute(sql`select agent_slug, agent_kind, count(*)::int as c from agent_runs where user_id = ${userId} and created_at >= ${since30} group by 1,2 order by 3 desc limit 30`));
      return { c: c!, used };
    });
    const names = new Map([...MARKETPLACE_AGENTS, ...SYSTEM_AGENTS].map((x) => [x.slug, x.name]));
    const agentsUsed: { slug: string; name: string; runs: number }[] = [];
    let custom = 0;
    for (const u of detail.used) {
      if (u.agent_kind === "custom") custom += n(u.c);
      else agentsUsed.push({ slug: String(u.agent_slug), name: names.get(String(u.agent_slug)) ?? String(u.agent_slug), runs: n(u.c) });
    }
    if (custom) agentsUsed.push({ slug: "custom", name: "Agentes personalizados (privados)", runs: custom });
    const adminRow = row.adminRole ? (await this.d.admins.list()).find((x) => x.userId === userId) : null;
    await this.log(a, "user.view", { type: "user", id: userId }, `Consultou o cadastro de ${row.email}`, undefined, undefined, ipHash);
    return {
      ...row,
      suspendedAt: iso(r.suspended_at), suspendedReason: (r.suspended_reason as string | null) ?? null, balance: n(detail.c.balance),
      counts: { projects: n(detail.c.projects), tasks: n(detail.c.tasks), agentsHired: n(detail.c.hires), customAgents: n(detail.c.custom), teams: n(detail.c.teams), files: n(detail.c.files), storageMb: Math.round((n(detail.c.bytes) / 1_048_576) * 10) / 10, agentRuns30d: n(detail.c.runs) },
      agentsUsed,
      adminPermissions: adminRow ? adminRow.permissions : null,
      history: (await this.d.audit.list({ targetId: userId, limit: 50 })).filter((h) => h.action !== "user.view"),
    };
  }

  /** Quem pode agir sobre quem: nunca sobre si, nunca sobre o proprietário, só sobre níveis abaixo do próprio. */
  private async assertCanManage(a: VerifiedAdmin, userId: string) {
    if (a.userId === userId) throw new AdminError("forbidden", "Você não pode suspender ou reativar a própria conta.");
    if (this.d.ownerUserId && userId === this.d.ownerUserId) throw new AdminError("forbidden", "A conta do proprietário não pode ser suspensa.");
    const role = await this.d.admins.roleOf(userId);
    if (role === "owner") throw new AdminError("forbidden", "Donos da plataforma não podem ser suspensos pelo painel.");
    if (role && ADMIN_LEVELS[role].rank >= ADMIN_LEVELS[a.role].rank) throw new AdminError("forbidden", "Você só pode agir sobre contas de nível administrativo inferior ao seu.");
  }

  async suspend(a: VerifiedAdmin, userId: string, input: { reason: string }, ipHash?: string | null) {
    await this.assertCanManage(a, userId);
    const reason = this.reason(input.reason, "suspender a conta");
    const res = await this.sys(async (tx) => {
      const [cur] = await tx.select().from(users).where(eq(users.id, userId));
      if (!cur) throw new AdminError("not_found", "Usuário não encontrado.");
      if (cur.suspendedAt) throw new AdminError("conflict", "A conta já está suspensa.");
      const [after] = await tx.update(users).set({ suspendedAt: new Date(), suspendedReason: reason, suspendedBy: a.userId }).where(and(eq(users.id, userId), isNull(users.suspendedAt))).returning();
      return { cur, after: after! };
    });
    await this.d.suspensions.reload();
    this.d.dropSessions?.(userId);
    await this.log(a, "user.suspend", { type: "user", id: userId }, `Suspendeu ${res.cur.email}${reason ? ` — ${reason}` : ""}`, { suspended: false }, { suspended: true, reason }, ipHash);
    await this.d.security.record({ kind: "account_suspended", severity: "warning", userId, detail: `Suspensa por ${a.userId}${reason ? `: ${reason}` : ""}` });
    return { ok: true, suspendedAt: res.after.suspendedAt!.toISOString() };
  }

  async reactivate(a: VerifiedAdmin, userId: string, input: { reason: string }, ipHash?: string | null) {
    await this.assertCanManage(a, userId);
    const reason = this.reason(input.reason, "reativar a conta");
    const cur = await this.sys(async (tx) => {
      const [cur] = await tx.select().from(users).where(eq(users.id, userId));
      if (!cur) throw new AdminError("not_found", "Usuário não encontrado.");
      if (!cur.suspendedAt) throw new AdminError("conflict", "A conta não está suspensa.");
      await tx.update(users).set({ suspendedAt: null, suspendedReason: null, suspendedBy: null }).where(eq(users.id, userId));
      return cur;
    });
    await this.d.suspensions.reload();
    await this.log(a, "user.reactivate", { type: "user", id: userId }, `Reativou ${cur.email}${reason ? ` — ${reason}` : ""}`, { suspended: true, reason: cur.suspendedReason }, { suspended: false }, ipHash);
    await this.d.security.record({ kind: "account_reactivated", severity: "info", userId, detail: `Reativada por ${a.userId}` });
    return { ok: true };
  }

  /* ---------------- planos e assinaturas ---------------- */

  async subscriptions(a: VerifiedAdmin) {
    void a;
    return this.sys(async (tx) => {
      const subs = rowsOf(await tx.execute(sql`
        select s.id, s.status, s.provider, s.period_start, s.period_end, s.cancel_at_period_end, s.created_at, p.name as plan, w.name as ws, u.email
          from billing_subscriptions s join billing_plans p on p.id = s.plan_id join workspaces w on w.id = s.workspace_id join users u on u.id = w.created_by
         where w.kind = 'customer' order by s.created_at desc limit 300`));
      const pays = rowsOf(await tx.execute(sql`
        select b.id, b.kind, b.status, b.amount_cents, b.currency, b.description, b.created_at, b.paid_at, b.invoice_number, b.failure_reason, u.email
          from billing_payments b left join users u on u.id = b.user_id order by b.created_at desc limit 300`));
      return {
        paymentsConfigured: this.d.plans.d.stripe.configured,
        subscriptions: subs.map((s) => ({ id: String(s.id), status: String(s.status), provider: String(s.provider), plan: String(s.plan), workspace: String(s.ws), owner: String(s.email), periodStart: iso(s.period_start), periodEnd: iso(s.period_end), cancelAtPeriodEnd: Boolean(s.cancel_at_period_end), createdAt: iso(s.created_at) })),
        payments: pays.map((p) => ({ id: String(p.id), kind: String(p.kind), status: String(p.status), amountCents: n(p.amount_cents), currency: String(p.currency), description: String(p.description), createdAt: iso(p.created_at), paidAt: iso(p.paid_at), invoiceNumber: (p.invoice_number as string | null) ?? null, failureReason: (p.failure_reason as string | null) ?? null, user: (p.email as string | null) ?? null })),
      };
    });
  }

  /* ---------------- financeiro (4 blocos separados) ---------------- */

  async finance(a: VerifiedAdmin, q: { from?: string; to?: string }): Promise<AdminFinanceDTO> {
    void a;
    const [rev, costs, expenses] = await Promise.all([this.d.plans.revenue(q), this.d.plans.providerCosts(q), this.d.plans.confirmedCosts()]);
    const start = `${rev.from}T00:00:00Z`;
    const end = new Date(new Date(`${rev.to}T00:00:00Z`).getTime() + 86_400_000).toISOString();
    const x = await this.sys(async (tx) => {
      const [pc] = rowsOf(await tx.execute(sql`select count(*)::int as c from billing_payments where status = 'paid' and paid_at >= ${start} and paid_at < ${end}`));
      const [cr] = rowsOf(await tx.execute(sql`select coalesce(sum(credits),0)::int as c from usage_events where created_at >= ${start} and created_at < ${end}`));
      const [gr] = rowsOf(await tx.execute(sql`select coalesce(sum(granted),0)::int as c from credit_lots where created_at >= ${start} and created_at < ${end}`));
      const byRes = rowsOf(await tx.execute(sql`select coalesce(resource,'outros') as r, coalesce(sum(credits),0)::int as c from usage_events where created_at >= ${start} and created_at < ${end} group by 1 having sum(credits) > 0 order by 2 desc`));
      const [st] = rowsOf(await tx.execute(sql`select coalesce(sum(size),0)::float8 as b from files where deleted_at is null`));
      const local = rowsOf(await tx.execute(sql`select model as r, count(*)::int as c from usage_events where provider = 'seo-master' and created_at >= ${start} and created_at < ${end} group by 1 order by 2 desc`));
      const byUser = rowsOf(await tx.execute(sql`select coalesce(u.email, 'sistema') as l, coalesce(sum(e.cost_micro_usd),0)::float8 as m, coalesce(sum(e.credits),0)::int as c from usage_events e left join users u on u.id = e.user_id where e.created_at >= ${start} and e.created_at < ${end} group by 1 having sum(e.cost_micro_usd) > 0 order by 2 desc limit 20`));
      // Nome de projeto é conteúdo do usuário: identificado só pelo código e pelo dono.
      const byProject = rowsOf(await tx.execute(sql`select e.project_id as p, coalesce(u.email,'—') as o, coalesce(sum(e.cost_micro_usd),0)::float8 as m, coalesce(sum(e.credits),0)::int as c from usage_events e left join workspaces w on w.id = e.workspace_id left join users u on u.id = w.created_by where e.project_id is not null and e.created_at >= ${start} and e.created_at < ${end} group by 1,2 order by 3 desc limit 20`));
      const byAgent = rowsOf(await tx.execute(sql`select case when agent_kind = 'custom' then 'custom' else agent_slug end as s, coalesce(sum(cost_micro_usd),0)::float8 as m, count(*)::int as c from agent_runs where created_at >= ${start} and created_at < ${end} group by 1 order by 2 desc limit 30`));
      return { pc: pc!, cr: cr!, gr: gr!, byRes, st: st!, local, byUser, byProject, byAgent };
    });
    const names = new Map([...MARKETPLACE_AGENTS, ...SYSTEM_AGENTS].map((d) => [d.slug, d.name]));
    const usd = (m: unknown) => Math.round((n(m) / 1e6) * 10_000) / 10_000;
    const inRange = (e: { periodStart: string; periodEnd: string }) => e.periodStart <= rev.to && e.periodEnd >= rev.from;
    return {
      from: rev.from, to: rev.to,
      revenue: { paidCents: rev.paidCents, refundedCents: rev.refundedCents, currency: rev.currency, payments: n(x.pc.c), source: this.d.plans.d.stripe.configured ? "Pagamentos confirmados pelo webhook assinado da Stripe." : "Stripe não configurado: não há receita registrada (nenhum valor é simulado)." },
      credits: { consumed: n(x.cr.c), granted: n(x.gr.c), byResource: x.byRes.map((r) => ({ resource: String(r.r), credits: n(r.c) })) },
      providers: costs.rows.filter((r) => !INFRA_PROVIDERS.has(r.provider)).map((r) => ({ provider: r.provider, label: r.label, operations: r.operations, estimatedUsd: r.estimatedUsd, ownerUsd: r.ownerUsd, confirmed: r.confirmed })),
      infrastructure: {
        confirmed: expenses.filter((e) => INFRA_PROVIDERS.has(e.provider) && inRange(e)).map((e) => ({ provider: (COST_PROVIDER_LABEL as Record<string, string>)[e.provider] ?? e.provider, service: e.service, amount: e.amount, currency: e.currency, period: `${e.periodStart} a ${e.periodEnd}` })),
        storageMb: Math.round((n(x.st.b) / 1_048_576) * 10) / 10,
        localProcessing: x.local.map((r) => ({ resource: String(r.r), operations: n(r.c) })),
      },
      estimates: {
        note: "Estimativas: consumo medido × tabela de preços de referência. NÃO são cobranças confirmadas; o valor real é o da fatura de cada fornecedor.",
        byUser: x.byUser.map((r) => ({ label: String(r.l), estimatedUsd: usd(r.m), credits: n(r.c) })),
        byProject: x.byProject.map((r) => ({ label: `Projeto ${String(r.p).slice(0, 8)} (${String(r.o)})`, estimatedUsd: usd(r.m), credits: n(r.c) })),
        byAgent: x.byAgent.map((r) => ({ label: r.s === "custom" ? "Agentes personalizados (privados)" : (names.get(String(r.s)) ?? String(r.s)), estimatedUsd: usd(r.m), runs: n(r.c) })),
      },
      expenses: expenses.map((e) => ({ id: e.id, provider: (COST_PROVIDER_LABEL as Record<string, string>)[e.provider] ?? e.provider, service: e.service, period: `${e.periodStart} a ${e.periodEnd}`, amount: e.amount, currency: e.currency, reference: e.reference })),
    };
  }

  /* ---------------- agentes e equipes ---------------- */

  async agents(a: VerifiedAdmin): Promise<AdminAgentsDTO> {
    void a;
    const since30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const disabled = new Set(this.d.settings.current.agents.disabled);
    const x = await this.sys(async (tx) => {
      const hires = rowsOf(await tx.execute(sql`select agent_slug as s, count(*)::int as c from agent_hires where status = 'active' and agent_slug is not null group by 1`));
      const runs = rowsOf(await tx.execute(sql`
        select agent_slug as s, count(*)::int as c, count(*) filter (where status = 'failed')::int as f, max(created_at) as last, coalesce(sum(cost_micro_usd),0)::float8 as m,
               (select r2.error from agent_runs r2 where r2.agent_slug = r.agent_slug and r2.status = 'failed' and r2.agent_kind <> 'custom' order by r2.created_at desc limit 1) as err
          from agent_runs r where created_at >= ${since30} and agent_kind <> 'custom' group by agent_slug`));
      const teamsUsing = rowsOf(await tx.execute(sql`select m.agent_slug as s, count(distinct m.team_id)::int as c from agent_team_members m join agent_teams t on t.id = m.team_id where t.status <> 'archived' group by 1`));
      const [custom] = rowsOf(await tx.execute(sql`select (select count(*)::int from custom_agents where deleted_at is null) as total, (select count(*)::int from agent_runs where agent_kind = 'custom' and created_at >= ${since30}) as runs`));
      const [teams] = rowsOf(await tx.execute(sql`select (select count(*)::int from agent_teams where status <> 'archived') as total, (select count(*)::int from agent_team_members) as members, (select count(*)::int from workflows where deleted_at is null) as wf, (select count(*)::int from workflow_runs where created_at >= ${since30}) as wfr`));
      const deps = rowsOf(await tx.execute(sql`
        select a.agent_slug as a, b.agent_slug as b, count(distinct a.team_id)::int as c
          from agent_team_members a join agent_team_members b on a.team_id = b.team_id and a.agent_slug < b.agent_slug
          join agent_teams t on t.id = a.team_id where t.status <> 'archived' group by 1,2 order by 3 desc limit 30`));
      return { hires, runs, teamsUsing, custom: custom!, teams: teams!, deps };
    });
    const marketplaceSlugs = new Set(MARKETPLACE_AGENTS.map((m) => m.slug));
    const all: AdminAgentDTO[] = [
      ...MARKETPLACE_AGENTS.map((d) => ({ d, origin: "marketplace" as const, module: null as string | null })),
      ...SYSTEM_AGENTS.map((d) => ({ d, origin: "system" as const, module: d.module })),
    ].map(({ d, origin, module }) => {
      const r = x.runs.find((y) => y.s === d.slug);
      return {
        slug: d.slug, name: d.name, origin, module, role: d.role, enabled: !disabled.has(d.slug), model: d.model?.primary ?? DEFAULT_MODEL,
        tools: d.tools.map((t) => ({ name: t.name, status: t.status })), integrations: d.listing?.integrations ?? [],
        hires: n(x.hires.find((y) => y.s === d.slug)?.c), runs30d: n(r?.c), failed30d: n(r?.f), lastRunAt: iso(r?.last),
        lastError: (r?.err as string | null) ?? null, estimatedUsd30d: Math.round((n(r?.m) / 1e6) * 10_000) / 10_000,
        teamsUsing: n(x.teamsUsing.find((y) => y.s === d.slug)?.c),
      };
    });
    const named = (s: string) => (marketplaceSlugs.has(s) || SYSTEM_AGENTS.some((y) => y.slug === s) ? s : "personalizado");
    return {
      agents: all,
      custom: { total: n(x.custom.total), runs30d: n(x.custom.runs) },
      teams: { total: n(x.teams.total), members: n(x.teams.members), workflows: n(x.teams.wf), workflowRuns30d: n(x.teams.wfr) },
      dependencies: x.deps.map((r) => ({ a: named(String(r.a)), b: named(String(r.b)), teams: n(r.c) })),
    };
  }

  async runs(a: VerifiedAdmin, q: { agent?: string; status?: string; limit?: number }): Promise<AdminRunDTO[]> {
    void a;
    const rows = rowsOf(await this.sys((tx) => tx.execute(sql`
      select id, created_at, case when agent_kind = 'custom' then 'personalizado' else agent_slug end as slug, module, status, model, duration_ms, error_code, error, cost_micro_usd
        from agent_runs
       where agent_kind <> 'custom' ${q.agent ? sql`and agent_slug = ${q.agent}` : sql``} ${q.status ? sql`and status = ${q.status}` : sql``}
       order by created_at desc limit ${Math.min(q.limit ?? 100, 300)}`)));
    return rows.map((r) => ({ id: String(r.id), at: iso(r.created_at)!, agentSlug: String(r.slug), module: String(r.module), status: String(r.status), model: (r.model as string | null) ?? null, durationMs: r.duration_ms === null ? null : n(r.duration_ms), errorCode: (r.error_code as string | null) ?? null, error: (r.error as string | null) ?? null, costUsd: n(r.cost_micro_usd) / 1e6 }));
  }

  /** Ativar/desativar um agente oficial (vale para novas contratações e execuções; o proprietário não é bloqueado). */
  async setAgentEnabled(a: VerifiedAdmin, slug: string, input: { enabled: boolean; reason: string; confirm: boolean }) {
    if (![...MARKETPLACE_AGENTS, ...SYSTEM_AGENTS].some((d) => d.slug === slug)) throw new AdminError("not_found", "Agente não encontrado no catálogo oficial.");
    if (slug === "sigma" && !input.enabled) throw new AdminError("validation_error", "O Sigma coordena os projetos e não pode ser desativado (desative o módulo Sigma, se necessário).");
    const cur = this.d.settings.current;
    const set = new Set(cur.agents.disabled);
    if (input.enabled) set.delete(slug);
    else set.add(slug);
    const next = PlatformSettings.parse({ ...cur, agents: { disabled: [...set] } });
    const r = await this.d.settings.update(a.userId, { settings: next, reason: input.reason, confirm: input.confirm });
    await this.log(a, input.enabled ? "agent.enable" : "agent.disable", { type: "agent", id: slug }, `${input.enabled ? "Ativou" : "Desativou"} o agente ${slug}${input.reason ? ` — ${input.reason}` : ""}`, { enabled: !input.enabled }, { enabled: input.enabled, settingsVersion: r.version });
    return { enabled: input.enabled, version: r.version };
  }

  /* ---------------- integrações ---------------- */

  integrationsList(a: VerifiedAdmin) {
    void a;
    return this.d.integrations.list();
  }
  async checkIntegration(a: VerifiedAdmin, id: string) {
    if (!(INTEGRATIONS as readonly string[]).includes(id)) throw new AdminError("not_found", "Integração desconhecida.");
    const r = await this.d.integrations.check(id as IntegrationId, a.userId);
    await this.log(a, "integration.check", { type: "integration", id }, `Verificou ${id}: ${r.state}`, undefined, { state: r.state, latencyMs: r.latencyMs });
    return r;
  }

  /**
   * Ativar/desativar uma integração de IA: aplicado no servidor (o roteador de
   * provedores e os adaptadores de imagem/voz deixam de chamar o provedor).
   * Registrado na auditoria e no histórico versionado das configurações.
   */
  async setIntegrationEnabled(a: VerifiedAdmin, id: string, input: { enabled: boolean; reason: string; confirm: boolean }) {
    if (!(TOGGLEABLE_INTEGRATIONS as readonly string[]).includes(id)) throw new AdminError("validation_error", "Esta integração não pode ser ativada/desativada pelo painel.");
    const cur = this.d.settings.current;
    const set = new Set(cur.integrations.disabled ?? []);
    if (input.enabled) set.delete(id);
    else set.add(id);
    const next = PlatformSettings.parse({ ...cur, integrations: { ...cur.integrations, disabled: [...set] } });
    const r = await this.d.settings.update(a.userId, { settings: next, reason: input.reason, confirm: input.confirm });
    await this.log(a, input.enabled ? "integration.enable" : "integration.disable", { type: "integration", id }, `${input.enabled ? "Ativou" : "Desativou"} a integração ${id}${input.reason ? ` — ${input.reason}` : ""}`, { enabled: !input.enabled }, { enabled: input.enabled, settingsVersion: r.version });
    return { enabled: input.enabled, version: r.version };
  }

  /* ---------------- configurações ---------------- */

  async settingsView(a: VerifiedAdmin) {
    void a;
    const cur = await this.d.settings.load();
    return { settings: cur.data, version: cur.version, modules: Object.entries(TOGGLEABLE_MODULES).map(([slug, m]) => ({ slug, label: m.label })), agents: [...MARKETPLACE_AGENTS, ...SYSTEM_AGENTS].filter((d) => d.slug !== "sigma").map((d) => ({ slug: d.slug, name: d.name })) };
  }

  async updateSettings(a: VerifiedAdmin, input: { settings: PlatformSettings; reason: string; confirm: boolean }, ipHash?: string | null) {
    const r = await this.d.settings.update(a.userId, input);
    await this.log(a, "settings.update", { type: "settings", id: String(r.version) }, `Configurações alteradas (versão ${r.version})${r.critical.length ? `: ${r.critical.join("; ")}` : ""}${input.reason ? ` — ${input.reason}` : ""}`, r.before, r.after, ipHash);
    return { version: r.version, settings: r.after };
  }

  async restoreSettings(a: VerifiedAdmin, version: number, input: { reason: string; confirm: boolean }, ipHash?: string | null) {
    const r = await this.d.settings.restore(a.userId, version, input.reason, input.confirm);
    await this.log(a, "settings.restore", { type: "settings", id: String(r.version) }, `Configurações revertidas para a versão ${version} (nova versão ${r.version})${input.reason ? ` — ${input.reason}` : ""}`, r.before, r.after, ipHash);
    return { version: r.version, settings: r.after };
  }

  /* ---------------- logs e incidentes ---------------- */

  async resolveIncident(a: VerifiedAdmin, id: string, resolution: string) {
    const r = await this.d.incidents.resolve(id, a.userId, resolution);
    if (!r) throw new AdminError("not_found", "Incidente não encontrado.");
    await this.log(a, "incident.resolve", { type: "incident", id }, `Resolveu o incidente "${r.before.message.slice(0, 120)}" — ${resolution}`, { status: r.before.status }, { status: "resolved", resolution });
    return { ok: true };
  }

  /* ---------------- recuperação ---------------- */

  async runRecovery(a: VerifiedAdmin) {
    const r = await this.d.recovery.run("manual", a.userId);
    await this.log(a, "recovery.run", { type: "recovery", id: r?.id ?? "-" }, `Executou a recuperação manual: ${r?.ok ? "sem falhas" : "com falhas"}`, undefined, r?.results.map((s) => ({ step: s.step, ok: s.ok, affected: s.affected })));
    return r;
  }

  async createBackup(a: VerifiedAdmin) {
    const b = await this.d.recovery.backup("manual", a.userId);
    await this.log(a, "backup.create", { type: "backup", id: b.id }, `Criou a cópia de segurança ${b.fileName}`, undefined, { sizeBytes: b.sizeBytes, sha256: b.sha256 });
    return b;
  }

  async downloadBackup(a: VerifiedAdmin, id: string, ipHash?: string | null) {
    this.requireOwner(a);
    const f = await this.d.recovery.backupFile(id);
    await this.log(a, "backup.download", { type: "backup", id }, `Baixou a cópia de segurança ${f.fileName}`, undefined, undefined, ipHash);
    return f;
  }
}
