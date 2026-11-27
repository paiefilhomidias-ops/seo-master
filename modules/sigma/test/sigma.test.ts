import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { AIError, FakeProvider, type StructuredRequest } from "@seo-master/ai";
import { AgentRegistry, BUILTIN_AGENTS } from "@seo-master/agents";
import type { Briefing, ExecutionPlan, SigmaChatOutput } from "@seo-master/contracts";
import { asSystem, createDb, projectTasks, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { OutboxDispatcher } from "@seo-master/events";
import { IdeaService } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaSubscribers, type Actor } from "../src";

let h: DbHandle;
const registry = new AgentRegistry(BUILTIN_AGENTS);

async function makeActor(name: string): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name, createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  return { userId, workspaceId };
}

const text = (req: StructuredRequest<unknown>) => JSON.stringify(req.messages);
const long = (s: string) => `${s}\n\n${"Conteúdo completo e detalhado da entrega. ".repeat(4)}`;

const PLAN: ExecutionPlan = {
  objective: "Lançar série de Shorts de finanças",
  summary: "Estratégia, depois roteiro e SEO em paralelo.",
  team: [{ agentSlug: "content-strategist", justification: "Define a estratégia" }],
  stages: [
    { key: "s1", name: "Estratégia", description: "Definir a série" },
    { key: "s2", name: "Produção", description: "Roteiro e metadados" },
  ],
  tasks: [
    { key: "t1", stageKey: "s1", title: "Estratégia da série", description: "Defina episódios", agentSlug: "content-strategist", dependsOn: [], priority: "high", expectedOutput: "Lista de episódios", qualityCriteria: ["5 episódios"] },
    { key: "t2", stageKey: "s2", title: "Roteiro do episódio 1", description: "Escreva o roteiro", agentSlug: "scriptwriter", dependsOn: ["t1"], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["Até 60 s"] },
    { key: "t3", stageKey: "s2", title: "Títulos e tags", description: "Crie metadados", agentSlug: "youtube-seo", dependsOn: ["t1"], priority: "medium", expectedOutput: "Títulos", qualityCriteria: ["5 títulos"] },
  ],
  qualityCriteria: ["Didático"],
  risks: [],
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
  ai.on("agents.task.content-strategist", () => ({ summary: "Estratégia pronta", deliverable: long("MARCADOR_ESTRATEGIA: 5 episódios"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.scriptwriter", () => ({ summary: "curto", deliverable: "curto", assumptions: [], openQuestions: [] })); // falha de integridade
  ai.on("agents.task.scriptwriter", () => ({ summary: "Roteiro pronto", deliverable: long("MARCADOR_ROTEIRO"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.youtube-seo", () => ({ summary: "SEO v1", deliverable: long("REVISAR_ME títulos ruins"), assumptions: [], openQuestions: [] }));
  ai.on("agents.task.youtube-seo", () => ({ summary: "SEO v2", deliverable: long("MARCADOR_SEO títulos bons"), assumptions: [], openQuestions: [] }));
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
  const sigma = new SigmaService({ db: h.db, ai, registry }, { error: () => {} });
  const ideas = new IdeaService({ db: h.db, ai, files: { read: async () => Buffer.from("") } });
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
    const ai = scriptedAI();
    const { sigma, ideas, bus } = setup(ai);
    const projectId = await handoff(ideas, A);

    // Evento do Idea Studio -> Sigma recebe e planeja (semiautônomo: aguarda aprovação)
    await bus.drain();
    let p = await sigma.get(A, projectId);
    expect(p.status).toBe("awaiting_plan_approval");
    expect(p.plan?.version).toBe(1);
    expect(p.plan?.data.team.map((m) => m.agentSlug).sort()).toEqual(["content-strategist", "scriptwriter", "youtube-seo"]);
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
    const t2Calls = ai.calls.filter((c) => c.purpose === "agents.task.scriptwriter").map(text);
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

    p = await sigma.acceptDelivery(A, projectId);
    expect(p.status).toBe("delivered");
    expect(p.memory.some((m) => m.kind === "decision" && m.content.includes("Entrega final aprovada"))).toBe(true);
  });

  it("modo manual: plano fora da equipe é corrigido; equipe respeitada", async () => {
    const A = await makeActor("m");
    const ai = scriptedAI();
    const badPlan = { ...PLAN, tasks: PLAN.tasks.map((t) => ({ ...t, agentSlug: "content-strategist" })) };
    const goodPlan = { ...PLAN, tasks: PLAN.tasks.map((t) => ({ ...t, agentSlug: t.key === "t1" ? "content-strategist" : "scriptwriter" })) };
    ai.on("sigma.chat", () => ({ reply: "Vou planejar.", actions: [{ type: "create_plan" }], memory: [], projectName: "Projeto manual" }) satisfies SigmaChatOutput);
    const { sigma } = setup(ai);
    // substitui as respostas de plano: primeiro inválido (agente fora da equipe), depois válido
    const calls: string[] = [];
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), badPlan),
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), goodPlan),
    ]);
    let p = await sigma.create(A, {});
    await sigma.updateSettings(A, p.id, { selectionMode: "manual", manualAgents: ["scriptwriter", "content-strategist"], autonomyLevel: "autonomous" });
    await expect(sigma.updateSettings(A, p.id, { manualAgents: ["inexistente"] })).rejects.toMatchObject({ code: "validation_error" });
    await sigma.updateSettings(A, p.id, { manualAgents: ["scriptwriter"] });

    // badPlan usa content-strategist (fora da equipe) -> correção pedida ao planejador
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("sigma.plan", [
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), badPlan),
      (req: StructuredRequest<unknown>) => (calls.push(text(req)), { ...PLAN, tasks: PLAN.tasks.map((t) => ({ ...t, agentSlug: "scriptwriter" })) }),
    ]);
    p = await sigma.send(A, p.id, { text: "Quero um roteiro sobre finanças", attachmentIds: [] });
    expect(calls[1]).toContain("fora da equipe escolhida");
    expect(p.name).toBe("Projeto manual");
    // Modo autônomo: plano aprovado automaticamente e executado
    await sigma.runner.idle(p.id);
    p = await sigma.get(A, p.id);
    expect(p.plan?.status).toBe("approved");
    expect(new Set(p.tasks.map((t) => t.agentSlug))).toEqual(new Set(["scriptwriter"]));
    expect(p.status).toBe("delivered"); // autônomo: entrega aceita sem aprovação
    void goodPlan;
  });

  it("modo assistido: cada tarefa exige autorização", async () => {
    const A = await makeActor("as");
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
    const ai = scriptedAI();
    let failing = true;
    (ai as unknown as { responders: Map<string, unknown[]> }).responders.set("agents.task.content-strategist", [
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
});
