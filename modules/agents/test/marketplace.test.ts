import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { FakeProvider } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { asSystem, createDb, customAgents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { MarketplaceService, type Actor } from "../src";

let h: DbHandle;
beforeAll(async () => (h = await createDb({ kind: "pglite" })));
afterAll(() => h.close());

async function actor(grant = true): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId}@t.dev`, name: "u" }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: "w", createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  if (grant) await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

const svc = (ai = new FakeProvider({ inputTokens: 10_000, outputTokens: 2_000 })) => new MarketplaceService({ db: h.db, ai, credits: new CreditService(h.db) });

describe("Agent Marketplace", () => {
  it("catálogo com os cinco agentes, informações completas e contratação gratuita", async () => {
    const A = await actor();
    const m = svc();
    let ov = await m.overview(A);
    expect(ov.firstVisit).toBe(true);
    const catalog = await m.catalog(A);
    expect(catalog.map((c) => c.name)).toEqual(["Script Agent", "SEO Agent", "Thumbnail Architect", "Research Agent", "Shorts Architect"]);
    for (const c of catalog) {
      expect(c.capabilities.length).toBeGreaterThan(3);
      expect(c.limitations.length).toBeGreaterThan(0);
      expect(c.exampleTasks.length).toBeGreaterThan(0);
      expect(c.models.length).toBeGreaterThan(0);
      expect(c.preview.instructions.length).toBeGreaterThan(400);
      expect(c.terms.join(" ")).toMatch(/créditos/);
      expect(c.hire).toBeNull();
    }
    expect(catalog.find((c) => c.slug === "research-agent")!.preview.webResearch).toBe(true);
    expect(catalog.find((c) => c.slug === "thumbnail-architect")!.tools.some((t) => t.status === "planned")).toBe(true);

    const before = ov.credits.balance;
    const hired = await m.hire(A, "seo-agent");
    expect(hired.status).toBe("active");
    await m.hire(A, "seo-agent"); // idempotente
    ov = await m.overview(A);
    expect(ov.hiredCount).toBe(1);
    expect(ov.firstVisit).toBe(false);
    expect(ov.credits.balance).toBe(before); // contratar não consome créditos
    expect((await m.listing(A, "seo-agent")).hire?.status).toBe("active");
    await expect(m.hire(A, "nao-existe")).rejects.toMatchObject({ code: "not_found" });
  });

  it("uso consome créditos atribuídos ao agente; configurações do usuário aplicadas", async () => {
    const A = await actor();
    const ai = new FakeProvider({ inputTokens: 10_000, outputTokens: 2_000 }).on("agents.chat.script-agent", () => ({ reply: "Aqui está o gancho." }));
    const m = svc(ai);
    const { hireId } = await m.hire(A, "script-agent");
    await m.updateSettings(A, hireId, { extraInstructions: "Sempre use humor leve." });
    const conv = await m.chat(A, hireId, { text: "Crie um gancho", attachmentIds: [] });
    expect(conv.messages.map((x) => x.role)).toEqual(["user", "assistant"]);
    expect(ai.calls[0]!.system).toContain("Sempre use humor leve.");
    expect(ai.calls[0]!.system).toContain("Script Agent");
    const conv2 = await m.chat(A, hireId, { conversationId: conv.id, text: "Outro", attachmentIds: [] });
    expect(conv2.messages).toHaveLength(4);

    const d = await m.detail(A, hireId);
    expect(d.stats.aiCalls).toBe(2);
    expect(d.stats.creditsTotal).toBeGreaterThan(0);
    expect(d.usage.every((u) => u.purpose === "agents.chat.script-agent")).toBe(true);
    expect(d.conversations).toHaveLength(1);
    const ov = await m.overview(A);
    expect(ov.credits.balance).toBe(1_000 - d.stats.creditsTotal);
  });

  it("desativar bloqueia o uso; limite de agentes ativos do plano", async () => {
    const A = await actor();
    const m = svc(new FakeProvider().on("agents.chat.seo-agent", () => ({ reply: "ok" })));
    const { hireId } = await m.hire(A, "seo-agent");
    await m.setStatus(A, hireId, "inactive");
    await expect(m.chat(A, hireId, { text: "oi", attachmentIds: [] })).rejects.toMatchObject({ code: "conflict" });
    await m.setStatus(A, hireId, "active");
    // plano gratuito: 10 agentes ativos — cria próprios até o limite
    const base = { role: "Ajudante", description: "Agente de teste do limite", instructions: "Você ajuda o usuário com tarefas de teste de forma clara e objetiva.", capabilities: ["teste"], limitations: [], contextScopes: ["briefing" as const] };
    for (let i = 0; i < 9; i++) await m.createCustomAgent(A, { ...base, name: `Agente ${i}` });
    await expect(m.hire(A, "script-agent")).rejects.toMatchObject({ code: "plan_limit" });
  });

  it("sem créditos não usa; isolamento entre workspaces; agente próprio não se publica sozinho", async () => {
    const A = await actor(false); // sem concessão de créditos
    const B = await actor();
    const m = svc(new FakeProvider().on("agents.chat.seo-agent", () => ({ reply: "ok" })));
    const { hireId } = await m.hire(A, "seo-agent");
    await expect(m.chat(A, hireId, { text: "oi", attachmentIds: [] })).rejects.toMatchObject({ code: "insufficient_credits" });
    await expect(m.detail(B, hireId)).rejects.toMatchObject({ code: "not_found" });
    expect(await m.hires(B)).toEqual([]);

    const own = await m.createCustomAgent(B, {
      name: "Revisor de Tom", role: "Revisa o tom", description: "Revisa textos no tom do canal", instructions: "Você revisa textos para manter o tom de voz do canal, apontando trechos fora do padrão.",
      capabilities: ["revisão"], limitations: [], contextScopes: ["briefing", "dependency_outputs"],
    });
    expect(own.agent.origin).toBe("custom");
    const customId = own.agent.slug.replace("custom-", "");
    await expect(
      withUser(h.db, B.userId, (tx) => tx.update(customAgents).set({ visibility: "published" }).where(eq(customAgents.id, customId))),
    ).rejects.toThrow();
    expect((await m.submitForReview(B, customId)).visibility).toBe("submitted");
  });
});
