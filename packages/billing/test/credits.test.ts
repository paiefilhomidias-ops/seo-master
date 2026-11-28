import { randomUUID } from "node:crypto";
import { asSystem, createDb, creditLedger, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { CreditService, InsufficientCreditsError, creditsFor } from "../src";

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

describe("créditos", () => {
  it("converte tokens em créditos", () => {
    expect(creditsFor({ inputTokens: 0, outputTokens: 0 })).toBe(0);
    expect(creditsFor({ inputTokens: 10, outputTokens: 10 })).toBe(1);
    expect(creditsFor({ inputTokens: 1_000_000, outputTokens: 0 })).toBe(400);
    expect(creditsFor({ model: "claude-haiku-5-5", inputTokens: 1_000_000, outputTokens: 0 })).toBe(10);
    expect(creditsFor({ model: "claude-sonnet-5-5", inputTokens: 1_000_000, outputTokens: 0 })).toBe(200);
  });

  it("concede uma vez por mês, cobra o uso e bloqueia sem saldo", async () => {
    const a = await actor();
    const credits = new CreditService(h.db);
    await credits.ensureMonthlyGrant(a.workspaceId, new Date("2026-11-05"));
    await credits.ensureMonthlyGrant(a.workspaceId, new Date("2026-11-20"));
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, a.workspaceId))).toBe(1_000);

    const spent = await withUser(h.db, a.userId, (tx) =>
      credits.charge(tx, a, { provider: "x", model: "m", inputTokens: 2_000_000, outputTokens: 0 }, { purpose: "teste", agentSlug: "seo-agent" }),
    );
    expect(spent).toBe(800);
    await withUser(h.db, a.userId, (tx) => credits.charge(tx, a, { provider: "x", model: "m", inputTokens: 600_000, outputTokens: 0 }, { purpose: "teste" }));
    await expect(withUser(h.db, a.userId, (tx) => credits.assertCanSpend(tx, a.workspaceId))).rejects.toBeInstanceOf(InsufficientCreditsError);
  });

  it("usuário não consegue se conceder créditos nem ver créditos de outro workspace", async () => {
    const a = await actor();
    const b = await actor();
    await expect(
      withUser(h.db, a.userId, (tx) => tx.insert(creditLedger).values({ workspaceId: a.workspaceId, delta: 1_000_000, reason: "grant", description: "fraude" })),
    ).rejects.toThrow();
    await expect(
      withUser(h.db, a.userId, (tx) => tx.insert(creditLedger).values({ workspaceId: a.workspaceId, delta: 50, reason: "usage", description: "fraude" })),
    ).rejects.toThrow();
    const credits = new CreditService(h.db);
    await credits.ensureMonthlyGrant(b.workspaceId);
    expect(await withUser(h.db, a.userId, (tx) => credits.balance(tx, b.workspaceId))).toBe(0);
  });
});
