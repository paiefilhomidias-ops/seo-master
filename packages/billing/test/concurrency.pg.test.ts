import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { asSystem, createDb, creditLedger, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { eq } from "drizzle-orm";
import { CreditService } from "../src";

/**
 * Concorrência real (Bloco 34): só roda contra um Postgres de verdade — o PGlite tem uma única
 * conexão e nunca sobrepõe transações, por isso escondia a corrida. Defina TEST_DATABASE_URL com
 * um banco VAZIO e descartável (ex.: postgres://postgres@localhost:5432/billing_race).
 */
const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("créditos em Postgres real: requisições simultâneas", () => {
  let h: DbHandle;
  beforeAll(async () => (h = await createDb({ kind: "postgres", url: url! }, { poolMax: 20 })));
  afterAll(() => h?.close());

  async function account() {
    const userId = randomUUID();
    await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId}@t.dev`, name: "u" }));
    const workspaceId = await withUser(h.db, userId, async (tx) => {
      const [ws] = await tx.insert(workspaces).values({ name: "w", createdBy: userId }).returning();
      await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
      return ws!.id;
    });
    return { userId, workspaceId };
  }

  it("a concessão do período em paralelo acontece uma vez e nenhuma chamada falha", async () => {
    const { workspaceId } = await account();
    const credits = new CreditService(h.db);
    const results = await Promise.allSettled(Array.from({ length: 16 }, () => credits.ensurePeriodGrant(workspaceId)));
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    const grants = await asSystem(h.db, (tx) => tx.select().from(creditLedger).where(eq(creditLedger.workspaceId, workspaceId)));
    expect(grants.filter((g) => g.reason === "grant")).toHaveLength(1);
  });

  it("o mesmo débito idempotente em paralelo cobra uma vez", async () => {
    const a = await account();
    const credits = new CreditService(h.db);
    await credits.ensurePeriodGrant(a.workspaceId);
    const debit = () =>
      withUser(h.db, a.userId, (tx) => tx.execute(sql`select app.credit_debit(${a.workspaceId}::uuid, 7, 'usage', 'teste', null, null, 'text', null, null, 'race:debit')`));
    const results = await Promise.allSettled(Array.from({ length: 12 }, debit));
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    const rows = await asSystem(h.db, (tx) => tx.select().from(creditLedger).where(eq(creditLedger.workspaceId, a.workspaceId)));
    expect(rows.filter((r) => r.idempotencyKey === "race:debit")).toHaveLength(1);
  });
});
