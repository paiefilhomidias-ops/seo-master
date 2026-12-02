import { randomUUID } from "node:crypto";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { AgentCoreService } from "@seo-master/agent-core";
import { CreditService } from "@seo-master/billing";
import { asSystem, createDb, projectFiles, projects, spyChannels, spyJobs, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { MarketplaceService } from "@seo-master/module-agents";
import { eq } from "drizzle-orm";
import { FakeYouTube, SpyService, YouTubePublicClient, channelMetrics, formatOf, isoDuration, parseChannelRef, sampleChannels, titleSimilarity, titleStats, type Actor } from "../src";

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
const insight = (text: string) => ({ text, basedOn: "títulos coletados" });
function setup(opts: { apiKey?: string; dailyUnits?: number } = {}) {
  const yt = new FakeYouTube(sampleChannels());
  const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 300 })
    .on("spyseo.titles", () => ({
      interpretation: { structures: [insight("Número + benefício")], recurringThemes: [], keywordUse: [], clarity: "Claros", curiosity: "Perguntas", valuePropositions: [], communicationPatterns: [], popularTraits: [insight("Listas numeradas")] },
      recommendations: {
        opportunities: ["Explorar orçamento familiar"],
        originalTitles: [
          { title: "Orçamento familiar em uma tarde", rationale: "lacuna" },
          { title: "7 hábitos financeiros que mudaram minha vida", rationale: "cópia" },
          { title: "Um título enorme que passa de setenta caracteres e por isso deve ser descartado já", rationale: "longo" },
        ],
      },
    }))
    .on("spyseo.thumbnails", () => ({ interpretation: { composition: "Rosto à esquerda", colors: "Amarelo", typography: "Grossa", contrast: "Alto", elements: "Setas", informationDensity: "Baixa", visualIdentity: "Consistente", recurringPatterns: [], perChannel: [] }, recommendations: { originalIdeas: [{ idea: "Gráfico simples", how: "fundo escuro" }], avoid: [] } }));
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const stored = new Map<string, Buffer>();
  const sigmaCalls: { text: string; fileId: string }[] = [];
  const kbCalls: { libraryId: string; title: string; text: string }[] = [];
  const svc = new SpyService({
    db: h.db, core, youtube: new YouTubePublicClient({ apiKey: "apiKey" in opts ? opts.apiKey : "k", fetch: yt.fetch }), imageFetch: yt.imageFetch, dailyUnits: opts.dailyUnits,
    storage: { put: async (k, d) => void stored.set(k, d) }, log: { error: () => {} },
    integrations: { toKnowledge: async (_a, libraryId, title, text) => void kbCalls.push({ libraryId, title, text }), askSigma: async (_a, text, fileId) => (sigmaCalls.push({ text, fileId }), { id: "proj" }) },
  });
  return { svc, yt, ai, stored, sigmaCalls, kbCalls };
}
const add = (svc: SpyService, a: Actor, ref: string, role: "competitor" | "protagonist" = "competitor") => svc.add(a, { ref, role, niche: "Finanças", category: "Finanças", tags: [], monitor: "weekly", channelId: null, projectId: null });

describe("SpySEO — análise local", () => {
  it("interpreta referências, durações, formatos e semelhança de títulos", () => {
    expect(parseChannelRef("https://www.youtube.com/@financasclaras/videos")).toEqual({ handle: "@financasclaras" });
    expect(parseChannelRef("UC" + "a".repeat(22))).toEqual({ id: "UC" + "a".repeat(22) });
    expect(parseChannelRef("financasclaras")).toEqual({ handle: "@financasclaras" });
    expect(parseChannelRef("isso não é canal")).toBeNull();
    expect(isoDuration("PT1H2M3S")).toBe(3723);
    expect(formatOf(50, "none")).toBe("curto");
    expect(formatOf(900, null)).toBe("médio");
    expect(formatOf(null, "live")).toBe("ao vivo");
    expect(titleSimilarity("7 hábitos financeiros que mudaram minha vida", "Hábitos financeiros que mudaram a minha vida")).toBeGreaterThanOrEqual(0.6);
    expect(titleSimilarity("Orçamento familiar em uma tarde", "Como montar sua reserva de emergência")).toBeLessThan(0.2);
  });
  it("métricas só com dados públicos: inscritos ocultos ficam nulos, sem estimativas", () => {
    const now = Date.now();
    const vids = sampleChannels(now)[1]!.videos.map((v) => ({ youtubeVideoId: v.id, title: v.title, tags: [], publishedAt: v.publishedAt, durationSec: isoDuration(v.duration), liveBroadcast: "none", views: v.views, likes: null, comments: null, thumbnailUrl: null }));
    const m = channelMetrics(vids, { takenAt: new Date(), subscribers: null, views: 3_000_000, videoCount: 4 }, now);
    expect(m.subscribers).toBeNull();
    expect(m.formats).toEqual({ médio: 2, longo: 1, curto: 1 });
    expect(Object.keys(m)).not.toEqual(expect.arrayContaining(["ctr", "retention", "revenue", "impressions"]));
    const t = titleStats(vids, now);
    expect(t.withNumbers).toBe(25);
    expect(t.questions).toBe(25);
  });
});

describe("SpySEO — serviço", () => {
  it("sem chave da API: recusa com mensagem honesta e não gasta cota", async () => {
    const A = await makeActor("sem");
    const { svc } = setup({ apiKey: undefined });
    await expect(add(svc, A, "@financasclaras")).rejects.toMatchObject({ code: "unavailable", message: expect.stringContaining("YOUTUBE_API_KEY") });
    expect((await svc.quota(A)).configured).toBe(false);
  });

  it("cadastra, coleta, monitora, detecta vídeos novos e mudanças, isola workspaces e respeita a cota", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    const { svc, yt } = setup();
    const c = await add(svc, A, "https://www.youtube.com/@financasclaras");
    expect(c).toMatchObject({ title: "Finanças Claras", role: "competitor", syncing: true });
    await expect(add(svc, A, "@financasclaras")).rejects.toMatchObject({ code: "conflict" });
    await expect(add(svc, A, "@naoexiste")).rejects.toMatchObject({ code: "not_found" });
    await svc.idle();
    let g = await svc.get(A, c.id);
    expect(g.lastSyncedAt).not.toBeNull();
    expect(g.metrics).toMatchObject({ subscribers: 120_000, collectedVideos: 8, videoCount: 8 });
    expect(g.nextSyncAt).not.toBeNull();
    await expect(svc.get(B, c.id)).rejects.toMatchObject({ code: "not_found" });
    const vids = await svc.videos(A, c.id, "perDay");
    expect(vids[0]!.title).toContain("5 erros");
    expect(vids.every((v) => !v.isNew)).toBe(true); // primeira coleta não marca "novo"
    const q1 = (await svc.quota(A)).used;
    expect(q1).toBe(1 + 1 + 1 + 1 + 1); // cadastro + consulta do @ inexistente + coleta (channels, playlistItems, videos); duplicado não consulta a API

    // Novo vídeo e mudança de inscritos → eventos na próxima coleta (agendada pelo monitoramento).
    const ch = yt.channels[0]!;
    ch.videos.push({ id: "vidAnovo00001", title: "Quanto guardar por mês?", publishedAt: new Date().toISOString(), duration: "PT10M", views: 500 });
    ch.subscribers = 121_500;
    await asSystem(h.db, (tx) => tx.update(spyChannels).set({ nextSyncAt: new Date(Date.now() - 1000) }).where(eq(spyChannels.id, c.id)));
    expect(await svc.tick()).toBe(1);
    await svc.idle();
    const ev = await svc.events(A, c.id);
    expect(ev.map((e) => e.kind)).toEqual(expect.arrayContaining(["new_videos", "stats_changed", "added"]));
    expect(ev.find((e) => e.kind === "new_videos")!.detail).toContain("Quanto guardar por mês?");
    expect((await svc.videos(A, c.id)).find((v) => v.title === "Quanto guardar por mês?")!.isNew).toBe(true);
    expect((await svc.snapshots(A, c.id)).map((s) => s.subscribers)).toEqual([120_000, 120_000, 121_500]);
    const digest = (await svc.reports(A, { kind: "digest" }))[0]!;
    expect(digest.title).toContain("resumo semanal");
    expect(digest.data.interpretation).toBeNull(); // resumo só com dados coletados
    const hist = await svc.videoHistory(A, vids[0]!.id);
    expect(hist).toHaveLength(2);
    const per = await svc.periods(A, c.id, 7);
    expect(per.growth.subscribers).toBeNull(); // não há coleta de 7 dias atrás: nada é estimado
    expect(per.note).toContain("Ainda não há coleta anterior");
    expect(await svc.tick()).toBe(0); // nada vencido

    // Cota: limite diário pequeno impede novas consultas, sem chamar a API.
    const small = setup({ dailyUnits: 3 });
    const C = await makeActor("c");
    await expect(small.svc.suggest(C, { niche: "finanças", subniche: "", audience: "", topics: "", formats: "" })).rejects.toMatchObject({ code: "quota_exceeded" });
    expect(small.yt.calls).toHaveLength(0);
    // Cota esgotada na API do Google: falha registrada, sem dados inventados.
    yt.quotaExceeded = true;
    await svc.sync(A, c.id);
    await svc.idle();
    g = await svc.get(A, c.id);
    expect(g.lastError).toContain("Cota diária");
    const [job] = await withUser(h.db, A.userId, (tx) => tx.select().from(spyJobs).where(eq(spyJobs.spyChannelId, c.id)).orderBy(spyJobs.createdAt));
    expect(job).toBeDefined();
    yt.quotaExceeded = false;
  });

  it("sugere concorrentes pela busca oficial (100 unidades), sem repetir os já cadastrados", async () => {
    const A = await makeActor("s");
    const { svc } = setup();
    await add(svc, A, "@financasclaras");
    await svc.idle();
    const s = await svc.suggest(A, { niche: "finanças", subniche: "", audience: "jovens", topics: "investimentos", formats: "" });
    expect(s.units).toBe(101);
    expect(s.channels.map((c) => c.title)).toEqual(expect.arrayContaining(["Investe Bem"]));
    expect(s.channels.map((c) => c.title)).not.toContain("Finanças Claras");
    expect(s.channels.find((c) => c.title === "Investe Bem")!.subscribers).toBeNull(); // oculto
  });

  it("métricas privadas só do próprio canal; comparação e relatórios separam dados, interpretação e recomendações", async () => {
    const A = await makeActor("r");
    const { svc, ai, stored, sigmaCalls, kbCalls } = setup();
    const me = await add(svc, A, "@meucanal", "protagonist");
    const comp = await add(svc, A, "@financasclaras");
    await svc.idle();
    await expect(svc.addOwnerMetrics(A, comp.id, { period: "Últimos 28 dias", ctrPct: 5, avgViewDurationSec: null, avgViewPct: null, impressions: null, notes: "" })).rejects.toMatchObject({ code: "validation_error" });
    await svc.addOwnerMetrics(A, me.id, { period: "Últimos 28 dias", ctrPct: 4.2, avgViewDurationSec: 310, avgViewPct: 38, impressions: 90_000, notes: "" });

    const cmp = await svc.compare(A, [comp.id, me.id]);
    expect(cmp.channels[0]).toMatchObject({ title: "Meu Canal de Finanças", role: "protagonist", ownerMetrics: { ctrPct: 4.2 } });
    expect(cmp.channels[1]!.ownerMetrics).toBeNull();

    const r = await svc.createReport(A, { kind: "titles", channelIds: [me.id, comp.id], instructions: "Foque em iniciantes", projectId: null });
    expect(r.data.collected).toMatchObject({ channels: expect.any(Array) });
    expect((r.data.interpretation as { structures: unknown[] }).structures).toHaveLength(1);
    const titles = (r.data.recommendations as { originalTitles: { title: string }[] }).originalTitles.map((t) => t.title);
    expect(titles).toEqual(["Orçamento familiar em uma tarde"]);
    expect(r.data.discarded).toHaveLength(2);
    expect(r.data.limitations.join(" ")).toContain("informadas pelo próprio usuário");
    const call = ai.calls.find((c) => c.purpose === "spyseo.titles")!;
    expect(JSON.stringify(call.messages)).toContain("<dados_coletados>");
    expect(call.system).toContain("CTR, retenção, impressões e receita de outros canais são desconhecidos");

    const th = await svc.createReport(A, { kind: "thumbnails", channelIds: [comp.id], instructions: "", projectId: null });
    expect((th.data.collected as { thumbnails: string[] }).thumbnails.length).toBeGreaterThan(0);
    const thCall = ai.calls.find((c) => c.purpose === "spyseo.thumbnails")!;
    expect(JSON.stringify(thCall.messages)).toContain('"type":"image"');

    const cr = await svc.createReport(A, { kind: "comparison", channelIds: [me.id, comp.id], instructions: "", projectId: null });
    expect(cr.data.interpretation).toBeNull(); // comparação: sem IA, sem custo
    await expect(svc.createReport(A, { kind: "comparison", channelIds: [randomUUID()], instructions: "", projectId: null })).rejects.toMatchObject({ code: "not_found" });

    // Exportação e integrações reais
    const md = await svc.reportMarkdown(A, r.id);
    expect(md.body).toContain("## Dados coletados");
    expect(md.body).toContain("## Interpretação da IA");
    expect(md.body).toContain("## Recomendações estratégicas");
    const [proj] = await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Canal", createdBy: A.userId }).returning());
    const { fileId } = await svc.reportToProject(A, r.id, proj!.id);
    expect(stored.size).toBe(1);
    expect((await withUser(h.db, A.userId, (tx) => tx.select().from(projectFiles).where(eq(projectFiles.fileId, fileId)))).length).toBe(1);
    expect((await svc.report(A, r.id)).project?.name).toBe("Canal");
    await svc.reportToKnowledge(A, r.id, randomUUID());
    expect(kbCalls[0]!.text).toContain("Dados coletados");
    await svc.askSigma(A, { channelIds: [me.id, comp.id], request: "Quais oportunidades de vídeo temos?" });
    expect(sigmaCalls[0]!.text).toContain("Quais oportunidades");
    expect(stored.size).toBe(2);

    // Top vídeos de todos os tempos: 101 unidades
    const before = (await svc.quota(A)).used;
    await svc.fetchTopVideos(A, comp.id);
    expect((await svc.quota(A)).used - before).toBe(101);
  });

  it("importa métricas do próprio canal do YouTube Analytics, com fonte, só para o protagonista", async () => {
    const A = await makeActor("imp");
    const base = setup();
    let allowed = false;
    const svc = new SpyService({
      ...(base.svc as unknown as { d: ConstructorParameters<typeof SpyService>[0] }).d,
      integrations: { ownerMetricsFromAnalytics: async (_a, yt) => { if (!allowed) throw Object.assign(new Error("O compartilhamento com o SpySEO está desligado"), { code: "forbidden" }); return yt === "UC" + "c".repeat(22) ? { period: "2026-11-01 a 2026-11-28 (YouTube Analytics)", ctrPct: 4.1, avgViewDurationSec: 250, avgViewPct: 41.5, impressions: 80_000 } : null; } },
    });
    const me = await add(svc, A, "@meucanal", "protagonist");
    const comp = await add(svc, A, "@financasclaras");
    await svc.idle();
    await expect(svc.importOwnerMetrics(A, comp.id)).rejects.toMatchObject({ code: "validation_error" });
    await expect(svc.importOwnerMetrics(A, me.id)).rejects.toMatchObject({ code: "validation_error", message: expect.stringContaining("desligado") });
    allowed = true;
    const r = await svc.importOwnerMetrics(A, me.id);
    expect(r.ownerMetrics.at(-1)).toMatchObject({ source: "youtube_analytics", ctrPct: 4.1, impressions: 80_000 });
    const rep = await svc.createReport(A, { kind: "comparison", channelIds: [me.id, comp.id], instructions: "", projectId: null });
    expect(rep.data.limitations.join(" ")).toContain("importadas do YouTube Analytics");
  });
});
