import { randomUUID } from "node:crypto";
import { FakeProvider, type StructuredRequest } from "@seo-master/ai";
import { compileInstructions, defaultConfig } from "@seo-master/agents";
import { CreditService } from "@seo-master/billing";
import type { CustomAgentConfig, WorkflowGraph } from "@seo-master/contracts";
import { asSystem, createDb, files, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { AgentDirectory, StudioService, WorkflowService, customSlug, type Actor } from "../src";

let h: DbHandle;
beforeAll(async () => (h = await createDb({ kind: "pglite" })));
afterAll(() => h.close());

async function actor(): Promise<Actor> {
  const userId = randomUUID();
  await asSystem(h.db, (tx) => tx.insert(users).values({ id: userId, email: `${userId}@t.dev`, name: "Autor" }));
  const workspaceId = await withUser(h.db, userId, async (tx) => {
    const [ws] = await tx.insert(workspaces).values({ name: "w", createdBy: userId }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
    return ws!.id;
  });
  await new CreditService(h.db).ensureMonthlyGrant(workspaceId);
  return { userId, workspaceId };
}

const blobs = new Map<string, Buffer>();
const storage = { put: async (k: string, d: Buffer) => void blobs.set(k, d), read: async (k: string) => blobs.get(k)! };
const text = (r: StructuredRequest<unknown>) => JSON.stringify(r.messages);

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const directory = new AgentDirectory({ isModelAvailable: (id) => id.startsWith("claude-") });
  return {
    studio: new StudioService({ db: h.db, ai, credits, directory, storage, anthropicConfigured: true }),
    workflows: new WorkflowService({ db: h.db, ai, credits, directory }),
    directory,
    credits,
  };
}

const config = (over: Partial<CustomAgentConfig> = {}): CustomAgentConfig => {
  const c = defaultConfig("Revisor de Roteiros");
  return {
    ...c,
    identity: { ...c.identity, role: "Revisor de roteiros do canal", specialty: "Revisão de roteiros", description: "Revisa roteiros mantendo a voz do canal", personality: "Direto e gentil", forbiddenBehaviors: ["Usar gírias"] },
    instructions: { ...c.instructions, main: "Revise roteiros apontando problemas de clareza e ritmo. MARCADOR_INSTRUCAO.", rules: ["Sempre justificar cada sugestão"], qualityCriteria: ["Lista numerada de ajustes"] },
    ...over,
  };
};

describe("AI Agent Studio", () => {
  it("cria, versiona, restaura, duplica, exporta/importa e exclui preservando histórico", async () => {
    const A = await actor();
    const { studio } = setup(new FakeProvider());
    let ag = await studio.create(A, config());
    expect(ag.status).toBe("draft");
    expect(ag.version).toBe(1);
    expect(ag.compiledInstructions).toContain("MARCADOR_INSTRUCAO");
    expect(ag.compiledInstructions).toContain("Usar gírias");

    ag = await studio.save(A, ag.id, { ...ag.config, identity: { ...ag.config.identity, name: "Revisor v2" } }, "Novo nome", 1);
    expect(ag.version).toBe(2);
    await expect(studio.save(A, ag.id, ag.config, "x", 1)).rejects.toMatchObject({ code: "conflict" });
    ag = await studio.restore(A, ag.id, 1);
    expect(ag.version).toBe(3);
    expect(ag.config.identity.name).toBe("Revisor de Roteiros");
    expect(ag.versions.map((v) => v.note)).toEqual(["Restaurada a versão 1", "Novo nome", "Criação do agente"]);

    const copy = await studio.duplicate(A, ag.id);
    expect(copy.config.identity.name).toBe("Cópia de Revisor de Roteiros");
    const exported = studio.exportConfig(ag);
    const imported = await studio.importConfig(A, exported);
    expect(imported.config.instructions.main).toContain("MARCADOR_INSTRUCAO");
    await expect(studio.importConfig(A, { format: "outro" })).rejects.toMatchObject({ code: "validation_error" });

    await studio.setActive(A, ag.id, true);
    await studio.remove(A, ag.id);
    expect((await studio.list(A)).map((x) => x.id)).not.toContain(ag.id);
  });

  it("não aceita modelos nem ferramentas indisponíveis", async () => {
    const A = await actor();
    const { studio } = setup(new FakeProvider());
    await expect(studio.create(A, config({ model: { primary: "modelo-inexistente", fallback: null, effort: "medium" } }))).rejects.toMatchObject({ code: "validation_error" });
    await expect(studio.create(A, config({ tools: ["image_generation"] }))).rejects.toMatchObject({ code: "validation_error" });
    // Gemini integrado, mas sem credencial neste ambiente: aparece indisponível com o motivo real.
    expect(studio.models().find((m) => m.id === "gemini-3.8-flash")).toMatchObject({ available: false, capabilities: expect.arrayContaining(["vision"]) });
    expect(studio.tools().find((t) => t.id === "audio_generation")!.status).toBe("planned");
  });

  it("criador simplificado: entrevista e configuração gerada (o código corrige o que não é permitido)", async () => {
    const A = await actor();
    const generated = { ...config(), model: { primary: "modelo-inexistente", fallback: "modelo-inexistente", effort: "medium" }, tools: ["web_research", "image_generation"], memory: { ...config().memory, knowledgeFileIds: [randomUUID()] } };
    const ai = new FakeProvider()
      .on("studio.interview", () => ({ reply: "Qual a especialidade?", ready: false, covered: ["function"] }))
      .on("studio.generate_config", () => generated);
    const { studio } = setup(ai);
    expect((await studio.interview(A, [{ role: "user", content: "Quero um revisor" }])).reply).toBe("Qual a especialidade?");
    const c = await studio.generateConfig(A, [{ role: "user", content: "Quero um revisor" }]);
    expect(c.model.primary).toBe("claude-sonnet-5-5");
    expect(c.model.fallback).toBeNull();
    expect(c.tools).toEqual(["web_research"]);
    expect(c.memory.knowledgeFileIds).toEqual([]);
    const created = await studio.create(A, c);
    expect(created.status).toBe("draft");
  });

  it("teste controlado com rascunho, avaliação e consumo; melhoria de instruções", async () => {
    const A = await actor();
    const ai = new FakeProvider({ inputTokens: 2_000, outputTokens: 500 })
      .on("studio.test.chat", () => ({ reply: "1. Ajuste o gancho" }))
      .on("studio.test.evaluate", () => ({ score: 8, instructionCompliance: [{ item: "Lista numerada", ok: true, note: "" }], issues: [], suggestions: ["Pedir duração alvo"] }))
      .on("studio.improve_instructions", (r) => ({ instructions: { ...config().instructions, main: "Versão melhorada. " + (text(r).includes("MARCADOR_INSTRUCAO") ? "ok" : "") }, changes: ["Mais claro"] }));
    const { studio } = setup(ai);
    const ag = await studio.create(A, config());
    const draft = { ...ag.config, instructions: { ...ag.config.instructions, main: "Instrução de rascunho NAO_SALVA para testar." } };
    const run = await studio.test(A, ag.id, { mode: "chat", input: "Revise: olá pessoal", sampleContext: "", allowTools: true }, draft);
    expect(run.status).toBe("ok");
    expect(run.evaluation?.score).toBe(8);
    expect(run.credits).toBeGreaterThan(0);
    const chatCall = ai.calls.find((c) => c.purpose === "studio.test.chat")!;
    expect(chatCall.system).toContain("NAO_SALVA");
    expect(chatCall.model).toBe("claude-sonnet-5-5");
    expect((await studio.get(A, ag.id)).tests).toHaveLength(1);
    const improved = await studio.improveInstructions(A, ag.id, ag.config);
    expect(improved.instructions.main).toBe("Versão melhorada. ok");
  });

  it("avatar gerado por IA é sanitizado; SVG inválido é recusado", async () => {
    const A = await actor();
    const ai = new FakeProvider()
      .on("studio.avatar", () => ({ svg: '<svg viewBox="0 0 512 512"><script>alert(1)</script><circle cx="256" cy="256" r="200" fill="#d71920" onclick="x()"/></svg>', description: "Círculo" }))
      .on("studio.avatar", () => ({ svg: "<div>não é svg</div>", description: "x" }));
    const { studio } = setup(ai);
    const ag = await studio.create(A, config());
    const res = await studio.generateAvatar(A, ag.id, { style: "flat", appearance: "robô amigável", lighting: "", colors: "", background: "" });
    const stored = [...blobs.values()].at(-1)!.toString();
    expect(stored).toContain("<circle");
    expect(stored).not.toMatch(/script|onclick/);
    const saved = await studio.save(A, ag.id, { ...ag.config, avatar: { icon: "Bot", fileId: res.fileId } }, "Avatar", 1);
    expect(saved.config.avatar.fileId).toBe(res.fileId);
    await expect(studio.generateAvatar(A, ag.id, { style: "x", appearance: "y", lighting: "", colors: "", background: "" })).rejects.toMatchObject({ code: "validation_error" });
  });

  it("agente ativado é executável: instruções compiladas, conhecimento próprio, modelo e escopos respeitados", async () => {
    const A = await actor();
    const ai = new FakeProvider().on("agents.task." + "x", () => ({}));
    const { studio, directory } = setup(ai);
    const fileId = randomUUID();
    await withUser(h.db, A.userId, (tx) =>
      tx.insert(files).values({ id: fileId, workspaceId: A.workspaceId, uploadedBy: A.userId, name: "manual-do-canal.md", mimeType: "text/markdown", size: 10, storageKey: "k", sha256: "x", textExcerpt: "CONHECIMENTO_SECRETO_DO_CANAL" }),
    );
    const ag = await studio.create(A, config({ tools: ["project_context", "file_reading"], memory: { ...config().memory, projectFiles: false, sharedKnowledge: false, knowledgeFileIds: [fileId] }, autonomy: "assisted", model: { primary: "claude-haiku-5-5", fallback: "claude-sonnet-5-5", effort: "low" } }));
    expect(ag.knowledgeFiles[0]).toMatchObject({ name: "manual-do-canal.md", readable: true });
    await studio.setActive(A, ag.id, true);
    const resolved = await withUser(h.db, A.userId, (tx) => directory.activeForWorkspace(tx, A.workspaceId));
    const def = resolved.find((r) => r.def.slug === customSlug(ag.id))!.def;
    expect(def.instructions).toBe(compileInstructions(ag.config));
    expect(def.knowledge?.[0]?.text).toBe("CONHECIMENTO_SECRETO_DO_CANAL");
    expect(def.model).toEqual({ primary: "claude-haiku-5-5", fallback: "claude-sonnet-5-5" });
    expect(def.autonomy).toBe("assisted");
    expect(def.contextScopes).not.toContain("shared_knowledge");
    expect(def.contextScopes).not.toContain("project_files");
    expect(def.contextScopes).toContain("briefing");
    expect(def.webResearch).toBeUndefined();
  });

  it("workflow executável: condição, ramificação, aprovação (assistido) e critérios de conclusão", async () => {
    const A = await actor();
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 200 });
    const { studio, workflows } = setup(ai);
    const writer = await studio.create(A, config({ identity: { ...config().identity, name: "Redator" } }));
    const reviewer = await studio.create(A, config({ identity: { ...config().identity, name: "Revisor" }, autonomy: "assisted" }));
    await studio.setActive(A, writer.id, true);
    await studio.setActive(A, reviewer.id, true);
    ai.on(`agents.task.${writer.slug}`, (r) => ({ summary: "rascunho", deliverable: `Rascunho sobre ${text(r).includes("finanças") ? "finanças" : "?"} com conteúdo suficiente para revisão.`, assumptions: [], openQuestions: [] }))
      .on(`agents.task.${reviewer.slug}`, (r) => ({ summary: "revisado", deliverable: `Revisão do ${text(r).includes("Rascunho sobre finanças") ? "rascunho recebido" : "nada"} concluída com ajustes.`, assumptions: [], openQuestions: [] }))
      .on("workflow.condition", () => ({ decision: "yes", reason: "Precisa de revisão" }))
      .on("workflow.completion", () => ({ checks: [{ criterion: "Tem revisão", met: true, note: "" }] }));

    let wf = await workflows.create(A, { name: "Roteiro revisado", description: "" });
    const graph: WorkflowGraph = {
      nodes: [
        { id: "entrada", type: "input", position: { x: 0, y: 0 }, data: { label: "Entrada", fields: [{ key: "tema", label: "Tema" }] } },
        { id: "escrever", type: "agent", position: { x: 1, y: 0 }, data: { label: "Escrever", agentSlug: writer.slug, task: "Escreva sobre {{entrada.tema}}", expectedOutput: "Rascunho", qualityCriteria: [], requiresApproval: false } },
        { id: "precisa", type: "condition", position: { x: 2, y: 0 }, data: { label: "Precisa revisar?", question: "O texto precisa de revisão?" } },
        { id: "revisar", type: "agent", position: { x: 3, y: 0 }, data: { label: "Revisar", agentSlug: reviewer.slug, task: "Revise o rascunho", expectedOutput: "Revisão", qualityCriteria: [], requiresApproval: false } },
        { id: "fim", type: "output", position: { x: 4, y: 0 }, data: { label: "Fim", completionCriteria: ["Tem revisão"] } },
      ],
      edges: [
        { id: "e1", source: "entrada", target: "escrever", branch: null },
        { id: "e2", source: "escrever", target: "precisa", branch: null },
        { id: "e3", source: "precisa", target: "revisar", branch: "yes" },
        { id: "e4", source: "precisa", target: "fim", branch: "no" },
        { id: "e5", source: "revisar", target: "fim", branch: null },
      ],
    };
    // Grafo inválido é apontado
    const bad = await workflows.update(A, wf.id, { graph: { ...graph, edges: graph.edges.filter((e) => e.id !== "e4") }, baseVersion: wf.version });
    expect(bad.problems.join(" ")).toMatch(/sim.*não/);
    await expect(workflows.start(A, wf.id, { tema: "x" })).rejects.toMatchObject({ code: "validation_error" });
    wf = await workflows.update(A, wf.id, { graph, baseVersion: bad.version });
    expect(wf.problems).toEqual([]);

    let run = await workflows.start(A, wf.id, { tema: "finanças" });
    await workflows.idle();
    run = await workflows.run(A, run.id);
    expect(run.status).toBe("awaiting_approval"); // revisor em modo assistido
    expect(run.nodes.revisar!.status).toBe("awaiting_approval");
    expect(run.nodes.precisa!.decision).toBe("yes");

    await workflows.approve(A, run.id, "revisar");
    await workflows.idle();
    run = await workflows.run(A, run.id);
    expect(run.status).toBe("completed");
    expect(run.nodes.revisar!.output).toContain("rascunho recebido"); // recebeu o resultado da etapa anterior
    expect(run.result?.passed).toBe(true);
    expect(run.credits).toBeGreaterThan(0);

    // Isolamento
    const B = await actor();
    await expect(workflows.get(B, wf.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(studio.get(B, writer.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
