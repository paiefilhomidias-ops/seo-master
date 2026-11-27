import { FakeProvider } from "@seo-master/ai";
import { AgentRegistry, BUILTIN_AGENTS, executeAgentTask, scopeContext, type AgentDefinition, type TaskContext } from "../src";

const ctx: TaskContext = {
  projectName: "P",
  objective: "O",
  briefing: null,
  task: { key: "t1", title: "T", description: "D", expectedOutput: "E", qualityCriteria: ["C"] },
  dependencyOutputs: [{ taskKey: "t0", title: "A", agentName: "X", summary: "s", deliverable: "SEGREDO_DEP" }],
  directives: [{ kind: "constraint", content: "SEGREDO_DIRETIVA" }],
  agentMemory: ["SEGREDO_MEMORIA"],
  sharedKnowledge: ["SEGREDO_COMPARTILHADO"],
  files: [{ name: "f.md", excerpt: "SEGREDO_ARQUIVO" }],
  revision: null,
};

describe("agentes", () => {
  it("catálogo válido e sem duplicatas", () => {
    const r = new AgentRegistry(BUILTIN_AGENTS);
    expect(r.list().length).toBeGreaterThanOrEqual(6);
    expect(() => r.register(BUILTIN_AGENTS[0]!)).toThrow();
    expect(r.list().every((a) => a.externalActions.length === 0)).toBe(true);
  });

  it("menor privilégio: o agente só recebe os escopos declarados", async () => {
    const minimal: AgentDefinition = { ...BUILTIN_AGENTS[0]!, slug: "min", contextScopes: ["dependency_outputs"] };
    const scoped = scopeContext(minimal, ctx);
    expect(scoped.directives).toEqual([]);
    expect(scoped.files).toEqual([]);
    const ai = new FakeProvider().on("agents.task.min", () => ({ summary: "ok", deliverable: "x", assumptions: [], openQuestions: [] }));
    await executeAgentTask(ai, minimal, ctx);
    const prompt = JSON.stringify(ai.calls[0]!.messages);
    expect(prompt).toContain("SEGREDO_DEP");
    for (const s of ["SEGREDO_DIRETIVA", "SEGREDO_MEMORIA", "SEGREDO_COMPARTILHADO", "SEGREDO_ARQUIVO"]) expect(prompt).not.toContain(s);
  });
});
