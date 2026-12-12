import { randomUUID } from "node:crypto";
import { createWriteStream, mkdtempSync, readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AgentCoreService } from "@seo-master/agent-core";
import { FakeProvider, ProviderHealth, type StructuredRequest } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { SigmaService } from "@seo-master/module-sigma";
import { TeamService, teamContextPort } from "@seo-master/module-teams";
import { asSystem, createDb, memoryEntries, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { eq } from "drizzle-orm";
import { FileCore, LocalDiskStorage } from "@seo-master/files";
import { WorkspaceService, type Actor, type WorkspaceStorage } from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-ws-"));
const storage: WorkspaceStorage = {
  localPath: (k) => join(root, k),
  read: (k) => readFile(join(root, k)),
  async writeStream(k, s) {
    await mkdir(dirname(join(root, k)), { recursive: true });
    await pipeline(s, createWriteStream(join(root, k)));
  },
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

function setup(ai: FakeProvider) {
  const credits = new CreditService(h.db);
  const market0 = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market0.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const market = new MarketplaceService({ db: h.db, ai, credits, agentCore: core.core });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits, teams: teamContextPort, agentCore: core.core }, { error: () => {} });
  const teams = new TeamService({ db: h.db, ai, credits, sigma, directory: market.directory, agentCore: core.core });
  const ws = new WorkspaceService({ db: h.db, core, sigma, marketplace: market, teams, directory: market.directory, storage, fileCore: new FileCore({ db: h.db, storage: new LocalDiskStorage(root), reserveBytes: 0 }), log: { error: () => {} } });
  return { ws, market, core, teams };
}

async function settle(ws: WorkspaceService, a: Actor, id: string) {
  await ws.conversations.idle();
  return ws.conversations.get(a, id);
}
const text = (r: StructuredRequest<unknown>) => JSON.stringify(r.messages) + r.system;
const up = (name: string, mime: string, buf: Buffer) => ({ stream: Readable.from([buf]), name, mimeType: mime, truncated: () => false });

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Projects & AI Workspace", () => {
  it("conversa livre: modelo escolhido, geração assíncrona, interrupção, continuação, colaboradores e isolamento", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    let slow = false;
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 300 })
      .on("workspace.chat.assistant", async (r) => {
        if (slow) await wait(400);
        return { reply: `Resposta (${text(r).includes("Continue exatamente") ? "continuação" : "nova"}) \`código\`` };
      })
      .on("workspace.chat.script-agent", (r) => ({ reply: text(r).includes("Assistente SEO Master:") ? "Roteiro com base no Assistente" : "Roteiro" }));
    const { ws, market } = setup(ai);
    await market.hire(A, "script-agent");

    // Modelo inválido é recusado; modelo disponível é usado na execução.
    await expect(ws.conversations.create(A, { text: "oi", attachmentIds: [], agentSlug: "assistant", model: "gemini-x", participants: [], projectId: null })).rejects.toMatchObject({ code: "validation_error" });
    let c = await ws.conversations.create(A, { text: "Ideias de vídeo sobre finanças", attachmentIds: [], agentSlug: "assistant", model: "claude-haiku-5-5", participants: [], projectId: null });
    expect(c.messages.at(-1)).toMatchObject({ role: "assistant", status: "generating" });
    c = await settle(ws, A, c.id);
    expect(c.title).toBe("Ideias de vídeo sobre finanças");
    expect(c.messages.at(-1)).toMatchObject({ status: "complete", content: "Resposta (nova) `código`", agentName: "Assistente SEO Master" });
    expect(ai.calls.at(-1)!.model).toBe("claude-haiku-5-5");

    // Continuar a resposta.
    c = await ws.conversations.continueReply(A, c.id);
    c = await settle(ws, A, c.id);
    expect(c.messages.at(-1)!.content).toContain("continuação");
    expect(c.messages.at(-2)).toMatchObject({ kind: "continue", role: "user" });

    // Interromper: a geração vira "interrompida" e pode ser repetida.
    slow = true;
    c = await ws.conversations.send(A, c.id, { text: "Mais uma", attachmentIds: [] });
    await expect(ws.conversations.send(A, c.id, { text: "outra", attachmentIds: [] })).rejects.toMatchObject({ code: "conflict" });
    c = await ws.conversations.stop(A, c.id);
    c = await settle(ws, A, c.id);
    const stopped = c.messages.at(-1)!;
    expect(stopped).toMatchObject({ status: "stopped", content: "" });
    slow = false;
    c = await ws.conversations.retry(A, c.id, stopped.id);
    c = await settle(ws, A, c.id);
    expect(c.messages.at(-1)).toMatchObject({ id: stopped.id, status: "complete" });

    // Colaborador: o agente contratado vê as falas do Assistente identificadas.
    await expect(ws.conversations.addParticipant(A, c.id, { agentSlug: "seo-agent" })).rejects.toMatchObject({ code: "agent_unavailable" });
    c = await ws.conversations.addParticipant(A, c.id, { agentSlug: "script-agent" });
    expect(c.participants.map((p) => p.slug)).toEqual(["script-agent"]);
    await expect(ws.conversations.send(A, c.id, { text: "x", attachmentIds: [], respondAs: "seo-agent" })).rejects.toMatchObject({ code: "validation_error" });
    c = await ws.conversations.send(A, c.id, { text: "Escreva o roteiro", attachmentIds: [], respondAs: "script-agent" });
    c = await settle(ws, A, c.id);
    expect(c.messages.at(-1)).toMatchObject({ agentSlug: "script-agent", agentName: "Script Agent", content: "Roteiro com base no Assistente" });

    // Renomear, arquivar, buscar, isolamento.
    await ws.conversations.update(A, c.id, { title: "Finanças — ideias" });
    expect((await ws.conversations.list(A, { q: "roteiro com base" })).map((x) => x.id)).toEqual([c.id]);
    await ws.conversations.update(A, c.id, { archived: true });
    expect(await ws.conversations.list(A)).toHaveLength(0);
    expect(await ws.conversations.list(A, { archived: "only" })).toHaveLength(1);
    await expect(ws.conversations.get(B, c.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await ws.conversations.list(B, { archived: "include" })).toHaveLength(0);

    // Reinício do servidor durante uma geração: fica marcada para nova tentativa.
    slow = true;
    const d = await ws.conversations.create(A, { text: "oi", attachmentIds: [], agentSlug: "assistant", model: null, participants: [], projectId: null });
    expect(await ws.conversations.recover()).toBe(1);
    await ws.conversations.idle();
    expect((await ws.conversations.get(A, d.id)).messages.at(-1)).toMatchObject({ status: "error" });
  });

  it("projeto: dados, arquivos com versões, contexto autorizado, transferência de conversa, tarefas com agente, agenda, notificações e busca", async () => {
    const A = await makeActor("p");
    const B = await makeActor("q");
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 300 })
      .on("workspace.chat.assistant", () => ({ reply: "Ok" }))
      .on("workspace.chat.research-agent", () => ({ reply: "Pesquisa" }))
      .on("workspace.conversation_summary", () => ({ summary: "Definimos 5 episódios.", decisions: ["Formato Shorts"], results: ["Lista de temas"], pending: ["Roteiros"] }))
      .on("workspace.project_draft", () => ({ name: "Série de finanças", description: "Shorts didáticos", objectives: ["10 episódios"], category: "Educação", tags: ["finanças"] }))
      .on("workspace.project_analysis", () => ({
        summary: "Projeto no início.",
        suggestedTasks: [{ title: "Roteiro do ep. 1", description: "Escrever", agentSlug: "script-agent", priority: "high" }, { title: "Inventada", description: "x", agentSlug: "inexistente", priority: "low" }],
        recommendedAgents: [{ agentSlug: "seo-agent", reason: "Títulos" }, { agentSlug: "fantasma", reason: "x" }],
        recommendedTeams: [{ teamId: randomUUID(), reason: "x" }],
        risks: [],
      }))
      .on("agents.task.research-agent", () => ({ summary: "Pesquisa pronta", deliverable: "Achados da pesquisa. ".repeat(6), assumptions: [], openQuestions: [], requests: [] }));
    const { ws, market, core } = setup(ai);
    await market.hire(A, "research-agent");
    const ch = (await ws.projects.createChannel(A, { name: "Canal Finanças", handle: "@financas" }))[0]!;

    const pid = await ws.projects.create(A, { name: "Finanças em 60s", description: "Série de Shorts", objectives: ["Ganhar inscritos"], category: "Educação", tags: ["finanças", "shorts"], channelId: ch.id, dueDate: "2030-01-31" });
    let p = await ws.projects.get(A, pid, { open: true });
    expect(p).toMatchObject({ name: "Finanças em 60s", channel: { name: "Canal Finanças" }, sigmaStatus: "draft", canWrite: true });
    expect(p.agents.map((a) => a.slug)).toEqual(["research-agent"]);
    expect(p.lastOpenedAt).not.toBeNull();
    await expect(ws.projects.get(B, pid)).rejects.toMatchObject({ code: "not_found" });
    p = await ws.projects.update(A, pid, { description: "Série de Shorts didáticos", preferences: { aiContext: { assistant: true, sigma: true }, defaultModel: "claude-sonnet-5-5" } });
    expect(p.preferences.defaultModel).toBe("claude-sonnet-5-5");

    // Arquivos: envio em streaming, assinatura conferida, nova versão, compartilhamento com agentes.
    await expect(ws.files.upload(A, pid, up("falso.pdf", "application/pdf", Buffer.from("não é pdf")))).rejects.toMatchObject({ code: "validation_error" });
    const notes = await ws.files.upload(A, pid, up("notas.md", "text/markdown", Buffer.from("# Notas\nPúblico: jovens de 18 a 25 anos")));
    expect(notes).toMatchObject({ category: "Documentos", preview: "text", version: 1, sharedWithAgents: true });
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const img = await ws.files.upload(A, pid, up("capa.png", "image/png", png), { category: "Referências", shared: false });
    expect(img).toMatchObject({ category: "Referências", preview: "image", sharedWithAgents: false });
    const v2 = await ws.files.newVersion(A, pid, notes.id, up("notas.md", "text/markdown", Buffer.from("# Notas v2\nPúblico: jovens de 18 a 30 anos")));
    expect(v2.version).toBe(2);
    expect((await ws.files.versions(A, pid, notes.id)).map((v) => v.version)).toEqual([2, 1]);
    const content = await ws.files.content(A, v2.fileId);
    expect(readFileSync(content.path, "utf8")).toContain("v2");
    await expect(ws.files.content(B, v2.fileId)).rejects.toMatchObject({ code: "not_found" });
    expect((await ws.files.list(A, pid, { q: "18 a 30" })).map((f) => f.name)).toEqual(["notas.md"]);

    // Conversa no projeto: o Assistente recebe o contexto (com o arquivo compartilhado, não o privado) e o modelo padrão do projeto.
    let c = await ws.conversations.create(A, { text: "Qual o público?", attachmentIds: [], agentSlug: "assistant", model: null, participants: [], projectId: pid });
    c = await settle(ws, A, c.id);
    let sys = ai.calls.at(-1)!.system;
    expect(sys).toContain("Finanças em 60s");
    expect(sys).toContain("18 a 30 anos");
    expect(sys).toContain("Canal Finanças");
    expect(ai.calls.at(-1)!.model).toBe("claude-sonnet-5-5");
    // Sem permissão de contexto, o Assistente não lê o projeto.
    await ws.projects.update(A, pid, { preferences: { aiContext: { assistant: false, sigma: true }, defaultModel: null } });
    await ws.conversations.send(A, c.id, { text: "E agora?", attachmentIds: [] });
    await settle(ws, A, c.id);
    sys = ai.calls.at(-1)!.system;
    expect(sys).not.toContain("18 a 30 anos");
    expect(sys).toContain("acesso da IA ao contexto do projeto está desligado");

    // Transferência: conversa independente com agente e anexo → vinculada ao projeto (mesma conversa).
    const attachId = (await ws.files.upload(A, pid, up("tmp.md", "text/markdown", Buffer.from("anexo")))).fileId;
    let free = await ws.conversations.create(A, { text: "Pesquise o nicho", attachmentIds: [attachId], agentSlug: "research-agent", model: "claude-haiku-5-5", participants: [], projectId: null });
    free = await settle(ws, A, free.id);
    const before = free.messages.length;
    const linked = await ws.conversations.link(A, free.id, { projectId: pid, authorizeAgents: true, summarize: true });
    expect(linked.conversation).toMatchObject({ id: free.id, project: { id: pid }, model: "claude-haiku-5-5", agent: { slug: "research-agent" } });
    expect(linked.conversation.messages.length).toBe(before + 1);
    expect(linked.conversation.messages.at(-1)).toMatchObject({ role: "system", kind: "event" });
    expect(linked.summary).toContain("Definimos 5 episódios");
    const mem = await withUser(h.db, A.userId, (tx) => tx.select().from(memoryEntries).where(eq(memoryEntries.projectId, pid)));
    expect(mem.some((m) => m.content.includes("Pendências: Roteiros"))).toBe(true);
    await expect(ws.conversations.link(A, free.id, { projectId: pid, authorizeAgents: true, summarize: false })).rejects.toMatchObject({ code: "conflict" });

    // Transformar em projeto: rascunho da IA, novo projeto, conversa preservada.
    const other = await ws.conversations.create(A, { text: "Quero uma série de finanças", attachmentIds: [], agentSlug: "assistant", model: null, participants: [], projectId: null });
    await settle(ws, A, other.id);
    const draft = await ws.conversations.draftProject(A, other.id);
    const conv = await ws.conversations.convert(A, other.id, { ...draft, channelId: null, dueDate: null, summarize: false }, ws.projects.create);
    expect(conv.conversation.project?.id).toBe(conv.projectId);
    expect((await ws.projects.get(A, conv.projectId)).counts.conversations).toBe(1);

    // Tarefas: com agente → tarefa do Core vinculada; situação acompanha a execução; notificação de aprovação.
    const t = await ws.tasks.create(A, { projectId: pid, title: "Pesquisar tendências", description: "Levantar 5 temas", priority: "high", dueDate: new Date().toISOString().slice(0, 10), dueTime: "10:00", agentSlug: "research-agent", conversationId: free.id, fileIds: [v2.fileId] });
    await expect(ws.tasks.create(A, { projectId: pid, title: "x y", description: "", priority: "low", dueDate: null, dueTime: null, agentSlug: "seo-agent", conversationId: null, fileIds: [] })).rejects.toMatchObject({ code: "agent_unavailable" });
    const del = await ws.tasks.delegate(A, t.id);
    expect(del.status).toBe("in_progress");
    expect(del.coreTask).not.toBeNull();
    for (let i = 0; i < 50 && (await ws.tasks.get(A, t.id)).coreTask?.status !== "awaiting_approval"; i++) await wait(50);
    expect((await ws.tasks.get(A, t.id)).coreTask).toMatchObject({ status: "awaiting_approval", summary: "Pesquisa pronta" });
    await wait(50);
    const notes1 = await ws.notifications.list(A);
    expect(notes1.some((n) => n.kind === "agent_task_awaiting_approval" && n.href === `/workspace?tarefa=${t.id}`)).toBe(true);
    expect(notes1.some((n) => n.kind === "task_due")).toBe(true);
    expect(await ws.notifications.list(B)).toHaveLength(0);
    await core.tasks.approve(A, del.coreTask!.id);
    expect((await ws.tasks.get(A, t.id))).toMatchObject({ status: "done", progress: 100 });
    await ws.notifications.markRead(A, "all");
    expect(await ws.notifications.unreadCount(A)).toBe(0);

    // Agenda: tarefa e prazo final do projeto.
    const cal = await ws.tasks.calendar(A, { from: "2020-01-01", to: "2030-12-31" });
    expect(cal.map((i) => i.kind).sort()).toEqual(["project_due", "task"]);

    // Análise do Sigma: só agentes/equipes reais.
    const an = await ws.projects.analyze(A, pid);
    expect(an.suggestedTasks.map((x) => x.agentSlug)).toEqual(["script-agent", null]);
    expect(an.recommendedAgents.map((x) => x.agentSlug)).toEqual(["seo-agent"]);
    expect(an.recommendedTeams).toEqual([]);
    expect((await ws.projects.lastAnalysis(A, pid))?.summary).toBe("Projeto no início.");

    // Busca global e filtros.
    const s = await ws.search.search(A, { q: "finanças", type: "all", channelId: ch.id });
    expect(s.projects.map((x) => x.id)).toEqual([pid]);
    expect((await ws.search.search(A, { q: "18 a 30", type: "files" })).files[0]?.snippet).toContain("18 a 30");
    expect((await ws.search.search(B, { q: "finanças", type: "all" })).projects).toHaveLength(0);

    // Duplicar, arquivar, histórico e exclusão (conversas voltam ao AI Workspace).
    const dup = await ws.projects.duplicate(A, pid);
    expect(dup).toMatchObject({ name: "Finanças em 60s (cópia)", counts: { files: 3 } });
    await ws.projects.setArchived(A, dup.id, true);
    expect((await ws.projects.list(A)).map((x) => x.id)).not.toContain(dup.id);
    await expect(ws.tasks.create(A, { projectId: dup.id, title: "nova", description: "", priority: "low", dueDate: null, dueTime: null, agentSlug: null, conversationId: null, fileIds: [] })).rejects.toMatchObject({ code: "conflict" });
    const hist = await ws.projects.history(A, pid);
    expect(hist.some((x) => x.type === "conversation_linked")).toBe(true);
    await expect(ws.projects.remove(A, pid, "nome errado")).rejects.toMatchObject({ code: "validation_error" });
    await ws.projects.remove(A, pid, "Finanças em 60s");
    expect((await ws.conversations.get(A, free.id)).project).toBeNull();
  });
});
