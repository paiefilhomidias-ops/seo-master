import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { CreditService } from "@seo-master/billing";
import { asSystem, billingPayments, billingSubscriptions, createDb, users, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { PlansError, PlansService, StripeGateway, registerStripeWebhook } from "../src";
import { FakeStripe } from "../src/testing";

let h: DbHandle;
let fake: FakeStripe;
let svc: PlansService;
let credits: CreditService;
let app: ReturnType<typeof Fastify>;
const ADMIN = randomUUID();

async function makeUser(role: "owner" | "editor" = "owner") {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId}@t.dev`, name: "u" }));
  const workspaceId = await asSystem(h.db, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: "WS", createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role });
    return ws!.id;
  });
  return { userId, workspaceId };
}
const post = (e: { payload: string; header: string }, header = e.header) => app.inject({ method: "POST", url: "/api/plans/webhook/stripe", headers: { "content-type": "application/json", "stripe-signature": header }, payload: e.payload });
const deliver = async (events: { payload: string; header: string }[]) => {
  for (const e of events) expect((await post(e)).statusCode).toBe(200);
};
const balance = (a: { userId: string; workspaceId: string }) => svc.wallet(a).then((w) => w.balance);

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: ADMIN, email: `${ADMIN}@t.dev`, name: "admin" }));
  fake = new FakeStripe();
  credits = new CreditService(h.db);
  svc = new PlansService({ db: h.db, credits, stripe: new StripeGateway({ secretKey: "sk_test_fake", webhookSecret: fake.webhookSecret, appUrl: "https://app.test", fetch: fake.fetch }) });
  app = Fastify();
  registerStripeWebhook(app, { service: svc });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await h.close();
});

describe("Plans & Credits", () => {
  let creator: string, pack: string;

  test("administrador: planos e pacotes sem preço não ativam; plano padrão protegido", async () => {
    const plans = await svc.adminPlans();
    expect(plans.find((p) => p.slug === "free")).toMatchObject({ isDefault: true, status: "active", priceCents: 0, credits: 1000 });
    const c = plans.find((p) => p.slug === "creator")!;
    expect(c).toMatchObject({ status: "draft", priceCents: null });
    await expect(svc.setPlanStatus(ADMIN, c.id, "active")).rejects.toThrow(/preço/);
    await expect(svc.setPlanStatus(ADMIN, plans.find((p) => p.slug === "free")!.id, "inactive")).rejects.toThrow(/padrão/);
    await expect(svc.deletePlan(ADMIN, plans.find((p) => p.slug === "free")!.id)).rejects.toThrow(/padrão/);
    const { id: _i, status: _s, subscribers: _n, purchasable: _p, createdAt: _c, updatedAt: _u, ...input } = c;
    await svc.updatePlan(ADMIN, c.id, { ...input, priceCents: 4_990, limits: { ...input.limits, images: 50 } });
    expect((await svc.setPlanStatus(ADMIN, c.id, "active")).purchasable).toBe(true);
    creator = c.id;
    const p = await svc.createPack(ADMIN, { name: "Extra 500", credits: 500, priceCents: 1_990, validityDays: 90, rules: { maxPerMonth: 2, plans: [] } });
    expect(p.status).toBe("inactive");
    await svc.setPackStatus(ADMIN, p.id, "active");
    pack = p.id;
    const audit = await svc.auditLog();
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["plan.update", "plan.activate", "pack.create", "pack.activate"]));
  });

  test("pacote: voltar da página de pagamento NÃO credita; só o webhook assinado; sem duplicar", async () => {
    const a = await makeUser();
    const before = await balance(a);
    const key = randomUUID();
    const { url, paymentId } = await svc.checkout(a, { packId: pack, idempotencyKey: key });
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    // Mesma chave = mesma sessão (duplo clique não cria duas cobranças).
    expect((await svc.checkout(a, { packId: pack, idempotencyKey: key })).paymentId).toBe(paymentId);
    // "Voltou da página de sucesso": nada muda.
    expect((await svc.payment(a, paymentId)).status).toBe("pending");
    expect(await balance(a)).toBe(before);

    const s = fake.sessionByPayment(paymentId)!;
    const events = fake.complete(s.id);
    // Assinatura inválida é recusada e não credita.
    expect((await post(events[0]!, events[0]!.header.replace(/v1=[0-9a-f]+/, "v1=" + "0".repeat(64)))).statusCode).toBe(400);
    expect(await balance(a)).toBe(before);
    await deliver(events);
    await deliver(events); // reenvio do mesmo evento
    expect(await balance(a)).toBe(before + 500);
    const pay = await svc.payment(a, paymentId);
    expect(pay).toMatchObject({ status: "paid", creditsGranted: 500 });
    const w = await svc.wallet(a);
    expect(w.lots.find((l) => l.source === "pack")).toMatchObject({ remaining: 500 });
    const hist = await svc.history(a, { limit: 20 });
    expect(hist[0]).toMatchObject({ kind: "purchase", amount: 500, balanceBefore: before, balanceAfter: before + 500 });

    // Reembolso total: retira só o que restou do pacote.
    await withUsage(a, 1_000_000); // 400 créditos (plano/pacote)
    const [p] = await asSystem(h.db, (tx) => tx.select().from(billingPayments).where(eq(billingPayments.id, paymentId)));
    await deliver(fake.refund(p!.paymentIntentId!, 1_990));
    expect((await svc.payment(a, paymentId)).status).toBe("refunded");
    expect((await svc.wallet(a)).lots.filter((l) => l.source === "pack")).toEqual([]);
  });

  test("pagamento assíncrono (Pix/boleto): fica em processamento até a confirmação; expiração cancela", async () => {
    const a = await makeUser();
    const { paymentId } = await svc.checkout(a, { packId: pack, idempotencyKey: randomUUID() });
    const s = fake.sessionByPayment(paymentId)!;
    const before = await balance(a);
    await deliver(fake.complete(s.id, { paid: false }));
    expect((await svc.payment(a, paymentId)).status).toBe("processing");
    expect(await balance(a)).toBe(before);
    s.payment_status = "paid";
    await deliver([fake.event("checkout.session.async_payment_succeeded", { ...s, _sub: undefined })]);
    expect(await balance(a)).toBe(before + 500);

    const b = await makeUser();
    const r = await svc.checkout(b, { packId: pack, idempotencyKey: randomUUID() });
    await deliver(fake.expire(fake.sessionByPayment(r.paymentId)!.id));
    expect((await svc.payment(b, r.paymentId)).status).toBe("canceled");
  });

  test("assinatura: créditos na fatura paga, limites do plano, troca na renovação, cancelamento e fim", async () => {
    const a = await makeUser();
    const { paymentId } = await svc.checkout(a, { planId: creator, idempotencyKey: randomUUID() });
    const s = fake.sessionByPayment(paymentId)!;
    expect(s.mode).toBe("subscription");
    const before = await balance(a);
    await deliver(fake.complete(s.id));
    const sub = await svc.subscription(a);
    expect(sub).toMatchObject({ status: "active", provider: "stripe", cancelAtPeriodEnd: false });
    expect(sub.plan.slug).toBe("creator");
    expect(await balance(a)).toBe(before + 10_000);
    const pays = await svc.payments(a);
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ status: "paid", kind: "subscription", creditsGranted: 10_000, invoiceNumber: expect.stringMatching(/^TEST-/) });
    const w = await svc.wallet(a);
    expect(w.plan.slug).toBe("creator");
    expect(w.limits.find((l) => l.key === "images")).toMatchObject({ used: 0, max: 50 });
    const [ws] = await asSystem(h.db, (tx) => tx.select().from(workspaces).where(eq(workspaces.id, a.workspaceId)));
    expect(ws!.plan).toBe("creator");

    // Já assinante: novo checkout de plano é recusado (usa "mudar de plano").
    await expect(svc.checkout(a, { planId: creator, idempotencyKey: randomUUID() })).rejects.toBeInstanceOf(PlansError);

    // Troca para outro plano pago: agendada para a renovação.
    const plans = await svc.adminPlans();
    const studio = plans.find((p) => p.slug === "studio")!;
    const { id: _i, status: _s, subscribers: _n, purchasable: _p, createdAt: _c, updatedAt: _u, ...input } = studio;
    await svc.updatePlan(ADMIN, studio.id, { ...input, priceCents: 9_990 });
    await svc.setPlanStatus(ADMIN, studio.id, "active");
    const ch = await svc.changePlan(a, studio.id, randomUUID());
    expect(ch.action).toBe("scheduled");
    expect((await svc.subscription(a)).pendingPlan?.id).toBe(studio.id);
    const [row] = await asSystem(h.db, (tx) => tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, a.workspaceId)));
    // Atualização intermediária do Stripe (metadados) não muda o plano antes da renovação.
    await deliver([fake.event("customer.subscription.updated", fake.subs.get(row!.providerSubscriptionId!)!)]);
    expect((await svc.subscription(a)).plan.slug).toBe("creator");
    await deliver(fake.renew(row!.providerSubscriptionId!));
    const after = await svc.subscription(a);
    expect(after.plan.slug).toBe("studio");
    expect(after.pendingPlan).toBeNull();
    expect((await svc.payments(a)).filter((p) => p.status === "paid")).toHaveLength(2);

    // Falha na renovação: Em atraso.
    await deliver(fake.renew(row!.providerSubscriptionId!, { paid: false }));
    expect((await svc.subscription(a)).status).toBe("past_due");
    expect((await svc.payments(a))[0]).toMatchObject({ status: "failed" });

    // Cancelamento no fim do período, depois retomada, e enfim o fim da assinatura → plano padrão.
    expect((await svc.cancel(a)).cancelAtPeriodEnd).toBe(true);
    await svc.resume(a, randomUUID());
    expect((await svc.subscription(a)).cancelAtPeriodEnd).toBe(false);
    await deliver(fake.end(row!.providerSubscriptionId!));
    const ended = await svc.subscription(a);
    expect(ended.plan.slug).toBe("free");
    expect(ended.provider).toBe("none");
    expect((await svc.portal(a)).url).toMatch(/billing\.stripe\.test/);
  });

  test("permissões: só dono/administrador do workspace compra; sem Stripe configurado não há checkout", async () => {
    const ed = await makeUser("editor");
    await expect(svc.checkout(ed, { packId: pack, idempotencyKey: randomUUID() })).rejects.toThrow(/dono ou um administrador/);
    const off = new PlansService({ db: h.db, credits, stripe: new StripeGateway({ appUrl: "https://app.test" }) });
    const a = await makeUser();
    await expect(off.checkout(a, { packId: pack, idempotencyKey: randomUUID() })).rejects.toThrow(/não configurados/);
    expect((await off.catalog(a)).packs.every((p) => !p.purchasable)).toBe(true);
  });

  test("regras, custos estimados × confirmados, consumo por usuário, receita e ajuste auditado", async () => {
    const r = await svc.updateRules(ADMIN, { rates: { video: { mode: "fixed", fixed: 5, creditsPerUsd: 100, minimum: 0 } }, hire: { feeCredits: { "x-agent": 20 } } });
    expect(r.rates.video.fixed).toBe(5);
    expect(r.hire.freeAgents).toContain("script-agent");
    const rates = (await svc.rules()).providerRates;
    const edited = rates.map((x) => (x.model === "claude-haiku-5-5" ? { ...x, inputPerM: 2 } : x));
    const saved = await svc.updateRules(ADMIN, { providerRates: edited });
    expect(saved.providerRates.find((x) => x.model === "claude-haiku-5-5")).toMatchObject({ inputPerM: 2, source: "admin" });
    expect(saved.providerRates.find((x) => x.model === "claude-opus-5-5")?.source).toBe("reference");

    const a = await makeUser();
    await withUsage(a, 500_000);
    const today = new Date().toISOString().slice(0, 10);
    await svc.addConfirmedCost(ADMIN, { provider: "anthropic", service: "API", periodStart: today, periodEnd: today, amount: 12.5, currency: "USD", reference: "INV-1", note: "" });
    const costs = await svc.providerCosts({});
    const row = costs.rows.find((x) => x.provider === "x")!;
    expect(row.estimatedUsd).toBeGreaterThan(0);
    expect(costs.rows.find((x) => x.provider === "anthropic")!.confirmed).toEqual([{ currency: "USD", amount: 12.5 }]);
    const events = await svc.costEvents({});
    expect(events[0]).toMatchObject({ provider: "x", exempt: false });
    const cons = await svc.consumptionByUser({}, null);
    expect(cons.find((c) => c.workspaceId === a.workspaceId)).toMatchObject({ credits: 200, operations: 1 });
    const rev = await svc.revenue({});
    expect(rev.paidCents).toBeGreaterThan(0);
    expect(rev.byMonth).toHaveLength(6);

    const b0 = await balance(a);
    expect((await svc.adjust(ADMIN, { workspaceId: a.workspaceId, amount: 250, reason: "cortesia" })).balance).toBe(b0 + 250);
    expect((await svc.adjust(ADMIN, { workspaceId: a.workspaceId, amount: -50, reason: "correção" })).balance).toBe(b0 + 200);
    expect((await svc.auditLog()).slice(0, 2).map((x) => x.action)).toEqual(["wallet.adjust", "wallet.adjust"]);
  });
});

async function withUsage(a: { userId: string; workspaceId: string }, inputTokens: number) {
  const { withUser } = await import("@seo-master/db");
  await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, { provider: "x", model: "m", inputTokens, outputTokens: 0 }, { purpose: "teste" }));
}
