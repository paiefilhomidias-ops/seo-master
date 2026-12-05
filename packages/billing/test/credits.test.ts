import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  asSystem,
  billingPlans,
  billingSettings,
  createDb,
  creditLedger,
  creditWallets,
  mktAdmins,
  usageEvents,
  users,
  withUser,
  workspaceMembers,
  workspaces,
  type DbHandle,
} from "@seo-master/db";
import { eq } from "drizzle-orm";
import { CreditService, InsufficientCreditsError, creditsFor, defaultRules } from "../src";

let h: DbHandle;
beforeAll(async () => (h = await createDb({ kind: "pglite" })));
afterAll(() => h.close());

async function actor() {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId}@t.dev`, name: "u" }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: "w", createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId };
}
const usage = (inputTokens: number) => ({ provider: "x", model: "m", inputTokens, outputTokens: 0 });

describe("créditos", () => {
  it("converte custo em créditos pelas regras (100 por US$ 1, mínimo 1)", () => {
    expect(creditsFor({ inputTokens: 0, outputTokens: 0 })).toBe(0);
    expect(creditsFor({ inputTokens: 10, outputTokens: 10 })).toBe(1);
    expect(creditsFor({ inputTokens: 1_000_000, outputTokens: 0 })).toBe(400);
    expect(creditsFor({ model: "claude-haiku-5-5", inputTokens: 1_000_000, outputTokens: 0 })).toBe(10);
    expect(creditsFor({ model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 0 })).toBe(200);
    const r = defaultRules();
    expect(r.hire.freeAgents).toEqual(["script-agent", "seo-agent", "thumbnail-architect", "research-agent", "shorts-architect"]);
    expect(r.rates.video).toMatchObject({ mode: "fixed", fixed: 0 });
    expect(r.providerRates.every((p) => p.source === "reference")).toBe(true);
  });

  it("concede uma vez por período, cobra o uso e bloqueia sem saldo", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    const now = new Date();
    await credits.ensurePeriodGrant(a.workspaceId, now);
    await credits.ensurePeriodGrant(a.workspaceId, now);
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(1_000);

    const spent = await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, usage(2_000_000), { purpose: "teste", agentSlug: "seo-agent" }));
    expect(spent).toBe(800);
    await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, usage(600_000), { purpose: "teste" }));
    const err = await withUser(h.db, a.userId, (tx) => credits.assertCanSpend(tx, a.workspaceId)).catch((e) => e);
    expect(err).toBeInstanceOf(InsufficientCreditsError);
    expect((err as InsufficientCreditsError).block.kind).toBe("credits");
    expect((err as InsufficientCreditsError).block.renewsAt).toBeTruthy();

    // Livro-razão com saldo antes/depois; a dívida (uso além do saldo) é quitada na próxima concessão.
    const rows = await withUser(h.db, a.userId, (tx) => tx.select().from(creditLedger).where(eq(creditLedger.workspaceId, a.workspaceId)).orderBy(creditLedger.createdAt));
    expect(rows.map((r) => [r.delta, r.balanceBefore, r.balanceAfter])).toEqual([
      [1000, 0, 1000],
      [-800, 1000, 200],
      [-240, 200, -40],
    ]);
    const [w] = await asSystem(h.db, (tx) => tx.select().from(creditWallets).where(eq(creditWallets.workspaceId, a.workspaceId)));
    expect(w).toMatchObject({ balance: -40, debt: 40 });
  });

  it("reserva antes, liquida uma vez (idempotente) e libera em falha", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    await credits.grant({ workspaceId: a.workspaceId, amount: 500, source: "adjustment", reason: "adjustment", description: "teste", key: `t:${a.workspaceId}` });
    const hold = await withUser(h.db, a.userId, (tx) => credits.reserve(tx, a, { resource: "text", estimate: 300, purpose: "t" }));
    expect(hold).toBeTruthy();
    // 500 − 300 reservados: uma segunda operação de 300 é bloqueada antes de começar.
    await expect(withUser(h.db, a.userId, (tx) => credits.reserve(tx, a, { resource: "text", estimate: 300, purpose: "t2" }))).rejects.toBeInstanceOf(InsufficientCreditsError);
    // Liquida com o custo real; repetir a mesma chave não cobra de novo.
    for (let i = 0; i < 2; i++) {
      await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, usage(250_000), { purpose: "t", holdId: hold, idempotencyKey: `run:${hold}` }));
    }
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(400);
    expect(await withUser(h.db, a.userId, (tx) => credits.held(tx, a.workspaceId))).toBe(0);
    // Falha: a reserva é liberada e nada é cobrado.
    const h2 = await withUser(h.db, a.userId, (tx) => credits.reserve(tx, a, { resource: "text", estimate: 100, purpose: "falha" }));
    await withUser(h.db, a.userId, (tx) => credits.release(tx, h2!, "provedor indisponível"));
    expect(await withUser(h.db, a.userId, (tx) => credits.held(tx, a.workspaceId))).toBe(0);
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(400);
  });

  it("limites do plano bloqueiam com o limite, o uso e alternativas", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    await credits.grant({ workspaceId: a.workspaceId, amount: 1000, source: "adjustment", reason: "adjustment", description: "t", key: `l:${a.workspaceId}` });
    await asSystem(h.db, (tx) => tx.update(billingPlans).set({ limits: { activeAgents: 10, images: 1 } }).where(eq(billingPlans.slug, "free")));
    credits.invalidate();
    try {
      await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, { provider: "google", model: "gemini-2.5-flash-image", inputTokens: 100, outputTokens: 1290 }, { purpose: "image", resource: "image" }));
      const err = await withUser(h.db, a.userId, (tx) => credits.assertCanSpend(tx, a.workspaceId, { resource: "image", estimate: 4 })).catch((e) => e);
      expect(err).toBeInstanceOf(InsufficientCreditsError);
      expect(err.block).toMatchObject({ kind: "limit", used: 1, max: 1 });
      expect(err.message).toMatch(/Limite do plano Gratuito atingido/);
      // Outros recursos seguem liberados.
      await withUser(h.db, a.userId, (tx) => credits.assertCanSpend(tx, a.workspaceId, { resource: "text", estimate: 4 }));
    } finally {
      await asSystem(h.db, (tx) => tx.update(billingPlans).set({ limits: { activeAgents: 10 } }).where(eq(billingPlans.slug, "free")));
      credits.invalidate();
    }
  });

  it("taxa de contratação: agentes iniciais sem taxa; demais pela tabela do administrador", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    await credits.grant({ workspaceId: a.workspaceId, amount: 100, source: "adjustment", reason: "adjustment", description: "t", key: `h:${a.workspaceId}` });
    await asSystem(h.db, (tx) => tx.insert(billingSettings).values({ id: "main", data: { hire: { freeAgents: ["seo-agent"], feeCredits: { "x-agent": 30 } } } }));
    credits.invalidate();
    try {
      expect(await withUser(h.db, a.userId, (tx) => credits.chargeHire(tx, a, "seo-agent"))).toBe(0);
      expect(await withUser(h.db, a.userId, (tx) => credits.chargeHire(tx, a, "x-agent"))).toBe(30);
      expect(await withUser(h.db, a.userId, (tx) => credits.chargeHire(tx, a, "x-agent"))).toBe(30); // idempotente
      expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(70);
    } finally {
      await asSystem(h.db, (tx) => tx.delete(billingSettings).where(eq(billingSettings.id, "main")));
      credits.invalidate();
    }
  });

  it("proprietário: só com a configuração do servidor + dono da plataforma; custo continua registrado", async () => {
    const o = await actor();
    const other = await actor();
    await asSystem(h.db, (tx) => tx.insert(mktAdmins).values({ userId: o.userId, role: "owner", source: "env" }));
    const noConfig = new CreditService(h.db);
    await expect(withUser(h.db, o.userId, (tx) => noConfig.assertCanSpend(tx, o.workspaceId))).rejects.toBeInstanceOf(InsufficientCreditsError);

    const credits = new CreditService(h.db, { ownerUserId: o.userId });
    await withUser(h.db, o.userId, (tx) => credits.assertCanSpend(tx, o.workspaceId, { resource: "image", estimate: 1_000_000 }));
    expect(await withUser(h.db, o.userId, (tx) => credits.reserve(tx, o, { resource: "text", estimate: 999, purpose: "t" }))).toBeNull();
    expect(await withUser(h.db, o.userId, (tx) => credits.charge(tx, o, usage(1_000_000), { purpose: "t" }))).toBe(0);
    const [ev] = await withUser(h.db, o.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, o.workspaceId)));
    expect(ev).toMatchObject({ credits: 0, exempt: true, costMicroUsd: 4_000_000 });
    expect(await withUser(h.db, o.userId, (tx) => credits.balance(tx, o.workspaceId))).toBe(0);
    // O mesmo id configurado não isenta o workspace de outra pessoa, e outra pessoa não vira isenta.
    await expect(withUser(h.db, other.userId, (tx) => credits.assertCanSpend(tx, other.workspaceId))).rejects.toBeInstanceOf(InsufficientCreditsError);
    // Dono revogado deixa de ser isento.
    await asSystem(h.db, (tx) => tx.update(mktAdmins).set({ revokedAt: new Date() }).where(eq(mktAdmins.userId, o.userId)));
    const fresh = new CreditService(h.db, { ownerUserId: o.userId });
    await expect(withUser(h.db, o.userId, (tx) => fresh.assertCanSpend(tx, o.workspaceId))).rejects.toBeInstanceOf(InsufficientCreditsError);
  });

  it("usuário não consegue se conceder créditos, mexer na carteira nem ver outro workspace", async () => {
    const a = await actor();
    const b = await actor();
    await expect(
      withUser(h.db, a.userId, (tx) => tx.insert(creditLedger).values({ workspaceId: a.workspaceId, delta: 1_000_000, reason: "grant", description: "fraude" })),
    ).rejects.toThrow();
    await expect(withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_grant(${a.workspaceId}::uuid, 1000, 'pack', null, null, 'purchase', 'fraude', 'f', null, null)`))).rejects.toThrow();
    await expect(withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_take(${b.workspaceId}::uuid, 1, null, 'adjustment', 'x', 'y', null)`))).rejects.toThrow();
    await expect(withUser(h.db, a.userId, (tx) => tx.update(creditWallets).set({ balance: 999_999 }).where(eq(creditWallets.workspaceId, a.workspaceId)))).rejects.toThrow();
    // Débito negativo (crédito disfarçado) e débito no workspace de outro são recusados.
    await expect(withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_debit(${a.workspaceId}::uuid, -500, 'usage', 'x', null, null, null, null, null, null)`))).rejects.toThrow();
    await expect(withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_debit(${b.workspaceId}::uuid, 5, 'usage', 'x', null, null, null, null, null, null)`))).rejects.toThrow();
    await expect(withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_hold(${b.workspaceId}::uuid, 5, 'text', 'x', null, null, null)`))).rejects.toThrow();
    const credits = new CreditService(h.db);
    await credits.ensurePeriodGrant(b.workspaceId);
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, b.workspaceId))).toBe(0);
  });

  it("reembolso de pacote retira só o que resta daquele pagamento", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    const paymentId = randomUUID();
    await asSystem(h.db, (tx) => tx.execute(sql`insert into billing_payments (id, workspace_id, kind, provider, status, amount_cents, currency, description, idempotency_key) values (${paymentId}::uuid, ${a.workspaceId}::uuid, 'pack', 'stripe', 'paid', 100, 'BRL', 'Pacote', 'k1')`));
    await credits.grant({ workspaceId: a.workspaceId, amount: 300, source: "pack", reason: "purchase", description: "Pacote", key: `pack:${paymentId}`, paymentId });
    await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, usage(250_000), { purpose: "t" })); // 100
    await credits.take({ workspaceId: a.workspaceId, amount: 300, paymentId, reason: "refund", description: "Reembolso", key: `refund:${paymentId}` });
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(0);
  });
});
