import { randomUUID } from "node:crypto";
import { FakeProvider, type StructuredRequest } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import type { Briefing, ExecutionPlan } from "@seo-master/contracts";
import { asSystem, createDb, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { OutboxDispatcher } from "@seo-master/events";
import { IdeaService } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaSubscribers, type Actor } from "@seo-master/module-sigma";
import { TeamService, teamContextPort } from "../src";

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
  objective: "Lançar série",
  summary: "Pesquisa, depois roteiro e SEO em paralelo; o líder integra.",
  team: [{ agentSlug: "research-agent", justification: "Pesquisa" }],
  stages: [{ key: "s1", name: "Estratégia", description: "" }, { key: "s2", name: "Produção", description: "" }],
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
const out = (s: string) => ({ summary: s, deliverable: `${s}\n\n${"Conteúdo completo e detalhado da entrega. ".repeat(4)}`, assumptions: [], openQuestions: [] });
const text = (r: StructuredRequest<unknown>) => JSON.stringify(r.messages) + r.system;

function scriptedAI() {
  const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 500 });
  ai.on("ideas.interview_turn", () => ({ reply: "Ok", title: "Shorts", updates: NO, readyForBriefing: true }));
  ai.on("ideas.briefing", () => BRIEFING);
  ai.on("sigma.plan", () => PLAN);
  ai.on("agents.task.*", (r) => out(`entrega ${r.purpose}`));
  ai.on("sigma.review", () => ({ verdict: "accept", checks: [{ criterion: "ok", met: true, note: "" }], contradictions: [], feedback: "Bom", memoryNote: null }));
  ai.on("sigma.consolidation", () => ({ title: "Entrega", summary: "Pronto", sections: [{ title: "A", content: "…", sourceTaskKeys: ["t1"] }], qualityAssessment: [], resolvedContradictions: [], pendingItems: [] }));
  ai.on("teams.suggest", () => ({
    members: [{ agentSlug: "script-agent", responsibility: "Roteiros" }, { agentSlug: "inventado", responsibility: "x" }, { agentSlug: "seo-agent", responsibility: "Metadados" }, { agentSlug: "script-agent", responsibility: "dup" }],
    leaderSlug: "inventado",
    recommendedHires: [{ agentSlug: "shorts-architect", reason: "Cortes" }, { agentSlug: "seo-agent", reason: "já contratado" }],
    rationale: "Roteiro e SEO cobrem o objetivo.",
  }));
  return ai;
}

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits, teams: teamContextPort }, { error: () => {} });
  const ideas = new IdeaService({ db: h.db, ai, files: { read: async () => Buffer.from("") }, credits });
  const bus = new OutboxDispatcher(h.db, { error: () => {} });
  registerSigmaSubscribers(bus, sigma);
  return { sigma, ideas, bus, market, teams: new TeamService({ db: h.db, ai, credits, sigma, directory: market.directory }) };
}

async function newProject(s: ReturnType<typeof setup>, actor: Actor) {
  const idea = await s.ideas.create(actor, { text: "Shorts" });
  await s.ideas.confirmBriefing(actor, idea.id);
  const { projectId } = await s.ideas.sendToSigma(actor, idea.id);
  await s.bus.drain();
  return projectId;
}

const MEMBERS = [
  { agentSlug: "research-agent", responsibility: "Pesquisa e fatos" },
  { agentSlug: "script-agent", responsibility: "Roteiro e integração final" },
  { agentSlug: "seo-agent", responsibility: "Títulos e tags" },
];

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("AI Teams", () => {
  it("cria equipe, associa ao projeto e o Sigma coordena com papéis, líder e autonomia da equipe", async () => {
    const A = await makeActor("a");
    const ai = scriptedAI();
    const s = setup(ai);
    for (const slug of ["research-agent", "script-agent", "seo-agent"]) await s.market.hire(A, slug);

    // Validação: membro não contratado e líder fora da equipe.
    await expect(s.teams.create(A, { ...base("X"), members: [{ agentSlug: "thumbnail-architect", responsibility: "" }] })).rejects.toThrow(/não está contratado/);
    await expect(s.teams.create(A, { ...base("X"), members: MEMBERS.slice(0, 1), leaderSlug: "seo-agent" })).rejects.toThrow(/líder precisa ser membro/);
    await expect(s.teams.create(A, { ...base("X"), scope: "exclusive" })).rejects.toThrow(/precisam de um projeto/);

    const team = await s.teams.create(A, { ...base("Produção de Shorts"), objective: "Séries de Shorts de finanças", norms: "Linguagem simples", members: MEMBERS, leaderSlug: "script-agent", coordination: "automatic" });
    expect(team.members.map((m) => [m.agentSlug, m.availability, m.isLeader])).toEqual([["research-agent", "ready", false], ["script-agent", "ready", true], ["seo-agent", "ready", false]]);
    expect(team.events[0]!.type).toBe("created");

    const projectId = await newProject(s, A);
    let t = await s.teams.attach(A, team.id, projectId);
    expect(t.linkedProjects.map((p) => p.projectId)).toEqual([projectId]);
    await expect(s.teams.attach(A, team.id, projectId)).rejects.toThrow(/já está associada/);
    let p = await s.sigma.get(A, projectId);
    expect(p.settings).toMatchObject({ selectionMode: "manual", autonomyLevel: "autonomous" });
    expect(p.settings.manualAgents.sort()).toEqual(["research-agent", "script-agent", "seo-agent"]);
    expect(p.activity.some((a) => a.type === "team_attached")).toBe(true);

    // Replanejar com a equipe: o planejador recebe papéis e líder; autônomo executa sem aprovação.
    await s.sigma.generatePlan(A, projectId);
    if ((await s.sigma.get(A, projectId)).status === "awaiting_plan_approval") await s.sigma.approvePlan(A, projectId);
    await s.sigma.runner.idle(projectId);
    const planCall = ai.calls.filter((c) => c.purpose === "sigma.plan").map(text).at(-1)!;
    expect(planCall).toContain("equipes_do_projeto");
    expect(planCall).toContain("script-agent (Script Agent): Roteiro e integração final [LÍDER]");
    const scriptCall = ai.calls.filter((c) => c.purpose === "agents.task.script-agent").map(text).at(-1)!;
    expect(scriptCall).toContain("sua_equipe");
    expect(scriptCall).toContain("Você é o LÍDER");
    expect(scriptCall).toContain("Linguagem simples");
    const seoCall = ai.calls.filter((c) => c.purpose === "agents.task.seo-agent").map(text).at(-1)!;
    expect(seoCall).toContain("Líder: Script Agent");

    t = await s.teams.get(A, team.id);
    expect(t.tasks.map((x) => [x.key, x.status])).toEqual([["t1", "done"], ["t2", "done"], ["t3", "done"]]);
    expect(t.tasks.find((x) => x.key === "t2")!.dependsOn).toEqual([{ key: "t1", title: "Pesquisa", status: "done" }]);
    expect(t.members.every((m) => m.state === "done" && m.progress.done === 1 && m.usage.calls > 0)).toBe(true);
    expect(t.contributions).toHaveLength(3);
    expect(t.usage.credits).toBe(t.members.reduce((n, m) => n + m.usage.credits, 0));
    // Coordenação automática: entrega aceita sem pedir aprovação; nada pendente.
    expect(t.linkedProjects[0]!.status).toBe("delivered");
    expect(t.attentionItems).toEqual([]);
    const list = await s.teams.list(A);
    expect(list[0]).toMatchObject({ id: team.id, projects: 1, progress: { done: 3, total: 3 } });

    // Isolamento entre usuários.
    const B = await makeActor("b");
    await expect(s.teams.get(B, team.id)).rejects.toThrow(/não encontrada/);
    expect(await s.teams.list(B)).toEqual([]);
    await expect(s.teams.attach(B, team.id, projectId)).rejects.toThrow(/não encontrad/);
    const pB = await newProject(s, B);
    await expect(s.teams.attach(A, team.id, pB)).rejects.toThrow(/não encontrado/);

    // Desassociar devolve a seleção automática ao Sigma, preservando histórico.
    t = await s.teams.detach(A, team.id, projectId);
    expect(t.linkedProjects).toEqual([]);
    expect(t.contributions).toHaveLength(3);
    expect((await s.sigma.get(A, projectId)).settings.selectionMode).toBe("auto");
  });

  it("pausa segura, retomada, substituição com redistribuição, exclusiva, arquivamento e duplicação", async () => {
    const A = await makeActor("p");
    const s = setup(scriptedAI());
    for (const slug of ["research-agent", "script-agent", "seo-agent", "thumbnail-architect"]) await s.market.hire(A, slug);
    const projectId = await newProject(s, A);
    const other = await newProject(s, A);
    const team = await s.teams.create(A, { ...base("Exclusiva"), scope: "exclusive", projectId, members: MEMBERS, leaderSlug: "seo-agent", coordination: "approve_each" });
    expect(team.linkedProjects.map((p) => p.projectId)).toEqual([projectId]);
    await expect(s.teams.attach(A, team.id, other)).rejects.toThrow(/exclusiva de outro projeto/);
    expect((await s.sigma.get(A, projectId)).settings.autonomyLevel).toBe("assisted");

    await s.sigma.approvePlan(A, projectId);
    await s.sigma.runner.idle(projectId);
    let p = await s.sigma.get(A, projectId);
    expect(p.status).toBe("running");
    expect(p.tasks.map((t) => t.status)).toEqual(["awaiting_approval", "pending", "pending"]);

    // Remover sem substituto com trabalho pendente é recusado.
    const v = (await s.teams.get(A, team.id)).version;
    await expect(s.teams.setMembers(A, team.id, { members: MEMBERS.slice(0, 2), replacements: {}, baseVersion: v })).rejects.toThrow(/tarefas não concluídas/);
    // Substituir o líder: tarefas pendentes vão para o substituto, que assume a liderança.
    let t = await s.teams.setMembers(A, team.id, { members: [...MEMBERS.slice(0, 2), { agentSlug: "thumbnail-architect", responsibility: "Capas e títulos" }], replacements: { "seo-agent": "thumbnail-architect" }, baseVersion: v });
    expect(t.leaderSlug).toBe("thumbnail-architect");
    p = await s.sigma.get(A, projectId);
    expect(p.tasks.find((x) => x.key === "t3")!.agentSlug).toBe("thumbnail-architect");
    expect(p.settings.manualAgents).toContain("thumbnail-architect");
    expect(p.settings.manualAgents).not.toContain("seo-agent");
    expect(p.activity.some((a) => a.type === "tasks_reassigned")).toBe(true);
    await expect(s.teams.setMembers(A, team.id, { members: MEMBERS, replacements: {}, baseVersion: v })).rejects.toThrow(/outra janela/);

    // Pausar a equipe pausa a execução com segurança; o Sigma não retoma enquanto a equipe estiver pausada.
    t = await s.teams.pause(A, team.id);
    expect(t.status).toBe("paused");
    expect(t.linkedProjects[0]!.pausedByTeam).toBe(true);
    expect(t.members.find((m) => m.agentSlug === "research-agent")!.state).toBe("paused");
    expect((await s.sigma.get(A, projectId)).status).toBe("paused");
    await expect(s.sigma.resume(A, projectId)).rejects.toThrow(/está pausada/);
    await expect(s.teams.attach(A, team.id, projectId)).rejects.toThrow(/pausada/);
    t = await s.teams.activate(A, team.id);
    expect(t.status).toBe("active");
    expect((await s.sigma.get(A, projectId)).status).toBe("running");
    expect(t.events.some((e) => e.type === "project_resumed")).toBe(true);

    // Arquivar exige projeto fora de execução; depois desassocia e preserva histórico.
    await expect(s.teams.archive(A, team.id)).rejects.toThrow(/em execução/);
    await s.sigma.pause(A, projectId);
    t = await s.teams.archive(A, team.id);
    expect(t.status).toBe("archived");
    expect(t.linkedProjects).toEqual([]);
    expect((await s.sigma.get(A, projectId)).settings.selectionMode).toBe("auto");

    const copy = await s.teams.duplicate(A, team.id);
    expect(copy).toMatchObject({ name: "Exclusiva (cópia)", scope: "shared", status: "active", leaderSlug: "thumbnail-architect" });
    expect(copy.members.map((m) => m.agentSlug)).toEqual(["research-agent", "script-agent", "thumbnail-architect"]);
    await s.teams.attach(A, copy.id, other);
    expect((await s.sigma.get(A, other)).settings.manualAgents.sort()).toEqual(["research-agent", "script-agent", "thumbnail-architect"]);
  });

  it("Sigma sugere equipe só com agentes contratados e recomenda contratações reais", async () => {
    const A = await makeActor("s");
    const s = setup(scriptedAI());
    for (const slug of ["script-agent", "seo-agent"]) await s.market.hire(A, slug);
    const r = await s.teams.suggest(A, { objective: "Canal de finanças com Shorts diários" });
    expect(r.members.map((m) => m.agentSlug)).toEqual(["script-agent", "seo-agent"]);
    expect(r.leaderSlug).toBeNull();
    expect(r.recommendedHires.map((x) => x.agentSlug)).toEqual(["shorts-architect"]);
  });
});

function base(name: string) {
  return { name, description: "", objective: "", norms: "", color: "neutral" as const, icon: "Users" as const, scope: "shared" as const, projectId: null, leaderSlug: null, coordination: "approve_plan" as const, members: MEMBERS };
}
