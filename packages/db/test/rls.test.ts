import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { asSystem, createDb, ideas, withUser, workspaceMembers, workspaces, users, ideaMessages, type DbHandle } from "../src";

let h: DbHandle;
const A = randomUUID();
const B = randomUUID();
let wsA = "";
let wsB = "";

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  await asSystem(h.db, async (tx) => {
    await tx.insert(users).values([
      { id: A, email: "a@test.dev", name: "A" },
      { id: B, email: "b@test.dev", name: "B" },
    ]);
  });
  // Cada usuário cria o próprio workspace pelas políticas (caminho real).
  for (const [uid, set] of [[A, (v: string) => (wsA = v)], [B, (v: string) => (wsB = v)]] as const) {
    await withUser(h.db, uid, async (tx) => {
      const [ws] = await tx.insert(workspaces).values({ name: `ws-${uid}`, createdBy: uid }).returning();
      await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: uid, role: "owner" });
      set(ws!.id);
    });
  }
});
afterAll(() => h.close());

describe("isolamento entre usuários (RLS)", () => {
  it("cada usuário vê apenas as próprias ideias", async () => {
    await withUser(h.db, A, (tx) => tx.insert(ideas).values({ workspaceId: wsA, createdBy: A, title: "ideia A", facts: {} }));
    await withUser(h.db, B, (tx) => tx.insert(ideas).values({ workspaceId: wsB, createdBy: B, title: "ideia B", facts: {} }));
    const seenByA = await withUser(h.db, A, (tx) => tx.select().from(ideas));
    const seenByB = await withUser(h.db, B, (tx) => tx.select().from(ideas));
    expect(seenByA.map((i) => i.title)).toEqual(["ideia A"]);
    expect(seenByB.map((i) => i.title)).toEqual(["ideia B"]);
  });

  it("não permite gravar no workspace de outro usuário", async () => {
    await expect(
      withUser(h.db, A, (tx) => tx.insert(ideas).values({ workspaceId: wsB, createdBy: A, title: "invasão", facts: {} })),
    ).rejects.toThrow();
  });

  it("não permite alterar nem apagar dados de outro workspace", async () => {
    const updated = await withUser(h.db, A, (tx) =>
      tx.update(ideas).set({ title: "hackeado" }).where(eq(ideas.workspaceId, wsB)).returning(),
    );
    expect(updated).toHaveLength(0);
    const deleted = await withUser(h.db, A, (tx) => tx.delete(ideas).where(eq(ideas.workspaceId, wsB)).returning());
    expect(deleted).toHaveLength(0);
  });

  it("não permite anexar mensagem do próprio workspace a uma ideia de outro workspace", async () => {
    const [ideaB] = await asSystem(h.db, (tx) => tx.select().from(ideas).where(eq(ideas.workspaceId, wsB)));
    await expect(
      withUser(h.db, A, (tx) =>
        tx.insert(ideaMessages).values({ ideaId: ideaB!.id, workspaceId: wsA, role: "user", content: "x" }),
      ),
    ).rejects.toThrow();
  });

  it("sem usuário definido, nada é visível", async () => {
    const rows = await h.db.transaction(async (tx) => {
      await tx.execute(sql`set local role app_user`);
      return tx.select().from(ideas);
    });
    expect(rows).toHaveLength(0);
  });
});
