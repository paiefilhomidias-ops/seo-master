import { createHash, randomBytes } from "node:crypto";

/**
 * SOMENTE PARA TESTES: simula o OAuth 2.0 do Google e as respostas da YouTube
 * Data API, YouTube Analytics API e YouTube Reporting API (mesmos formatos
 * oficiais), com dados determinísticos. Nunca é usado em produção.
 */
export type FakeVideo = { id: string; title: string; type: "VIDEO_ON_DEMAND" | "SHORTS" | "LIVE_STREAM"; publishedDaysAgo: number; durationSec: number; base: number; avgPct: number };
export type FakeChannel = { id: string; title: string; handle: string; subscribers: number; monetized: boolean; videos: FakeVideo[] };

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export class FakeGoogle {
  readonly calls: string[] = [];
  /** Dias de atraso do processamento (dados até hoje − lag). */
  lag = 3;
  quotaExceeded = false;
  private codes = new Map<string, { channelId: string; scopes: string[]; challenge: string; redirectUri: string }>();
  private tokens = new Map<string, { channelId: string; scopes: string[]; refresh: boolean; expires: number }>();
  private revoked = new Set<string>();
  private jobs = new Map<string, string>(); // channelId -> jobId
  /** Escopos que o "usuário" desmarca na tela de consentimento (teste do consentimento granular). */
  denyScopes: string[] = [];

  constructor(readonly channels: FakeChannel[], private readonly now = Date.now()) {}

  /** Tela de consentimento simulada: devolve o endereço de retorno com o código. */
  approve(params: URLSearchParams, channelId = this.channels[0]!.id) {
    const redirect = new URL(params.get("redirect_uri")!);
    if (params.get("code_challenge_method") !== "S256" || !params.get("code_challenge")) throw new Error("PKCE ausente");
    const code = randomBytes(12).toString("hex");
    const scopes = params.get("scope")!.split(" ").filter((s) => !this.denyScopes.includes(s));
    this.codes.set(code, { channelId, scopes, challenge: params.get("code_challenge")!, redirectUri: redirect.toString() });
    redirect.searchParams.set("code", code);
    redirect.searchParams.set("state", params.get("state")!);
    return redirect.toString();
  }
  /** Página de escolha de conta (E2E). */
  chooserHtml(params: URLSearchParams) {
    const links = this.channels.map((c) => `<li><a href="?${new URLSearchParams({ ...Object.fromEntries(params), __channel: c.id })}">${c.title}</a></li>`).join("");
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Google (teste)</title></head><body><h1>Escolha uma conta (simulação de teste)</h1><ul>${links}</ul><p><a href="${params.get("redirect_uri")}?error=access_denied&state=${params.get("state")}">Cancelar</a></p></body></html>`;
  }
  revokeAll(channelId: string) {
    for (const [t, v] of this.tokens) if (v.channelId === channelId) this.revoked.add(t);
  }
  private issue(channelId: string, scopes: string[]) {
    const access = `at_${randomBytes(8).toString("hex")}`;
    const refresh = `rt_${randomBytes(8).toString("hex")}`;
    this.tokens.set(access, { channelId, scopes, refresh: false, expires: Date.now() + 3600_000 });
    this.tokens.set(refresh, { channelId, scopes, refresh: true, expires: Infinity });
    return { access_token: access, refresh_token: refresh, expires_in: 3599, scope: scopes.join(" "), token_type: "Bearer" };
  }

  private json(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
  private auth(req: RequestInit | undefined) {
    const h = new Headers(req?.headers);
    const t = (h.get("authorization") ?? "").replace(/^Bearer /, "");
    const tok = this.tokens.get(t);
    if (!tok || tok.refresh || this.revoked.has(t) || tok.expires < Date.now()) return null;
    return { ...tok, channel: this.channels.find((c) => c.id === tok.channelId)! };
  }

  readonly fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname;
    this.calls.push(`${init?.method ?? "GET"} ${url.host}${path}`);
    // OAuth
    if (path.endsWith("/token")) {
      const b = new URLSearchParams(String(init?.body ?? ""));
      if (b.get("grant_type") === "authorization_code") {
        const c = this.codes.get(b.get("code") ?? "");
        this.codes.delete(b.get("code") ?? "");
        const verifier = b.get("code_verifier") ?? "";
        if (!c || createHash("sha256").update(verifier).digest("base64url") !== c.challenge || b.get("redirect_uri") !== c.redirectUri.split("?")[0]) return this.json({ error: "invalid_grant", error_description: "Bad code or PKCE" }, 400);
        return this.json(this.issue(c.channelId, c.scopes));
      }
      const r = this.tokens.get(b.get("refresh_token") ?? "");
      if (!r || this.revoked.has(b.get("refresh_token") ?? "")) return this.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
      const access = `at_${randomBytes(8).toString("hex")}`;
      this.tokens.set(access, { channelId: r.channelId, scopes: r.scopes, refresh: false, expires: Date.now() + 3600_000 });
      return this.json({ access_token: access, expires_in: 3599, scope: r.scopes.join(" "), token_type: "Bearer" });
    }
    if (path.endsWith("/revoke")) {
      const t = new URLSearchParams(String(init?.body ?? "")).get("token") ?? "";
      const tok = this.tokens.get(t);
      if (tok) this.revokeAll(tok.channelId);
      return new Response("", { status: tok ? 200 : 400 });
    }
    const who = this.auth(init);
    if (!who) return this.json({ error: { code: 401, message: "Invalid Credentials", errors: [{ reason: "authError" }] } }, 401);
    if (this.quotaExceeded) return this.json({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } }, 403);
    const ch = who.channel;
    // YouTube Data API
    if (path.endsWith("/youtube/v3/channels")) {
      return this.json({ items: [{ id: ch.id, snippet: { title: ch.title, description: `Canal ${ch.title}`, customUrl: ch.handle, country: "BR", publishedAt: "2021-03-01T00:00:00Z", thumbnails: { medium: { url: `https://yt3.ggpht.com/${ch.id}` } } }, statistics: { subscriberCount: String(ch.subscribers), hiddenSubscriberCount: false, viewCount: String(this.lifetimeViews(ch)), videoCount: String(ch.videos.length) }, contentDetails: { relatedPlaylists: { uploads: `UU${ch.id.slice(2)}` } } }] });
    }
    if (path.endsWith("/youtube/v3/playlistItems")) {
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const vs = [...ch.videos].sort((a, b) => a.publishedDaysAgo - b.publishedDaysAgo);
      return this.json({ items: vs.slice(start, start + 50).map((v) => ({ contentDetails: { videoId: v.id } })), ...(start + 50 < vs.length ? { nextPageToken: String(start + 50) } : {}) });
    }
    if (path.endsWith("/youtube/v3/videos")) {
      const ids = (url.searchParams.get("id") ?? "").split(",");
      return this.json({ items: ch.videos.filter((v) => ids.includes(v.id)).map((v) => ({ id: v.id, snippet: { title: v.title, publishedAt: new Date(this.now - v.publishedDaysAgo * DAY).toISOString(), liveBroadcastContent: "none", thumbnails: { medium: { url: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` } } }, contentDetails: { duration: `PT${Math.floor(v.durationSec / 60)}M${v.durationSec % 60}S` }, status: { privacyStatus: "public" }, statistics: { viewCount: String(this.videoTotal(v)), likeCount: String(Math.round(this.videoTotal(v) / 25)), commentCount: String(Math.round(this.videoTotal(v) / 200)) } })) });
    }
    // YouTube Analytics API
    if (path.endsWith("/v2/reports")) return this.analytics(url.searchParams, who.scopes, ch);
    // YouTube Reporting API
    if (path.endsWith("/v1/jobs") && (init?.method ?? "GET") === "POST") {
      const id = `job_${ch.id.slice(-6)}`;
      this.jobs.set(ch.id, id);
      return this.json({ id, reportTypeId: "channel_reach_basic_a1", name: "SEO Master — alcance" });
    }
    if (path.endsWith("/v1/jobs")) return this.json({ jobs: this.jobs.has(ch.id) ? [{ id: this.jobs.get(ch.id), reportTypeId: "channel_reach_basic_a1" }] : [] });
    const rep = path.match(/\/v1\/jobs\/([^/]+)\/reports$/);
    if (rep) {
      const after = url.searchParams.get("createdAfter");
      const reports = [];
      for (let ago = 30; ago >= 2; ago--) {
        const day = isoDay(this.now - ago * DAY);
        const createTime = new Date(this.now - (ago - 2) * DAY).toISOString();
        if (after && createTime <= after) continue;
        reports.push({ id: `rep_${day}`, jobId: rep[1], startTime: `${day}T07:00:00Z`, endTime: `${isoDay(this.now - (ago - 1) * DAY)}T07:00:00Z`, createTime, downloadUrl: `https://youtubereporting.googleapis.com/v1/media/reach/${ch.id}/${day}?alt=media` });
      }
      return this.json({ reports });
    }
    const dl = path.match(/\/v1\/media\/reach\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/);
    if (dl) {
      const day = dl[2]!;
      const t = Date.parse(`${day}T00:00:00Z`);
      const lines = ["date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr"];
      for (const v of ch.videos) {
        const views = this.daily(v, t);
        if (!views) continue;
        const ctr = v.type === "SHORTS" ? 2.1 : 5 + (v.base % 4);
        lines.push(`${day.replace(/-/g, "")},${ch.id},${v.id},${Math.round((views * 100) / ctr)},${ctr}`);
      }
      return new Response(lines.join("\n"), { headers: { "content-type": "text/csv" } });
    }
    return this.json({ error: { code: 404, message: "notFound" } }, 404);
  }) as unknown as typeof fetch;

  /* Dados determinísticos */
  private through() {
    return this.now - this.lag * DAY;
  }
  daily(v: FakeVideo, t: number) {
    const pub = this.now - v.publishedDaysAgo * DAY;
    const day0 = Date.parse(`${isoDay(pub)}T00:00:00Z`);
    if (t < day0 || t > this.through()) return 0;
    const age = Math.floor((t - day0) / DAY);
    return Math.round(v.base * (age < 3 ? 3 - age * 0.6 : 1) * (1 + ((Math.floor(t / DAY) % 7) % 3) * 0.1));
  }
  private videoTotal(v: FakeVideo) {
    let s = 0;
    for (let t = Date.parse(`${isoDay(this.now - v.publishedDaysAgo * DAY)}T00:00:00Z`); t <= this.through(); t += DAY) s += this.daily(v, t);
    return s;
  }
  private lifetimeViews(ch: FakeChannel) {
    return ch.videos.reduce((s, v) => s + this.videoTotal(v), 0);
  }
  private metricsFor(v: FakeVideo, views: number, monetary: boolean) {
    const minutes = (views * v.durationSec * (v.avgPct / 100)) / 60;
    return { views, engagedViews: v.type === "SHORTS" ? Math.round(views * 0.7) : views, estimatedMinutesWatched: Math.round(minutes), averageViewDuration: Math.round(v.durationSec * (v.avgPct / 100)), averageViewPercentage: v.avgPct, subscribersGained: Math.floor(views / 100), subscribersLost: Math.floor(views / 400), likes: Math.round(views / 25), comments: Math.round(views / 200), shares: Math.round(views / 300), ...(monetary ? { estimatedRevenue: Math.round(minutes * 0.02 * 100) / 100 } : {}) } as Record<string, number>;
  }

  private analytics(q: URLSearchParams, scopes: string[], ch: FakeChannel) {
    const metrics = (q.get("metrics") ?? "").split(",");
    const dims = (q.get("dimensions") ?? "").split(",").filter(Boolean);
    const from = Date.parse(`${q.get("startDate")}T00:00:00Z`), to = Math.min(Date.parse(`${q.get("endDate")}T00:00:00Z`), this.through());
    const wantsMoney = metrics.some((m) => /Revenue|cpm|adImpressions/i.test(m));
    if (wantsMoney && (!scopes.includes("https://www.googleapis.com/auth/yt-analytics-monetary.readonly") || !ch.monetized)) return this.json({ error: { code: 403, message: "Forbidden", errors: [{ reason: "forbidden" }] } }, 403);
    if (dims.includes("video") && (!q.get("maxResults") || Number(q.get("maxResults")) > 200 || !q.get("sort"))) return this.json({ error: { code: 400, message: "The query is not supported. Top videos require sort and maxResults<=200." } }, 400);
    const filter = (q.get("filters") ?? "").match(/video==([\w,-]+)/)?.[1]?.split(",");
    const vids = ch.videos.filter((v) => !filter || filter.includes(v.id));
    if (dims[0] === "elapsedVideoTimeRatio") {
      const v = vids[0];
      if (!v || filter?.length !== 1) return this.json({ error: { code: 400, message: "Retention requires a single video filter" } }, 400);
      const rows = Array.from({ length: 100 }, (_, i) => [Math.round((i + 1)) / 100, Math.max(0.05, 1 - (i / 100) * (1 - v.avgPct / 100) * 1.6), Math.max(0, Math.min(1, 0.3 + v.avgPct / 200 - i / 400))]);
      return this.json({ columnHeaders: [{ name: "elapsedVideoTimeRatio", columnType: "DIMENSION", dataType: "FLOAT" }, ...metrics.map((m) => ({ name: m, columnType: "METRIC", dataType: "FLOAT" }))], rows });
    }
    // Agrega por (dimensões); médias ponderadas pelas visualizações.
    const groups = new Map<string, { keys: (string | number)[]; acc: Record<string, number> }>();
    for (let t = from; t <= to; t += DAY) {
      for (const v of vids) {
        const views = this.daily(v, t);
        if (!views) continue;
        const m = this.metricsFor(v, views, wantsMoney);
        const keys = dims.map((d) => (d === "day" ? isoDay(t) : d === "month" ? isoDay(t).slice(0, 7) : d === "creatorContentType" ? v.type : d === "video" ? v.id : ""));
        const k = keys.join("|");
        const g = groups.get(k) ?? { keys, acc: {} };
        for (const name of metrics) {
          const val = m[name] ?? 0;
          g.acc[name] = (g.acc[name] ?? 0) + (name === "averageViewDuration" || name === "averageViewPercentage" ? val * views : val);
        }
        g.acc.__views = (g.acc.__views ?? 0) + views;
        groups.set(k, g);
      }
    }
    let rows = [...groups.values()].map((g) => [...g.keys, ...metrics.map((m) => (m === "averageViewDuration" || m === "averageViewPercentage" ? Math.round(((g.acc[m] ?? 0) / (g.acc.__views || 1)) * 10) / 10 : Math.round((g.acc[m] ?? 0) * 100) / 100))]);
    const sort = q.get("sort");
    if (sort) {
      const desc = sort.startsWith("-");
      const idx = [...dims, ...metrics].indexOf(sort.replace(/^-/, ""));
      rows.sort((a, b) => (a[idx]! < b[idx]! ? -1 : a[idx]! > b[idx]! ? 1 : 0) * (desc ? -1 : 1));
    }
    const start = Number(q.get("startIndex") ?? 1) - 1;
    if (q.get("maxResults")) rows = rows.slice(start, start + Number(q.get("maxResults")));
    return this.json({ kind: "youtubeAnalytics#resultTable", columnHeaders: [...dims.map((d) => ({ name: d, columnType: "DIMENSION", dataType: "STRING" })), ...metrics.map((m) => ({ name: m, columnType: "METRIC", dataType: "INTEGER" }))], rows });
  }
}

/** Dois canais de exemplo (dados determinísticos de teste). */
export function sampleAnalyticsChannels(): FakeChannel[] {
  const longs = (prefix: string, n: number, baseMul: number): FakeVideo[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}L${String(i).padStart(7, "0")}`, title: [`Como organizar finanças em ${i + 2} passos`, `Reserva de emergência: guia ${i + 1}`, `Erros comuns no orçamento #${i + 1}`, `Planilha de gastos parte ${i + 1}`][i % 4]!, type: "VIDEO_ON_DEMAND", publishedDaysAgo: 5 + i * 9, durationSec: 600 + (i % 3) * 180, base: Math.round((40 + ((i * 37) % 120)) * baseMul), avgPct: 35 + ((i * 7) % 20) }));
  const shorts = (prefix: string, n: number): FakeVideo[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}S${String(i).padStart(7, "0")}`, title: [`Dica rápida de economia ${i + 1}`, `Você sabia? Juros #${i + 1}`, `1 minuto sobre investimentos ${i + 1}`][i % 3]!, type: "SHORTS", publishedDaysAgo: 2 + i * 4, durationSec: 30 + (i % 4) * 10, base: 120 + ((i * 53) % 300), avgPct: 70 + ((i * 11) % 30) }));
  return [
    { id: `UC${"m".repeat(22)}`, title: "Finanças Simples", handle: "@financassimples", subscribers: 48_200, monetized: true, videos: [...longs("aaa", 40, 1), ...shorts("aaa", 30)] },
    { id: `UC${"n".repeat(22)}`, title: "Finanças Simples Cortes", handle: "@financascortes", subscribers: 3_100, monetized: false, videos: [...longs("bbb", 6, 0.3), ...shorts("bbb", 12)] },
  ];
}
