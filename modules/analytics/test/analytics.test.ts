import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { FakeProvider, ProviderHealth } from "@seo-master/ai";
import { AgentCoreService, analyticsContextFor } from "@seo-master/agent-core";
import { CreditService } from "@seo-master/billing";
import { YT_SCOPES } from "@seo-master/contracts";
import { asSystem, channels, createDb, projects, users, withUser, workspaceMembers, workspaces, ytaConnections, ytaEvents, type DbHandle } from "@seo-master/db";
import { MarketplaceService } from "@seo-master/module-agents";
import {
  AnalyticsQueries, AnalyticsReports, AnalyticsService, FakeGoogle, TokenCipher, normalizeCtr, pkce, reachTotals, resolvePeriod, sampleAnalyticsChannels, subscriberCurve, subscriberMilestones, type Actor,
} from "../src";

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
const KEY = Buffer.alloc(32, 7).toString("base64");
const REDIRECT = "http://localhost:3100/api/analytics/oauth/callback";
function setup(opts: { configured?: boolean } = {}) {
  const g = new FakeGoogle(sampleAnalyticsChannels());
  const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 300 }).on("analytics.report", () => ({
    summary: "[teste] O canal cresceu em visualizações.",
    bestContent: [{ text: "Vídeo X liderou", kind: "fato", evidence: ["F1", "F999"] }],
    underperformers: [{ text: "Sem base", kind: "fato", evidence: [] }],
    formats: [], evolution: [], attention: [],
    opportunities: [{ hypothesis: "Testar Shorts derivados", howToInvestigate: "Comparar 4 semanas", evidence: ["F2"] }],
  }));
  const credits = new CreditService(h.db);
  const market = new MarketplaceService({ db: h.db, ai, credits });
  const core = new AgentCoreService({ db: h.db, ai, credits, resolver: market.directory, configured: { anthropic: true }, retry: { attempts: 1, baseDelayMs: 0 }, health: new ProviderHealth({ threshold: 1000 }), log: { error: () => {} } });
  const svc = new AnalyticsService({
    db: h.db, core, storage: { put: async () => {} }, log: { error: () => {} }, workDir: mkdtempSync(join(tmpdir(), "yta-t-")),
    encryptionKey: opts.configured === false ? undefined : KEY,
    google: opts.configured === false ? { fetch: g.fetch } : { clientId: "cid", clientSecret: "secret", redirectUri: REDIRECT, fetch: g.fetch },
  });
  const queries = new AnalyticsQueries(svc);
  return { svc, g, ai, queries, reports: new AnalyticsReports(svc, queries) };
}
/** Fluxo OAuth completo com a tela de consentimento simulada. */
async function connect(s: ReturnType<typeof setup>, a: Actor, o: { revenue?: boolean; channel?: number } = {}) {
  const url = new URL(await s.svc.startAuthorization(a, { includeRevenue: Boolean(o.revenue) }));
  const back = new URL(s.g.approve(url.searchParams, s.g.channels[o.channel ?? 0]!.id));
  const res = await s.svc.completeAuthorization(a, { code: back.searchParams.get("code")!, state: back.searchParams.get("state")! });
  await s.svc.idle();
  return res.id;
}

describe("YouTube Analytics — cálculos e segurança", () => {
  it("criptografa tokens, gera PKCE e calcula períodos, CTR e marcos sem estimar", () => {
    const c = new TokenCipher(KEY);
    const enc = c.encrypt("rt_segredo");
    expect(enc).not.toContain("segredo");
    expect(c.decrypt(enc)).toBe("rt_segredo");
    expect(() => c.decrypt(enc.slice(0, -2) + "xx")).toThrow();
    expect(TokenCipher.valid("curta")).toBe(false);
    const p = pkce();
    expect(p.challenge).not.toBe(p.verifier);
    const r = resolvePeriod({ preset: "28" }, "2026-11-28");
    expect(r.current).toEqual({ from: "2026-11-01", to: "2026-11-28" });
    expect(r.previous).toEqual({ from: "2026-10-04", to: "2026-10-31" });
    expect(reachTotals([{ impressions: 1000, ctr: 0.05 }, { impressions: 3000, ctr: 0.01 }]).ctr).toBeCloseTo(0.02);
    expect(normalizeCtr([4.5, 0.2])(4.5)).toBeCloseTo(0.045);
    expect(normalizeCtr([0.045])(0.045)).toBeCloseTo(0.045);
    const curve = subscriberCurve(1_050, [{ day: "2026-01-01", net: 30 }, { day: "2026-01-02", net: 40 }], "2026-01-02");
    expect(curve).toEqual([{ day: "2026-01-01", value: 1_010 }, { day: "2026-01-02", value: 1_050 }]);
    expect(subscriberMilestones([{ day: "a", value: 990 }, { day: "b", value: 1_010 }])).toEqual([{ day: "b", value: 1_000 }]);
  });

  it("sem credenciais: estado de integração pendente com o que falta, e nenhuma conexão simulada", async () => {
    const A = await makeActor("nc");
    const s = setup({ configured: false });
    const st = s.svc.status();
    expect(st.configured).toBe(false);
    expect(st.missing.map((m) => m.key)).toEqual(["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY"]);
    await expect(s.svc.startAuthorization(A, { includeRevenue: false })).rejects.toMatchObject({ code: "not_configured" });
    expect(await s.svc.list(A)).toEqual([]);
  });
});

describe("YouTube Analytics — OAuth, sincronização e dados", () => {
  it("OAuth: escopos mínimos, PKCE, estado por usuário, consentimento granular e cancelamento", async () => {
    const A = await makeActor("oa");
    const B = await makeActor("ob");
    const s = setup();
    const url = new URL(await s.svc.startAuthorization(A, { includeRevenue: false }));
    expect(url.searchParams.get("scope")!.split(" ").sort()).toEqual([YT_SCOPES.analytics, YT_SCOPES.youtube].sort());
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const back = new URL(s.g.approve(url.searchParams));
    // Outro usuário não pode usar o estado de A.
    await expect(s.svc.completeAuthorization(B, { code: back.searchParams.get("code")!, state: back.searchParams.get("state")! })).rejects.toMatchObject({ code: "validation_error" });
    // Usuário cancelou no Google.
    const u2 = new URL(await s.svc.startAuthorization(A, { includeRevenue: false }));
    await expect(s.svc.completeAuthorization(A, { error: "access_denied", state: u2.searchParams.get("state")! })).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("cancelou") });
    // Desmarcou a permissão do Analytics na tela de consentimento.
    s.g.denyScopes = [YT_SCOPES.analytics];
    const u3 = new URL(await s.svc.startAuthorization(A, { includeRevenue: false }));
    const b3 = new URL(s.g.approve(u3.searchParams));
    await expect(s.svc.completeAuthorization(A, { code: b3.searchParams.get("code")!, state: b3.searchParams.get("state")! })).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("Permissões necessárias") });
    expect(await s.svc.list(A)).toEqual([]);
    // Estado reutilizado não vale.
    s.g.denyScopes = [];
    await expect(s.svc.completeAuthorization(A, { code: "x", state: u3.searchParams.get("state")! })).rejects.toMatchObject({ code: "validation_error" });
  });

  it("conecta, sincroniza e mostra métricas por fonte e disponibilidade; tokens nunca em texto puro", async () => {
    const A = await makeActor("dash");
    const B = await makeActor("other");
    const s = setup();
    const id = await connect(s, A);
    const c = await s.svc.get(A, id);
    expect(c).toMatchObject({ title: "Finanças Simples", status: "active", syncing: false, lastError: null, subscribers: 48_200 });
    expect(c.capabilities.revenue.status).toBe("no_permission");
    expect(c.capabilities.reach.status).toBe("available");
    expect(c.dataThrough).toBe(new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10));
    await expect(s.svc.get(B, id)).rejects.toMatchObject({ code: "not_found" });
    const [row] = await asSystem(h.db, (tx) => tx.select().from(ytaConnections).where(eq(ytaConnections.id, id)));
    expect(row!.refreshTokenEnc).toMatch(/^v1\./);
    expect(row!.refreshTokenEnc).not.toContain("rt_");

    const d = await s.queries.dashboard(A, id, { period: { preset: "28" }, content: "all" });
    const k = (key: string) => d.kpis.find((x) => x.key === key)!;
    expect(k("views").value).toBeGreaterThan(0);
    expect(k("views").sourceLabel).toBe("YouTube Analytics API");
    expect(k("views").series).toHaveLength(28);
    expect(k("views").deltaPct).not.toBeNull();
    expect(k("subscribers")).toMatchObject({ value: 48_200, source: "data_api" });
    expect(k("estimatedRevenue")).toMatchObject({ value: null, availability: { status: "no_permission" } });
    expect(k("impressions").sourceLabel).toContain("Reporting API");
    expect(k("impressions").value).toBeGreaterThan(0);
    expect(["available", "partial"]).toContain(k("impressionsCtr").availability.status);
    expect(k("impressionsCtr").value).toBeGreaterThan(1); // em %
    expect(d.byType.map((t) => t.type).sort()).toEqual(["SHORTS", "VIDEO_ON_DEMAND"]);
    expect(d.notes.join(" ")).toContain("Shorts contam cada início");
    // Filtros consistentes: Shorts ≤ canal inteiro; sem inscritos totais por tipo.
    const sh = await s.queries.dashboard(A, id, { period: { preset: "28" }, content: "shorts" });
    expect(sh.kpis.find((x) => x.key === "views")!.value!).toBeLessThan(k("views").value!);
    expect(sh.kpis.find((x) => x.key === "subscribers")!.availability.status).toBe("not_applicable");
    const lg = await s.queries.dashboard(A, id, { period: { preset: "28" }, content: "long" });
    expect(lg.kpis.find((x) => x.key === "views")!.value! + sh.kpis.find((x) => x.key === "views")!.value!).toBe(k("views").value);
    // Período de 365 dias e personalizado.
    const y = await s.queries.dashboard(A, id, { period: { preset: "365" }, content: "all" });
    expect(y.kpis.find((x) => x.key === "views")!.series).toHaveLength(365);
    const cu = await s.queries.dashboard(A, id, { period: { preset: "custom", from: d.period.from, to: d.period.to }, content: "all" });
    expect(cu.kpis.find((x) => x.key === "views")!.value).toBe(k("views").value);
    // Impressões fora da cobertura (antes do histórico de 30 dias do relatório de alcance).
    const old = await s.queries.dashboard(A, id, { period: { preset: "custom", from: "2025-01-01", to: "2025-01-31" }, content: "all" });
    expect(old.kpis.find((x) => x.key === "impressions")!.availability.status).toBe("not_covered");
    expect(old.kpis.find((x) => x.key === "impressions")!.value).toBeNull();

    // Vídeos, página do vídeo (retenção) e Shorts.
    const vids = await s.queries.videos(A, id, { period: { preset: "28" }, content: "long" });
    expect(vids.videos.every((v) => v.contentType === "VIDEO_ON_DEMAND")).toBe(true);
    const top = [...vids.videos].sort((x, y2) => y2.period.views - x.period.views)[0]!;
    expect(top.period.ctr).toBeGreaterThan(0);
    const page = await s.queries.video(A, id, top.id, { preset: "28" });
    expect(page.retention).toHaveLength(100);
    expect(page.lifetime!.views).toBeGreaterThan(0);
    expect(page.dashboard.filtered).toBe(true);
    expect(page.dashboard.kpis.find((x) => x.key === "views")!.value).toBe(top.period.views);
    const shorts = await s.queries.shorts(A, id, { preset: "28" });
    expect(shorts.shorts.length).toBeGreaterThan(0);
    expect(shorts.shorts[0]!.engagementPct).not.toBeNull();
    expect(shorts.frequency.reduce((x, w) => x + w.views, 0)).toBe(sh.kpis.find((x) => x.key === "views")!.value);

    // Comparações.
    const longIds = vids.videos.slice(0, 2).map((v) => v.id);
    const cv = await s.queries.compareVideos(A, id, { videoIds: longIds, window: "first7", period: { preset: "28" } });
    expect(cv.videos).toHaveLength(2);
    await expect(s.queries.compareVideos(A, id, { videoIds: [longIds[0]!, shorts.shorts[0]!.id], window: "first7", period: { preset: "28" } })).rejects.toMatchObject({ code: "validation_error" });
    const cp = await s.queries.comparePeriods(A, id, { content: "all", a: d.previousPeriod, b: d.period });
    expect(cp.rows.find((r) => r.label === "Visualizações")).toMatchObject({ a: k("views").previous, b: k("views").value });
    const hist = await s.queries.history(A, id);
    expect(hist.months.length).toBeGreaterThan(1);
    expect(hist.milestones.map((m) => m.text)).toContain("Canal criado");
    expect(hist.oldVsRecent!.recentViews + hist.oldVsRecent!.olderViews).toBeGreaterThan(0);
  });

  it("receita: só com a permissão e quando o YouTube fornece; comparação entre canais conectados", async () => {
    const A = await makeActor("rev");
    const s = setup();
    const id1 = await connect(s, A, { revenue: true });
    const id2 = await connect(s, A, { revenue: true, channel: 1 });
    const d1 = await s.queries.dashboard(A, id1, { period: { preset: "28" }, content: "all" });
    expect(d1.kpis.find((x) => x.key === "estimatedRevenue")).toMatchObject({ availability: { status: "available" } });
    expect(d1.kpis.find((x) => x.key === "estimatedRevenue")!.value).toBeGreaterThan(0);
    const c2 = await s.svc.get(A, id2);
    expect(c2.capabilities.revenue.status).toBe("not_monetized");
    expect((await s.svc.events(A, id2)).map((e) => e.kind)).toContain("revenue_unavailable");
    const cc = await s.queries.compareChannels(A, { connectionIds: [id1, id2], period: { preset: "28" }, content: "shorts" });
    expect(cc.channels).toHaveLength(2);
    expect(cc.channels[1]).toMatchObject({ revenue: null });
  });

  it("renovação do token, revogação no Google (reconectar), desconexão e exclusão", async () => {
    const A = await makeActor("tok");
    const s = setup();
    const id = await connect(s, A);
    await asSystem(h.db, (tx) => tx.update(ytaConnections).set({ accessTokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(ytaConnections.id, id)));
    const before = s.g.calls.filter((x) => x.endsWith("/token")).length;
    await s.svc.sync(A, id);
    await s.svc.idle();
    expect(s.g.calls.filter((x) => x.endsWith("/token")).length).toBe(before + 1);
    expect((await s.svc.get(A, id)).lastError).toBeNull();
    // O dono revogou o acesso na Conta Google.
    s.g.revokeAll(s.g.channels[0]!.id);
    await asSystem(h.db, (tx) => tx.update(ytaConnections).set({ accessTokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(ytaConnections.id, id)));
    await s.svc.sync(A, id);
    await s.svc.idle();
    expect((await s.svc.get(A, id)).status).toBe("reauth_required");
    await expect(s.svc.sync(A, id)).rejects.toMatchObject({ code: "reauth_required" });
    // Reconectar reaproveita a conexão e mantém os dados.
    expect(await connect(s, A)).toBe(id);
    expect((await s.svc.get(A, id)).status).toBe("active");
    // Desconectar: revoga, apaga tokens, mantém dados.
    await s.svc.disconnect(A, id, { deleteData: false });
    const [row] = await asSystem(h.db, (tx) => tx.select().from(ytaConnections).where(eq(ytaConnections.id, id)));
    expect(row).toMatchObject({ status: "disconnected", refreshTokenEnc: null, accessTokenEnc: null });
    expect((await s.queries.dashboard(A, id, { period: { preset: "28" }, content: "all" })).kpis.find((x) => x.key === "views")!.value).toBeGreaterThan(0);
    expect(s.g.calls.some((x) => x.endsWith("/revoke"))).toBe(true);
    await s.svc.disconnect(A, id, { deleteData: true });
    expect(await s.svc.list(A)).toEqual([]);
  });

  it("agentes: só com permissão, no projeto do canal vinculado; receita só se liberada; SpySEO separado", async () => {
    const A = await makeActor("agents");
    const s = setup();
    const id = await connect(s, A, { revenue: true });
    const { chId, projId } = await withUser(h.db, A.userId, async (tx) => {
      const [ch] = await tx.insert(channels).values({ workspaceId: A.workspaceId, name: "Meu canal", createdBy: A.userId }).returning();
      const [p] = await tx.insert(projects).values({ workspaceId: A.workspaceId, name: "Série de vídeos", createdBy: A.userId, channelId: ch!.id }).returning();
      return { chId: ch!.id, projId: p!.id };
    });
    const ctx = (slug: string) => withUser(h.db, A.userId, (tx) => analyticsContextFor(tx, { workspaceId: A.workspaceId, projectId: projId, agentSlug: slug }));
    expect(await ctx("thumbnail-architect")).toBeNull(); // canal não vinculado
    await s.svc.updateSettings(A, id, { channelId: chId });
    expect(await ctx("thumbnail-architect")).toBeNull(); // sem permissão
    await s.svc.updateSettings(A, id, { agentAccess: { thumbnail: true, sigma: true } });
    const t = (await ctx("thumbnail-architect"))!;
    expect(t).toContain("NÃO presuma que a miniatura causou o resultado");
    expect(t).toContain("CTR");
    const sg = (await ctx("sigma"))!;
    expect(sg).not.toContain("receita");
    expect(await ctx("script-agent")).toBeNull();
    await s.svc.updateSettings(A, id, { shareRevenue: true });
    expect(await ctx("sigma")).toContain("receita estimada");
    expect((await s.svc.events(A, id)).some((e) => e.kind === "permissions")).toBe(true);
    // SpySEO: só com a permissão, com período e fonte.
    await expect(s.svc.ownerMetricsFor(A, s.g.channels[0]!.id)).rejects.toMatchObject({ code: "forbidden" });
    await s.svc.updateSettings(A, id, { agentAccess: { spyseo: true } });
    const om = (await s.svc.ownerMetricsFor(A, s.g.channels[0]!.id))!;
    expect(om.period).toContain("YouTube Analytics");
    expect(om.avgViewPct).toBeGreaterThan(0);
    expect(om.ctrPct).toBeGreaterThan(0);
    expect(await s.svc.ownerMetricsFor(A, "UC_desconhecido")).toBeNull();
  });

  it("relatório inteligente: fatos do servidor, evidências verificadas, CSV e PDF", async () => {
    const A = await makeActor("rep");
    const s = setup();
    const id = await connect(s, A);
    const r = await s.reports.create(A, { connectionIds: [id], period: { preset: "28" }, content: "all", focus: "Como foram os Shorts?" });
    expect(r.data.facts.length).toBeGreaterThan(5);
    expect(r.data.facts[0]!.id).toBe("F1");
    expect(r.data.analysis!.bestContent[0]!.evidence).toEqual(["F1"]); // F999 removido
    expect(r.data.analysis!.underperformers[0]!.kind).toBe("hipótese"); // "fato" sem evidência
    expect(r.data.removedEvidence).toBe(1);
    expect(r.data.limitations.join(" ")).toContain("Receita estimada");
    const call = s.ai.calls.find((c) => c.purpose === "analytics.report")!;
    expect(JSON.stringify(call.messages)).toContain("<fatos>");
    expect(call.system).toContain("Não prometa resultados futuros");
    const csv = await s.reports.csv(A, r.id);
    expect(csv.body.startsWith("﻿")).toBe(true);
    expect(csv.body).toContain("F1,");
    const dcsv = await s.reports.dashboardCsv(A, id, { period: { preset: "7" }, content: "shorts" });
    expect(dcsv.body.split("\r\n").filter(Boolean)).toHaveLength(8);
    const pdf = await s.reports.pdf(A, r.id);
    expect(pdf.body.subarray(0, 4).toString()).toBe("%PDF");
    expect((await s.reports.list(A, id)).map((x) => x.id)).toContain(r.id);
    const events = await asSystem(h.db, (tx) => tx.select().from(ytaEvents).where(eq(ytaEvents.connectionId, id)));
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["connected", "reach_job", "synced"]));
  }, 120_000);
});
