import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { FakeProvider } from "@seo-master/ai";
import { asSystem, createDb, ideas, memoryEntries, mktActions, mktAudit, mktCampaigns, mktRecommendations, projects, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { MarketingService, MktError, PlatformAdmins, resolvePeriod, usdOf, type VerifiedAdmin } from "../src";

let h: DbHandle;
beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

async function makeUser(name: string, email = `${name}-${randomUUID()}@t.dev`, opts: { plan?: string; createdAt?: Date } = {}) {
  const userId = randomUUID();
  await asSystem(h.db, async (tx) => {
    await tx.insert(users).values({ id: userId, email, name, ...(opts.createdAt ? { createdAt: opts.createdAt } : {}) });
  });
  const workspaceId = await asSystem(h.db, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: `WS ${name}`, createdBy: userId, plan: opts.plan ?? "free" }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId, email };
}
const usage = (u: { userId: string; workspaceId: string }, at: Date, model = "claude-opus-5-5", inp = 1_000_000, out = 100_000, credits = 10) =>
  asSystem(h.db, (tx) => tx.insert(usageEvents).values({ workspaceId: u.workspaceId, userId: u.userId, provider: "anthropic", model, purpose: "test", inputTokens: inp, outputTokens: out, credits, createdAt: at }));

const ai = new FakeProvider({ inputTokens: 2_000, outputTokens: 1_000 });
const PAGES: Record<string, string> = {
  "https://rival.example/": "<html><head><title>Rival</title></head><body><h1>Rival Studio</h1><p>Plano Pro por R$ 49 por mês com roteiros ilimitados.</p></body></html>",
  "https://rival.example/precos": "<html><body><p>Plano Básico gratuito com 3 roteiros.</p></body></html>",
};
const web = {
  lookup: async (host: string) => [{ address: host.startsWith("interno") ? "10.0.0.8" : "93.184.216.34" }],
  fetch: (async (url: string) => (PAGES[url] ? new Response(PAGES[url], { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("nf", { status: 404 }))) as unknown as typeof fetch,
};

let owner: Awaited<ReturnType<typeof makeUser>>, analyst: Awaited<ReturnType<typeof makeUser>>, customer: Awaited<ReturnType<typeof makeUser>>, paid: Awaited<ReturnType<typeof makeUser>>, old: Awaited<ReturnType<typeof makeUser>>;
let admins: PlatformAdmins, svc: MarketingService, A: VerifiedAdmin;
const settle = () => svc.idle();

describe("Marketing AI", () => {
  test("acesso: só administradores da plataforma; analistas com permissões; workspace interno separado", async () => {
    owner = await makeUser("Dona", "dona@seomaster.test");
    analyst = await makeUser("Analista");
    customer = await makeUser("Cliente");
    admins = new PlatformAdmins(h.db, ["Dona@SEOmaster.test"]);
    svc = new MarketingService({ db: h.db, ai, admins, web });
    await admins.sync();

    await expect(admins.require(customer.userId)).rejects.toThrow(MktError);
    expect(await admins.dto(customer.userId)).toBeNull();
    A = await admins.require(owner.userId);
    expect(A.role).toBe("owner");
    expect(A.workspaceId).not.toBe(owner.workspaceId);
    const [pws] = await asSystem(h.db, (tx) => tx.select().from(workspaces).where(eq(workspaces.id, A.workspaceId)));
    expect(pws!.kind).toBe("platform");

    // Promoção só pela configuração do servidor (não existe método/rota para um administrador promover contas).
    expect((admins as unknown as Record<string, unknown>).grant).toBeUndefined();
    await admins.grantFromServer(analyst.email, "analyst", { campaigns: true });
    const an = await admins.require(analyst.userId);
    expect(an.role).toBe("analyst");
    expect(Object.entries(an.permissions).filter(([, v]) => v).map(([k]) => k)).toEqual(["campaigns"]);
    await expect(admins.require(analyst.userId, "financial")).rejects.toThrow(/permissão/);
    await expect(svc.updateSettings(an, { currency: "USD" })).rejects.toThrow(/dono/);
    await expect(admins.grantFromServer("ninguem@t.dev", "analyst")).rejects.toThrow(/Nenhum usuário/);
    // Só o dono altera níveis; ninguém altera o próprio acesso; conta comum não vira administradora por aqui.
    await expect(admins.updateAccess(an, owner.userId, "admin", {}, "")).rejects.toThrow(/proprietário/);
    await expect(admins.updateAccess(A, customer.userId, "admin", {}, "")).rejects.toThrow(/não é administradora/);
    const up = await admins.updateAccess(A, analyst.userId, "operator", { financial: true }, "suporte");
    expect(up.permissions.users_manage).toBe(true);
    expect(up.permissions.financial).toBe(true);
    expect(up.permissions.settings).toBe(false);
    await admins.updateAccess(A, analyst.userId, "analyst", { campaigns: true }, "volta a analista");

    // Usuários comuns não leem as tabelas administrativas (RLS sem política para app_user).
    await expect(withUser(h.db, customer.userId, (tx) => tx.select().from(mktCampaigns))).rejects.toThrow();
    // Revogação: o analista perde o acesso e sai do workspace interno.
    await admins.revoke(A, analyst.userId);
    await expect(admins.require(analyst.userId)).rejects.toThrow(MktError);
    const members = await asSystem(h.db, (tx) => tx.select().from(workspaceMembers).where(eq(workspaceMembers.workspaceId, A.workspaceId)));
    expect(members.map((m) => m.userId)).toEqual([owner.userId]);
    await expect(admins.revoke(A, owner.userId)).rejects.toThrow(/próprio acesso/);
    await admins.grantFromServer(analyst.email, "analyst", { campaigns: true });
    const audit = await asSystem(h.db, (tx) => tx.select().from(mktAudit));
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["admin.grant", "admin.revoke"]));
  });

  test("indicadores: valores reais, períodos, comparação e indisponíveis com motivo", async () => {
    paid = await makeUser("Pago", undefined, { plan: "creator" });
    old = await makeUser("Antigo", undefined, { createdAt: ago(45) });
    // Atividade: cliente e pago ativos agora; antigo ativo só no período anterior.
    await usage(customer, ago(2));
    await usage(paid, ago(3), "claude-opus-5-5", 500_000, 50_000, 5);
    await usage(old, ago(40));
    await usage(customer, ago(35));
    await asSystem(h.db, (tx) => tx.insert(projects).values({ workspaceId: paid.workspaceId, name: "Projeto", createdBy: paid.userId, createdAt: ago(1) }));
    await asSystem(h.db, (tx) => tx.insert(ideas).values({ workspaceId: customer.workspaceId, createdBy: customer.userId, title: "Ideia", facts: {}, createdAt: ago(1) }));

    const ov = await svc.metrics.overview({ preset: "30d" }, await svc.settings());
    const k = (key: string) => ov.kpis.find((x) => x.key === key)!;
    expect(k("totalUsers").value).toBe(5);
    expect(k("newUsers").value).toBe(4); // "Antigo" foi cadastrado há 45 dias
    expect(k("activeUsers").value).toBe(2); // admins e workspace interno não contam
    expect(k("activeUsers").series!.length).toBe(30);
    expect(k("paidSubscriptions").value).toBe(1);
    expect(k("freeSubscriptions").value).toBe(4);
    expect(k("paidSubscriptions").availability.status).toBe("partial");
    for (const key of ["mrr", "revenue", "conversion", "newSubscriptions", "cancellations"]) {
      expect(k(key).value).toBeNull();
      expect(k(key).availability.status).toBe("unavailable");
      expect(k(key).availability.reason).toMatch(/pagamentos/i);
    }
    // Retenção: ativos no período anterior = cliente + antigo; voltou só o cliente.
    expect(k("retention").value).toBe(50);
    const expectedUsd = usdOf("claude-opus-5-5", 1_000_000, 100_000) + usdOf("claude-opus-5-5", 500_000, 50_000);
    expect(k("aiCosts").value).toBeCloseTo(expectedUsd, 3);
    expect(k("operationalCosts").availability.status).toBe("unavailable");
    expect(k("campaigns").availability.status).toBe("unavailable");
    expect(ov.dependencies.map((d) => d.name).join(" ")).toMatch(/Pagamentos/);

    const b = await svc.metrics.behavior({ preset: "30d" });
    const f = (m: string) => b.features.find((x) => x.module === m)!;
    expect(f("projects").events).toBe(1);
    expect(f("ideas").events).toBe(1);
    expect(f("projects").smallGroup).toBe(true);
    expect(b.funnels.find((x) => x.key === "activation")!.steps[0]!.count).toBe(4);
    expect(b.funnels.find((x) => x.key === "ideas")!.steps.map((s) => s.count)).toEqual([1, 0, 0]);

    const p = resolvePeriod({ preset: "custom", from: "2026-01-01", to: "2026-01-10" });
    expect(p.previous).toEqual({ from: "2025-12-22", to: "2025-12-31" });
  });

  test("financeiro: custos por categoria e plano, custos informados rateados, margem estimada e desequilíbrios", async () => {
    await svc.updateSettings(A, { currency: "BRL", usdRate: 5, planPrices: { creator: 4900 } });
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 59 * DAY).toISOString().slice(0, 10);
    await svc.addCost(A, { category: "infrastructure", description: "Servidor", amountCents: 60_000, periodStart: start, periodEnd: today });
    const fin = await svc.metrics.financial({ preset: "30d" }, await svc.settings());
    expect(fin.revenue.availability.status).toBe("unavailable");
    expect(fin.operationalCosts.total).toBeCloseTo(300, 0); // 600 em 60 dias → 30 dias = 300
    const creator = fin.plans.find((x) => x.plan === "creator")!;
    expect(creator.workspaces).toBe(1);
    expect(creator.aiCost.converted).toBeCloseTo(usdOf("claude-opus-5-5", 500_000, 50_000) * 5, 2);
    expect(creator.marginEstimate).not.toBeNull();
    expect(creator.note).toMatch(/Estimativa/);
    expect(fin.plans.find((x) => x.plan === "studio")!.marginEstimate).toBeNull(); // sem preço informado
    expect(fin.imbalances.some((i) => /gratuito/.test(i.text))).toBe(true);
    expect(fin.credits.byPlan.find((x) => x.plan === "free")!.credits).toBe(10);
    const ov = await svc.metrics.overview({ preset: "30d" }, await svc.settings());
    expect(ov.kpis.find((x) => x.key === "operationalCosts")!.availability.status).toBe("available");
  });

  test("chat: fatos agregados sem dados pessoais, memória, ações só como proposta", async () => {
    ai.on("marketing.chat", async () => ({ reply: "[teste] Os usuários ativos caíram.", factsUsed: ["F1", "F99"], remember: ["Meta do trimestre: 100 assinantes"], proposedActions: [{ type: "promotion", title: "Desconto de 20% no Criador", rationale: "Conversão", details: "Cupom por 7 dias" }] }));
    const conv = await svc.createConversation(A);
    await svc.send(A, conv, "Como estão os usuários?");
    await expect(svc.send(A, conv, "outra")).rejects.toThrow(/Aguarde/);
    await settle();
    const msgs = await svc.messages(A, conv);
    expect(msgs.map((m) => m.status)).toEqual(["done", "done"]);
    expect(msgs[1]!.facts.map((f) => f.id)).toEqual(["F1"]);
    expect(msgs[1]!.actions[0]!.status).toBe("pending");
    const req = ai.calls.at(-1)!;
    const prompt = JSON.stringify(req.messages) + req.system;
    for (const u of [customer, paid, old, owner]) expect(prompt).not.toContain(u.email);
    expect(prompt).toContain("<fatos>");
    expect(prompt).toMatch(/Receita recorrente.*pagamentos/);
    const mem = await svc.memory(A);
    expect(mem.map((m) => m.content)).toEqual(["Meta do trimestre: 100 assinantes"]);
    const [me] = await asSystem(h.db, (tx) => tx.select().from(memoryEntries).where(eq(memoryEntries.agentSlug, "marketing-ai")));
    expect(me!.workspaceId).toBe(A.workspaceId);
    // Segunda pergunta: a memória entra no contexto.
    ai.on("marketing.chat", async () => ({ reply: "ok", factsUsed: [], remember: [], proposedActions: [] }));
    await svc.send(A, conv, "E a meta?");
    await settle();
    expect(JSON.stringify(ai.calls.at(-1)!.messages)).toContain("Meta do trimestre");
    // Conversas são pessoais.
    const an = await admins.require(analyst.userId);
    await expect(svc.messages(an, conv)).rejects.toThrow(/não encontrada/);
    // Custo interno registrado no workspace interno, sem créditos de clientes.
    const fin = await svc.metrics.financial({ preset: "7d" }, await svc.settings());
    expect(fin.aiCosts.internalUsd).toBeGreaterThan(0);
  });

  test("aprovações: decisão explícita, permissões, sem decisão dupla e registro", async () => {
    const [act] = await svc.actions({ status: "pending" });
    const an = await admins.require(analyst.userId);
    await expect(svc.decideAction(an, act!.id, "approved", "")).rejects.toThrow(/decisões/);
    await svc.decideAction(A, act!.id, "approved", "Pode seguir");
    await expect(svc.decideAction(A, act!.id, "rejected", "")).rejects.toThrow(/pendente/);
    const [done] = await svc.actions({ status: "approved" });
    expect(done!.execution).toMatch(/Nenhuma integração/);
    expect((await svc.decisions()).some((d) => d.id === act!.id && d.status === "Aprovada")).toBe(true);
    expect((await svc.auditLog()).some((x) => x.action === "action.approve")).toBe(true);
  });

  test("análises: recomendações com prioridade; evidência inválida vira hipótese; financeiro exige permissão", async () => {
    ai.on("marketing.analysis", async () => ({
      summary: "[teste] Uso concentrado em projetos.",
      findings: [{ text: "Projetos foi usado.", kind: "fato", evidence: ["F3"] }, { text: "Sem prova", kind: "fato", evidence: ["F404"] }],
      recommendations: [{ area: "conversion", title: "Teste de plano anual", rationale: "Base gratuita grande", expectedImpact: "Mais conversões (hipótese)", priority: "high", evidence: ["F2"] }],
      dataGaps: ["Pagamentos"],
    }));
    const an = await admins.require(analyst.userId);
    await expect(svc.createAnalysis(an, { kind: "financial", period: { preset: "30d" }, focus: [], question: "" })).rejects.toThrow(/financeira/);
    const id = await svc.createAnalysis(A, { kind: "strategy", period: { preset: "30d" }, focus: ["conversion", "retention"], question: "Como converter?" });
    await settle();
    const r = await svc.analysis(id);
    expect(r.status).toBe("done");
    expect(r.title).toMatch(/Conversão de gratuitos/);
    expect(r.data!.analysis.findings[1]).toMatchObject({ kind: "hipótese", evidence: [] });
    expect(r.data!.limitations.join(" ")).toMatch(/1 referência/);
    const recs = await svc.recommendations({ status: "open" });
    expect(recs[0]).toMatchObject({ title: "Teste de plano anual", priority: "high", sourceType: "analysis" });
    await svc.decideRecommendation(A, recs[0]!.id, "accepted", "Fazer em janeiro");
    const [rec] = await asSystem(h.db, (tx) => tx.select().from(mktRecommendations).where(eq(mktRecommendations.id, recs[0]!.id)));
    expect(rec!.status).toBe("accepted");
  });

  test("campanhas: geração, versões, restauração, resultados e envio só com aprovação", async () => {
    const content = { objective: "Converter", audience: "Criadores iniciantes", communicationStrategy: "Educativa", valueProposition: "Equipe de agentes", adCopies: [{ headline: "Crie mais", body: "Texto", cta: "Teste" }], videoIdeas: [], scripts: [], socialPosts: [{ network: "Instagram", text: "Post" }], emails: [{ subject: "Oi", body: "Corpo" }], calendar: [{ when: "Semana 1", channel: "E-mail", action: "Envio 1" }], kpis: [{ name: "Cadastros", target: "+10%", measurement: "Cadastro de usuários" }] };
    ai.on("marketing.campaign", async () => content);
    const an = await admins.require(analyst.userId);
    const id = await svc.createCampaign(an, { name: "Lançamento", objective: "Converter gratuitos", audience: "", channels: "", generate: true });
    await settle();
    let c = await svc.campaign(id);
    expect(c.currentVersion).toBe(1);
    expect(c.versions[0]!.source).toBe("ai");
    await svc.saveVersion(an, id, { ...content, objective: "Converter mais" }, "Ajuste manual");
    await svc.restoreVersion(an, id, 1);
    c = await svc.campaign(id);
    expect(c.versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(c.content!.objective).toBe("Converter");
    await svc.addResult(an, id, { date: new Date().toISOString().slice(0, 10), metric: "Cadastros", value: 12, source: "Painel do provedor de e-mail", note: "" });
    const actionId = await svc.requestLaunch(an, id, "send_campaign", "Base de e-mails de teste");
    c = await svc.campaign(id);
    expect(c.pendingActions).toBe(1);
    const [act] = await asSystem(h.db, (tx) => tx.select().from(mktActions).where(eq(mktActions.id, actionId)));
    expect(act!.status).toBe("pending");
    const ov = await svc.metrics.overview({ preset: "30d" }, await svc.settings());
    expect(ov.kpis.find((x) => x.key === "campaigns")).toMatchObject({ value: 1, availability: { status: "available" } });
  });

  test("concorrentes: só páginas públicas; trecho conferido no servidor; endereço interno bloqueado", async () => {
    ai.on("marketing.competitor", async () => ({
      summary: "[teste] Concorrente foca em roteiros.",
      items: [
        { category: "pricing", statement: "Plano Pro custa R$ 49/mês", kind: "verificado", quote: "Plano Pro por R$ 49 por mês", page: "P1" },
        { category: "features", statement: "Tem 100 agentes", kind: "verificado", quote: "100 agentes especializados", page: "P1" },
        { category: "opportunities", statement: "Explorar equipes de agentes", kind: "hipótese", quote: "", page: "" },
      ],
    }));
    const id = await svc.addCompetitor(A, { name: "Rival", website: "https://rival.example/", urls: ["https://rival.example/precos", "https://interno.local/x"], notes: "" });
    await svc.researchCompetitor(A, id);
    await settle();
    const [c] = await svc.competitors();
    const l = c!.latest!;
    expect(l.status).toBe("done");
    expect(l.pages.find((p) => p.url.includes("interno"))!.error).toMatch(/privado|interno|local/i);
    expect(l.data!.items[0]).toMatchObject({ kind: "verificado", sourceUrl: "https://rival.example/" });
    expect(l.data!.items[1]).toMatchObject({ kind: "hipótese", downgraded: true });
    expect(l.data!.downgraded).toBe(1);
    expect((await svc.recommendations()).some((r) => r.sourceType === "competitor")).toBe(true);
  });

  test("relatórios: manuais e automáticos (sem duplicar), exportação e auditoria", async () => {
    ai.on("marketing.report", async () => ({ summary: "[teste] Semana estável.", highlights: [{ text: "Ativos: 2", kind: "fato", evidence: ["F3"] }], changes: [], opportunities: [], problems: [{ text: "Receita indisponível", kind: "fato", evidence: [] }], recommendations: [], priorities: ["Integrar pagamentos"] }));
    const id = await svc.createReport(A, "weekly");
    await settle();
    const r = await svc.report(id!);
    expect(r.status).toBe("done");
    expect(r.data!.analysis.problems[0]!.kind).toBe("hipótese");
    const md = svc.reportMarkdown(r);
    expect(md).toMatch(/Receita recorrente \(MRR\) \| indisponível/);
    expect(md).toContain("Integrar pagamentos");
    expect(svc.reportCsv(r).split("\n")[0]).toBe("indicador,valor,anterior,variacao_pct,disponibilidade,fonte");
    await svc.updateSettings(A, { autoReports: { daily: true } });
    await svc.autoReports();
    await settle();
    await svc.autoReports();
    await settle();
    const autos = (await svc.reports()).filter((x) => x.automatic);
    expect(autos).toHaveLength(1);
    expect(autos[0]!.kind).toBe("daily");
    const s = await svc.summary(A);
    expect(s.counts.reports).toBe(2);
    expect(s.latestReport).not.toBeNull();
  });

  test("reinício: execuções interrompidas viram falha", async () => {
    ai.on("marketing.chat", () => new Promise(() => {}));
    const conv = await svc.createConversation(A);
    await svc.send(A, conv, "pendurada");
    await svc.resume();
    const msgs = await svc.messages(A, conv);
    expect(msgs[1]).toMatchObject({ status: "failed" });
  });
});
