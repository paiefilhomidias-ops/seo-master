import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { AIUsage } from "@seo-master/ai";
import {
  LIMIT_LABEL,
  PlanLimits,
  type BillingBlockDTO,
  type BillingResource,
  type BillingRules,
  type LimitUsageDTO,
  type SubStatus,
} from "@seo-master/contracts";
import {
  agentHires,
  asSystem,
  billingPacks,
  billingPlans,
  billingSettings,
  billingSubscriptions,
  creditHolds,
  creditWallets,
  files,
  projects,
  usageEvents,
  workspaces,
  type Database,
  type Tx,
} from "@seo-master/db";
import { costMicroUsd, creditsOf, defaultRules, inferResource, mergeRules } from "./rules";

export * from "./rules";

/* =====================================================================
 * Créditos, planos e limites (Bloco 25).
 *  - Planos, pacotes e tabelas ficam no banco (administráveis); nada de preço no código.
 *  - Carteira por conta (workspace) com lotes que vencem (créditos do plano no fim do período,
 *    pacotes conforme a validade) e reservas do custo previsto antes de cada operação.
 *  - Saldo só muda pelas funções do banco: o usuário reserva/libera/debita o próprio saldo;
 *    concessões, compras, estornos e ajustes são do sistema.
 *  - Conta do proprietário (PLATFORM_OWNER_USER_ID + dono ativo da plataforma): sem créditos nem
 *    limites internos — mas o custo dos provedores continua sendo registrado.
 * ===================================================================== */

export type PlanRow = typeof billingPlans.$inferSelect;
export type PlanId = string;

const MAX = Number.MAX_SAFE_INTEGER;
const RESOURCE_LIMIT: Partial<Record<BillingResource, keyof PlanLimits>> = {
  text: "aiCredits",
  research: "aiCredits",
  image: "images",
  thumbnail: "images",
  audio: "audios",
  voice: "audios",
  video: "videos",
  automation: "automations",
};

/** Bloqueio por créditos, limite, agente, módulo ou assinatura (mensagem pronta para o usuário). */
export class InsufficientCreditsError extends Error {
  readonly code = "insufficient_credits" as const;
  constructor(
    readonly balance: number,
    readonly block: BillingBlockDTO = { kind: "credits", message: "Créditos insuficientes.", limit: null, used: null, max: null, renewsAt: null, alternatives: [] },
  ) {
    super(block.kind === "credits" && block.message === "Créditos insuficientes." ? "Créditos insuficientes. Aguarde a renovação ou compre créditos adicionais para continuar usando os agentes." : block.message);
  }
}

export type ChargeMeta = {
  purpose: string;
  refType?: string;
  refId?: string;
  agentSlug?: string | null;
  hireId?: string | null;
  /** Tarefa do Sigma associada ao consumo. */
  taskKey?: string | null;
  resource?: BillingResource;
  projectId?: string | null;
  /** Reserva feita antes da operação (liquidada aqui). */
  holdId?: string | null;
  /** Evita cobrança duplicada da mesma operação. */
  idempotencyKey?: string | null;
};

export type SpendCheck = { resource?: BillingResource; estimate?: number; agentSlug?: string | null; feature?: string };
export type ReserveInput = { resource: BillingResource; estimate: number; purpose: string; agentSlug?: string | null; projectId?: string | null; key?: string | null };

/** Interface usada pelos módulos para verificar, reservar e cobrar o uso. */
export interface CreditGate {
  assertCanSpend(tx: Tx, workspaceId: string, need?: SpendCheck): Promise<void>;
  charge(tx: Tx, actor: { userId: string; workspaceId: string }, usage: AIUsage, meta: ChargeMeta): Promise<number>;
  /** Créditos já consumidos hoje por um agente contratado (limites do agente). */
  hireUsageToday(tx: Tx, hireId: string): Promise<number>;
  reserve?(tx: Tx, actor: { userId: string; workspaceId: string }, input: ReserveInput): Promise<string | null>;
  release?(tx: Tx, holdId: string, reason: string): Promise<void>;
  estimate?(usage: AIUsage, resource: BillingResource): number;
  /** Conta isenta (proprietário principal): sem créditos internos; custos externos continuam registrados. */
  isExempt?(tx: Tx, workspaceId: string): Promise<boolean>;
  /** Operações sem custo de provedor (renderização, processamento, automações): créditos fixos da tabela. */
  chargeOperation?(tx: Tx, actor: { userId: string; workspaceId: string }, resource: BillingResource, meta: ChargeMeta & { quantity?: number }): Promise<number>;
}

/** Regras correntes (para estimativas síncronas fora de transação). */
let current: BillingRules = defaultRules();

/** Regras correntes (última leitura do banco; padrões antes da primeira). */
export function currentRules() {
  return current;
}

/** Créditos de uma chamada pelas regras correntes (estimativas para exibição). */
export function creditsFor(usage: { inputTokens: number; outputTokens: number; model?: string; provider?: string }, resource?: BillingResource) {
  const u = { provider: usage.provider ?? "", model: usage.model ?? "", inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  const r = resource ?? inferResource(u, "");
  return creditsOf(current.rates[r], costMicroUsd(current, u));
}
export function estimateCredits(model: string, inputTokens: number, outputTokens: number) {
  return creditsFor({ model, inputTokens, outputTokens });
}

const dt = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : null);
const monthBounds = (now: Date) => {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
};

export type Account = {
  plan: PlanRow;
  status: SubStatus;
  /** Assinatura paga existente (mesmo cancelada), para exibir. */
  sub: typeof billingSubscriptions.$inferSelect | null;
  period: { start: Date; end: Date };
  renewsAt: Date | null;
  exempt: boolean;
};

export class CreditService implements CreditGate {
  private cache: { at: number; plans: PlanRow[]; packs: (typeof billingPacks.$inferSelect)[]; rules: BillingRules } | null = null;
  private exemptCache = new Map<string, { v: boolean; at: number }>();
  readonly ownerUserId: string | null;

  constructor(
    private readonly db: Database,
    opts: { ownerUserId?: string | null } = {},
  ) {
    this.ownerUserId = opts.ownerUserId && /^[0-9a-f-]{36}$/i.test(opts.ownerUserId) ? opts.ownerUserId : null;
  }

  /* ---------------- Configuração (cache curto, invalidado pelo administrador) ---------------- */

  invalidate() {
    this.cache = null;
    this.exemptCache.clear();
  }

  async config(tx: Tx) {
    if (this.cache && Date.now() - this.cache.at < 5_000) return this.cache;
    const plans = await tx.select().from(billingPlans).orderBy(asc(billingPlans.sort));
    const packs = await tx.select().from(billingPacks).orderBy(asc(billingPacks.sort));
    const [s] = await tx.select().from(billingSettings).where(eq(billingSettings.id, "main"));
    const rules = mergeRules(s?.data);
    current = rules;
    this.cache = { at: Date.now(), plans, packs, rules };
    return this.cache;
  }

  async rules(tx: Tx) {
    return (await this.config(tx)).rules;
  }

  defaultPlan(plans: PlanRow[]) {
    const d = plans.find((p) => p.isDefault && p.status === "active") ?? plans.find((p) => p.isDefault);
    if (!d) throw new Error("Nenhum plano padrão configurado (billing_plans.is_default).");
    return d;
  }

  /** Conta isenta: workspace interno da plataforma ou conta do proprietário (verificado no banco). */
  async isExempt(tx: Tx, workspaceId: string) {
    const c = this.exemptCache.get(workspaceId);
    if (c && Date.now() - c.at < 60_000) return c.v;
    const r = (await tx.execute(sql`select app.billing_exempt(${workspaceId}::uuid, ${this.ownerUserId}::uuid) as v`)) as unknown as { rows?: { v: boolean }[] } | { v: boolean }[];
    const rows = Array.isArray(r) ? r : (r.rows ?? []);
    const v = Boolean(rows[0]?.v);
    this.exemptCache.set(workspaceId, { v, at: Date.now() });
    return v;
  }

  /** Plano efetivo, situação e período atual. */
  async account(tx: Tx, workspaceId: string, now = new Date()): Promise<Account> {
    const { plans } = await this.config(tx);
    const def = this.defaultPlan(plans);
    const exempt = await this.isExempt(tx, workspaceId);
    const [sub] = await tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, workspaceId));
    const effective = sub && (sub.status === "active" || sub.status === "past_due") ? plans.find((p) => p.id === sub.planId) : null;
    if (effective && sub) {
      return { plan: effective, status: sub.status, sub, period: { start: sub.periodStart, end: sub.periodEnd }, renewsAt: sub.cancelAtPeriodEnd ? null : sub.periodEnd, exempt };
    }
    const m = monthBounds(now);
    return { plan: def, status: "active", sub: sub ?? null, period: m, renewsAt: m.end, exempt };
  }

  /** Compatibilidade (Marketplace): nome, créditos por período e agentes ativos. */
  async planOf(tx: Tx, workspaceId: string) {
    const a = await this.account(tx, workspaceId);
    const lim = PlanLimits.parse(a.plan.limits ?? {});
    return {
      id: a.plan.slug,
      name: a.exempt ? `${a.plan.name} (proprietário: ilimitado)` : a.plan.name,
      monthlyCredits: a.plan.credits,
      maxActiveAgents: a.exempt ? MAX : (lim.activeAgents ?? MAX),
    };
  }

  /* ---------------- Saldo ---------------- */

  async balance(tx: Tx, workspaceId: string): Promise<number> {
    const [w] = await tx.select({ b: creditWallets.balance }).from(creditWallets).where(eq(creditWallets.workspaceId, workspaceId));
    return w?.b ?? 0;
  }

  async held(tx: Tx, workspaceId: string) {
    const [r] = await tx
      .select({ n: sql<number>`coalesce(sum(${creditHolds.amount}), 0)::int` })
      .from(creditHolds)
      .where(and(eq(creditHolds.workspaceId, workspaceId), eq(creditHolds.status, "held"), sql`${creditHolds.expiresAt} > now()`));
    return r?.n ?? 0;
  }

  /** Uso de cada limite do plano no período. */
  async limitUsage(tx: Tx, workspaceId: string, acc?: Account): Promise<LimitUsageDTO[]> {
    const a = acc ?? (await this.account(tx, workspaceId));
    const lim = PlanLimits.parse(a.plan.limits ?? {});
    const since = a.period.start.toISOString();
    const counts = await tx
      .select({ resource: usageEvents.resource, n: sql<number>`count(*)::int`, credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
      .from(usageEvents)
      .where(and(eq(usageEvents.workspaceId, workspaceId), sql`${usageEvents.createdAt} >= ${since}`))
      .groupBy(usageEvents.resource);
    const n = (rs: string[]) => counts.filter((c) => c.resource && rs.includes(c.resource)).reduce((s, c) => s + c.n, 0);
    // Espaço ocupado de verdade: conteúdo idêntico conta uma vez; arquivos excluídos definitivamente não contam.
    const stR = (await tx.execute(sql`select coalesce(sum(s.size), 0)::float8 as b from (select distinct on (storage_key) size from ${files} where workspace_id = ${workspaceId}::uuid and purged_at is null) s`)) as unknown as { rows?: { b: number }[] } | { b: number }[];
    const st = (Array.isArray(stR) ? stR : (stR.rows ?? []))[0];
    const [pr] = await tx.select({ n: sql<number>`count(*)::int` }).from(projects).where(and(eq(projects.workspaceId, workspaceId), ne(projects.status, "cancelled")));
    const [ag] = await tx.select({ n: sql<number>`count(*)::int` }).from(agentHires).where(and(eq(agentHires.workspaceId, workspaceId), eq(agentHires.status, "active")));
    const used: Record<keyof PlanLimits, number> = {
      aiCredits: counts.filter((c) => c.resource === "text" || c.resource === "research").reduce((s, c) => s + c.credits, 0),
      images: n(["image", "thumbnail"]),
      audios: n(["audio", "voice"]),
      videos: n(["video"]),
      automations: n(["automation"]),
      storageMb: Math.round(((st?.b ?? 0) / 1_048_576) * 10) / 10,
      projects: pr?.n ?? 0,
      activeAgents: ag?.n ?? 0,
    };
    return (Object.keys(LIMIT_LABEL) as (keyof PlanLimits)[]).map((k) => ({ key: k, label: LIMIT_LABEL[k], used: used[k], max: a.exempt ? null : lim[k] }));
  }

  /** Limite de armazenamento do plano (bytes); null = sem limite (plano sem teto ou conta do proprietário). */
  async storageQuota(tx: Tx, workspaceId: string) {
    const a = await this.account(tx, workspaceId);
    const lim = PlanLimits.parse(a.plan.limits ?? {});
    const mb = a.exempt ? null : (lim.storageMb ?? null);
    return { limitBytes: mb === null ? null : mb * 1_048_576, exempt: a.exempt, planName: a.plan.name };
  }

  /** Alternativas permitidas quando algo é bloqueado (planos com mais capacidade, pacotes, renovação). */
  private async alternatives(tx: Tx, a: Account, kind: BillingBlockDTO["kind"], key?: keyof PlanLimits, agent?: string | null) {
    const { plans, packs } = await this.config(tx);
    const out: string[] = [];
    if (a.renewsAt && kind !== "agent" && kind !== "feature") out.push(`Aguardar a renovação em ${dt(a.renewsAt)}.`);
    if (kind === "credits") {
      for (const p of packs.filter((x) => x.status === "active" && x.priceCents !== null)) {
        const allowed = ((p.rules as { plans?: string[] })?.plans ?? []);
        if (!allowed.length || allowed.includes(a.plan.slug)) out.push(`Comprar o pacote "${p.name}" (${p.credits.toLocaleString("pt-BR")} créditos).`);
      }
    }
    for (const p of plans.filter((x) => x.status === "active" && x.id !== a.plan.id && (x.priceCents !== null))) {
      const lim = PlanLimits.parse(p.limits ?? {});
      if (kind === "credits" && p.credits > a.plan.credits) out.push(`Mudar para o plano ${p.name} (${p.credits.toLocaleString("pt-BR")} créditos por período).`);
      if (kind === "limit" && key) {
        const cur = PlanLimits.parse(a.plan.limits ?? {})[key];
        const v = lim[key];
        if (v === null || (cur !== null && v > cur)) out.push(`Mudar para o plano ${p.name} (${LIMIT_LABEL[key].toLowerCase()}: ${v === null ? "sem limite" : v.toLocaleString("pt-BR")}).`);
      }
      if (kind === "agent" && agent && (p.agents.includes("*") || p.agents.includes(agent))) out.push(`Mudar para o plano ${p.name}, que inclui este agente.`);
    }
    return out.slice(0, 6);
  }

  private block(a: Account, b: Omit<BillingBlockDTO, "renewsAt">, balance: number) {
    return new InsufficientCreditsError(balance, { ...b, renewsAt: a.renewsAt?.toISOString() ?? null });
  }

  /**
   * Verificação ANTES de qualquer operação: plano/assinatura, agente, módulo, limite do recurso e
   * créditos disponíveis (saldo − reservas) para o custo previsto.
   */
  async assertCanSpend(tx: Tx, workspaceId: string, need: SpendCheck = {}) {
    const a = await this.account(tx, workspaceId);
    if (a.exempt) return;
    const bal = await this.balance(tx, workspaceId);
    if (need.agentSlug && !a.plan.agents.includes("*") && !a.plan.agents.includes(need.agentSlug)) {
      throw this.block(a, { kind: "agent", message: `O plano ${a.plan.name} não inclui este agente.`, limit: "Agentes do plano", used: null, max: null, alternatives: await this.alternatives(tx, a, "agent", undefined, need.agentSlug) }, bal);
    }
    if (need.feature && a.plan.features.length && !a.plan.features.includes(need.feature)) {
      throw this.block(a, { kind: "feature", message: `O plano ${a.plan.name} não inclui este módulo.`, limit: "Módulos do plano", used: null, max: null, alternatives: [] }, bal);
    }
    if (need.resource) {
      const key = RESOURCE_LIMIT[need.resource];
      if (key) {
        const u = (await this.limitUsage(tx, workspaceId, a)).find((x) => x.key === key)!;
        if (u.max !== null && u.used >= u.max) {
          const when = a.renewsAt ? ` Renova em ${dt(a.renewsAt)}.` : "";
          throw this.block(
            a,
            { kind: "limit", message: `Limite do plano ${a.plan.name} atingido — ${u.label.toLowerCase()}: ${u.used.toLocaleString("pt-BR")} de ${u.max.toLocaleString("pt-BR")}.${when}`, limit: u.label, used: u.used, max: u.max, alternatives: await this.alternatives(tx, a, "limit", key) },
            bal,
          );
        }
      }
    }
    const available = bal - (await this.held(tx, workspaceId));
    const rate = need.resource ? (await this.rules(tx)).rates[need.resource] : null;
    const est = Math.max(need.estimate ?? (rate?.mode === "fixed" ? rate.fixed : 0), 0);
    // Operação de valor fixo zero (ex.: renderização sem tarifa definida): não depende de saldo.
    if (rate?.mode === "fixed" && est === 0) return;
    if (available <= 0 || available < est) {
      const msg = est > 0 && available > 0
        ? `Créditos insuficientes: esta operação pode custar até ${est.toLocaleString("pt-BR")} créditos e há ${available.toLocaleString("pt-BR")} disponíveis.`
        : `Créditos insuficientes (saldo disponível: ${available.toLocaleString("pt-BR")}).`;
      throw this.block(a, { kind: "credits", message: `${msg}${a.renewsAt ? ` Renova em ${dt(a.renewsAt)}.` : ""}`, limit: "Créditos", used: null, max: null, alternatives: await this.alternatives(tx, a, "credits") }, available);
    }
  }

  /** Custo previsto (créditos) de uma chamada. */
  estimate(usage: AIUsage, resource: BillingResource) {
    return creditsOf(current.rates[resource], costMicroUsd(current, usage));
  }

  /** Reserva o custo previsto (null = conta isenta). Bloqueia se o disponível não cobrir. */
  async reserve(tx: Tx, actor: { userId: string; workspaceId: string }, input: ReserveInput): Promise<string | null> {
    if (await this.isExempt(tx, actor.workspaceId)) return null;
    await this.assertCanSpend(tx, actor.workspaceId, { resource: input.resource, estimate: input.estimate, agentSlug: input.agentSlug });
    const r = await tx.execute(
      sql`select app.credit_hold(${actor.workspaceId}::uuid, ${Math.max(0, Math.ceil(input.estimate))}::int, ${input.resource}, ${input.purpose.slice(0, 120)}, ${input.agentSlug ?? null}, ${input.projectId ?? null}::uuid, ${input.key ?? null}) as id`,
    );
    const rows = (Array.isArray(r) ? r : ((r as unknown as { rows: { id: string }[] }).rows ?? [])) as { id: string }[];
    return rows[0]?.id ?? null;
  }

  async release(tx: Tx, holdId: string, reason: string) {
    await tx.execute(sql`select app.credit_release(${holdId}::uuid, ${reason.slice(0, 500)})`);
  }

  /** Registra o consumo medido e debita os créditos (liquida a reserva), na transação do chamador. */
  async charge(tx: Tx, actor: { userId: string; workspaceId: string }, usage: AIUsage, meta: ChargeMeta) {
    const rules = await this.rules(tx);
    const resource = meta.resource ?? inferResource(usage, meta.purpose);
    const exempt = await this.isExempt(tx, actor.workspaceId);
    const micro = costMicroUsd(rules, usage);
    const credits = exempt ? 0 : creditsOf(rules.rates[resource], micro);
    return this.record(tx, actor, { usage, meta, resource, micro, credits, exempt });
  }

  /** Operações sem custo de provedor (renderização, processamento, automações): créditos fixos da tabela. */
  async chargeOperation(tx: Tx, actor: { userId: string; workspaceId: string }, resource: BillingResource, meta: ChargeMeta & { quantity?: number }) {
    const rules = await this.rules(tx);
    const exempt = await this.isExempt(tx, actor.workspaceId);
    const rate = rules.rates[resource];
    const credits = exempt || rate.mode !== "fixed" ? 0 : rate.fixed * Math.max(1, meta.quantity ?? 1);
    return this.record(tx, actor, { usage: { provider: "seo-master", model: resource, inputTokens: meta.quantity ?? 1, outputTokens: 0 }, meta, resource, micro: 0, credits, exempt });
  }

  private async record(tx: Tx, actor: { userId: string; workspaceId: string }, r: { usage: AIUsage; meta: ChargeMeta; resource: BillingResource; micro: number; credits: number; exempt: boolean }) {
    const { usage, meta } = r;
    const [event] = await tx
      .insert(usageEvents)
      .values({
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        provider: usage.provider,
        model: usage.model,
        purpose: meta.purpose,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        refType: meta.refType ?? null,
        refId: meta.refId ?? null,
        agentSlug: meta.agentSlug ?? null,
        hireId: meta.hireId ?? null,
        taskKey: meta.taskKey ?? null,
        credits: r.credits,
        resource: r.resource,
        projectId: meta.projectId ?? null,
        costMicroUsd: r.micro,
        exempt: r.exempt,
        providerUnit: usage.providerUnits?.unit ?? null,
        providerUnits: usage.providerUnits?.amount ?? null,
      })
      .returning({ id: usageEvents.id });
    if (r.credits > 0 || meta.holdId) {
      await tx.execute(
        sql`select app.credit_debit(${actor.workspaceId}::uuid, ${r.credits}::int, 'usage', ${meta.purpose}, ${event!.id}::uuid, ${meta.holdId ?? null}::uuid, ${r.resource}, ${meta.agentSlug ?? null}, ${meta.projectId ?? null}::uuid, ${meta.idempotencyKey ?? null})`,
      );
    }
    return r.credits;
  }

  /** Taxa de contratação (agentes iniciais: sem taxa; demais: tabela do administrador). Idempotente por agente. */
  async chargeHire(tx: Tx, actor: { userId: string; workspaceId: string }, slug: string) {
    const a = await this.account(tx, actor.workspaceId);
    if (a.exempt) return 0;
    if (!a.plan.agents.includes("*") && !a.plan.agents.includes(slug)) {
      throw this.block(a, { kind: "agent", message: `O plano ${a.plan.name} não inclui este agente.`, limit: "Agentes do plano", used: null, max: null, alternatives: await this.alternatives(tx, a, "agent", undefined, slug) }, await this.balance(tx, actor.workspaceId));
    }
    const rules = await this.rules(tx);
    const fee = rules.hire.freeAgents.includes(slug) ? 0 : (rules.hire.feeCredits[slug] ?? 0);
    if (fee <= 0) return 0;
    await this.assertCanSpend(tx, actor.workspaceId, { estimate: fee });
    await tx.execute(sql`select app.credit_debit(${actor.workspaceId}::uuid, ${fee}::int, 'hire', ${`Contratação do agente ${slug}`}, null, null, null, ${slug}, null, ${`hire:${slug}`})`);
    return fee;
  }

  hireFeeOf(rules: BillingRules, slug: string) {
    return rules.hire.freeAgents.includes(slug) ? 0 : (rules.hire.feeCredits[slug] ?? 0);
  }

  /* ---------------- Sistema: concessões, compras, estornos ---------------- */

  /** Concede créditos (sistema). Retorna o saldo após. Idempotente por `key`. */
  async grant(input: { workspaceId: string; amount: number; source: "plan" | "pack" | "adjustment" | "refund"; ref?: string | null; expiresAt?: Date | null; reason: "grant" | "purchase" | "refund" | "adjustment" | "reversal"; description: string; key: string; paymentId?: string | null; actorUserId?: string | null }, tx?: Tx) {
    const run = async (t: Tx) => {
      const r = await t.execute(
        sql`select app.credit_grant(${input.workspaceId}::uuid, ${input.amount}::int, ${input.source}, ${input.ref ?? null}, ${input.expiresAt?.toISOString() ?? null}::timestamptz, ${input.reason}, ${input.description}, ${input.key}, ${input.paymentId ?? null}::uuid, ${input.actorUserId ?? null}::uuid) as b`,
      );
      const rows = (Array.isArray(r) ? r : ((r as unknown as { rows: { b: number }[] }).rows ?? [])) as { b: number }[];
      return Number(rows[0]?.b ?? 0);
    };
    return tx ? run(tx) : asSystem(this.db, run);
  }

  /** Retira créditos (sistema): ajuste negativo, ou o que resta de um pacote reembolsado. */
  async take(input: { workspaceId: string; amount: number; paymentId?: string | null; reason: "refund" | "adjustment"; description: string; key: string; actorUserId?: string | null }, tx?: Tx) {
    const run = async (t: Tx) => {
      const r = await t.execute(
        sql`select app.credit_take(${input.workspaceId}::uuid, ${input.amount}::int, ${input.paymentId ?? null}::uuid, ${input.reason}, ${input.description}, ${input.key}, ${input.actorUserId ?? null}::uuid) as b`,
      );
      const rows = (Array.isArray(r) ? r : ((r as unknown as { rows: { b: number }[] }).rows ?? [])) as { b: number }[];
      return Number(rows[0]?.b ?? 0);
    };
    return tx ? run(tx) : asSystem(this.db, run);
  }

  /**
   * Créditos do período do plano padrão (assinaturas pagas recebem no webhook `invoice.paid`).
   * Idempotente: uma concessão por mês ("grant:AAAA-MM"); sem acúmulo, vencem no fim do mês.
   */
  async ensurePeriodGrant(workspaceId: string, now = new Date()) {
    await asSystem(this.db, async (tx) => {
      const [ws] = await tx.select({ kind: workspaces.kind }).from(workspaces).where(eq(workspaces.id, workspaceId));
      if (!ws || ws.kind === "platform") return;
      const a = await this.account(tx, workspaceId, now);
      if (a.exempt || a.sub?.provider === "stripe" && (a.status === "active" || a.status === "past_due")) return;
      if (a.plan.credits <= 0) return;
      const m = monthBounds(now);
      const key = `grant:${m.start.getUTCFullYear()}-${String(m.start.getUTCMonth() + 1).padStart(2, "0")}`;
      await this.grant({ workspaceId, amount: a.plan.credits, source: "plan", ref: a.plan.slug, expiresAt: a.plan.rollover ? null : m.end, reason: "grant", description: `Créditos do plano ${a.plan.name} (${m.start.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })})`, key }, tx);
    });
  }
  /** @deprecated nome antigo. */
  ensureMonthlyGrant(workspaceId: string, now = new Date()) {
    return this.ensurePeriodGrant(workspaceId, now);
  }

  /** Libera reservas vencidas (operações que não terminaram em 30 min). */
  async expireHolds() {
    await asSystem(this.db, (tx) =>
      tx.update(creditHolds).set({ status: "expired", reason: "Reserva vencida sem conclusão", settledAt: new Date() }).where(and(eq(creditHolds.status, "held"), sql`${creditHolds.expiresAt} <= now()`)),
    );
  }

  /* ---------------- Consultas ---------------- */

  /** Créditos consumidos hoje por um agente contratado (limite diário). */
  async hireUsageToday(tx: Tx, hireId: string, now = new Date()) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const [row] = await tx
      .select({ credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
      .from(usageEvents)
      .where(and(eq(usageEvents.hireId, hireId), sql`${usageEvents.createdAt} >= ${start}`));
    return row?.credits ?? 0;
  }

  /** Consumo do período corrente (para painéis). */
  async monthUsage(tx: Tx, workspaceId: string) {
    const a = await this.account(tx, workspaceId);
    const [row] = await tx
      .select({ credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
      .from(usageEvents)
      .where(and(eq(usageEvents.workspaceId, workspaceId), sql`${usageEvents.createdAt} >= ${a.period.start.toISOString()}`));
    return row?.credits ?? 0;
  }

  /** Planos ativos visíveis (sem os arquivados). */
  async activePlans(tx: Tx) {
    return (await this.config(tx)).plans.filter((p) => p.status === "active");
  }
}

/** Situações de assinatura em que o plano pago vale. */
export const paidStatuses = ["active", "past_due"] as const;
