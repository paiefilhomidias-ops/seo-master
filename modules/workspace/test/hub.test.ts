import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { AgentCoreService } from "@seo-master/agent-core";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { SigmaService } from "@seo-master/module-sigma";
import { TeamService, teamContextPort } from "@seo-master/module-teams";
import { asSystem, channels, createDb, notifications, userPreferences, users, withUser, workTasks, workspaceMembers, workspaces, ytaConnections, ytaVideos, type DbHandle } from "@seo-master/db";
import { UpdateEditorialInput, UpdateProjectInput, UpdateWorkTaskInput } from "@seo-master/contracts";
import { FileCore, LocalDiskStorage } from "@seo-master/files";
import { WorkspaceService, addDays, todayIn, type Actor } from "../src";

let h: DbHandle;
beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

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
async function addMember(a: Actor, name: string) {
  const userId = randomUUID();
  await asSystem(h.db, async (tx) => {
    await tx.insert(users).values({ id: userId, email: `${name}-${userId}@t.dev`, name });
    await tx.insert(workspaceMembers).values({ workspaceId: a.workspaceId, userId, role: "editor" });
  });
  return { userId, workspaceId: a.workspaceId };
}
function setup(ai = new FakeProvider({ inputTokens: 500, outputTokens: 200 })) {
  const credits = new CreditService(h.db);
  const market0 = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market0.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const market = new MarketplaceService({ db: h.db, ai, credits, agentCore: core.core });
  const sigma = new SigmaService({ db: h.db, ai, directory: market.directory, credits, teams: teamContextPort, agentCore: core.core }, { error: () => {} });
  const teams = new TeamService({ db: h.db, ai, credits, sigma, directory: market.directory, agentCore: core.core });
  const ws = new WorkspaceService({ db: h.db, core, sigma, marketplace: market, teams, directory: market.directory, storage: { localPath: (k) => join(mkdtempSync(join(tmpdir(), "x")), k), read: async () => Buffer.from(""), writeStream: async () => {} }, fileCore: new FileCore({ db: h.db, storage: new LocalDiskStorage(mkdtempSync(join(tmpdir(), "x"))), reserveBytes: 0 }), log: { error: () => {} } });
  return { ws, market, core, ai };
}
const channel = (a: Actor, name: string) => withUser(h.db, a.userId, async (tx) => (await tx.insert(channels).values({ workspaceId: a.workspaceId, name, createdBy: a.userId }).returning())[0]!.id);
const T = (a: Actor) => withUser(h.db, a.userId, (tx) => tx.select({ tz: sql`1` }).from(workspaces).limit(1)).then(() => todayIn("America/Sao_Paulo"));
import { sql } from "drizzle-orm";

describe("SEO Master Workspace — tarefas", () => {
  it("status personalizáveis refletidos em todas as visualizações; nada se perde ao remover", async () => {
    const A = await makeActor("st");
    const { ws } = setup();
    const st = await ws.tasks.listStatuses(A);
    expect(st.map((s) => s.label)).toEqual(["Não iniciado", "Planejamento", "Em andamento", "Em revisão", "Aguardando aprovação", "Concluído", "Cancelado"]);
    const withNew = await ws.tasks.createStatus(A, { label: "Gravação", category: "in_progress", color: "#aa3355" });
    const grav = withNew.find((s) => s.label === "Gravação")!;
    await expect(ws.tasks.createStatus(A, { label: "gravação", category: "todo", color: "#000000" })).rejects.toMatchObject({ code: "conflict" });
    const t = await ws.tasks.create(A, { title: "Gravar episódio 3", statusId: grav.id });
    expect(t.statusInfo).toMatchObject({ label: "Gravação", category: "in_progress" });
    expect(t.status).toBe("in_progress");
    // Mudar a categoria do status muda a situação da tarefa em lista, Kanban e agenda.
    await ws.tasks.updateStatus(A, grav.id, { category: "review", label: "Gravação revisada" });
    const t2 = await ws.tasks.get(A, t.id);
    expect(t2.statusInfo).toMatchObject({ label: "Gravação revisada", category: "review" });
    const page = await ws.tasks.page(A, { statusIds: grav.id });
    expect(page.items.map((x) => x.id)).toEqual([t.id]);
    // Remover move as tarefas para outro status (com histórico).
    const done = st.find((s) => s.category === "done")!;
    await expect(ws.tasks.removeStatus(A, done.id, grav.id)).rejects.toMatchObject({ code: "validation_error" });
    await ws.tasks.removeStatus(A, grav.id, st.find((s) => s.label === "Em andamento")!.id);
    const t3 = await ws.tasks.get(A, t.id);
    expect(t3.statusInfo.label).toBe("Em andamento");
    expect(t3.history.some((x) => x.detail.includes("removido"))).toBe(true);
    const order = (await ws.tasks.listStatuses(A)).map((s) => s.id).reverse();
    expect((await ws.tasks.reorderStatuses(A, order)).map((s) => s.id)).toEqual(order);
  });

  it("tarefa completa: relações, subtarefas, progresso mensurável, comentários, histórico, duplicar, concluir/reabrir, excluir", async () => {
    const A = await makeActor("full");
    const B = await addMember(A, "colega");
    const X = await makeActor("outro");
    const { ws } = setup();
    const ch = await channel(A, "Canal Finanças");
    const chX = await channel(X, "Canal de outro");
    await expect(ws.tasks.create(A, { title: "x y", channelId: chX })).rejects.toMatchObject({ code: "validation_error" });
    await expect(ws.tasks.create(A, { title: "x y", assigneeId: X.userId })).rejects.toMatchObject({ code: "validation_error", message: expect.stringContaining("membro") });
    const t = await ws.tasks.create(A, { title: "Roteiro do vídeo de juros", description: "Primeira versão", kind: "script", priority: "high", channelId: ch, assigneeId: B.userId, startDate: "2026-12-01", dueDate: "2026-12-05", dueTime: "18:00" });
    expect(t).toMatchObject({ kind: "script", priority: "high", channel: { name: "Canal Finanças" }, assignee: { name: "colega" }, progress: null, progressSource: "none" });
    // B recebeu notificação da atribuição.
    expect((await ws.notifications.list(B)).some((n) => n.kind === "task_assigned")).toBe(true);
    // Subtarefas: progresso vem delas (mensurável).
    const s1 = await ws.tasks.create(A, { title: "Pesquisa de dados", parentId: t.id });
    await ws.tasks.create(A, { title: "Escrever gancho", parentId: t.id });
    expect(s1.channel?.name).toBe("Canal Finanças");
    await expect(ws.tasks.create(A, { title: "Neta", parentId: s1.id })).rejects.toMatchObject({ code: "validation_error" });
    await ws.tasks.update(A, s1.id, { status: "done" });
    let d = await ws.tasks.get(A, t.id);
    expect(d).toMatchObject({ subtasks: { total: 2, done: 1 }, progress: 50, progressSource: "subtasks" });
    expect(d.subtaskList).toHaveLength(2);
    // Lista principal não mostra subtarefas, a não ser que peça.
    expect((await ws.tasks.page(A, {})).items.map((x) => x.id)).toEqual([t.id]);
    expect((await ws.tasks.page(A, { includeSubtasks: "1" })).total).toBe(3);
    // Comentários: só o autor edita.
    d = await ws.tasks.addComment(B, t.id, "Comecei a pesquisa.");
    const cid = d.commentList[0]!.id;
    await expect(ws.tasks.editComment(A, cid, "hack")).rejects.toMatchObject({ code: "forbidden" });
    d = await ws.tasks.editComment(B, cid, "Comecei a pesquisa (editado).");
    expect(d.commentList[0]).toMatchObject({ body: "Comecei a pesquisa (editado).", mine: true });
    expect((await ws.notifications.list(A)).some((n) => n.kind === "task_comment")).toBe(true);
    // Histórico registra alterações.
    d = await ws.tasks.update(A, t.id, { priority: "low", dueDate: "2026-12-06" });
    expect(d.history.map((x) => x.detail).join(" ")).toMatch(/prioridade: high → low; prazo: 05\/12\/2026 → 06\/12\/2026/);
    // Duplicar copia subtarefas (sem a conclusão).
    const dup = await ws.tasks.duplicate(A, t.id);
    expect(dup.title).toBe("Roteiro do vídeo de juros (cópia)");
    expect(dup.subtasks).toEqual({ total: 2, done: 0 });
    // Concluir e reabrir mantêm o histórico.
    d = await ws.tasks.update(A, t.id, { status: "done" });
    expect(d).toMatchObject({ status: "done", progress: 100 });
    expect(d.completedAt).not.toBeNull();
    d = await ws.tasks.update(A, t.id, { status: "todo" });
    expect(d.completedAt).toBeNull();
    expect(d.history.filter((x) => x.kind === "status")).toHaveLength(2);
    // Excluir remove subtarefas junto; outro workspace não enxerga.
    await expect(ws.tasks.get(X, t.id)).rejects.toMatchObject({ code: "not_found" });
    await ws.tasks.remove(A, dup.id);
    expect(await withUser(h.db, A.userId, (tx) => tx.select().from(workTasks).where(eq(workTasks.parentId, dup.id)))).toHaveLength(0);
    // Filtros e paginação.
    for (let i = 0; i < 5; i++) await ws.tasks.create(A, { title: `Tarefa extra ${i}`, kind: "seo", dueDate: `2026-12-1${i}` });
    const p1 = await ws.tasks.page(A, { kind: "seo", limit: 2, offset: 0, sort: "due" });
    const p2 = await ws.tasks.page(A, { kind: "seo", limit: 2, offset: 2, sort: "due" });
    expect(p1.total).toBe(5);
    expect([...p1.items, ...p2.items].map((x) => x.title)).toEqual(["Tarefa extra 0", "Tarefa extra 1", "Tarefa extra 2", "Tarefa extra 3"]);
    expect((await ws.tasks.page(A, { q: "juros" })).items).toHaveLength(1);
    expect((await ws.tasks.page(A, { assigneeId: B.userId })).items.map((x) => x.id)).toEqual([t.id]);
  });

  it("recorrência sem duplicar ocorrências, previsões na agenda e lembretes no fuso do workspace", async () => {
    const A = await makeActor("rec");
    const { ws } = setup();
    await ws.tasks.updateSettings(A, { timezone: "America/Sao_Paulo" });
    await expect(ws.tasks.updateSettings(A, { timezone: "Marte/Olympus" })).rejects.toMatchObject({ code: "validation_error" });
    await expect(ws.tasks.create(A, { title: "Sem prazo", recurrence: { freq: "weekly", interval: 1, weekdays: [], until: null } })).rejects.toMatchObject({ code: "validation_error" });
    const t = await ws.tasks.create(A, { title: "Analisar métricas", kind: "analysis", dueDate: "2027-01-04", recurrence: { freq: "weekly", interval: 1, weekdays: [1], until: "2027-02-01" } });
    expect(t.seriesId).toBe(t.id);
    const d = await ws.tasks.get(A, t.id);
    expect(d.series?.next).toEqual(["2027-01-11", "2027-01-18", "2027-01-25"]);
    // Agenda: ocorrência real + previsões (não persistidas).
    const cal = await ws.agenda.calendar(A, { from: "2027-01-01", to: "2027-01-31" });
    expect(cal.filter((i) => i.kind === "task").map((i) => i.date)).toEqual(["2027-01-04"]);
    expect(cal.filter((i) => i.kind === "recurring_task").map((i) => i.date)).toEqual(["2027-01-11", "2027-01-18", "2027-01-25"]);
    // Concluir gera a próxima; concluir de novo (reabrir e concluir) não duplica.
    await ws.tasks.update(A, t.id, { status: "done" });
    await ws.tasks.update(A, t.id, { status: "todo" });
    await ws.tasks.update(A, t.id, { status: "done" });
    const series = await withUser(h.db, A.userId, (tx) => tx.select().from(workTasks).where(eq(workTasks.seriesId, t.id)));
    expect(series.map((x) => x.dueDate).sort()).toEqual(["2027-01-04", "2027-01-11"]);
    // Até o fim da série ("until").
    let cur = series.find((x) => x.dueDate === "2027-01-11")!.id;
    for (let i = 0; i < 6; i++) {
      await ws.tasks.update(A, cur, { status: "done" });
      const all = await withUser(h.db, A.userId, (tx) => tx.select().from(workTasks).where(eq(workTasks.seriesId, t.id)));
      const open = all.find((x) => x.status !== "done");
      if (!open) break;
      cur = open.id;
    }
    const final = await withUser(h.db, A.userId, (tx) => tx.select().from(workTasks).where(eq(workTasks.seriesId, t.id)));
    expect(final.map((x) => x.dueDate).sort()).toEqual(["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]);
    // Lembrete: 30 min antes do prazo 09:00 em São Paulo (12:00 UTC) → dispara a partir de 11:30 UTC.
    const today = todayIn("America/Sao_Paulo");
    const r = await ws.tasks.create(A, { title: "Publicar Short", dueDate: today, dueTime: "09:00", reminderMinutes: 30 });
    await ws.notifications.checkReminders(A.workspaceId, new Date(`${today}T11:00:00Z`));
    expect((await asSystem(h.db, (tx) => tx.select().from(notifications).where(eq(notifications.userId, A.userId)))).filter((n) => n.kind === "reminder")).toHaveLength(0);
    await ws.notifications.checkReminders(A.workspaceId, new Date(`${today}T11:31:00Z`));
    await ws.notifications.checkReminders(A.workspaceId, new Date(`${today}T11:45:00Z`));
    const rem = (await asSystem(h.db, (tx) => tx.select().from(notifications).where(eq(notifications.userId, A.userId)))).filter((n) => n.kind === "reminder");
    expect(rem).toHaveLength(1);
    expect(rem[0]!.href).toBe(`/workspace?tarefa=${r.id}`);
    expect(await ws.notifications.channels({ userId: A.userId, workspaceId: A.workspaceId })).toMatchObject({ inApp: true, telegram: { configured: false }, email: { configured: false } });
  });
});

describe("PATCH parcial não apaga campos (regressão)", () => {
  it("atualizar só o status/posição mantém prazo, descrição e prioridade; projeto e conteúdo idem", async () => {
    const A = await makeActor("patch");
    const { ws } = setup();
    const t = await ws.tasks.create(A, { title: "Roteiro com prazo", description: "Detalhes", priority: "high", dueDate: "2027-05-10", dueTime: "09:30" });
    const st = (await ws.tasks.listStatuses(A)).find((s) => s.category === "review")!;
    const u = await ws.tasks.update(A, t.id, UpdateWorkTaskInput.parse({ statusId: st.id, position: 3 }));
    expect(u).toMatchObject({ dueDate: "2027-05-10", dueTime: "09:30", description: "Detalhes", priority: "high", statusInfo: { id: st.id } });
    expect(UpdateProjectInput.parse({ name: "Novo nome" })).toEqual({ name: "Novo nome" });
    expect(UpdateEditorialInput.parse({ stage: "script" })).toEqual({ stage: "script" });
  });
});

describe("SEO Master Workspace — agenda, editorial, agentes e painel", () => {
  it("eventos com recorrência: mover/excluir uma ocorrência, editar a série e lembretes", async () => {
    const A = await makeActor("ev");
    const { ws } = setup();
    const e = await ws.agenda.createEvent(A, { title: "Reunião de pauta", description: "", kind: "meeting", startAt: "2027-03-01T13:00:00Z", endAt: "2027-03-01T14:00:00Z", allDay: false, projectId: null, channelId: null, contentId: null, recurrence: { freq: "weekly", interval: 1, weekdays: [], until: null }, reminderMinutes: 15 });
    let cal = (await ws.agenda.calendar(A, { from: "2027-03-01", to: "2027-03-31" })).filter((i) => i.kind === "event");
    expect(cal.map((i) => `${i.date} ${i.time}`)).toEqual(["2027-03-01 10:00", "2027-03-08 10:00", "2027-03-15 10:00", "2027-03-22 10:00", "2027-03-29 10:00"]);
    await ws.agenda.updateEvent(A, e.id, { scope: "occurrence", occurrenceDate: "2027-03-08", startAt: "2027-03-09T17:00:00Z" });
    await ws.agenda.removeEvent(A, e.id, "2027-03-15");
    cal = (await ws.agenda.calendar(A, { from: "2027-03-01", to: "2027-03-31" })).filter((i) => i.kind === "event");
    expect(cal.map((i) => `${i.date} ${i.time}-${i.endTime}`)).toEqual(["2027-03-01 10:00-11:00", "2027-03-09 14:00-15:00", "2027-03-22 10:00-11:00", "2027-03-29 10:00-11:00"]);
    await ws.agenda.updateEvent(A, e.id, { scope: "series", title: "Pauta semanal" });
    expect((await ws.agenda.calendar(A, { from: "2027-03-01", to: "2027-03-31" })).filter((i) => i.kind === "event").every((i) => i.title === "Pauta semanal")).toBe(true);
    await expect(ws.agenda.createEvent(A, { title: "x y", description: "", kind: "event", startAt: "2027-03-02T10:00:00Z", endAt: "2027-03-02T09:00:00Z", allDay: false, projectId: null, channelId: null, contentId: null, recurrence: null, reminderMinutes: null })).rejects.toBeTruthy();
    await ws.notifications.checkReminders(A.workspaceId, new Date("2027-03-22T12:50:00Z"));
    const rem = (await asSystem(h.db, (tx) => tx.select().from(notifications).where(eq(notifications.userId, A.userId)))).filter((n) => n.kind === "reminder");
    expect(rem.map((n) => n.title)).toEqual(["Lembrete: Pauta semanal"]);
  });

  it("calendário editorial por canal; publicação só confirmada pela API do YouTube", async () => {
    const A = await makeActor("ed");
    const { ws } = setup();
    const ch1 = await channel(A, "Canal A"), ch2 = await channel(A, "Canal B");
    const today = todayIn("America/Sao_Paulo");
    const i1 = await ws.agenda.createEditorial(A, { channelId: ch1, projectId: null, title: "Como montar reserva", notes: "", format: "video", stage: "script", plannedDate: addDays(today, 3), plannedTime: "18:00", youtubeVideoId: null });
    const i2 = await ws.agenda.createEditorial(A, { channelId: ch2, projectId: null, title: "Dica de 30s", notes: "", format: "short", stage: "idea", plannedDate: addDays(today, 5), plannedTime: null, youtubeVideoId: "vidAgendado1" });
    expect(i1.publishState).toBe("planned");
    expect(i2.publishState).toBe("unverifiable"); // sem conexão do YouTube Analytics do canal
    expect((await ws.agenda.listEditorial(A, { channelId: ch1 })).map((x) => x.id)).toEqual([i1.id]);
    // Conexão do YouTube Analytics ligada ao Canal B com o vídeo sincronizado (agendado/privado).
    const conn = await asSystem(h.db, async (tx) => (await tx.insert(ytaConnections).values({ workspaceId: A.workspaceId, youtubeChannelId: "UCb", title: "Canal B", connectedBy: A.userId, channelId: ch2 }).returning())[0]!.id);
    await asSystem(h.db, (tx) => tx.insert(ytaVideos).values({ workspaceId: A.workspaceId, connectionId: conn, youtubeVideoId: "vidAgendado1", title: "Dica", privacyStatus: "private", publishAt: new Date(Date.now() + 2 * 86_400_000) }));
    let v = await ws.agenda.verifyPublication(A, i2.id);
    expect(v.publishState).toBe("scheduled");
    const cal = await ws.agenda.calendar(A, { from: today, to: addDays(today, 10) });
    expect(cal.find((x) => x.kind === "publication")?.title).toBe("Short: Dica de 30s");
    expect(cal.find((x) => x.kind === "editorial")?.title).toBe("Vídeo planejado: Como montar reserva");
    // Depois de publicado (público, data passada) → publicado.
    await asSystem(h.db, (tx) => tx.update(ytaVideos).set({ privacyStatus: "public", publishAt: null, publishedAt: new Date(Date.now() - 3_600_000) }).where(eq(ytaVideos.youtubeVideoId, "vidAgendado1")));
    v = await ws.agenda.verifyPublication(A, i2.id);
    expect(v.publishState).toBe("published");
    const nf = await ws.agenda.updateEditorial(A, i1.id, { youtubeVideoId: "naoexiste1" });
    expect(nf.publishState).toBe("unverifiable");
    // Tarefa ligada ao conteúdo.
    const t = await ws.tasks.create(A, { title: "Thumbnail do vídeo", kind: "thumbnail", contentId: i1.id, channelId: ch1 });
    expect(t.content?.title).toBe("Como montar reserva");
    expect((await ws.agenda.getEditorial(A, i1.id)).tasks).toEqual({ total: 1, done: 0 });
    const ov = await ws.hub.dashboard(A);
    expect(ov.production.count).toBe(1);
    const s = await ws.hub.search(A, "reserva");
    expect(s.contents.map((c) => c.id)).toEqual([i1.id]);
  });

  it("agentes: progresso sem invenção, Sigma distribui (só agentes disponíveis), SpySEO executa de verdade", async () => {
    const A = await makeActor("ag");
    const ai = new FakeProvider({ inputTokens: 500, outputTokens: 200 })
      .on("workspace.distribute", (r) => {
        const ids = [...JSON.stringify(r.messages).matchAll(/id=([0-9a-f-]{36})/g)].map((m) => m[1]!);
        return { assignments: [{ taskId: ids[0]!, agentSlug: "script-agent", reason: "Roteiro" }, { taskId: ids[1]!, agentSlug: "agente-inventado", reason: "?" }], notes: "Contrate um SEO Agent." };
      })
      .on("agents.task.script-agent", () => ({ summary: "Roteiro pronto", deliverable: "Texto do roteiro", needsApproval: false, notes: "" }));
    const { ws, market } = setup(ai);
    await market.hire(A, "script-agent");
    const t1 = await ws.tasks.create(A, { title: "Roteiro sobre juros", kind: "script" });
    const t2 = await ws.tasks.create(A, { title: "Otimizar título", kind: "seo" });
    expect((await ws.hub.assignable(A)).map((a) => a.slug)).toEqual(["script-agent"]); // SpySEO sem executor
    const prop = await ws.hub.proposeDistribution(A, {});
    expect(prop.proposals.find((p) => p.taskId === t1.id)).toMatchObject({ agentSlug: "script-agent" });
    expect(prop.proposals.find((p) => p.taskId === t2.id)).toMatchObject({ agentSlug: null });
    const ap = await ws.hub.applyDistribution(A, { assignments: [{ taskId: t1.id, agentSlug: "script-agent" }], delegate: true });
    expect(ap).toEqual({ applied: 1, errors: [] });
    const d = await ws.tasks.get(A, t1.id);
    expect(d.agent?.slug).toBe("script-agent");
    expect(d.progress).toBeNull();
    expect(d.execution).toMatchObject({ executor: "agent", progress: null });
    expect(d.history.some((h) => h.kind === "delegated")).toBe(true);
    // SpySEO como executor (relatório real injetado pelo app).
    let calls = 0;
    ws.setSpyExecutor({ available: async () => true, run: async (_a, t) => { calls++; if (t.title.includes("falha")) throw new Error("Cota esgotada"); return { reportId: "r1", title: "Relatório estratégico — Canal X", summary: "Concorrentes publicam mais Shorts." }; } });
    const s = await ws.tasks.create(A, { title: "Analisar concorrentes", kind: "competitors", agentSlug: "spyseo" });
    await ws.tasks.delegate(A, s.id);
    await ws.tasks.idle();
    const sd = await ws.tasks.get(A, s.id);
    expect(sd.execution).toMatchObject({ executor: "spyseo", status: "done", summary: "Concorrentes publicam mais Shorts.", progress: null, href: "/spyseo?relatorio=r1" });
    expect(sd.statusInfo.category).toBe("review");
    const f = await ws.tasks.create(A, { title: "Concorrentes (falha)", agentSlug: "spyseo" });
    await ws.tasks.delegate(A, f.id);
    await ws.tasks.idle();
    expect((await ws.tasks.get(A, f.id)).execution).toMatchObject({ status: "failed", error: "Cota esgotada" });
    expect(calls).toBe(2);
    const notes = await ws.notifications.list(A);
    expect(notes.some((n) => n.kind === "agent_task_failed")).toBe(true);
    const dash = await ws.hub.dashboard(A);
    expect(dash.agentActivity.some((x) => x.agent === "SpySEO")).toBe(true);
    expect(dash.counts.pending + dash.counts.inProgress + dash.counts.done).toBeGreaterThanOrEqual(4);
  });
});
void T;

describe("Notificações — preferências e categorias (Bloco 31)", () => {
  it("categorias silenciadas não geram aviso; aprovações e segurança sempre chegam; filtro por categoria", async () => {
    const A = await makeActor("prefs");
    const B = await addMember(A, "silenciado");
    const { ws } = setup();
    // B silencia tarefas, arquivos e aprovações (aprovações não podem ser silenciadas).
    await withUser(h.db, B.userId, (tx) => tx.insert(userPreferences).values({ userId: B.userId, workspaceId: A.workspaceId, data: { notifications: { muted: ["tasks", "files", "approvals"] } } }));
    await ws.tasks.create(A, { title: "Editar vídeo de abertura", assigneeId: B.userId });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: B.userId, kind: "file_failed", title: "Falha ao processar a.pdf", href: "/arquivos" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: B.userId, kind: "automation", title: "Aprovação pedida", href: "/automacao" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: B.userId, kind: "system", title: "Novo acesso à conta", href: "/conta" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: B.userId, kind: "integration_disconnected", title: "YouTube Analytics desconectado", href: "/metricas" });
    const kinds = (await ws.notifications.list(B)).map((n) => n.kind).sort();
    expect(kinds).toEqual(["automation", "integration_disconnected", "system"]);
    // A não silenciou nada: recebe o aviso de arquivo normalmente.
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: A.userId, kind: "file_failed", title: "Falha ao processar b.pdf", href: "/arquivos" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: A.userId, kind: "agent_task_awaiting_approval", title: "Agente aguarda aprovação" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: A.userId, kind: "agent_task_done", title: "Agente concluiu" });
    await ws.notifications.push({ workspaceId: A.workspaceId, userId: A.userId, kind: "spy_report", title: "Relatório" });
    expect((await ws.notifications.list(A, { category: "files" })).map((n) => n.kind)).toEqual(["file_failed"]);
    expect((await ws.notifications.list(A, { category: "approvals" })).map((n) => n.kind)).toEqual(["agent_task_awaiting_approval"]);
    expect((await ws.notifications.list(A, { category: "agents" })).map((n) => n.kind)).toEqual(["agent_task_done"]);
    expect((await ws.notifications.list(A, { category: "reports" })).map((n) => n.kind)).toEqual(["spy_report"]);
    // Isolamento: B não vê as notificações de A, nem pela categoria.
    expect(await ws.notifications.list(B, { category: "files" })).toHaveLength(0);
  });
});
