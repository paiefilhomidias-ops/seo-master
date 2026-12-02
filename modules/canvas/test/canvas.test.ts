import { randomUUID } from "node:crypto";
import { FakeProvider, type StructuredRequest } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import type { Briefing, ExecutionPlan } from "@seo-master/contracts";
import { asSystem, createDb, users, withUser, workTasks, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { ChangeHub, OutboxDispatcher } from "@seo-master/events";
import { IdeaService } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaSubscribers, type Actor } from "@seo-master/module-sigma";
import { CanvasService, agentState } from "../src";

let h: DbHandle;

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

const T = (t: Omit<ExecutionPlan["tasks"][number], "condition" | "dueDate">): ExecutionPlan["tasks"][number] => ({ ...t, condition: null, dueDate: null });
const PLAN: ExecutionPlan = {
  objective: "Série de Shorts",
  summary: "Pesquisa, depois roteiro e SEO.",
  team: [{ agentSlug: "research-agent", justification: "Pesquisa o tema" }],
  stages: [
    { key: "s1", name: "Estratégia", description: "" },
    { key: "s2", name: "Produção", description: "" },
  ],
  tasks: [
    T({ key: "t1", stageKey: "s1", title: "Pesquisa", description: "Pesquise", agentSlug: "research-agent", dependsOn: [], priority: "high", expectedOutput: "Fatos", qualityCriteria: ["Fontes"] }),
    T({ key: "t2", stageKey: "s2", title: "Roteiro", description: "Escreva", agentSlug: "script-agent", dependsOn: ["t1"], priority: "high", expectedOutput: "Roteiro", qualityCriteria: ["60 s"] }),
    T({ key: "t3", stageKey: "s2", title: "Títulos", description: "Crie", agentSlug: "seo-agent", dependsOn: ["t1"], priority: "medium", expectedOutput: "Títulos", qualityCriteria: ["5 títulos"] }),
  ],
  qualityCriteria: ["Didático"],
  risks: [],
  recommendedAgents: [],
};
const BRIEFING: Briefing = {
  projectName: "Shorts", coreIdea: "Shorts", objective: "Inscritos", targetAudience: "Jovens", niche: "Finanças", format: "Shorts", visualStyle: "Min",
  narrativeStyle: "Didático", estimatedDuration: "60 s", references: [], requirements: [], constraints: [], attachments: [], notes: [],
};
const NO = { idea: "Shorts", goal: "Inscritos", audience: "Jovens", niche: null, format: "Shorts", duration: null, visualStyle: null, narrativeStyle: null, newReferences: [], newConstraints: [], newPreferences: [], newNotes: [], skippedTopics: [] };
const long = (s: string) => `${s}\n\n${"Conteúdo completo e detalhado da entrega. ".repeat(4)}`;
const text = (req: StructuredRequest<unknown>) => JSON.stringify(req.messages);

function scriptedAI() {
  const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 500 });
  ai.on("ideas.interview_turn", () => ({ reply: "Ok", title: "Shorts", updates: NO, readyForBriefing: true }));
  ai.on("ideas.briefing", () => BRIEFING);
  ai.on("sigma.plan", () => PLAN);
  for (const slug of ["research-agent", "script-agent"]) ai.on(`agents.task.${slug}`, () => ({ summary: `${slug} ok`, deliverable: long(slug), assumptions: ["Público brasileiro"], openQuestions: [] }));
  ai.on("agents.task.seo-agent", () => ({ summary: "SEO v1", deliverable: long("REVISAR_ME"), assumptions: [], openQuestions: ["Qual o nome do canal?"] }));
  ai.on("agents.task.seo-agent", () => ({ summary: "SEO v2", deliverable: long("bom"), assumptions: [], openQuestions: [] }));
  ai.on("sigma.review", (req) => {
    const t = text(req);
    return t.slice(t.indexOf("resultado_entregue")).includes("REVISAR_ME")
      ? { verdict: "revise", checks: [{ criterion: "5 títulos", met: false, note: "fracos" }], contradictions: [], feedback: "Melhore os títulos", memoryNote: null }
      : { verdict: "accept", checks: [{ criterion: "ok", met: true, note: "" }], contradictions: [], feedback: "Bom", memoryNote: "Títulos curtos" };
  });
  ai.on("sigma.consolidation", () => ({ title: "Entrega", summary: "Série pronta", sections: [{ title: "A", content: "…", sourceTaskKeys: ["t1"] }], qualityAssessment: [], resolvedContradictions: [], pendingItems: [] }));
  return ai;
}

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const hub = new ChangeHub();
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits, notify: hub.publish }, { error: () => {} });
  const ideas = new IdeaService({ db: h.db, ai, files: { read: async () => Buffer.from("") }, credits });
  const bus = new OutboxDispatcher(h.db, { error: () => {} });
  registerSigmaSubscribers(bus, sigma);
  return { sigma, ideas, bus, hub, market, canvas: new CanvasService({ db: h.db, sigma }) };
}

async function newProject(s: ReturnType<typeof setup>, actor: Actor) {
  const idea = await s.ideas.create(actor, { text: "Shorts" });
  await s.ideas.confirmBriefing(actor, idea.id);
  const { projectId } = await s.ideas.sendToSigma(actor, idea.id);
  await s.bus.drain();
  return projectId;
}

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Agent Canvas", () => {
  it("estados reais, detalhes, consumo por tarefa, sinal de mudança, layout, edição do fluxo e histórico", async () => {
    const A = await makeActor("a");
    const s = setup(scriptedAI());
    for (const slug of ["research-agent", "script-agent", "seo-agent"]) await s.market.hire(A, slug);
    const projectId = await newProject(s, A);

    let st = await s.canvas.state(A, projectId);
    expect(st.sigma.state).toBe("awaiting_approval");
    expect(st.agents.map((a) => [a.slug, a.state]).sort()).toEqual([["research-agent", "available"], ["script-agent", "available"], ["seo-agent", "available"]]);
    expect(st.agents.every((a) => a.hireId && a.authorized)).toBe(true);
    expect(st.tasks).toHaveLength(0);
    expect(st.layout).toEqual({ version: 0, data: { positions: {}, groups: [] } });

    // Tarefas do Workspace atribuídas a agentes aparecem no Canvas (sem travar a conexão única do PGlite).
    await withUser(h.db, A.userId, (tx) => tx.insert(workTasks).values({ workspaceId: A.workspaceId, projectId, title: "Roteiro do Workspace", agentSlug: "script-agent", createdBy: A.userId }));
    const wt = await s.canvas.workTasks(A, projectId);
    expect(wt).toEqual([expect.objectContaining({ title: "Roteiro do Workspace", agentSlug: "script-agent", agentName: expect.any(String), state: "not_started", result: null })]);

    // Sinal de mudança emitido durante a execução real.
    let signals = 0;
    const off = s.hub.subscribe(projectId, () => signals++);
    await s.sigma.approvePlan(A, projectId);
    await s.sigma.runner.idle(projectId);
    await new Promise((r) => setTimeout(r, 200));
    off();
    expect(signals).toBeGreaterThan(0);

    st = await s.canvas.state(A, projectId);
    expect(st.project.status).toBe("awaiting_delivery_approval");
    expect(st.sigma.state).toBe("awaiting_approval");
    expect(st.approvedVersion).toBe(1);
    expect(st.tasks.map((t) => [t.key, t.status])).toEqual([["t1", "done"], ["t2", "done"], ["t3", "done"]]);
    const seo = st.agents.find((a) => a.slug === "seo-agent")!;
    expect(seo.state).toBe("done");
    expect(seo.progress).toEqual({ done: 1, total: 1 });
    expect(seo.usage.calls).toBe(2); // duas entregas do agente (revisão pedida)
    expect(st.sigma.usage.calls).toBeGreaterThan(0); // revisões e consolidação são do Sigma
    expect(st.usage.credits).toBe(st.agents.reduce((n, a) => n + a.usage.credits, 0) + st.sigma.usage.credits);

    // Painel de detalhes da tarefa (dados reais de revisão e consumo por tarefa).
    const t3 = await s.canvas.taskDetail(A, projectId, "t3");
    expect(t3.objective).toBe("Títulos");
    expect(t3.instructions[0]).toBe("Crie");
    expect(t3.completedSteps).toContain("Dependência t1 — Pesquisa concluída");
    expect(t3.completedSteps).toContain("Revisão do Sigma da tentativa 1: correções pedidas");
    expect(t3.decisions.some((d) => d.includes("devolvida: Melhore os títulos"))).toBe(true);
    expect(t3.results.map((r) => r.status)).toEqual(["Correções pedidas", "Aceita pelo Sigma"]);
    expect(t3.problems).toEqual([]); // resolvido após a revisão
    expect(t3.usage.calls).toBe(4); // 2 entregas + 2 revisões atribuídas a t3
    expect(t3.agent.hireId).toBeTruthy();
    await expect(s.canvas.taskDetail(A, projectId, "t99")).rejects.toThrow(/não encontrada/);

    const agent = await s.canvas.agentDetail(A, projectId, "seo-agent");
    expect(agent.decisions).toContain("Lição registrada: Títulos curtos");
    expect(agent.completedSteps).toEqual(["t3 — Títulos (concluída)"]);
    expect(agent.nextActions.some((a) => a.action === "open_chat")).toBe(true);

    // Layout: só organização, com controle de versão e isolamento.
    const layout = { positions: { "task:t1": { x: 10, y: 20 } }, groups: [{ id: "g1", name: "Produção", color: "red" as const, members: ["task:t2", "task:t3"] }] };
    expect((await s.canvas.saveLayout(A, projectId, layout, 0)).version).toBe(1);
    await expect(s.canvas.saveLayout(A, projectId, layout, 0)).rejects.toThrow(/outra janela/);
    expect((await s.canvas.state(A, projectId)).layout).toEqual({ version: 1, data: layout });
    expect((await s.canvas.state(A, projectId)).tasks.map((t) => t.status)).toEqual(["done", "done", "done"]);
    const B = await makeActor("b");
    await expect(s.canvas.state(B, projectId)).rejects.toThrow(/não encontrado/);
    await expect(s.canvas.saveLayout(B, projectId, layout, 1)).rejects.toThrow(/não encontrado/);

    // Edição do fluxo real: validada pelo Sigma.
    const cyc = structuredClone(PLAN);
    cyc.tasks[0]!.dependsOn = ["t2"];
    await expect(s.canvas.proposeFlow(A, projectId, cyc, 1)).rejects.toThrow(/inválido/);
    const edited = structuredClone(PLAN);
    edited.tasks.push(T({ key: "t4", stageKey: "s2", title: "Revisão final", description: "Revise", agentSlug: "script-agent", dependsOn: ["t2", "t3"], priority: "low", expectedOutput: "Checklist", qualityCriteria: ["Sem erros"] }));
    await expect(s.canvas.proposeFlow(A, projectId, edited, 0)).rejects.toThrow(/atualizado/);
    const p2 = await s.canvas.proposeFlow(A, projectId, edited, 1);
    expect(p2.plan?.version).toBe(2);
    expect(p2.status).toBe("awaiting_plan_approval");
    await s.sigma.approvePlan(A, projectId);
    await s.sigma.runner.idle(projectId);
    st = await s.canvas.state(A, projectId);
    expect(st.tasks.map((t) => [t.key, t.status])).toEqual([["t1", "done"], ["t2", "done"], ["t3", "done"], ["t4", "done"]]);

    // Histórico visual: uma execução por versão aprovada.
    const runs = await s.canvas.history(A, projectId);
    expect(runs.map((r) => [r.planVersion, r.status])).toEqual([[2, "awaiting_delivery"], [1, "replaced"]]);
    expect(runs[1]!.tasks).toMatchObject({ total: 3, done: 3 });
    expect(runs[1]!.problems.some((p) => p.includes("t3"))).toBe(true); // revisão pedida em t3
    expect(runs[1]!.usage.calls).toBeGreaterThan(0);
    expect(runs[1]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(runs[0]!.agents.find((a) => a.slug === "script-agent")?.tasks).toBe(2);
    expect(runs[0]!.timeline.some((a) => a.type === "task_done" && a.taskKey === "t4")).toBe(true);
    expect(runs[0]!.result).toBe("Série pronta");
  });

  it("modelos de fluxo: salvar, duplicar, editar, verificar agentes e aplicar", async () => {
    const A = await makeActor("tpl");
    const s = setup(scriptedAI());
    for (const slug of ["research-agent", "script-agent", "seo-agent"]) await s.market.hire(A, slug);
    const p1 = await newProject(s, A);

    const tpl = await s.canvas.createTemplate(A, { name: "Shorts padrão", description: "Pesquisa → roteiro + SEO", projectId: p1 });
    expect(tpl.data.tasks.map((t) => t.key)).toEqual(["t1", "t2", "t3"]);
    expect(tpl.agents.map((a) => a.name)).toContain("SEO Agent");
    const copy = await s.canvas.duplicateTemplate(A, tpl.id);
    expect(copy.name).toBe("Shorts padrão (cópia)");

    const bad = structuredClone(copy.data);
    bad.tasks[0]!.dependsOn = ["t3"];
    bad.tasks[2]!.dependsOn = ["t1"];
    await expect(s.canvas.updateTemplate(A, copy.id, { name: "X", description: "", data: bad, baseVersion: 1 })).rejects.toThrow(/ciclo/);
    const good = structuredClone(copy.data);
    good.tasks[2]!.agentSlug = "thumbnail-architect";
    const up = await s.canvas.updateTemplate(A, copy.id, { name: "Com thumbnail", description: "", data: good, baseVersion: 1 });
    expect(up.version).toBe(2);
    await expect(s.canvas.updateTemplate(A, copy.id, { name: "Y", description: "", data: good, baseVersion: 1 })).rejects.toThrow(/outra janela/);

    // Projeto novo: agente do modelo não contratado → aplicação recusada com o motivo.
    const p2 = await newProject(s, A);
    const check = await s.canvas.checkTemplate(A, copy.id, p2);
    expect(check.ok).toBe(false);
    expect(check.agents.find((a) => a.slug === "thumbnail-architect")?.status).toBe("not_hired");
    await expect(s.canvas.applyTemplate(A, p2, copy.id, {})).rejects.toThrow(/não contratado/);
    // Com substituição por um agente autorizado, aplica como nova versão do plano.
    const applied = await s.canvas.applyTemplate(A, p2, copy.id, { "thumbnail-architect": "seo-agent" });
    expect(applied.plan?.version).toBe(2);
    expect(applied.plan?.source).toBe("user_edit");
    expect(applied.plan?.data.tasks.map((t) => t.agentSlug)).toEqual(["research-agent", "script-agent", "seo-agent"]);
    expect(applied.plan?.data.objective).toBe(PLAN.objective);

    // Isolamento e exclusão lógica.
    const B = await makeActor("tb");
    await expect(s.canvas.getTemplate(B, tpl.id)).rejects.toThrow(/não encontrado/);
    expect(await s.canvas.listTemplates(B)).toEqual([]);
    await s.canvas.deleteTemplate(A, tpl.id);
    expect((await s.canvas.listTemplates(A)).map((t) => t.id)).toEqual([copy.id]);
  });

  it("deriva estados de agente sem inventar atividade", () => {
    const base = { id: "x", stageKey: "s", description: "", dependsOn: [], priority: "high" as const, expectedOutput: "", qualityCriteria: [], condition: null, conditionResult: null, dueDate: null, attempts: 0, lastError: null, results: [], startedAt: null, finishedAt: null, agentSlug: "a" };
    const t = (key: string, status: Parameters<typeof agentState>[0][number]["status"]) => ({ ...base, key, title: key, status });
    expect(agentState([], "running").state).toBe("available");
    expect(agentState([t("t1", "pending")], "running").state).toBe("waiting");
    expect(agentState([t("t1", "pending")], "paused").state).toBe("paused");
    expect(agentState([t("t1", "reviewing"), t("t2", "pending")], "running")).toMatchObject({ state: "running", detail: "Entrega de t1 em revisão pelo Sigma" });
    expect(agentState([t("t1", "needs_user")], "needs_attention").state).toBe("awaiting_approval");
    expect(agentState([t("t1", "done"), t("t2", "failed")], "needs_attention").state).toBe("error");
    expect(agentState([t("t1", "done"), t("t2", "cancelled")], "delivered").state).toBe("done");
  });
});
