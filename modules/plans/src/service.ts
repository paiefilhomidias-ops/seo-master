import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { CreditService, InsufficientCreditsError, mergeRules, type PlanRow } from "@seo-master/billing";
import {
  BILLING_RESOURCE_LABEL,
  BILLING_RESOURCES,
  COST_PROVIDER_LABEL,
  PackInput,
  PlanInput,
  PlanLimits,
  UpdateBillingRules,
  type BillingResource,
  type BillingRules,
  type CheckoutInput,
  type ConfirmedCostInput,
  type CostEventDTO,
  type HistoryItemDTO,
  type PackDTO,
  type PaymentDTO,
  type PlanDTO,
  type ProviderCostRowDTO,
  type RevenueDTO,
  type SubStatus,
  type SubscriptionDTO,
  type UserConsumptionDTO,
  type WalletDTO,
} from "@seo-master/contracts";
import {
  asSystem,
  billingAudit,
  billingPacks,
  billingPayments,
  billingPlans,
  billingSettings,
  billingSubscriptions,
  billingWebhookEvents,
  creditHolds,
  creditLedger,
  creditLots,
  projects,
  providerCostEntries,
  usageEvents,
  withUser,
  workspaceMembers,
  workspaces,
  type Database,
  type Tx,
} from "@seo-master/db";
import { PlansError } from "./errors";
import type { Stripe, StripeGateway } from "./stripe";

export type Actor = { userId: string; workspaceId: string };
export type PlansDeps = { db: Database; credits: CreditService; stripe: StripeGateway; log?: { error: (o: unknown, m?: string) => void; warn?: (o: unknown, m?: string) => void } };

type PackRow = typeof billingPacks.$inferSelect;
type SubRow = typeof billingSubscriptions.$inferSelect;
type PaymentRow = typeof billingPayments.$inferSelect;

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const num = (v: unknown) => Number(v ?? 0);
const rows = <T>(r: unknown) => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Situação da assinatura no Stripe → situação mostrada na plataforma. */
export function mapStripeStatus(s: Stripe.Subscription.Status): SubStatus {
  switch (s) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
      return "canceled";
    case "incomplete_expired":
      return "expired";
    case "incomplete":
      return "processing";
    default:
      return "pending";
  }
}

/** Nome do serviço a partir do propósito registrado no consumo. */
const SERVICE: [RegExp, string][] = [
  [/^sigma/, "Sigma"],
  [/^visual\.video/, "Vídeo"],
  [/^visual/, "Visual Studio"],
  [/^voice/, "Narração"],
  [/^shorts/, "Shorts"],
  [/^knowledge|^kb/, "Knowledge Studio"],
  [/^spy/, "SpySEO"],
  [/^analytics/, "Analytics"],
  [/^channel/, "Channel Architect"],
  [/^idea/, "Ideias"],
  [/^automation/, "Automação"],
  [/^workspace|^chat/, "Workspace"],
  [/^team/, "Equipes"],
  [/^marketplace|^agent|^studio|^workflow/, "Agentes"],
];
export const serviceOf = (purpose: string | null | undefined) => SERVICE.find(([r]) => r.test(purpose ?? ""))?.[1] ?? (purpose || "Plataforma");

export class PlansService {
  constructor(readonly d: PlansDeps) {}

  private user<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }
  private sys<T>(fn: (tx: Tx) => Promise<T>) {
    return asSystem(this.d.db, fn);
  }
  async audit(actorUserId: string | null, action: string, target: string, detail: Record<string, unknown> = {}, tx?: Tx) {
    const run = (t: Tx) => t.insert(billingAudit).values({ actorUserId, action, target, detail });
    await (tx ? run(tx) : this.sys(run));
  }

  /* ===================================================================
   * Catálogo
   * =================================================================== */

  private planDTO(p: PlanRow, subscribers = 0): PlanDTO {
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      priceCents: p.priceCents,
      currency: p.currency as PlanDTO["currency"],
      interval: p.interval,
      intervalCount: p.intervalCount,
      credits: p.credits,
      limits: PlanLimits.parse(p.limits ?? {}),
      features: p.features,
      agents: p.agents,
      restrictions: p.restrictions,
      rollover: p.rollover,
      isDefault: p.isDefault,
      sort: p.sort,
      status: p.status,
      subscribers,
      purchasable: p.status === "active" && (p.priceCents === 0 || (p.priceCents !== null && this.d.stripe.configured)),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }
  private packDTO(p: PackRow, sold = 0): PackDTO {
    const r = (p.rules ?? {}) as { maxPerMonth?: number | null; plans?: string[] };
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      credits: p.credits,
      priceCents: p.priceCents,
      currency: p.currency as PackDTO["currency"],
      validityDays: p.validityDays,
      rules: { maxPerMonth: r.maxPerMonth ?? null, plans: r.plans ?? [] },
      sort: p.sort,
      status: p.status,
      purchasable: p.status === "active" && p.priceCents !== null && p.priceCents > 0 && this.d.stripe.configured,
      sold,
    };
  }

  /** Planos e pacotes disponíveis para contratação (o que o usuário vê). */
  async catalog(a: Actor) {
    return this.user(a, async (tx) => {
      const { plans, packs } = await this.d.credits.config(tx);
      const acc = await this.d.credits.account(tx, a.workspaceId);
      return {
        payments: { configured: this.d.stripe.configured },
        currentPlanId: acc.plan.id,
        plans: plans.filter((p) => p.status === "active").map((p) => this.planDTO(p)),
        packs: packs
          .filter((p) => p.status === "active" && ((p.rules as { plans?: string[] })?.plans?.length ? (p.rules as { plans: string[] }).plans.includes(acc.plan.slug) : true))
          .map((p) => this.packDTO(p)),
      };
    });
  }

  /* ===================================================================
   * Carteira, histórico e custos de utilização (usuário)
   * =================================================================== */

  async wallet(a: Actor, now = new Date()): Promise<WalletDTO> {
    return this.user(a, async (tx) => {
      const c = this.d.credits;
      const acc = await c.account(tx, a.workspaceId, now);
      const balance = await c.balance(tx, a.workspaceId);
      const held = await c.held(tx, a.workspaceId);
      const since = acc.period.start.toISOString();
      const ws = a.workspaceId;
      const [mv] = await tx
        .select({
          received: sql<number>`coalesce(sum(${creditLedger.delta}) filter (where ${creditLedger.delta} > 0), 0)::int`,
          consumed: sql<number>`coalesce(-sum(${creditLedger.delta}) filter (where ${creditLedger.reason} in ('usage','hire')), 0)::int`,
        })
        .from(creditLedger)
        .where(and(eq(creditLedger.workspaceId, ws), sql`${creditLedger.createdAt} >= ${since}`));
      const lots = await tx
        .select()
        .from(creditLots)
        .where(and(eq(creditLots.workspaceId, ws), sql`${creditLots.remaining} > 0`, sql`(${creditLots.expiresAt} is null or ${creditLots.expiresAt} > now())`))
        .orderBy(asc(creditLots.expiresAt));
      const byResource = await tx
        .select({ resource: usageEvents.resource, credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int`, operations: sql<number>`count(*)::int` })
        .from(usageEvents)
        .where(and(eq(usageEvents.workspaceId, ws), sql`${usageEvents.createdAt} >= ${since}`))
        .groupBy(usageEvents.resource);
      const byAgent = await tx
        .select({ agent: usageEvents.agentSlug, credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
        .from(usageEvents)
        .where(and(eq(usageEvents.workspaceId, ws), sql`${usageEvents.createdAt} >= ${since}`))
        .groupBy(usageEvents.agentSlug);
      const daily = await tx
        .select({ date: sql<string>`to_char(${usageEvents.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
        .from(usageEvents)
        .where(and(eq(usageEvents.workspaceId, ws), sql`${usageEvents.createdAt} >= ${since}`))
        .groupBy(sql`1`)
        .orderBy(sql`1`);
      const consumed = mv?.consumed ?? 0;
      const activeDays = daily.filter((d) => d.credits > 0).length;
      const available = balance - held;
      let forecast: WalletDTO["forecast"] = null;
      // Previsão só com dados suficientes (≥ 3 dias com consumo no período) e fora da conta isenta.
      if (!acc.exempt && activeDays >= 3) {
        const elapsedDays = Math.max(1, (now.getTime() - acc.period.start.getTime()) / 86_400_000);
        const remainingDays = Math.max(0, (acc.period.end.getTime() - now.getTime()) / 86_400_000);
        const perDay = consumed / elapsedDays;
        const runsOut = perDay > 0 && available / perDay < remainingDays ? new Date(now.getTime() + (available / perDay) * 86_400_000).toISOString() : null;
        forecast = { projected: Math.round(consumed + perDay * remainingDays), daysOfData: activeDays, runsOutAt: runsOut };
      }
      return {
        balance,
        held,
        available,
        exempt: acc.exempt,
        period: { start: acc.period.start.toISOString(), end: acc.period.end.toISOString(), renewsAt: iso(acc.renewsAt) },
        received: mv?.received ?? 0,
        consumed,
        planRemaining: lots.filter((l) => l.source === "plan").reduce((s, l) => s + l.remaining, 0),
        lots: lots.map((l) => ({ source: l.source, remaining: l.remaining, granted: l.granted, expiresAt: iso(l.expiresAt) })),
        byResource: byResource
          .filter((r) => r.resource && (BILLING_RESOURCES as readonly string[]).includes(r.resource))
          .map((r) => ({ resource: r.resource as BillingResource, credits: r.credits, operations: r.operations }))
          .sort((x, y) => y.credits - x.credits),
        byAgent: byAgent.filter((r) => r.agent).map((r) => ({ agent: r.agent!, credits: r.credits })).sort((x, y) => y.credits - x.credits).slice(0, 10),
        daily,
        forecast,
        limits: await c.limitUsage(tx, ws, acc),
        plan: { id: acc.plan.id, slug: acc.plan.slug, name: acc.plan.name },
        subscriptionStatus: acc.sub?.status ?? "active",
      };
    });
  }

  /** Histórico: lançamentos do livro-razão (com saldo antes/depois) + reservas em andamento ou liberadas. */
  async history(a: Actor, q: { from?: string; to?: string; agent?: string; projectId?: string; resource?: BillingResource; kind?: string; before?: string; limit: number }): Promise<HistoryItemDTO[]> {
    return this.user(a, async (tx) => {
      const ws = a.workspaceId;
      const conds = [eq(creditLedger.workspaceId, ws)];
      if (q.from) conds.push(sql`${creditLedger.createdAt} >= ${new Date(q.from).toISOString()}`);
      if (q.to) conds.push(sql`${creditLedger.createdAt} < ${new Date(new Date(q.to).getTime() + 86_400_000).toISOString()}`);
      if (q.before) conds.push(sql`${creditLedger.createdAt} < ${new Date(q.before).toISOString()}`);
      if (q.agent) conds.push(eq(creditLedger.agentSlug, q.agent));
      if (q.projectId) conds.push(eq(creditLedger.projectId, q.projectId));
      if (q.resource) conds.push(eq(creditLedger.resource, q.resource));
      if (q.kind && q.kind !== "hold") conds.push(eq(creditLedger.reason, q.kind as "usage"));
      const ledger =
        q.kind === "hold"
          ? []
          : await tx
              .select({ l: creditLedger, purpose: usageEvents.purpose, provider: usageEvents.provider, model: usageEvents.model, project: projects.name })
              .from(creditLedger)
              .leftJoin(usageEvents, eq(usageEvents.id, creditLedger.usageEventId))
              .leftJoin(projects, eq(projects.id, creditLedger.projectId))
              .where(and(...conds))
              .orderBy(desc(creditLedger.createdAt))
              .limit(q.limit);
      const hc = [eq(creditHolds.workspaceId, ws), inArray(creditHolds.status, ["held", "released", "expired"])];
      if (q.from) hc.push(sql`${creditHolds.createdAt} >= ${new Date(q.from).toISOString()}`);
      if (q.to) hc.push(sql`${creditHolds.createdAt} < ${new Date(new Date(q.to).getTime() + 86_400_000).toISOString()}`);
      if (q.before) hc.push(sql`${creditHolds.createdAt} < ${new Date(q.before).toISOString()}`);
      if (q.agent) hc.push(eq(creditHolds.agentSlug, q.agent));
      if (q.projectId) hc.push(eq(creditHolds.projectId, q.projectId));
      if (q.resource) hc.push(eq(creditHolds.resource, q.resource));
      const holds =
        q.kind && q.kind !== "hold"
          ? []
          : await tx.select({ h: creditHolds, project: projects.name }).from(creditHolds).leftJoin(projects, eq(projects.id, creditHolds.projectId)).where(and(...hc)).orderBy(desc(creditHolds.createdAt)).limit(q.limit);
      const out: HistoryItemDTO[] = [
        ...ledger.map(({ l, purpose, provider, model, project }) => ({
          id: l.id,
          at: l.createdAt.toISOString(),
          kind: (l.reason === "reversal" ? "refund" : l.reason) as HistoryItemDTO["kind"],
          service: l.reason === "usage" ? serviceOf(purpose) : l.reason === "hire" ? "Marketplace" : "Carteira",
          resource: (l.resource as BillingResource | null) ?? null,
          agent: l.agentSlug,
          projectId: l.projectId,
          projectName: project ?? null,
          operation: l.reason === "usage" ? `${l.description}${model && provider !== "seo-master" ? ` · ${model}` : ""}` : l.description,
          amount: l.delta,
          balanceBefore: l.balanceBefore,
          balanceAfter: l.balanceAfter,
          status: l.status,
        })),
        ...holds.map(({ h, project }) => ({
          id: h.id,
          at: h.createdAt.toISOString(),
          kind: "hold" as const,
          service: serviceOf(h.purpose),
          resource: h.resource as BillingResource,
          agent: h.agentSlug,
          projectId: h.projectId,
          projectName: project ?? null,
          operation: h.status === "held" ? `${h.purpose} (reserva de até ${h.amount} créditos)` : `${h.purpose} — ${h.reason ?? "sem cobrança"}`,
          amount: h.status === "held" ? -h.amount : 0,
          balanceBefore: null,
          balanceAfter: null,
          status: h.status === "held" ? ("held" as const) : ("released" as const),
        })),
      ];
      return out.sort((x, y) => y.at.localeCompare(x.at)).slice(0, q.limit);
    });
  }

  /** "Custos de utilização": como cada recurso é cobrado e quanto foi usado no período. */
  async usageCosts(a: Actor) {
    return this.user(a, async (tx) => {
      const rules = await this.d.credits.rules(tx);
      const acc = await this.d.credits.account(tx, a.workspaceId);
      const used = await tx
        .select({ resource: usageEvents.resource, credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int`, operations: sql<number>`count(*)::int` })
        .from(usageEvents)
        .where(and(eq(usageEvents.workspaceId, a.workspaceId), sql`${usageEvents.createdAt} >= ${acc.period.start.toISOString()}`))
        .groupBy(usageEvents.resource);
      return {
        exempt: acc.exempt,
        resources: BILLING_RESOURCES.map((r) => {
          const rate = rules.rates[r];
          const u = used.find((x) => x.resource === r);
          return {
            resource: r,
            label: BILLING_RESOURCE_LABEL[r],
            rule: rate.mode === "cost" ? `${rate.creditsPerUsd} créditos por US$ 1 de custo do provedor (mínimo ${rate.minimum} por operação)` : rate.fixed > 0 ? `${rate.fixed} crédito(s) por operação` : "Sem cobrança de créditos no momento",
            credits: u?.credits ?? 0,
            operations: u?.operations ?? 0,
          };
        }),
        hire: { freeAgents: rules.hire.freeAgents, feeCredits: rules.hire.feeCredits },
      };
    });
  }

  /* ===================================================================
   * Assinatura e pagamentos (usuário)
   * =================================================================== */

  async subscription(a: Actor): Promise<SubscriptionDTO> {
    return this.user(a, async (tx) => {
      const acc = await this.d.credits.account(tx, a.workspaceId);
      const { plans } = await this.d.credits.config(tx);
      const pend = acc.sub?.pendingPlanId ? plans.find((p) => p.id === acc.sub!.pendingPlanId) : null;
      const sub = acc.sub;
      const paidActive = sub?.provider === "stripe" && (sub.status === "active" || sub.status === "past_due");
      return {
        status: sub && sub.provider === "stripe" ? sub.status : "active",
        plan: this.planDTO(acc.plan),
        pendingPlan: pend ? { id: pend.id, name: pend.name } : null,
        periodStart: acc.period.start.toISOString(),
        periodEnd: acc.period.end.toISOString(),
        cancelAtPeriodEnd: paidActive ? sub!.cancelAtPeriodEnd : false,
        provider: paidActive ? "stripe" : "none",
        manageable: Boolean(sub?.providerCustomerId && this.d.stripe.configured),
      };
    });
  }

  private paymentDTO(p: PaymentRow): PaymentDTO {
    return {
      id: p.id,
      kind: p.kind,
      status: p.status,
      amountCents: p.amountCents,
      currency: p.currency,
      description: p.description,
      createdAt: p.createdAt.toISOString(),
      paidAt: iso(p.paidAt),
      invoiceNumber: p.invoiceNumber,
      invoiceUrl: p.invoiceUrl,
      invoicePdf: p.invoicePdf,
      creditsGranted: p.creditsGranted,
      failureReason: p.failureReason,
    };
  }

  async payments(a: Actor): Promise<PaymentDTO[]> {
    return this.user(a, async (tx) => (await tx.select().from(billingPayments).where(eq(billingPayments.workspaceId, a.workspaceId)).orderBy(desc(billingPayments.createdAt)).limit(100)).map((p) => this.paymentDTO(p)));
  }

  async payment(a: Actor, id: string): Promise<PaymentDTO> {
    const [p] = await this.user(a, (tx) => tx.select().from(billingPayments).where(and(eq(billingPayments.id, id), eq(billingPayments.workspaceId, a.workspaceId))));
    if (!p) throw new PlansError("not_found", "Pagamento não encontrado.");
    return this.paymentDTO(p);
  }

  /** Compras e mudanças de plano: só dono ou administrador do workspace. */
  private async assertBuyer(a: Actor) {
    const [m] = await this.user(a, (tx) => tx.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, a.workspaceId), eq(workspaceMembers.userId, a.userId))));
    if (!m || (m.role !== "owner" && m.role !== "admin")) throw new PlansError("forbidden", "Só o dono ou um administrador do workspace pode contratar planos e comprar créditos.");
  }

  private requireStripe() {
    if (!this.d.stripe.configured) throw new PlansError("unavailable", "Pagamentos não configurados neste servidor. O administrador precisa definir STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET.");
    return this.d.stripe.stripe;
  }

  /** Produto do Stripe para o plano (criado uma vez; o preço vai em cada checkout/assinatura). */
  private async productFor(kind: "plan" | "pack", row: { id: string; name: string; description: string; stripeProductId: string | null }) {
    if (row.stripeProductId) return row.stripeProductId;
    const stripe = this.requireStripe();
    const p = await stripe.products.create({ name: row.name, ...(row.description ? { description: row.description.slice(0, 500) } : {}), metadata: { kind, ref_id: row.id } }, { idempotencyKey: `product:${kind}:${row.id}` });
    await this.sys((tx) => (kind === "plan" ? tx.update(billingPlans).set({ stripeProductId: p.id }).where(eq(billingPlans.id, row.id)) : tx.update(billingPacks).set({ stripeProductId: p.id }).where(eq(billingPacks.id, row.id))));
    return p.id;
  }

  /**
   * Inicia o pagamento no Stripe Checkout e devolve a URL. NADA é creditado aqui: o pagamento fica
   * "Aguardando pagamento" até o webhook assinado confirmar. Idempotente por `idempotencyKey`.
   */
  async checkout(a: Actor, input: CheckoutInput): Promise<{ url: string; paymentId: string }> {
    await this.assertBuyer(a);
    const stripe = this.requireStripe();
    if (Boolean(input.planId) === Boolean(input.packId)) throw new PlansError("validation_error", "Escolha um plano ou um pacote.");
    const [prev] = await this.user(a, (tx) => tx.select().from(billingPayments).where(and(eq(billingPayments.workspaceId, a.workspaceId), eq(billingPayments.idempotencyKey, input.idempotencyKey))));
    if (prev) {
      if (prev.status === "pending" && prev.checkoutUrl) return { url: prev.checkoutUrl, paymentId: prev.id };
      throw new PlansError("conflict", "Esta compra já foi iniciada. Atualize a página para ver a situação.");
    }
    const ctx = await this.user(a, async (tx) => {
      const { plans, packs } = await this.d.credits.config(tx);
      const acc = await this.d.credits.account(tx, a.workspaceId);
      return { plans, packs, acc };
    });
    const paymentId = randomUUID();
    const meta = { workspace_id: a.workspaceId, payment_id: paymentId, user_id: a.userId };
    const success = this.d.stripe.url(`/planos?aba=pagamentos&pagamento=${paymentId}`);
    const cancel = this.d.stripe.url(`/planos?aba=${input.packId ? "comprar" : "planos"}&cancelado=1`);

    if (input.packId) {
      const pack = ctx.packs.find((p) => p.id === input.packId);
      if (!pack || pack.status !== "active" || !pack.priceCents) throw new PlansError("not_found", "Pacote indisponível.");
      const rules = (pack.rules ?? {}) as { maxPerMonth?: number | null; plans?: string[] };
      if (rules.plans?.length && !rules.plans.includes(ctx.acc.plan.slug)) throw new PlansError("forbidden", `Este pacote não está disponível para o plano ${ctx.acc.plan.name}.`);
      if (rules.maxPerMonth) {
        const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
        const [n] = await this.user(a, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(billingPayments).where(and(eq(billingPayments.workspaceId, a.workspaceId), eq(billingPayments.packId, pack.id), eq(billingPayments.status, "paid"), sql`${billingPayments.paidAt} >= ${since}`)));
        if ((n?.n ?? 0) >= rules.maxPerMonth) throw new PlansError("forbidden", `Limite de ${rules.maxPerMonth} compra(s) deste pacote por mês atingido.`);
      }
      const product = await this.productFor("pack", pack);
      await this.sys((tx) => tx.insert(billingPayments).values({ id: paymentId, workspaceId: a.workspaceId, userId: a.userId, kind: "pack", status: "pending", amountCents: pack.priceCents!, currency: pack.currency, description: `Pacote ${pack.name} (${pack.credits.toLocaleString("pt-BR")} créditos)`, packId: pack.id, idempotencyKey: input.idempotencyKey }));
      return this.openSession(paymentId, () =>
        stripe.checkout.sessions.create(
          {
            mode: "payment",
            client_reference_id: paymentId,
            line_items: [{ quantity: 1, price_data: { currency: pack.currency.toLowerCase(), unit_amount: pack.priceCents!, product } }],
            metadata: { ...meta, kind: "pack", pack_id: pack.id },
            payment_intent_data: { metadata: { ...meta, kind: "pack" } },
            success_url: success,
            cancel_url: cancel,
          },
          { idempotencyKey: `checkout:${paymentId}` },
        ),
      );
    }

    const plan = ctx.plans.find((p) => p.id === input.planId);
    if (!plan || plan.status !== "active" || !plan.priceCents) throw new PlansError("not_found", "Plano indisponível para contratação.");
    const sub = ctx.acc.sub;
    if (sub?.provider === "stripe" && ["active", "past_due", "processing"].includes(sub.status)) throw new PlansError("conflict", "Você já tem uma assinatura. Use \"Mudar de plano\" em Meu plano.");
    const product = await this.productFor("plan", plan);
    await this.sys((tx) => tx.insert(billingPayments).values({ id: paymentId, workspaceId: a.workspaceId, userId: a.userId, kind: "subscription", status: "pending", amountCents: plan.priceCents!, currency: plan.currency, description: `Assinatura do plano ${plan.name}`, planId: plan.id, idempotencyKey: input.idempotencyKey }));
    return this.openSession(paymentId, () =>
      stripe.checkout.sessions.create(
        {
          mode: "subscription",
          client_reference_id: paymentId,
          line_items: [{ quantity: 1, price_data: { currency: plan.currency.toLowerCase(), unit_amount: plan.priceCents!, product, recurring: { interval: plan.interval, interval_count: plan.intervalCount } } }],
          metadata: { ...meta, kind: "subscription", plan_id: plan.id },
          subscription_data: { metadata: { ...meta, plan_id: plan.id } },
          ...(sub?.providerCustomerId ? { customer: sub.providerCustomerId } : {}),
          success_url: success,
          cancel_url: cancel,
        },
        { idempotencyKey: `checkout:${paymentId}` },
      ),
    );
  }

  private async openSession(paymentId: string, create: () => Promise<Stripe.Checkout.Session>) {
    try {
      const s = await create();
      if (!s.url) throw new Error("O Stripe não devolveu a URL do pagamento.");
      await this.sys((tx) => tx.update(billingPayments).set({ checkoutSessionId: s.id, checkoutUrl: s.url, updatedAt: new Date() }).where(eq(billingPayments.id, paymentId)));
      return { url: s.url, paymentId };
    } catch (e) {
      await this.sys((tx) => tx.update(billingPayments).set({ status: "failed", failureReason: `Não foi possível iniciar o pagamento: ${(e as Error).message}`.slice(0, 500), updatedAt: new Date() }).where(eq(billingPayments.id, paymentId)));
      this.d.log?.error({ err: String(e) }, "plans: checkout");
      throw new PlansError("payment_error", "Não foi possível iniciar o pagamento no Stripe. Tente novamente em instantes.");
    }
  }

  private async paidSub(a: Actor) {
    const [sub] = await this.user(a, (tx) => tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, a.workspaceId)));
    return sub && sub.provider === "stripe" && sub.providerSubscriptionId && (sub.status === "active" || sub.status === "past_due") ? sub : null;
  }

  /**
   * Mudar de plano. Plano pago → pago: o novo preço e o novo plano valem na próxima renovação (sem
   * cobrança proporcional). Pago → gratuito: a assinatura termina no fim do período. Gratuito →
   * pago: abre o Checkout.
   */
  async changePlan(a: Actor, planId: string, idempotencyKey: string): Promise<{ action: "checkout"; url: string } | { action: "scheduled"; effectiveAt: string } | { action: "none" }> {
    await this.assertBuyer(a);
    const target = await this.user(a, async (tx) => (await this.d.credits.config(tx)).plans.find((p) => p.id === planId));
    if (!target || target.status !== "active") throw new PlansError("not_found", "Plano indisponível.");
    const sub = await this.paidSub(a);
    if (!sub) {
      if (!target.priceCents) return { action: "none" };
      const r = await this.checkout(a, { planId, idempotencyKey });
      return { action: "checkout", url: r.url };
    }
    const stripe = this.requireStripe();
    if (sub.planId === target.id && !sub.pendingPlanId) throw new PlansError("conflict", "Este já é o seu plano.");
    if (!target.priceCents) {
      const s = await stripe.subscriptions.update(sub.providerSubscriptionId!, { cancel_at_period_end: true, metadata: { pending_plan_id: target.id } }, { idempotencyKey: `cancel:${sub.id}:${idempotencyKey}` });
      await this.sys(async (tx) => {
        await tx.update(billingSubscriptions).set({ cancelAtPeriodEnd: s.cancel_at_period_end, pendingPlanId: target.id, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
        await this.audit(a.userId, "subscription.downgrade", sub.workspaceId, { to: target.slug }, tx);
      });
      return { action: "scheduled", effectiveAt: sub.periodEnd.toISOString() };
    }
    const product = await this.productFor("plan", target);
    const current = await stripe.subscriptions.retrieve(sub.providerSubscriptionId!);
    const item = current.items.data[0];
    if (!item) throw new PlansError("payment_error", "Assinatura sem item no Stripe.");
    const back = sub.planId === target.id;
    await stripe.subscriptions.update(
      sub.providerSubscriptionId!,
      {
        items: [{ id: item.id, price_data: { currency: target.currency.toLowerCase(), unit_amount: target.priceCents, product, recurring: { interval: target.interval, interval_count: target.intervalCount } } }],
        proration_behavior: "none",
        cancel_at_period_end: false,
        metadata: { pending_plan_id: back ? "" : target.id },
      },
      { idempotencyKey: `change:${sub.id}:${idempotencyKey}` },
    );
    await this.sys(async (tx) => {
      await tx.update(billingSubscriptions).set({ pendingPlanId: back ? null : target.id, cancelAtPeriodEnd: false, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
      await this.audit(a.userId, "subscription.change", sub.workspaceId, { to: target.slug }, tx);
    });
    return { action: "scheduled", effectiveAt: sub.periodEnd.toISOString() };
  }

  /** Cancela no fim do período (o plano e os créditos valem até lá). */
  async cancel(a: Actor) {
    await this.assertBuyer(a);
    const sub = await this.paidSub(a);
    if (!sub) throw new PlansError("conflict", "Não há assinatura paga para cancelar.");
    const s = await this.requireStripe().subscriptions.update(sub.providerSubscriptionId!, { cancel_at_period_end: true }, { idempotencyKey: `cancel:${sub.id}:${Date.now()}` });
    await this.sys(async (tx) => {
      await tx.update(billingSubscriptions).set({ cancelAtPeriodEnd: s.cancel_at_period_end, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
      await this.audit(a.userId, "subscription.cancel", sub.workspaceId, {}, tx);
    });
    return this.subscription(a);
  }

  /** Renova: desfaz o cancelamento agendado (ou abre um novo checkout se a assinatura terminou). */
  async resume(a: Actor, idempotencyKey: string) {
    await this.assertBuyer(a);
    const sub = await this.paidSub(a);
    if (!sub) {
      const [old] = await this.user(a, (tx) => tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, a.workspaceId)));
      if (!old) throw new PlansError("conflict", "Não há assinatura para renovar.");
      return { url: (await this.checkout(a, { planId: old.planId, idempotencyKey })).url };
    }
    const s = await this.requireStripe().subscriptions.update(sub.providerSubscriptionId!, { cancel_at_period_end: false, metadata: { pending_plan_id: "" } }, { idempotencyKey: `resume:${sub.id}:${idempotencyKey}` });
    await this.sys(async (tx) => {
      await tx.update(billingSubscriptions).set({ cancelAtPeriodEnd: s.cancel_at_period_end, pendingPlanId: null, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id));
      await this.audit(a.userId, "subscription.resume", sub.workspaceId, {}, tx);
    });
    return { subscription: await this.subscription(a) };
  }

  /** Portal do Stripe: forma de pagamento, faturas e dados de cobrança. */
  async portal(a: Actor) {
    await this.assertBuyer(a);
    const [sub] = await this.user(a, (tx) => tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, a.workspaceId)));
    if (!sub?.providerCustomerId) throw new PlansError("conflict", "Ainda não há cadastro de pagamento no Stripe para este workspace.");
    const s = await this.requireStripe().billingPortal.sessions.create({ customer: sub.providerCustomerId, return_url: this.d.stripe.url("/planos?aba=meu-plano") });
    return { url: s.url };
  }

  /* ===================================================================
   * Webhooks do Stripe (único caminho que confirma pagamentos)
   * =================================================================== */

  /**
   * Processa um evento JÁ VERIFICADO. Idempotente: o id do evento é gravado na mesma transação das
   * alterações (se algo falhar, nada é gravado e o Stripe reenvia).
   */
  async handleEvent(event: Stripe.Event): Promise<"processed" | "duplicate" | "ignored"> {
    const [seen] = await this.sys((tx) => tx.select({ id: billingWebhookEvents.id }).from(billingWebhookEvents).where(eq(billingWebhookEvents.id, event.id)));
    if (seen) return "duplicate";
    // Objetos complementares buscados no Stripe ANTES da transação (fonte da verdade).
    let subscription: Stripe.Subscription | null = null;
    const obj = event.data.object as unknown as Record<string, unknown>;
    if (event.type === "checkout.session.completed" && (obj as unknown as Stripe.Checkout.Session).mode === "subscription") {
      const id = (obj as unknown as Stripe.Checkout.Session).subscription;
      if (id) subscription = typeof id === "string" ? await this.d.stripe.stripe.subscriptions.retrieve(id) : id;
    }
    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const id = (obj as unknown as Stripe.Invoice).parent?.subscription_details?.subscription;
      if (id) subscription = typeof id === "string" ? await this.d.stripe.stripe.subscriptions.retrieve(id) : id;
    }
    let promote: { subId: string; planId: string } | null = null;
    const result = await this.sys(async (tx) => {
      const ins = await tx.insert(billingWebhookEvents).values({ id: event.id, provider: "stripe", type: event.type, status: "processed" }).onConflictDoNothing().returning({ id: billingWebhookEvents.id });
      if (!ins.length) return "duplicate" as const;
      let handled = true;
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded":
        case "checkout.session.async_payment_failed":
        case "checkout.session.expired":
          await this.onCheckout(tx, event.type, event.data.object as Stripe.Checkout.Session, subscription);
          break;
        case "invoice.paid":
          promote = await this.onInvoicePaid(tx, event.data.object as Stripe.Invoice, subscription);
          break;
        case "invoice.payment_failed":
          await this.onInvoiceFailed(tx, event.data.object as Stripe.Invoice, subscription);
          break;
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted":
          await this.upsertSub(tx, event.data.object as Stripe.Subscription);
          break;
        case "charge.refunded":
          await this.onRefund(tx, event.data.object as Stripe.Charge);
          break;
        default:
          handled = false;
      }
      if (!handled) await tx.update(billingWebhookEvents).set({ status: "ignored" }).where(eq(billingWebhookEvents.id, event.id));
      return handled ? ("processed" as const) : ("ignored" as const);
    });
    // Troca de plano agendada que entrou em vigor: atualiza o registro no Stripe.
    const p = promote as { subId: string; planId: string } | null;
    if (p) await this.d.stripe.stripe.subscriptions.update(p.subId, { metadata: { plan_id: p.planId, pending_plan_id: "" } }).catch((e) => this.d.log?.error({ err: String(e) }, "plans: metadados da assinatura"));
    this.d.credits.invalidate();
    return result;
  }

  private async paymentOf(tx: Tx, meta: Record<string, string> | null | undefined, ref?: string | null) {
    const id = meta?.payment_id ?? ref ?? null;
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [p] = await tx.select().from(billingPayments).where(eq(billingPayments.id, id));
    if (!p) return null;
    if (meta?.workspace_id && meta.workspace_id !== p.workspaceId) throw new Error("Pagamento não corresponde ao workspace do evento.");
    return p;
  }

  private async onCheckout(tx: Tx, type: string, s: Stripe.Checkout.Session, subscription: Stripe.Subscription | null) {
    const pay = await this.paymentOf(tx, s.metadata, s.client_reference_id);
    if (!pay) return;
    const now = new Date();
    if (type === "checkout.session.expired") {
      if (pay.status === "pending") await tx.update(billingPayments).set({ status: "canceled", failureReason: "O pagamento não foi concluído no prazo do Checkout.", updatedAt: now }).where(eq(billingPayments.id, pay.id));
      return;
    }
    if (type === "checkout.session.async_payment_failed") {
      await tx.update(billingPayments).set({ status: "failed", failureReason: "O pagamento não foi aprovado (método de pagamento assíncrono).", updatedAt: now }).where(eq(billingPayments.id, pay.id));
      return;
    }
    if (s.mode === "subscription") {
      if (subscription) await this.upsertSub(tx, subscription);
      // Os créditos da assinatura vêm com a fatura paga (invoice.paid).
      if (pay.status === "pending") await tx.update(billingPayments).set({ status: "processing", updatedAt: now }).where(eq(billingPayments.id, pay.id));
      return;
    }
    const paid = type === "checkout.session.async_payment_succeeded" || s.payment_status === "paid";
    if (!paid) {
      await tx.update(billingPayments).set({ status: "processing", updatedAt: now }).where(and(eq(billingPayments.id, pay.id), eq(billingPayments.status, "pending")));
      return;
    }
    if (pay.status === "paid") return;
    if (s.amount_total !== pay.amountCents || (s.currency ?? "").toUpperCase() !== pay.currency.toUpperCase()) {
      await tx.update(billingPayments).set({ status: "failed", failureReason: "Valor ou moeda confirmados pelo Stripe não conferem com a compra. Contate o suporte.", updatedAt: now }).where(eq(billingPayments.id, pay.id));
      this.d.log?.error({ payment: pay.id }, "plans: valor do checkout diverge");
      return;
    }
    const [pack] = pay.packId ? await tx.select().from(billingPacks).where(eq(billingPacks.id, pay.packId)) : [];
    if (!pack) throw new Error("Pacote do pagamento não existe mais.");
    const pi = typeof s.payment_intent === "string" ? s.payment_intent : (s.payment_intent?.id ?? null);
    await tx.update(billingPayments).set({ status: "paid", paidAt: now, paymentIntentId: pi, creditsGranted: pack.credits, updatedAt: now }).where(eq(billingPayments.id, pay.id));
    await this.d.credits.grant(
      { workspaceId: pay.workspaceId, amount: pack.credits, source: "pack", ref: pack.name, expiresAt: pack.validityDays ? new Date(now.getTime() + pack.validityDays * 86_400_000) : null, reason: "purchase", description: `Compra do pacote ${pack.name}`, key: `pack:${pay.id}`, paymentId: pay.id, actorUserId: pay.userId },
      tx,
    );
  }

  /** Sincroniza a assinatura local com o objeto do Stripe (metadados definidos no Checkout). */
  private async upsertSub(tx: Tx, s: Stripe.Subscription): Promise<{ sub: SubRow; plan: PlanRow } | null> {
    const ws = s.metadata?.workspace_id;
    const planId = s.metadata?.plan_id;
    if (!ws || !planId) return null;
    const [w] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, ws));
    const [plan] = await tx.select().from(billingPlans).where(eq(billingPlans.id, planId));
    if (!w || !plan) return null;
    const item = s.items?.data?.[0];
    const start = new Date((item?.current_period_start ?? s.start_date) * 1000);
    const end = new Date((item?.current_period_end ?? s.start_date + 30 * 86_400) * 1000);
    const pending = s.metadata?.pending_plan_id || null;
    const status = mapStripeStatus(s.status);
    const customer = typeof s.customer === "string" ? s.customer : s.customer.id;
    const values = {
      planId: plan.id,
      status,
      periodStart: start,
      periodEnd: end,
      cancelAtPeriodEnd: s.cancel_at_period_end,
      pendingPlanId: pending && /^[0-9a-f-]{36}$/i.test(pending) ? pending : null,
      provider: "stripe" as const,
      providerCustomerId: customer,
      providerSubscriptionId: s.id,
      canceledAt: s.canceled_at ? new Date(s.canceled_at * 1000) : null,
      updatedAt: new Date(),
    };
    const [existing] = await tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, ws));
    // Evento atrasado de uma assinatura antiga não sobrescreve a atual.
    if (existing?.providerSubscriptionId && existing.providerSubscriptionId !== s.id && (existing.status === "active" || existing.status === "past_due") && status !== "active") return null;
    const [sub] = existing
      ? await tx.update(billingSubscriptions).set(values).where(eq(billingSubscriptions.id, existing.id)).returning()
      : await tx.insert(billingSubscriptions).values({ workspaceId: ws, ...values }).returning();
    const effective = status === "active" || status === "past_due" ? plan : this.d.credits.defaultPlan(await tx.select().from(billingPlans));
    await tx.update(workspaces).set({ plan: effective.slug }).where(eq(workspaces.id, ws));
    return { sub: sub!, plan };
  }

  private async onInvoicePaid(tx: Tx, inv: Stripe.Invoice, subscription: Stripe.Subscription | null) {
    if (!subscription) return null;
    const r = await this.upsertSub(tx, subscription);
    if (!r) return null;
    let { sub, plan } = r;
    let promote: { subId: string; planId: string } | null = null;
    // Troca agendada: o novo plano entra em vigor com a fatura da renovação.
    if (sub.pendingPlanId && inv.billing_reason === "subscription_cycle") {
      const [np] = await tx.select().from(billingPlans).where(eq(billingPlans.id, sub.pendingPlanId));
      if (np && np.priceCents) {
        [sub] = await tx.update(billingSubscriptions).set({ planId: np.id, pendingPlanId: null, updatedAt: new Date() }).where(eq(billingSubscriptions.id, sub.id)).returning() as [SubRow];
        plan = np;
        await tx.update(workspaces).set({ plan: np.slug }).where(eq(workspaces.id, sub.workspaceId));
        promote = { subId: subscription.id, planId: np.id };
      }
    }
    const now = new Date();
    const pi = inv.payments?.data?.find((p) => p.payment.type === "payment_intent")?.payment.payment_intent;
    const values = {
      status: "paid" as const,
      amountCents: inv.amount_paid,
      currency: inv.currency.toUpperCase(),
      planId: plan.id,
      invoiceId: inv.id!,
      invoiceNumber: inv.number ?? null,
      invoiceUrl: inv.hosted_invoice_url ?? null,
      invoicePdf: inv.invoice_pdf ?? null,
      paymentIntentId: typeof pi === "string" ? pi : (pi?.id ?? null),
      periodStart: sub.periodStart,
      periodEnd: sub.periodEnd,
      creditsGranted: plan.credits,
      paidAt: now,
      updatedAt: now,
    };
    const [byInvoice] = await tx.select().from(billingPayments).where(eq(billingPayments.invoiceId, inv.id!));
    let paymentId: string;
    if (byInvoice) {
      if (byInvoice.status === "paid") return promote;
      await tx.update(billingPayments).set(values).where(eq(billingPayments.id, byInvoice.id));
      paymentId = byInvoice.id;
    } else {
      // Primeira fatura: completa o pagamento criado no Checkout.
      const first = inv.billing_reason === "subscription_create" ? await this.paymentOf(tx, subscription.metadata) : null;
      if (first && !first.invoiceId) {
        await tx.update(billingPayments).set(values).where(eq(billingPayments.id, first.id));
        paymentId = first.id;
      } else {
        const [p] = await tx.insert(billingPayments).values({ workspaceId: sub.workspaceId, kind: "subscription", description: `Assinatura do plano ${plan.name} (renovação)`, ...values }).returning();
        paymentId = p!.id;
      }
    }
    if (plan.credits > 0) {
      await this.d.credits.grant(
        { workspaceId: sub.workspaceId, amount: plan.credits, source: "plan", ref: plan.slug, expiresAt: plan.rollover ? null : sub.periodEnd, reason: "grant", description: `Créditos do plano ${plan.name} (${sub.periodStart.toLocaleDateString("pt-BR", { timeZone: "UTC" })} a ${sub.periodEnd.toLocaleDateString("pt-BR", { timeZone: "UTC" })})`, key: `grant:inv:${inv.id}`, paymentId },
        tx,
      );
    }
    return promote;
  }

  private async onInvoiceFailed(tx: Tx, inv: Stripe.Invoice, subscription: Stripe.Subscription | null) {
    if (!subscription) return;
    const r = await this.upsertSub(tx, subscription);
    if (!r) return;
    const now = new Date();
    const values = { status: "failed" as const, amountCents: inv.amount_due, currency: inv.currency.toUpperCase(), planId: r.plan.id, invoiceId: inv.id!, invoiceNumber: inv.number ?? null, invoiceUrl: inv.hosted_invoice_url ?? null, invoicePdf: inv.invoice_pdf ?? null, failureReason: "Pagamento recusado. Atualize a forma de pagamento no portal de cobrança.", updatedAt: now };
    const [byInvoice] = await tx.select().from(billingPayments).where(eq(billingPayments.invoiceId, inv.id!));
    if (byInvoice) {
      if (byInvoice.status !== "paid") await tx.update(billingPayments).set(values).where(eq(billingPayments.id, byInvoice.id));
      return;
    }
    const first = inv.billing_reason === "subscription_create" ? await this.paymentOf(tx, subscription.metadata) : null;
    if (first && !first.invoiceId) await tx.update(billingPayments).set(values).where(eq(billingPayments.id, first.id));
    else await tx.insert(billingPayments).values({ workspaceId: r.sub.workspaceId, kind: "subscription", description: `Assinatura do plano ${r.plan.name}`, ...values });
  }

  /** Reembolso total: pagamento reembolsado e retirada dos créditos AINDA NÃO usados daquela compra. */
  private async onRefund(tx: Tx, ch: Stripe.Charge) {
    const pi = typeof ch.payment_intent === "string" ? ch.payment_intent : (ch.payment_intent?.id ?? null);
    if (!pi || !ch.refunded) return;
    const [pay] = await tx.select().from(billingPayments).where(eq(billingPayments.paymentIntentId, pi));
    if (!pay || pay.status === "refunded") return;
    await tx.update(billingPayments).set({ status: "refunded", updatedAt: new Date() }).where(eq(billingPayments.id, pay.id));
    if (pay.creditsGranted > 0) {
      await this.d.credits.take({ workspaceId: pay.workspaceId, amount: pay.creditsGranted, paymentId: pay.id, reason: "refund", description: `Reembolso: ${pay.description} (créditos não usados retirados)`, key: `refund:${pay.id}` }, tx);
    }
  }

  /* ===================================================================
   * Administração (rotas verificam o administrador com permissão "billing")
   * =================================================================== */

  async adminPlans(): Promise<PlanDTO[]> {
    return this.sys(async (tx) => {
      const plans = await tx.select().from(billingPlans).orderBy(asc(billingPlans.sort));
      const subs = await tx.select({ planId: billingSubscriptions.planId, n: sql<number>`count(*)::int` }).from(billingSubscriptions).where(inArray(billingSubscriptions.status, ["active", "past_due", "pending", "processing"])).groupBy(billingSubscriptions.planId);
      const counts = await tx.select({ plan: workspaces.plan, n: sql<number>`count(*)::int` }).from(workspaces).where(eq(workspaces.kind, "customer")).groupBy(workspaces.plan);
      return plans.map((p) => this.planDTO(p, p.priceCents ? (subs.find((s) => s.planId === p.id)?.n ?? 0) : (counts.find((c) => c.plan === p.slug)?.n ?? 0)));
    });
  }

  private validatePlan(p: PlanInput, status: PlanRow["status"]) {
    if (p.isDefault && p.priceCents !== 0) throw new PlansError("validation_error", "O plano padrão precisa ser gratuito (preço 0).");
    if (status === "active" && p.priceCents === null) throw new PlansError("validation_error", "Defina o preço (ou 0 para gratuito) antes de ativar o plano.");
  }

  async createPlan(adminId: string, input: unknown) {
    const p = PlanInput.parse(input);
    this.validatePlan(p, "draft");
    return this.sys(async (tx) => {
      const [dup] = await tx.select({ id: billingPlans.id }).from(billingPlans).where(eq(billingPlans.slug, p.slug));
      if (dup) throw new PlansError("conflict", "Já existe um plano com este identificador.");
      if (p.isDefault) throw new PlansError("validation_error", "Crie o plano e ative-o antes de torná-lo padrão.");
      const [row] = await tx.insert(billingPlans).values({ ...p, status: "draft" }).returning();
      await this.audit(adminId, "plan.create", row!.slug, { plan: p }, tx);
      this.d.credits.invalidate();
      return this.planDTO(row!);
    });
  }

  async updatePlan(adminId: string, id: string, input: unknown) {
    const p = PlanInput.parse(input);
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPlans).where(eq(billingPlans.id, id));
      if (!cur) throw new PlansError("not_found", "Plano não encontrado.");
      if (cur.status === "archived") throw new PlansError("conflict", "Plano arquivado não pode ser editado.");
      this.validatePlan(p, cur.status);
      if (cur.isDefault && !p.isDefault) throw new PlansError("validation_error", "Escolha outro plano padrão antes de desmarcar este.");
      if (p.isDefault && cur.status !== "active") throw new PlansError("validation_error", "Só um plano ativo pode ser o padrão.");
      const [dup] = await tx.select({ id: billingPlans.id }).from(billingPlans).where(and(eq(billingPlans.slug, p.slug), sql`${billingPlans.id} <> ${id}`));
      if (dup) throw new PlansError("conflict", "Já existe um plano com este identificador.");
      if (p.isDefault) await tx.update(billingPlans).set({ isDefault: false }).where(sql`${billingPlans.id} <> ${id}`);
      const [row] = await tx.update(billingPlans).set({ ...p, updatedAt: new Date() }).where(eq(billingPlans.id, id)).returning();
      if (cur.slug !== p.slug) await tx.update(workspaces).set({ plan: p.slug }).where(eq(workspaces.plan, cur.slug));
      await this.audit(adminId, "plan.update", row!.slug, { before: { ...cur, createdAt: undefined, updatedAt: undefined }, after: p }, tx);
      this.d.credits.invalidate();
      return this.planDTO(row!);
    });
  }

  /** Ativar/desativar. Desativar não afeta assinaturas existentes (só impede novas contratações). */
  async setPlanStatus(adminId: string, id: string, status: "active" | "inactive") {
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPlans).where(eq(billingPlans.id, id));
      if (!cur) throw new PlansError("not_found", "Plano não encontrado.");
      if (cur.status === "archived") throw new PlansError("conflict", "Plano arquivado.");
      if (status === "inactive" && cur.isDefault) throw new PlansError("conflict", "O plano padrão não pode ser desativado. Defina outro plano padrão antes.");
      if (status === "active" && cur.priceCents === null) throw new PlansError("validation_error", "Defina o preço (ou 0 para gratuito) antes de ativar o plano.");
      const [row] = await tx.update(billingPlans).set({ status, updatedAt: new Date() }).where(eq(billingPlans.id, id)).returning();
      await this.audit(adminId, `plan.${status === "active" ? "activate" : "deactivate"}`, cur.slug, {}, tx);
      this.d.credits.invalidate();
      return this.planDTO(row!);
    });
  }

  /** Excluir: se houver assinaturas ou pagamentos, o plano é ARQUIVADO (histórico preservado). */
  async deletePlan(adminId: string, id: string) {
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPlans).where(eq(billingPlans.id, id));
      if (!cur) throw new PlansError("not_found", "Plano não encontrado.");
      if (cur.isDefault) throw new PlansError("conflict", "O plano padrão não pode ser excluído.");
      const [subs] = await tx.select({ n: sql<number>`count(*)::int` }).from(billingSubscriptions).where(sql`${billingSubscriptions.planId} = ${id} or ${billingSubscriptions.pendingPlanId} = ${id}`);
      const [pays] = await tx.select({ n: sql<number>`count(*)::int` }).from(billingPayments).where(eq(billingPayments.planId, id));
      const [wss] = await tx.select({ n: sql<number>`count(*)::int` }).from(workspaces).where(eq(workspaces.plan, cur.slug));
      if ((subs?.n ?? 0) + (pays?.n ?? 0) + (wss?.n ?? 0) > 0) {
        await tx.update(billingPlans).set({ status: "archived", updatedAt: new Date() }).where(eq(billingPlans.id, id));
        await this.audit(adminId, "plan.archive", cur.slug, { reason: "possui assinaturas ou pagamentos" }, tx);
        this.d.credits.invalidate();
        return { archived: true };
      }
      await tx.delete(billingPlans).where(eq(billingPlans.id, id));
      await this.audit(adminId, "plan.delete", cur.slug, {}, tx);
      this.d.credits.invalidate();
      return { archived: false };
    });
  }

  async adminPacks(): Promise<PackDTO[]> {
    return this.sys(async (tx) => {
      const packs = await tx.select().from(billingPacks).orderBy(asc(billingPacks.sort));
      const sold = await tx.select({ packId: billingPayments.packId, n: sql<number>`count(*)::int` }).from(billingPayments).where(eq(billingPayments.status, "paid")).groupBy(billingPayments.packId);
      return packs.map((p) => this.packDTO(p, sold.find((s) => s.packId === p.id)?.n ?? 0));
    });
  }

  async createPack(adminId: string, input: unknown) {
    const p = PackInput.parse(input);
    return this.sys(async (tx) => {
      const [row] = await tx.insert(billingPacks).values({ ...p, status: "inactive" }).returning();
      await this.audit(adminId, "pack.create", row!.name, { pack: p }, tx);
      this.d.credits.invalidate();
      return this.packDTO(row!);
    });
  }

  async updatePack(adminId: string, id: string, input: unknown) {
    const p = PackInput.parse(input);
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPacks).where(eq(billingPacks.id, id));
      if (!cur) throw new PlansError("not_found", "Pacote não encontrado.");
      if (cur.status === "archived") throw new PlansError("conflict", "Pacote arquivado não pode ser editado.");
      if (cur.status === "active" && !p.priceCents) throw new PlansError("validation_error", "Um pacote ativo precisa de preço.");
      const [row] = await tx.update(billingPacks).set({ ...p, updatedAt: new Date() }).where(eq(billingPacks.id, id)).returning();
      await this.audit(adminId, "pack.update", row!.name, { after: p }, tx);
      this.d.credits.invalidate();
      return this.packDTO(row!);
    });
  }

  async setPackStatus(adminId: string, id: string, status: "active" | "inactive") {
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPacks).where(eq(billingPacks.id, id));
      if (!cur) throw new PlansError("not_found", "Pacote não encontrado.");
      if (cur.status === "archived") throw new PlansError("conflict", "Pacote arquivado.");
      if (status === "active" && !cur.priceCents) throw new PlansError("validation_error", "Defina o preço antes de ativar o pacote.");
      const [row] = await tx.update(billingPacks).set({ status, updatedAt: new Date() }).where(eq(billingPacks.id, id)).returning();
      await this.audit(adminId, `pack.${status === "active" ? "activate" : "deactivate"}`, cur.name, {}, tx);
      this.d.credits.invalidate();
      return this.packDTO(row!);
    });
  }

  async deletePack(adminId: string, id: string) {
    return this.sys(async (tx) => {
      const [cur] = await tx.select().from(billingPacks).where(eq(billingPacks.id, id));
      if (!cur) throw new PlansError("not_found", "Pacote não encontrado.");
      const [pays] = await tx.select({ n: sql<number>`count(*)::int` }).from(billingPayments).where(eq(billingPayments.packId, id));
      if ((pays?.n ?? 0) > 0) {
        await tx.update(billingPacks).set({ status: "archived", updatedAt: new Date() }).where(eq(billingPacks.id, id));
        await this.audit(adminId, "pack.archive", cur.name, {}, tx);
        this.d.credits.invalidate();
        return { archived: true };
      }
      await tx.delete(billingPacks).where(eq(billingPacks.id, id));
      await this.audit(adminId, "pack.delete", cur.name, {}, tx);
      this.d.credits.invalidate();
      return { archived: false };
    });
  }

  async rules(): Promise<BillingRules & { updatedAt: string | null }> {
    return this.sys(async (tx) => {
      const [s] = await tx.select().from(billingSettings).where(eq(billingSettings.id, "main"));
      return { ...mergeRules(s?.data), updatedAt: iso(s?.updatedAt) };
    });
  }

  async updateRules(adminId: string, input: unknown) {
    const patch = UpdateBillingRules.parse(input);
    return this.sys(async (tx) => {
      const [s] = await tx.select().from(billingSettings).where(eq(billingSettings.id, "main"));
      const cur = mergeRules(s?.data);
      const now = new Date().toISOString();
      const next = mergeRules({
        ...cur,
        ...(patch.rates ? { rates: { ...cur.rates, ...Object.fromEntries(Object.entries(patch.rates).filter(([k]) => (BILLING_RESOURCES as readonly string[]).includes(k))) } } : {}),
        // Tarifas editadas pelo administrador deixam de ser "referência".
        ...(patch.providerRates
          ? {
              providerRates: patch.providerRates.map((r) => {
                const old = cur.providerRates.find((o) => o.provider === r.provider && o.model === r.model);
                const changed = !old || old.inputPerM !== r.inputPerM || old.outputPerM !== r.outputPerM || old.unit !== r.unit;
                return changed ? { ...r, source: "admin" as const, updatedAt: now } : { ...r, source: old.source, updatedAt: old.updatedAt };
              }),
            }
          : {}),
        ...(patch.hire ? { hire: { freeAgents: patch.hire.freeAgents ?? cur.hire.freeAgents, feeCredits: patch.hire.feeCredits ?? cur.hire.feeCredits } } : {}),
        ...(patch.reserveOutputTokens ? { reserveOutputTokens: patch.reserveOutputTokens } : {}),
      });
      await tx.insert(billingSettings).values({ id: "main", data: next, updatedBy: adminId }).onConflictDoUpdate({ target: billingSettings.id, set: { data: next, updatedBy: adminId, updatedAt: new Date() } });
      await this.audit(adminId, "rules.update", "billing_settings", { patch }, tx);
      this.d.credits.invalidate();
      return { ...next, updatedAt: now };
    });
  }

  /* ---------------- Custos reais ---------------- */

  private range(q: { from?: string; to?: string }) {
    const now = new Date();
    const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : day(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : day(now);
    return { from, to, start: new Date(`${from}T00:00:00Z`), end: new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000) };
  }

  /** Custos por provedor: ESTIMADO (consumo medido × tabela) separado do CONFIRMADO (faturas informadas). */
  async providerCosts(q: { from?: string; to?: string }): Promise<{ from: string; to: string; rows: ProviderCostRowDTO[]; estimatedTotalUsd: number; ownerUsd: number; note: string }> {
    const r = this.range(q);
    return this.sys(async (tx) => {
      const est = await tx
        .select({ provider: usageEvents.provider, micro: sql<number>`coalesce(sum(${usageEvents.costMicroUsd}), 0)::float8`, ops: sql<number>`count(*)::int`, owner: sql<number>`coalesce(sum(${usageEvents.costMicroUsd}) filter (where ${usageEvents.exempt}), 0)::float8` })
        .from(usageEvents)
        .where(and(gte(usageEvents.createdAt, r.start), lt(usageEvents.createdAt, r.end), sql`${usageEvents.provider} <> 'seo-master'`))
        .groupBy(usageEvents.provider);
      const conf = await tx
        .select()
        .from(providerCostEntries)
        .where(and(isNull(providerCostEntries.deletedAt), sql`${providerCostEntries.periodStart} <= ${r.to}`, sql`${providerCostEntries.periodEnd} >= ${r.from}`));
      const providers = [...new Set([...est.map((e) => e.provider), ...conf.map((c) => c.provider)])];
      const rowsOut: ProviderCostRowDTO[] = providers.map((p) => {
        const e = est.find((x) => x.provider === p);
        const byCur = new Map<string, number>();
        for (const c of conf.filter((x) => x.provider === p)) byCur.set(c.currency, (byCur.get(c.currency) ?? 0) + c.amountMicro / 1e6);
        return {
          provider: p,
          label: (COST_PROVIDER_LABEL as Record<string, string>)[p] ?? p,
          estimatedUsd: Math.round((num(e?.micro) / 1e6) * 10_000) / 10_000,
          confirmed: [...byCur].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })),
          operations: e?.ops ?? 0,
          ownerUsd: Math.round((num(e?.owner) / 1e6) * 10_000) / 10_000,
        };
      });
      return {
        from: r.from,
        to: r.to,
        rows: rowsOut.sort((a, b) => b.estimatedUsd - a.estimatedUsd),
        estimatedTotalUsd: Math.round(rowsOut.reduce((s, x) => s + x.estimatedUsd, 0) * 10_000) / 10_000,
        ownerUsd: Math.round(rowsOut.reduce((s, x) => s + x.ownerUsd, 0) * 10_000) / 10_000,
        note: "Estimado = consumo medido de cada chamada × tabela de custos (referência pública ou valor informado pelo administrador). Confirmado = valores das faturas dos provedores lançados pelo administrador. Hospedagem, armazenamento e taxas de pagamento só aparecem quando lançados como custo confirmado.",
      };
    });
  }

  async costEvents(q: { from?: string; to?: string; provider?: string; limit?: number }): Promise<CostEventDTO[]> {
    const r = this.range(q);
    return this.sys(async (tx) => {
      const res = await tx.execute(sql`
        select u.id, u.created_at, u.provider, u.model, u.resource, u.purpose, u.input_tokens, u.output_tokens, u.cost_micro_usd, u.credits, u.exempt,
               us.email as user_email, w.name as workspace_name, p.name as project_name
          from usage_events u
          left join users us on us.id = u.user_id
          left join workspaces w on w.id = u.workspace_id
          left join projects p on p.id = u.project_id
         where u.created_at >= ${r.start.toISOString()} and u.created_at < ${r.end.toISOString()} and u.provider <> 'seo-master'
           ${q.provider ? sql`and u.provider = ${q.provider}` : sql``}
         order by u.created_at desc limit ${Math.min(500, q.limit ?? 200)}`);
      return rows<Record<string, unknown>>(res).map((x) => {
        const unit = x.provider === "elevenlabs" ? (String(x.model).includes("scribe") ? "s de áudio" : "caracteres") : "tokens";
        return {
          id: String(x.id),
          at: new Date(String(x.created_at)).toISOString(),
          provider: String(x.provider),
          model: String(x.model),
          resource: (x.resource as string | null) ?? null,
          purpose: String(x.purpose),
          quantity: unit === "tokens" ? `${num(x.input_tokens).toLocaleString("pt-BR")} entrada / ${num(x.output_tokens).toLocaleString("pt-BR")} saída` : `${num(x.input_tokens).toLocaleString("pt-BR")} ${unit}`,
          estimatedUsd: num(x.cost_micro_usd) / 1e6,
          credits: num(x.credits),
          exempt: Boolean(x.exempt),
          userEmail: (x.user_email as string | null) ?? null,
          workspaceName: (x.workspace_name as string | null) ?? null,
          projectName: (x.project_name as string | null) ?? null,
        };
      });
    });
  }

  async confirmedCosts() {
    return this.sys(async (tx) =>
      (await tx.select().from(providerCostEntries).where(isNull(providerCostEntries.deletedAt)).orderBy(desc(providerCostEntries.periodStart)).limit(200)).map((c) => ({
        id: c.id, provider: c.provider, service: c.service, periodStart: c.periodStart, periodEnd: c.periodEnd, amount: c.amountMicro / 1e6, currency: c.currency, reference: c.reference, note: c.note, createdAt: c.createdAt.toISOString(),
      })),
    );
  }

  async addConfirmedCost(adminId: string, input: ConfirmedCostInput) {
    if (input.periodEnd < input.periodStart) throw new PlansError("validation_error", "O fim do período é anterior ao início.");
    return this.sys(async (tx) => {
      const [row] = await tx.insert(providerCostEntries).values({ provider: input.provider, service: input.service, periodStart: input.periodStart, periodEnd: input.periodEnd, amountMicro: Math.round(input.amount * 1e6), currency: input.currency, reference: input.reference, note: input.note, createdBy: adminId }).returning();
      await this.audit(adminId, "cost.add", input.provider, { ...input }, tx);
      return { id: row!.id };
    });
  }

  async deleteConfirmedCost(adminId: string, id: string) {
    await this.sys(async (tx) => {
      const [row] = await tx.update(providerCostEntries).set({ deletedAt: new Date() }).where(and(eq(providerCostEntries.id, id), isNull(providerCostEntries.deletedAt))).returning();
      if (!row) throw new PlansError("not_found", "Lançamento não encontrado.");
      await this.audit(adminId, "cost.delete", row.provider, { id, amount: row.amountMicro / 1e6, currency: row.currency }, tx);
    });
  }

  /* ---------------- Receita e consumo ---------------- */

  /** Receita CONFIRMADA (pagamentos marcados como pagos pelo webhook). */
  async revenue(q: { from?: string; to?: string }): Promise<RevenueDTO & { from: string; to: string; otherCurrencies: string[] }> {
    const r = this.range(q);
    return this.sys(async (tx) => {
      const pays = await tx.select().from(billingPayments).where(and(gte(billingPayments.createdAt, new Date(r.start.getTime() - 200 * 86_400_000)), lt(billingPayments.createdAt, r.end)));
      const currencies = [...new Set(pays.map((p) => p.currency))];
      const currency = currencies.sort((a, b) => pays.filter((p) => p.currency === b).length - pays.filter((p) => p.currency === a).length)[0] ?? "BRL";
      const inRange = pays.filter((p) => p.currency === currency && p.paidAt && p.paidAt >= r.start && p.paidAt < r.end);
      const paid = inRange.filter((p) => p.status === "paid" || p.status === "refunded");
      const subs = await tx.select({ status: billingSubscriptions.status, planId: billingSubscriptions.planId }).from(billingSubscriptions).where(eq(billingSubscriptions.provider, "stripe"));
      const plans = await tx.select().from(billingPlans);
      const byMonth: { month: string; cents: number }[] = [];
      const end = r.end;
      for (let i = 5; i >= 0; i--) {
        const m0 = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1));
        const m1 = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i + 1, 1));
        byMonth.push({ month: m0.toISOString().slice(0, 7), cents: pays.filter((p) => p.currency === currency && p.status === "paid" && p.paidAt && p.paidAt >= m0 && p.paidAt < m1).reduce((s, p) => s + p.amountCents, 0) });
      }
      return {
        from: r.from,
        to: r.to,
        currency,
        otherCurrencies: currencies.filter((c) => c !== currency),
        paidCents: paid.filter((p) => p.status === "paid").reduce((s, p) => s + p.amountCents, 0),
        refundedCents: paid.filter((p) => p.status === "refunded").reduce((s, p) => s + p.amountCents, 0),
        subscriptionsCents: paid.filter((p) => p.status === "paid" && p.kind === "subscription").reduce((s, p) => s + p.amountCents, 0),
        packsCents: paid.filter((p) => p.status === "paid" && p.kind === "pack").reduce((s, p) => s + p.amountCents, 0),
        activeSubscriptions: subs.filter((s) => s.status === "active").length,
        pastDue: subs.filter((s) => s.status === "past_due").length,
        canceled: subs.filter((s) => s.status === "canceled" || s.status === "expired").length,
        byMonth,
        byPlan: plans.filter((p) => p.priceCents).map((p) => ({ plan: p.name, subscribers: subs.filter((s) => s.planId === p.id && (s.status === "active" || s.status === "past_due")).length })),
      };
    });
  }

  async consumptionByUser(q: { from?: string; to?: string }, ownerUserId: string | null): Promise<UserConsumptionDTO[]> {
    const r = this.range(q);
    return this.sys(async (tx) => {
      const res = await tx.execute(sql`
        select w.id, w.name, w.plan, us.email, coalesce(cw.balance, 0) as balance,
               coalesce(sum(u.credits), 0) as credits, coalesce(sum(u.cost_micro_usd), 0) as micro, count(u.id) as ops,
               app.billing_exempt(w.id, ${ownerUserId}::uuid) as exempt
          from workspaces w
          left join users us on us.id = w.created_by
          left join credit_wallets cw on cw.workspace_id = w.id
          left join usage_events u on u.workspace_id = w.id and u.created_at >= ${r.start.toISOString()} and u.created_at < ${r.end.toISOString()}
         group by w.id, w.name, w.plan, us.email, cw.balance
         having count(u.id) > 0 or coalesce(cw.balance, 0) <> 0
         order by coalesce(sum(u.cost_micro_usd), 0) desc
         limit 200`);
      return rows<Record<string, unknown>>(res).map((x) => ({
        workspaceId: String(x.id),
        workspaceName: String(x.name),
        ownerEmail: (x.email as string | null) ?? null,
        plan: String(x.plan),
        credits: num(x.credits),
        estimatedUsd: Math.round((num(x.micro) / 1e6) * 10_000) / 10_000,
        operations: num(x.ops),
        balance: num(x.balance),
        exempt: Boolean(x.exempt),
      }));
    });
  }

  /** Ajuste manual de saldo (com motivo e auditoria). */
  async adjust(adminId: string, input: { workspaceId: string; amount: number; reason: string }) {
    if (!Number.isInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > 10_000_000) throw new PlansError("validation_error", "Informe um ajuste inteiro diferente de zero.");
    if (input.reason.trim().length < 3) throw new PlansError("validation_error", "Informe o motivo do ajuste.");
    const key = `adj:${randomUUID()}`;
    const description = `Ajuste administrativo: ${input.reason.trim()}`.slice(0, 300);
    const [ws] = await this.sys((tx) => tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, input.workspaceId)));
    if (!ws) throw new PlansError("not_found", "Workspace não encontrado.");
    const after = await this.sys(async (tx) => {
      const b = input.amount > 0
        ? await this.d.credits.grant({ workspaceId: input.workspaceId, amount: input.amount, source: "adjustment", reason: "adjustment", description, key, actorUserId: adminId }, tx)
        : await this.d.credits.take({ workspaceId: input.workspaceId, amount: -input.amount, reason: "adjustment", description, key, actorUserId: adminId }, tx);
      await this.audit(adminId, "wallet.adjust", input.workspaceId, { amount: input.amount, reason: input.reason, balanceAfter: b }, tx);
      return b;
    });
    return { balance: after };
  }

  async auditLog(limit = 100) {
    return this.sys(async (tx) => {
      const res = await tx.execute(sql`select a.id, a.action, a.target, a.detail, a.created_at, u.email from billing_audit a left join users u on u.id = a.actor_user_id order by a.created_at desc limit ${limit}`);
      return rows<Record<string, unknown>>(res).map((x) => ({ id: String(x.id), action: String(x.action), target: String(x.target), detail: x.detail, at: new Date(String(x.created_at)).toISOString(), actor: (x.email as string | null) ?? null }));
    });
  }

  /** Manutenção periódica: reservas vencidas e concessões do plano padrão. */
  async maintenance() {
    await this.d.credits.expireHolds();
  }
}

export { InsufficientCreditsError };
