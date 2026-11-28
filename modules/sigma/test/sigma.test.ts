import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { AIError, FakeProvider, ProviderHealth, type StructuredRequest } from "@seo-master/ai";
import { AgentCore } from "@seo-master/agent-core";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService, StudioService, AgentDirectory } from "@seo-master/module-agents";
import { defaultConfig } from "@seo-master/agents";
import type { Briefing, ExecutionPlan, SigmaChatOutput } from "@seo-master/contracts";
import { agentComms, agentRuns, asSystem, createDb, projectTasks, usageEvents, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { OutboxDispatcher } from "@seo-master/events";
import { IdeaService } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaSubscribers, type Actor } from "../src";

let h: DbHandle;
const ALL = ["research-agent", "script-agent", "seo-agent", "thumbnail-architect", "shorts-architect"];

async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

/** Contrata agentes do Marketplace (gratuito) para o workspace. */
async function hire(actor: Actor, slugs: string[] = ALL) {
  const m = new MarketplaceService({ db: h.db, ai: new FakeProvider(), credits: new CreditService(h.db) });
  for (const s of slugs) await m.hire(actor, s);
  return m;
}

const text = (req: StructuredRequest<unknown>) => JSON.stringify(req.messages);
const long = (s: string) => `${s}\n\n${"Conteúdo completo e detalhado da entrega. ".repeat(4)}`;

const T = (t: Omit<ExecutionPlan["tasks"][number], "condition" | "dueDate">): ExecutionPlan["tasks"][number] => ({ ...t, condition: null, dueDate: null });
const PLAN: ExecutionPlan = {
  objective: "Lançar série de Shorts de finanças",
  summary: "Estratégia, depois roteiro e SEO em paralelo.",
  team: [{ agentSlug: "research-agent", justification: "Pesquisa o tema" }],
  stages: [
    { key: "s1", name: "Estratégia", description: "Definir a série" },
    { key: "s2", name: "Produção", description: "Roteiro e metadados" },
  ],
  tasks: [
    T({ key: "t1", stageKey: "s1", title: "Estratégia da série", description: "Defina episódios", agentSlug: "research-agent", dependsOn: [], priority: "high", expectedOutput: "Lista de episódios", qualityCriteria: ["5 episódios"] }),
    T({ key: "t2", stageKey: "s2", title: "Roteiro do episódio 1", description: "Escreva o roteiro", agentSlug: "script-agent", dependsOn: ["t1"], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["Até 60 s"] }),
    T({ key: "t3", stageKey: "s2", title: "Títulos e tags", description: "Crie metadados", agentSlug: "seo-agent", dependsOn: ["t1"], priority: "medium", expectedOutput: "Títulos", qualityCriteria: ["5 títulos"] }),
  ],
  qualityCriteria: ["Didático"],
  risks: [],
  recommendedAgents: [{ agentSlug: "shorts-architect", reason: "Recortes em Shorts" }, { agentSlug: "inventado", reason: "x" }],
};

const BRIEFING: Briefing = {
  projectName: "Finanças em 60s", coreIdea: "Shorts de finanças", objective: "Inscritos", targetAudience: "Jovens", niche: "Finanças",
  format: "Shorts", visualStyle: "Minimalista", narrativeStyle: "Didático", estimatedDuration: "60 s", references: [], requirements: ["Legendas"],
  constraints: [], attachments: [], notes: [],
};
const NO_UPDATES = { idea: null, goal: null, audience: null, niche: null, format: null, duration: null, visualStyle: null, narrativeStyle: null, newReferences: [], newConstraints: ["Não indicar investimentos"], newPreferences: ["Tom leve"], newNotes: [], skippedTopics: [] };

/** IA de teste com o comportamento roteirizado de toda a equipe. */
function scriptedAI(opts: { usage?: number } = {}) {
  const ai = new FakeProvider({ inputTokens: opts.usage ?? 0, outputTokens: opts.usage ?? 0 });
  ai.on("ideas.interview_turn", () => ({ reply: "Ok", title: "Finanças", updates: { ...NO_UPDATES, idea: "Shorts", goal: "Inscritos", audience: "Jovens", format: "Shorts" }, readyForBriefing: true }));
  ai.on("ideas.briefing", () => BRIEFING);
  ai.on("sigma.plan", () => PLAN);
  ai.on("agents.task.research-agent", () => ({ summary: "Estratégia pronta", deliverable: long("MARCADOR_ESTRATEGIA: 5 episódios"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.script-agent", () => ({ summary: "curto", deliverable: "curto", assumptions: [], openQuestions: [] })); // falha de integridade
  ai.on("agents.task.script-agent", () => ({ summary: "Roteiro pronto", deliverable: long("MARCADOR_ROTEIRO"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.seo-agent", () => ({ summary: "SEO v1", deliverable: long("REVISAR_ME títulos ruins"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.seo-agent", () => ({ summary: "SEO v2", deliverable: long("MARCADOR_SEO títulos bons"), assumptions: [], openQuestions: [] }));
  ai.on("sigma.review", (req) => {
    const t = text(req);
    const result = t.slice(t.indexOf("resultado_entregue"));
    return result.includes("REVISAR_ME")
      ? { verdict: "revise", checks: [{ criterion: "5 títulos", met: false, note: "fracos" }], contradictions: [], feedback: "Reescreva os títulos com mais clareza", memoryNote: null }
      : { verdict: "accept", checks: [{ criterion: "ok", met: true, note: "" }], contradictions: [], feedback: "Bom", memoryNote: "Prefira frases curtas" };
  });
  ai.on("sigma.consolidation", () => ({
    title: "Entrega",
    summary: "Série pronta",
    sections: [{ title: "Estratégia", content: "…", sourceTaskKeys: ["t1", "t99"] }],
    qualityAssessment: [{ criterion: "Didático", met: true, note: "" }],
    resolvedContradictions: [],
    pendingItems: ["Gravar os vídeos"],
  }));
  return ai;
}

function setup(ai: FakeProvider | ConstructorParameters<typeof SigmaService>[0]["ai"]) {
  const credits = new CreditService(h.db);
  // Core sem novas tentativas internas e disjuntor folgado: aqui se testa a política de tentativas do próprio Sigma.
  const agentCore = new AgentCore({ db: h.db, ai, credits, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1_000 }) });
  const sigma = new SigmaService({ db: h.db, ai, directory: new MarketplaceService({ db: h.db, ai, credits }).directory, credits, agentCore }, { error: () => {} });
  const ideas = new IdeaService({ db: h.db, ai, files: { read: async () => Buffer.from("") }, credits });
  const bus = new OutboxDispatcher(h.db, { error: () => {} });
  registerSigmaSubscribers(bus, sigma);
  return { sigma, ideas, bus };
}

async function handoff(ideas: IdeaService, actor: Actor) {
  const idea = await ideas.create(actor, { text: "Shorts de finanças" });
  await ideas.confirmBriefing(actor, idea.id);
  return (await ideas.sendToSigma(actor, idea.id)).projectId;
}

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Sigma Agent", () => {
  it("do briefing à entrega: planeja, executa, revisa, consolida", async () => {
    const A = await makeActor("a");
    await hire(A, ["research-agent", "script-agent", "seo-agent"]); // shorts-architect não contratado
    const ai = scriptedAI();
    const { sigma, ideas, bus } = setup(ai);
    const projectId = await handoff(ideas, A);

    // Evento do Idea Studio -> Sigma recebe e planeja (semiautônomo: aguarda aprovação)
    await bus.drain();
    let p = await sigma.get(A, projectId);
    expect(p.status).toBe("awaiting_plan_approval");
    expect(p.plan?.version).toBe(1);
    expect(p.plan?.data.team.map((m) => m.agentSlug).sort()).toEqual(["research-agent", "script-agent", "seo-agent"]);
    // Recomendação só de agente real do Marketplace ainda não autorizado
    expect(p.plan?.data.recommendedAgents.map((r) => r.agentSlug)).toEqual(["shorts-architect"]);
    expect(p.authorizedAgents.map((a) => a.slug).sort()).toEqual(["research-agent", "script-agent", "seo-agent"]);
    expect(p.plan?.estimate.estimatedUsd).toBeGreaterThan(0);
    expect(p.memory.some((m) => m.kind === "constraint" && m.content === "Não indicar investimentos")).toBe(true);
    expect(p.pending.map((x) => x.type)).toEqual(["plan"]);
    expect(p.tasks).toHaveLength(0); // nada executa antes da aprovação
    await bus.drain(); // idempotente
    expect((await sigma.get(A, projectId)).plan?.version).toBe(1);

    p = await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    p = await sigma.get(A, projectId);

    expect(p.tasks.map((t) => [t.key, t.status])).toEqual([["t1", "done"], ["t2", "done"], ["t3", "done"]]);
    const t2 = p.tasks.find((t) => t.key === "t2")!;
    expect(t2.attempts).toBe(2); // 1ª entrega reprovada na verificação de integridade
    expect(t2.results.map((r) => r.status)).toEqual(["rejected", "accepted"]);
    const t3 = p.tasks.find((t) => t.key === "t3")!;
    expect(t3.results[0]!.review?.verdict).toBe("revise");
    expect(p.activity.some((a) => a.type === "revision_requested" && a.taskKey === "t3")).toBe(true);

    // Contexto: t2 recebeu o resultado de t1 e o feedback da revisão; nunca o de t3.
    const t2Calls = ai.calls.filter((c) => c.purpose === "agents.task.script-agent").map(text);
    expect(t2Calls[0]).toContain("MARCADOR_ESTRATEGIA");
    expect(t2Calls[0]).not.toContain("MARCADOR_SEO");
    expect(t2Calls[1]).toContain("revisao_solicitada");
    expect(t2Calls[0]).toContain("Não indicar investimentos"); // diretivas do projeto

    // Memória individual do agente gravada pela revisão
    expect(p.memory.some((m) => m.scope === "agent" && m.content === "Prefira frases curtas")).toBe(true);

    // Entrega consolidada: referência inválida removida, resultados não citados incluídos
    expect(p.status).toBe("awaiting_delivery_approval");
    const sources = p.delivery!.data.sections.flatMap((s) => s.sourceTaskKeys).sort();
    expect(sources).toEqual(["t1", "t2", "t3"]);
    expect(p.memory.some((m) => m.kind === "pending" && m.content === "Gravar os vídeos")).toBe(true);

    // Canvas: estado real
    const graph = await sigma.executionGraph(A, projectId);
    expect(graph.edges).toEqual([{ from: "t1", to: "t2" }, { from: "t1", to: "t3" }]);
    expect(graph.deliverables).toHaveLength(3);

    // Consumo atribuído ao agente contratado (créditos por agente)
    const usage = await withUser(h.db, A.userId, (tx) => tx.select().from(usageEvents).where(eq(usageEvents.agentSlug, "seo-agent")));
    expect(usage.length).toBe(2);
    expect(usage.every((u) => u.hireId)).toBe(true);

    p = await sigma.acceptDelivery(A, projectId);
    expect(p.status).toBe("delivered");
    expect(p.memory.some((m) => m.kind === "decision" && m.content.includes("Entrega final aprovada"))).toBe(true);
  });
  it("Agent Core: execuções registradas por agente e comunicação estruturada", async () => {
    const A = await makeActor("core");
    await hire(A, ["research-agent", "script-agent", "seo-agent"]);
    const ai = scriptedAI();
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("agents.task.research-agent", [
      () => ({ summary: "Estratégia", deliverable: long("MARCADOR_ESTRATEGIA"), assumptions: [], openQuestions: [], requests: [{ to: "script-agent", type: "request_info", message: "Use o episódio 1 como piloto" }, { to: "sigma", type: "report_problem", message: "Fonte X fora do ar" }] }),
    ]);
    const { sigma, ideas, bus } = setup(ai);
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    const runs = await withUser(h.db, A.userId, (tx) => tx.select().from(agentRuns).where(eq(agentRuns.refId, projectId)));
    const by = (slug: string) => runs.filter((r) => r.agentSlug === slug);
    expect(by("sigma").map((r) => r.purpose).sort()).toEqual(expect.arrayContaining(["sigma.plan", "sigma.review", "sigma.consolidation"]));
    expect(by("sigma").every((r) => r.agentKind === "system" && r.module === "sigma" && r.status === "succeeded")).toBe(true);
    expect(by("research-agent")[0]).toMatchObject({ agentKind: "marketplace", taskKey: "t1", status: "succeeded" });
    expect(by("research-agent")[0]!.idempotencyKey).toMatch(/^sigma-task:.+:1$/);
    // O pedido ao Script Agent chega no contexto da tarefa dele (como dado externo) e é marcado como entregue.
    const scriptCall = ai.calls.filter((c) => c.purpose === "agents.task.script-agent").map(text)[0]!;
    expect(scriptCall).toContain("mensagens_recebidas");
    expect(scriptCall).toContain("Use o episódio 1 como piloto");
    const comms = await withUser(h.db, A.userId, (tx) => tx.select().from(agentComms).where(eq(agentComms.projectId, projectId)));
    expect(comms.find((m) => m.type === "request_info")).toMatchObject({ fromSlug: "research-agent", toSlug: "script-agent", status: "delivered" });
    expect(comms.find((m) => m.type === "report_problem")).toMatchObject({ toSlug: null, body: "Fonte X fora do ar" });
    expect(comms.filter((m) => m.type === "share_result").length).toBe(3);
    expect(comms.some((m) => m.type === "request_review" && m.fromKind === "sigma")).toBe(true); // revisões pedidas pelo Sigma
  });
  it("modo manual: plano fora da equipe é corrigido; equipe respeitada", async () => {
    const A = await makeActor("m");
    await hire(A);
    const ai = scriptedAI();
    const badPlan = { ...PLAN, tasks: PLAN.tasks.map((t) => ({ ...t, agentSlug: "research-agent" })) };
    ai.on("sigma.chat", () => ({ reply: "Vou planejar.", actions: [{ type: "create_plan" }], memory: [], projectName: "Projeto manual" }) satisfies SigmaChatOutput);
    const { sigma } = setup(ai);
    // substitui as respostas de plano: primeiro inválido (agente fora da equipe), depois válido
    const calls: string[] = [];
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), badPlan),
    ]);
    let p = await sigma.create(A, {});
    await sigma.updateSettings(A, p.id, { selectionMode: "manual", manualAgents: ["script-agent", "research-agent"], autonomyLevel: "autonomous" });
    await expect(sigma.updateSettings(A, p.id, { manualAgents: ["inexistente"] })).rejects.toMatchObject({ code: "validation_error" });
    await sigma.updateSettings(A, p.id, { manualAgents: ["script-agent"] });
    // badPlan usa research-agent (fora da equipe) -> correção pedida ao planejador
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), badPlan),
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), { ...PLAN, tasks: PLAN.tasks.map((t) => ({ ...t, agentSlug: "script-agent" })) }),
    ]);
    p = await sigma.send(A, p.id, { text: "Quero um roteiro sobre finanças", attachmentIds: [] });
    expect(calls[1]).toContain("fora da equipe escolhida");
    expect(p.name).toBe("Projeto manual");
    // Modo autônomo: plano aprovado automaticamente e executado
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    expect(p.plan?.status).toBe("approved");
    expect(new Set(p.tasks.map((t) => t.agentSlug))).toEqual(new Set(["script-agent"]));
    expect(p.status).toBe("delivered"); // autônomo: entrega aceita sem aprovação
  });
  it("modo assistido: cada tarefa exige autorização", async () => {
    const A = await makeActor("as");
    await hire(A);
    const { sigma, ideas, bus } = setup(scriptedAI());
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await sigma.updateSettings(A, projectId, { autonomyLevel: "assisted" });
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    let p = await sigma.get(A, projectId);
    expect(p.tasks.map((t) => t.status)).toEqual(["awaiting_approval", "pending", "pending"]);
    expect(p.pending.some((x) => x.type === "task" && x.taskKey === "t1")).toBe(true);
    await sigma.approveTask(A, projectId, "t1");
    await sigma.runner.idle(projectId);
    p = await sigma.get(A, projectId);
    expect(p.tasks.map((t) => t.status)).toEqual(["done", "awaiting_approval", "awaiting_approval"]);
  });
  it("falhas técnicas: novas tentativas, bloqueio de dependentes e retomada", async () => {
    const A = await makeActor("f");
    await hire(A);
    const ai = scriptedAI();
    let failing = true;
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("agents.task.research-agent", [
      () => {
        if (failing) throw new AIError("instável", "provider_error", true);
        return { summary: "ok", deliverable: long("MARCADOR_ESTRATEGIA"), assumptions: [], openQuestions: [] };
      },
    ]);
    const { sigma, ideas, bus } = setup(ai);
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    let p = await sigma.get(A, projectId);
    const t1 = p.tasks.find((t) => t.key === "t1")!;
    expect(t1.status).toBe("failed");
    expect(t1.attempts).toBe(3); // 1 + 2 novas tentativas
    expect(p.tasks.filter((t) => t.key !== "t1").every((t) => t.status === "blocked")).toBe(true);
    expect(p.status).toBe("needs_attention");
    expect(p.delivery).toBeNull(); // nada é declarado concluído

    failing = false;
    await sigma.rerunTask(A, projectId, "t1", { feedback: "Tente novamente" });
    await sigma.runner.idle(projectId);
    p = await sigma.get(A, projectId);
    expect(p.tasks.every((t) => t.status === "done")).toBe(true);
    expect(p.status).toBe("awaiting_delivery_approval");
  });
  it("orçamento: pausa ao atingir o teto de tokens", async () => {
    const A = await makeActor("b");
    await hire(A);
    const { sigma, ideas, bus } = setup(scriptedAI({ usage: 50_000 }));
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await sigma.updateSettings(A, projectId, { tokenBudget: 120_000 });
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    const p = await sigma.get(A, projectId);
    expect(p.status).toBe("needs_attention");
    expect(p.activity.some((a) => a.type === "budget_exceeded")).toBe(true);
    expect(p.cost.inputTokens + p.cost.outputTokens).toBeGreaterThanOrEqual(120_000);
  });
  it("pausa, isolamento e retomada após reinício", async () => {
    const A = await makeActor("p");
    const B = await makeActor("q");
    await hire(A);
    const { sigma, ideas, bus } = setup(scriptedAI());
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await expect(sigma.get(B, projectId)).rejects.toMatchObject({ code: "not_found" });
    await expect(sigma.approvePlan(B, projectId)).rejects.toMatchObject({ code: "not_found" });
    expect(await sigma.list(B)).toEqual([]);

    // Simula uma tarefa interrompida por queda do servidor
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    await withUser(h.db, A.userId, async (tx) => {
      await tx.update(projectTasks).set({ status: "running" }).where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.key, "t3")));
    });
    await withUser(h.db, A.userId, (tx) => sigma.core.setStatus(tx, projectId, "running"));
    const fresh = setup(scriptedAI()).sigma; // "novo processo"
    expect(await fresh.runner.resumeAll()).toBeGreaterThanOrEqual(1);
    await fresh.runner.idle();
    const p = await fresh.get(A, projectId);
    expect(p.tasks.find((t) => t.key === "t3")!.status).toBe("done");
  });

  it("marketplace: sem agentes contratados não planeja; agente desativado não executa", async () => {
    const A = await makeActor("mk");
    const { sigma, ideas, bus } = setup(scriptedAI());
    const projectId = await handoff(ideas, A);
    await bus.drain();
    let p = await sigma.get(A, projectId);
    expect(p.status).toBe("draft");
    expect(p.messages.at(-1)!.content).toMatch(/Contrate agentes no Marketplace/);

    const market = await hire(A);
    for (const hireRow of await market.hires(A)) await market.addToProject(A, hireRow.hireId, projectId);
    await sigma.generatePlan(A, projectId);
    // Desativa o Script Agent antes da execução: a tarefa dele não roda
    const scriptHire = (await market.hires(A)).find((x) => x.agent.slug === "script-agent")!;
    await market.setStatus(A, scriptHire.hireId, "inactive");
    p = await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    p = await sigma.get(A, projectId);
    const t2 = p.tasks.find((t) => t.key === "t2")!;
    expect(t2.status).toBe("needs_user");
    expect(t2.lastError).toMatch(/não está ativo ou autorizado/);
    expect(t2.results).toHaveLength(0);
    // Remover do projeto preserva contratação e histórico
    const seoHire = (await market.hires(A)).find((x) => x.agent.slug === "seo-agent")!;
    const before = await market.detail(A, seoHire.hireId);
    await market.removeFromProject(A, seoHire.hireId, projectId);
    const after = await market.detail(A, seoHire.hireId);
    expect(after.status).toBe("active");
    expect(after.usage.length).toBe(before.usage.length);
    expect(after.projects.some((x) => x.id === projectId)).toBe(false);
  });

  it("créditos esgotados pausam a execução sem marcar falha", async () => {
    const A = await makeActor("cr");
    await hire(A);
    const { sigma, ideas, bus } = setup(scriptedAI({ usage: 40_000 })); // ≈ 96 créditos por chamada; 1.000 de saldo
    const projectId = await handoff(ideas, A);
    await bus.drain();
    await sigma.updateSettings(A, projectId, { tokenBudget: 10_000_000 }); // isola o teste do orçamento de tokens
    await sigma.approvePlan(A, projectId);
    await sigma.runner.idle(projectId);
    const p = await sigma.get(A, projectId);
    expect(p.status).toBe("needs_attention");
    expect(p.activity.some((a) => a.type === "credits_exhausted")).toBe(true);
    expect(p.tasks.some((t) => t.status === "failed")).toBe(false);
  });

  it("agente do Studio: autonomia assistida pausa mesmo em projeto autônomo; limite diário bloqueia", async () => {
    const A = await makeActor("st");
    const credits = new CreditService(h.db);
    const studio = new StudioService({ db: h.db, ai: new FakeProvider(), credits, directory: new AgentDirectory(), storage: { put: async () => {}, read: async () => Buffer.from("") }, anthropicConfigured: true });
    const base = defaultConfig("Analista");
    const ag = await studio.create(A, { ...base, instructions: { ...base.instructions, main: "Analise o tema com rigor e entregue uma lista objetiva. MARCA_STUDIO" }, autonomy: "assisted", limits: { maxCreditsPerRun: 1, maxCreditsPerDay: 1 } });
    await studio.setActive(A, ag.id, true);
    const ai = scriptedAI({ usage: 20_000 });
    ai.on(`agents.task.${ag.slug}`, (r) => ({ summary: "ok", deliverable: long(r.system.includes("MARCA_STUDIO") ? "com instruções do Studio" : "sem"), assumptions: [], openQuestions: [] }));
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [() => ({ ...PLAN, recommendedAgents: [], tasks: [{ ...PLAN.tasks[0]!, agentSlug: ag.slug }, { ...PLAN.tasks[1]!, key: "t2", agentSlug: ag.slug, dependsOn: ["t1"] }] })]);
    const { sigma } = setup(ai);
    let p = await sigma.create(A, {});
    await sigma.updateSettings(A, p.id, { autonomyLevel: "autonomous" });
    await sigma.generatePlan(A, p.id);
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    expect(p.tasks[0]!.status).toBe("awaiting_approval"); // agente assistido
    await sigma.approveTask(A, p.id, "t1");
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    expect(p.tasks[0]!.status).toBe("done");
    expect(p.tasks[0]!.results.at(-1)!.output.deliverable).toContain("com instruções do Studio");
    await sigma.approveTask(A, p.id, "t2");
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    expect(p.tasks[1]!.status).toBe("needs_user"); // limite diário de 1 crédito já consumido
    expect(p.tasks[1]!.lastError).toMatch(/Limite diário/);
  });

  it("caminhos alternativos: condição avaliada, ramo pulado, junção executa; comando add_agent; notificações", async () => {
    const A = await makeActor("cond");
    await hire(A, ["research-agent", "script-agent", "seo-agent"]);
    const ai = scriptedAI();
    const q = "O tema exige roteiro longo?";
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [
      () => ({
        ...PLAN,
        recommendedAgents: [],
        tasks: [
          PLAN.tasks[0]!,
          { ...PLAN.tasks[1]!, condition: { question: q, when: "yes" } },
          { ...PLAN.tasks[2]!, key: "t3", condition: { question: q, when: "no" } },
          T({ key: "t4", stageKey: "s2", title: "Metadados finais", description: "Junte tudo", agentSlug: "seo-agent", dependsOn: ["t2", "t3"], priority: "low", expectedOutput: "x", qualityCriteria: ["ok"] }),
        ],
      }),
    ]);
    ai.on("agents.task.seo-agent", () => ({ summary: "SEO ok", deliverable: long("MARCADOR_SEO final"), assumptions: [], openQuestions: [] }));
    ai.on("sigma.condition", () => ({ decision: "yes", reason: "Tema amplo" }));
    const signals: string[] = [];
    const credits = new CreditService(h.db);
    const sigma = new SigmaService(
      { db: h.db, ai, directory: new MarketplaceService({ db: h.db, ai, credits }).directory, credits, notify: (id) => signals.push(id) },
      { error: () => {} },
    );
    let p = await sigma.create(A, {});
    await sigma.updateSettings(A, p.id, { autonomyLevel: "autonomous" });
    await sigma.generatePlan(A, p.id);
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    const st = Object.fromEntries(p.tasks.map((t) => [t.key, t.status]));
    expect(st).toEqual({ t1: "done", t2: "done", t3: "skipped", t4: "done" });
    expect(p.tasks.find((t) => t.key === "t2")!.conditionResult?.decision).toBe("yes");
    expect(p.status).toBe("delivered");
    await vi.waitFor(() => expect(signals).toContain(p.id));

    // Comando do usuário: adicionar agente (contratado / não contratado)
    ai.on("sigma.chat", () => ({ reply: "Ok", actions: [{ type: "add_agent", agentSlug: "shorts-architect" }], memory: [], projectName: null }));
    p = await sigma.send(A, p.id, { text: "Adicione o Shorts Architect", attachmentIds: [] });
    expect(p.messages.at(-1)!.content).toMatch(/ainda não foi contratado/);
    await hire(A, ["shorts-architect"]);
    p = await sigma.send(A, p.id, { text: "Agora adicione", attachmentIds: [] });
    expect(p.authorizedAgents.map((a) => a.slug)).toContain("shorts-architect");

    // Condição sem dependência é recusada pela validação
    await expect(
      sigma.updatePlan(A, p.id, { ...PLAN, recommendedAgents: [], tasks: [{ ...PLAN.tasks[0]!, condition: { question: q, when: "yes" } }] }, p.plan!.version),
    ).rejects.toMatchObject({ code: "validation_error" });
  });
});