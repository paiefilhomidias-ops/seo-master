import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AgentCoreService, channelGuidelinesFor } from "@seo-master/agent-core";
import { FakeProvider, ProviderHealth, type StructuredRequest } from "@seo-master/ai";
import { CreditService } from "@seo-master/billing";
import { MarketplaceService } from "@seo-master/module-agents";
import { asSystem, createDb, projects, users, withUser, workspaceMembers, workspaces, type DbHandle } from "@seo-master/db";
import { eq } from "drizzle-orm";
import { ChannelService, YouTubeDataClient, type Actor, type ChannelStorage } from "../src";

let h: DbHandle;
const root = mkdtempSync(join(tmpdir(), "sm-ch-"));
const storage: ChannelStorage = {
  localPath: (k) => join(root, k),
  read: (k) => readFile(join(root, k)),
  async put(k, d) {
    await mkdir(dirname(join(root, k)), { recursive: true });
    await writeFile(join(root, k), d);
  },
};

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

const NO = { desiredName: null, nameIdeas: [], niche: null, subniche: null, mainTheme: null, audience: null, ageRange: null, audienceInterests: [], goals: null, differentiators: [], competitors: [], personality: null, positioning: null, communicationStyle: null, visualIdentity: null, contentTypes: [], videoFormats: [], frequency: null, growthGoals: null, preferences: [], constraints: [], notes: [], skippedTopics: [] };
const identity = (name: string) => ({ name, alternatives: ["Bolso Claro"], description: "Finanças pessoais sem enrolação para quem está começando.", valueProposition: "Decisões de dinheiro em 60 segundos", positioning: "O amigo que explica finanças sem jargão", audience: { primary: "Jovens adultos", ageRange: "18–28", interests: ["carreira", "investimentos"] }, personality: ["direto", "bem-humorado"], tone: "Leve e confiante", differentiators: ["Exemplos com valores reais do dia a dia"] });
const POS = (name: string, tone = "Leve e confiante") => ({
  identity: { ...identity(name), tone },
  contentPillars: [{ name: "Orçamento", description: "Organizar o mês", examples: ["Regra 50-30-20"] }, { name: "Dívidas", description: "Sair do vermelho", examples: [] }, { name: "Primeiros investimentos", description: "Começar com pouco", examples: [] }],
  narrative: { guidelines: ["Um conceito por vídeo"], titleStyle: { rules: ["Número + benefício"], examples: ["3 erros com o cartão"] }, thumbnailStyle: { rules: ["Rosto + 3 palavras"], composition: "Rosto à esquerda", textUsage: "Máximo 3 palavras" } },
});
const VIS = { palette: [{ name: "Vermelho", hex: "#E11D2A", usage: "Destaques" }, { name: "Grafite", hex: "#111111", usage: "Fundo" }], typography: { headings: "Inter Tight", body: "Inter", notes: "Pesos fortes nos títulos" }, graphicElements: ["Setas"], thumbnailStyle: "Alto contraste", references: ["Editorial minimalista"], logoConcept: "Monograma", bannerConcept: "Nome + promessa" };
const STRAT = { series: [{ name: "60s de Grana", format: "Short", description: "Um conceito por episódio", frequency: "3x/semana" }], categories: ["Orçamento"], formats: [{ name: "Shorts", why: "Descoberta" }], initialIdeas: [1, 2, 3].map((i) => ({ title: `Ideia ${i}`, pillar: "Orçamento", format: "Short", hook: "Você sabia?" })), longForm: ["Guia mensal"], shorts: ["Mitos"], frequency: "3 Shorts e 1 vídeo longo por semana", editorialPlan: [{ period: "Mês 1", focus: "Base", actions: ["Publicar 12 Shorts"] }], evolution: ["Lives mensais"] };
const COMM = { narrationStyle: "Primeira pessoa, conversa", language: "Simples, sem jargão", pacing: "Rápido", structure: ["Gancho", "Conceito", "Exemplo", "CTA"], intros: ["Pergunta direta"], development: "Um exemplo com valores reais", endings: ["Resumo em uma frase"], ctas: ["Siga para o próximo"], doNot: ["Prometer enriquecimento"] };

function setup(ai: FakeProvider, youtube?: YouTubeDataClient) {
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  return { svc: new ChannelService({ db: h.db, core, directory: market.directory, storage, youtube, log: { error: () => {} } }), market };
}
const text = (r: StructuredRequest<unknown>) => JSON.stringify(r.messages);

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
});
afterAll(() => h.close());

describe("Channel Architect", () => {
  it("cria um canal: entrevista adaptativa salva a cada turno, construção por etapas, peças SVG→PNG, aprovação e diretrizes para agentes autorizados", async () => {
    const A = await makeActor("a");
    const B = await makeActor("b");
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 400 })
      .on("channels.interview", () => ({ reply: "Ótimo. Quem você imagina assistindo — iniciantes ou quem já investe?", updates: { ...NO, niche: "Finanças pessoais", mainTheme: "Organização do dinheiro" }, readyToBuild: false }))
      .on("channels.interview", () => ({ reply: "Entendi. E o objetivo principal?", updates: { ...NO, audience: "Jovens adultos iniciantes", ageRange: "18–28", contentTypes: ["Shorts educativos"] }, readyToBuild: false }))
      .on("channels.interview", () => ({ reply: "Perfeito, já dá para construir o posicionamento.", updates: { ...NO, goals: "Educar e monetizar com afiliados", niche: "Finanças pessoais para iniciantes" }, readyToBuild: true }))
      .on("channels.positioning", () => POS("Grana Clara"))
      .on("channels.visual", () => VIS)
      .on("channels.strategy", () => STRAT)
      .on("channels.communication", () => COMM)
      .on("channels.asset.logo", () => ({ svg: '<svg viewBox="0 0 1024 1024"><rect width="1024" height="1024" fill="#111111"/><circle cx="512" cy="512" r="300" fill="#E11D2A" onclick="steal()"/><text x="512" y="540" font-family="Inter, Arial, sans-serif" font-size="120" text-anchor="middle" fill="#fff">GC</text><script>alert(1)</script></svg>', rationale: "Monograma forte" }));
    const { svc, market } = setup(ai);

    let s = await svc.start(A, { mode: "create", channelId: null, name: "", handle: null });
    expect(s.messages[0]!.role).toBe("assistant");
    await expect(svc.setStage(A, s.id, "positioning")).rejects.toMatchObject({ code: "conflict" });
    s = await svc.turn(A, s.id, { text: "Um canal de finanças para quem está começando", attachmentIds: [] });
    expect(s.facts).toMatchObject({ niche: "Finanças pessoais", mainTheme: "Organização do dinheiro" });
    s = await svc.turn(A, s.id, { text: "Jovens de 18 a 28, só Shorts no começo", attachmentIds: [] });
    // A próxima pergunta é adaptativa: o modelo recebe o estado com o que já foi respondido e o que falta.
    expect(text(ai.calls.at(-1)!)).toContain("Organização do dinheiro");
    expect(text(ai.calls.at(-1)!)).toContain("Tópicos ainda em aberto");
    s = await svc.turn(A, s.id, { text: "Quero educar e monetizar com afiliados", attachmentIds: [] });
    expect(s.facts.niche).toBe("Finanças pessoais para iniciantes"); // correção substitui
    expect(s.canBuild).toBe(true);
    s = await svc.updateFacts(A, s.id, { frequency: "3 por semana", skipped: ["visual"] });
    expect(s.facts.frequency).toBe("3 por semana");
    expect(s.openTopics).not.toContain("visual");
    // Retomar: a mesma sessão volta ao iniciar de novo para o canal.
    expect((await svc.start(A, { mode: "create", channelId: s.channelId, name: "", handle: null })).id).toBe(s.id);
    await expect(svc.session(B, s.id)).rejects.toMatchObject({ code: "not_found" });

    await expect(svc.generate(A, s.id, "visual", "")).rejects.toMatchObject({ code: "conflict" });
    let ch = await svc.generate(A, s.id, "positioning", "");
    expect(ch.draft?.manual.identity?.name).toBe("Grana Clara");
    ch = await svc.generate(A, s.id, "visual", "");
    ch = await svc.generate(A, s.id, "strategy", "");
    await expect(svc.approve(A, s.channelId)).rejects.toMatchObject({ code: "conflict" }); // falta comunicação
    ch = await svc.generate(A, s.id, "communication", "");
    expect((await svc.session(A, s.id)).stage).toBe("manual");

    // Peça vetorial: sanitizada (sem script/evento) e convertida em PNG real.
    const logo = await svc.generateAsset(A, s.channelId, { kind: "logo", instructions: "", basedOn: null });
    const svg = (await svc.assetContent(A, s.channelId, logo.fileId)).data.toString("utf8");
    expect(svg).not.toMatch(/script|onclick/);
    expect(svg).toContain(">GC</text>");
    const png = await svc.png(A, s.channelId, logo.id);
    expect(png.data.subarray(1, 4).toString()).toBe("PNG");
    ch = await svc.setAssetStatus(A, s.channelId, logo.id, "approved");
    expect(ch.assets.find((x) => x.id === logo.id)?.status).toBe("approved");

    // Edição manual do rascunho e aprovação.
    const edited = { ...ch.draft!.manual, identity: { ...ch.draft!.manual.identity!, tone: "Leve, confiante e sem jargão" } };
    ch = await svc.editDraft(A, s.channelId, edited);
    ch = await svc.approve(A, s.channelId);
    expect(ch).toMatchObject({ name: "Grana Clara", status: "active", currentVersion: 1, draft: null, niche: "Finanças pessoais para iniciantes" });
    expect(ch.approved?.manual.identity?.tone).toBe("Leve, confiante e sem jargão");
    expect((await svc.session(A, s.id)).status).toBe("completed");
    const md = await svc.markdown(A, s.channelId);
    expect(md.body).toContain("# Manual de Identidade do Canal — Grana Clara");
    expect(md.body).toContain("## 8. Comunicação e roteiro");
    await expect(svc.get(B, s.channelId)).rejects.toMatchObject({ code: "not_found" });

    // Diretrizes para agentes: só com o agente autorizado no canal (Sigma/sistema sempre).
    await market.hire(A, "script-agent");
    const hire = (await market.hires(A)).find((x) => x.agent.slug === "script-agent")!;
    const [p] = await withUser(h.db, A.userId, (tx) => tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Série 1", createdBy: A.userId }).returning());
    await svc.linkProject(A, s.channelId, p!.id, true);
    const g = (slug: string, system = false) => withUser(h.db, A.userId, (tx) => channelGuidelinesFor(tx, { workspaceId: A.workspaceId, projectId: p!.id, agentSlug: slug, system }));
    expect(await g("script-agent")).toBeNull();
    expect(await g("sigma", true)).toContain("Tom: Leve, confiante e sem jargão");
    ch = await svc.authorizeAgent(A, s.channelId, hire.hireId);
    expect(ch.agents.map((x) => x.slug)).toEqual(["script-agent"]);
    expect(await g("script-agent")).toContain("Chamadas para ação:\n- Siga para o próximo");
    expect(ch.linkedProjects.map((x) => x.name)).toEqual(["Série 1"]);
    await svc.setArchived(A, s.channelId, true);
    expect(await g("script-agent")).toBeNull();
  });

  it("reformula um canal: dados informados, análise, decisões, preservação garantida, proposta e aprovação; histórico de versões", async () => {
    const A = await makeActor("r");
    const ai = new FakeProvider({ inputTokens: 500, outputTokens: 200 })
      .on("channels.positioning", () => POS("Grana Clara"))
      .on("channels.visual", () => VIS)
      .on("channels.strategy", () => STRAT)
      .on("channels.communication", () => COMM)
      .on("channels.interview", () => ({ reply: "Entendi.", updates: { ...NO, niche: "Finanças", audience: "Iniciantes", goals: "Crescer", contentTypes: ["Shorts"] }, readyToBuild: true }))
      .on("channels.analysis", () => ({
        summary: "Canal com boa base, mas tom inconsistente.",
        strengths: ["Nome memorável"],
        weaknesses: ["Thumbnails sem padrão"],
        elements: [
          { key: "name", current: "Bolso Cheio", assessment: "Forte", recommendation: "preserve", reason: "Reconhecido" },
          { key: "tone", current: "Formal", assessment: "Distante", recommendation: "update", reason: "Público jovem" },
          { key: "thumbnailStyle", current: "Sem padrão", assessment: "Fraco", recommendation: "replace", reason: "Baixo CTR percebido" },
        ],
      }))
      .on("channels.positioning", () => POS("Nome Inventado", "Formal"));
    const { svc } = setup(ai);
    let s = await svc.start(A, { mode: "reformulate", channelId: null, name: "", handle: "@bolsocheio" });
    await expect(svc.setSnapshot(A, s.id, { handle: "@bolsocheio", fetchPublic: true, title: "", description: "", recentTitles: [], notes: "" })).rejects.toMatchObject({ code: "integration_unavailable" });
    s = await svc.setSnapshot(A, s.id, { handle: "@bolsocheio", fetchPublic: false, title: "Bolso Cheio", description: "Dicas de dinheiro.", recentTitles: ["Como poupar 100 reais"], notes: "Quero manter o nome" });
    expect(s.snapshot).toMatchObject({ source: "user_provided", title: "Bolso Cheio" });
    s = await svc.turn(A, s.id, { text: "Quero mudar o tom e as thumbnails, mas manter o nome", attachmentIds: [] });
    await expect(svc.generate(A, s.id, "positioning", "")).rejects.toMatchObject({ code: "conflict" }); // análise antes
    s = await svc.analyze(A, s.id);
    expect(s.decisions).toMatchObject({ name: "preserve", tone: "update", thumbnailStyle: "replace" });
    s = await svc.setDecisions(A, s.id, { tone: "preserve" });

    // A IA propõe outro nome e tom; o código mantém o que o usuário mandou preservar.
    let ch = await svc.generate(A, s.id, "positioning", "");
    expect(ch.draft?.manual.identity?.name).toBe("Bolso Cheio");
    expect(ch.draft?.preserved.sort()).toEqual(["name", "tone"]);
    // Sem manual anterior, o tom atual identificado na análise é o que se preserva.
    expect(ch.draft?.manual.identity?.tone).toBe("Formal");
    expect(text(ai.calls.at(-1)!)).toContain("PRESERVAR — não altere");
    for (const sec of ["visual", "strategy", "communication"] as const) ch = await svc.generate(A, s.id, sec, "");
    ch = await svc.approve(A, s.channelId);
    expect(ch.approved?.manual.identity?.name).toBe("Bolso Cheio");

    // Segunda reformulação: preservar o tom aprovado na v1 mesmo que a IA proponha outro.
    s = await svc.start(A, { mode: "reformulate", channelId: s.channelId, name: "", handle: null });
    s = await svc.turn(A, s.id, { text: "Agora quero mudar só o posicionamento", attachmentIds: [] });
    s = await svc.analyze(A, s.id);
    s = await svc.setDecisions(A, s.id, { name: "preserve", tone: "preserve", positioning: "replace" });
    ch = await svc.generate(A, s.id, "positioning", "mais ousado");
    expect(ch.draft?.manual.identity?.name).toBe("Bolso Cheio");
    expect(ch.draft?.manual.identity?.tone).toBe("Formal"); // tom aprovado na v1 (preservado do canal original)
    expect(text(ai.calls.at(-1)!)).toContain("Refaça esta etapa aplicando: mais ousado");
    // Nada é aplicado sem aprovação: a versão vigente continua a v1.
    expect(ch.currentVersion).toBe(1);
    ch = await svc.discardDraft(A, s.channelId);
    expect(ch.draft).toBeNull();
    ch = await svc.restoreAsDraft(A, s.channelId, 1);
    expect(ch.draft?.version).toBe(3);
    expect(ch.versions.map((v) => v.status)).toEqual(["draft", "discarded", "approved"]);
    expect((await svc.events(A, s.channelId)).some((e) => e.type === "approved")).toBe(true);
  });

  it("YouTube Data API: endereço/@/ID, dados públicos reais pela API oficial e erros claros", async () => {
    expect(YouTubeDataClient.parseRef("https://www.youtube.com/@canalx")).toEqual({ handle: "@canalx" });
    expect(YouTubeDataClient.parseRef("UCaaaaaaaaaaaaaaaaaaaaaa")).toEqual({ id: "UCaaaaaaaaaaaaaaaaaaaaaa" });
    expect(YouTubeDataClient.parseRef("canalx")).toEqual({ handle: "@canalx" });
    const seen: string[] = [];
    const fetchStub = (async (u: URL) => {
      seen.push(u.pathname.split("/").pop()! + "?" + u.searchParams.toString());
      const p = u.pathname;
      const body = p.endsWith("/channels")
        ? { items: [{ snippet: { title: "Canal X", description: "Sobre", customUrl: "@canalx", publishedAt: "2020-01-01T00:00:00Z" }, statistics: { subscriberCount: "1200", viewCount: "50000", videoCount: "40" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] }
        : p.endsWith("/playlistItems")
          ? { items: [{ contentDetails: { videoId: "v1" } }] }
          : { items: [{ snippet: { title: "Vídeo 1", publishedAt: "2024-01-01T00:00:00Z" }, statistics: { viewCount: "999" } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const yt = new YouTubeDataClient({ apiKey: "k", fetch: fetchStub });
    const snap = await yt.channelSnapshot("@canalx");
    expect(snap).toMatchObject({ source: "youtube_data_api", title: "Canal X", stats: { subscribers: 1200, views: 50000, videos: 40 }, recentVideos: [{ title: "Vídeo 1", views: 999 }] });
    expect(seen[0]).toContain("forHandle=%40canalx");
    expect(seen[0]).toContain("key=k");
    const denied = new YouTubeDataClient({ apiKey: "k", fetch: (async () => new Response(JSON.stringify({ error: { message: "quota" } }), { status: 403 })) as unknown as typeof fetch });
    await expect(denied.channelSnapshot("@xyz")).rejects.toMatchObject({ code: "integration_unavailable" });
    await expect(new YouTubeDataClient().channelSnapshot("@xyz")).rejects.toMatchObject({ code: "integration_unavailable" });
  });
});
