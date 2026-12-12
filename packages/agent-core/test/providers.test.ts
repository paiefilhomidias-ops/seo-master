import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { AnthropicProvider, GeminiProvider, ManusProvider, ProviderRouter } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { asSystem, createDb, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { z } from "zod";
import { AgentCore, type CoreActor } from "../src";

/*
 * Agentes usando os provedores pelo Agent Core, com os adaptadores REAIS e o
 * roteador central; só o transporte HTTP é simulado (confere o formato oficial).
 */
let h: DbHandle;
beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

async function actor(owner = false): Promise<{ a: CoreActor; credits: CreditService }> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `p-${userId}@t.dev`, name: "p" }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: "p", createdBy: userId, ...(owner ? { kind: "platform" as const } : {}) }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  // Conta isenta: workspace interno da plataforma (mesma regra do proprietário principal).
  const credits = new CreditService(h.db);
  await credits.ensureMonthlyGrant(workspaceId);
  return { a: { userId, workspaceId }, credits };
}

const Verdict = z.object({ verdict: z.string() });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("Agent Core + roteador de provedores (adaptadores reais, transporte simulado)", () => {
  it("Gemini analisa imagem por modelo escolhido; consumo e custo registrados por provedor", async () => {
    const { a, credits } = await actor();
    const calls: string[] = [];
    const gemini = new GeminiProvider({
      apiKey: "g",
      fetch: (async (url: string) => {
        calls.push(url);
        return json({ candidates: [{ content: { parts: [{ text: '{"verdict":"thumbnail legível"}' }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 } });
      }) as unknown as typeof fetch,
    });
    const router = new ProviderRouter({ providers: [new AnthropicProvider({}), gemini, new ManusProvider({})] });
    const core = new AgentCore({ db: h.db, ai: router, credits, retry: { attempts: 1, baseDelayMs: 0 } });
    const r = await core.execute(a, {
      agent: { kind: "system", slug: "visual-director" },
      module: "visual",
      purpose: "visual.review",
      model: "gemini-3.1-flash-lite",
      messages: [{ role: "user", content: [{ type: "image", mediaType: "image/png", base64: "AAAA" }, { type: "text", text: "Avalie" }] }],
      schema: Verdict,
    });
    expect(r.data.verdict).toBe("thumbnail legível");
    expect(calls[0]).toContain("/models/gemini-3.1-flash-lite:generateContent");
    const [ev] = await asSystem(h.db, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, a.workspaceId)));
    expect(ev).toMatchObject({ provider: "google", model: "gemini-3.1-flash-lite", inputTokens: 1000, outputTokens: 100 });
    expect(ev!.costMicroUsd).toBe(Math.round(1000 * 0.25 + 100 * 1.5)); // US$ 0,25 / 1,50 por milhão
  });

  it("sem a capacidade exigida, o Agent Core recusa com mensagem clara; provedor sem chave fica indisponível", async () => {
    const { a, credits } = await actor();
    const router = new ProviderRouter({ providers: [new AnthropicProvider({}), new GeminiProvider({ apiKey: "g" })] });
    const core = new AgentCore({ db: h.db, ai: router, credits });
    await expect(core.execute(a, { agent: { kind: "system", slug: "sigma" }, module: "t", purpose: "t", model: "gemini-3.8-flash", webResearch: { maxSearches: 2 }, messages: [{ role: "user", content: "pesquise" }], schema: Verdict })).rejects.toMatchObject({ code: "validation_error", message: expect.stringMatching(/pesquisa na internet/) });
    // Padrão da plataforma (Claude) sem chave: indisponível com o motivo real, sem trocar de provedor sozinho.
    await expect(core.execute(a, { agent: { kind: "system", slug: "sigma" }, module: "t", purpose: "t", messages: [{ role: "user", content: "oi" }], schema: Verdict })).rejects.toMatchObject({ code: "ai_unavailable", message: expect.stringMatching(/Anthropic.*não está configurada/) });
  });

  it("Manus: só a conta isenta usa sem tarifa cadastrada; créditos do provedor ficam registrados", async () => {
    const manusFetch = (async (url: string) =>
      url.endsWith("/task.create") ? json({ ok: true, task_id: "t9", task_url: "https://manus.im/app/t9" })
      : url.includes("task.detail") ? json({ ok: true, task: { status: "stopped", credit_usage: 120 } })
      : json({ ok: true, messages: [{ type: "structured_output_result", structured_output_result: { success: true, value: { verdict: "mercado em alta" } } }] })) as unknown as typeof fetch;
    const router = new ProviderRouter({ providers: [new ManusProvider({ apiKey: "m", fetch: manusFetch, sleep: async () => {} })] });
    const req = { agent: { kind: "system" as const, slug: "sigma" as const }, module: "research", purpose: "research.market", model: "manus-standard", messages: [{ role: "user" as const, content: "Pesquise o mercado de vídeos de culinária." }], schema: Verdict };

    const common = await actor();
    await expect(new AgentCore({ db: h.db, ai: router, credits: common.credits }).execute(common.a, req)).rejects.toThrow(/tarifa de créditos/);

    const owner = await actor(true);
    const r = await new AgentCore({ db: h.db, ai: router, credits: owner.credits }).execute(owner.a, req);
    expect(r.data.verdict).toBe("mercado em alta");
    const [ev] = await asSystem(h.db, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.workspaceId, owner.a.workspaceId)));
    expect(ev).toMatchObject({ provider: "manus", model: "manus-standard", providerUnit: "manus_credits", providerUnits: 120, exempt: true, credits: 0 });
  });
});
