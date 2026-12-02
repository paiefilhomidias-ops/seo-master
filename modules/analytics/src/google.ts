import { YT_SCOPES } from "@seo-master/contracts";

/*
 * Clientes das APIs OFICIAIS do Google usadas pelo módulo:
 * - OAuth 2.0 (accounts.google.com / oauth2.googleapis.com): autorização, troca de código, renovação e revogação.
 * - YouTube Data API v3 (channels/playlistItems/videos com `mine=true`): identidade do canal e contagens atuais.
 * - YouTube Analytics API v2 (reports.query, ids=channel==MINE): métricas processadas.
 * - YouTube Reporting API v1 (jobs/reports): relatório de alcance channel_reach_basic_a1 (impressões e CTR).
 * Os tokens nunca saem do servidor.
 */

export type GoogleErrorCode = "auth" | "forbidden" | "quota" | "invalid" | "not_found" | "unavailable";
export class GoogleError extends Error {
  constructor(readonly code: GoogleErrorCode, message: string, readonly reason = "") {
    super(message);
  }
}

export type GoogleConfig = {
  clientId?: string; clientSecret?: string; redirectUri?: string;
  fetch?: typeof fetch;
  authUrl?: string; tokenUrl?: string; revokeUrl?: string;
  dataUrl?: string; analyticsUrl?: string; reportingUrl?: string;
};
export type TokenSet = { accessToken: string; expiresIn: number; refreshToken: string | null; scopes: string[] };

const isoDuration = (s?: string | null) => {
  const m = s?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : null;
};
const num = (v: unknown) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export type MyChannel = { id: string; title: string; handle: string | null; description: string; country: string | null; publishedAt: string | null; thumbnailUrl: string | null; uploads: string | null; subscribers: number | null; views: number | null; videoCount: number | null };
export type MyVideo = { id: string; title: string; publishedAt: string | null; durationSec: number | null; thumbnailUrl: string | null; privacyStatus: string | null; publishAt: string | null; liveBroadcast: string | null; views: number | null; likes: number | null; comments: number | null };
export type AnalyticsResult = { columnHeaders: { name: string; columnType: string; dataType: string }[]; rows: (string | number)[][] };

export class GoogleClient {
  constructor(private readonly c: GoogleConfig) {}
  get configured() {
    return Boolean(this.c.clientId && this.c.clientSecret && this.c.redirectUri);
  }
  private f() {
    return this.c.fetch ?? fetch;
  }

  /** URL de consentimento: acesso offline, consentimento explícito, escopos mínimos e PKCE. */
  authorizationUrl(p: { state: string; challenge: string; includeRevenue: boolean; loginHint?: string }) {
    const u = new URL(this.c.authUrl ?? "https://accounts.google.com/o/oauth2/v2/auth");
    const scopes = [YT_SCOPES.youtube, YT_SCOPES.analytics, ...(p.includeRevenue ? [YT_SCOPES.monetary] : [])];
    const q: Record<string, string> = {
      client_id: this.c.clientId!, redirect_uri: this.c.redirectUri!, response_type: "code", scope: scopes.join(" "),
      access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true", state: p.state,
      code_challenge: p.challenge, code_challenge_method: "S256",
    };
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u.toString();
  }

  private async tokenRequest(body: Record<string, string>) {
    let res: Response;
    try {
      res = await this.f()(this.c.tokenUrl ?? "https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new GoogleError("unavailable", "Não foi possível falar com o servidor de autorização do Google agora.");
    }
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) {
      if (j.error === "invalid_grant") throw new GoogleError("auth", "A autorização do Google expirou ou foi revogada. Reconecte o canal.", "invalid_grant");
      throw new GoogleError(res.status >= 500 ? "unavailable" : "invalid", `O Google recusou a autorização (${j.error ?? res.status}${j.error_description ? `: ${j.error_description}` : ""}).`, j.error ?? "");
    }
    return { accessToken: j.access_token, expiresIn: j.expires_in ?? 3600, refreshToken: j.refresh_token ?? null, scopes: (j.scope ?? "").split(/\s+/).filter(Boolean) } satisfies TokenSet;
  }
  exchangeCode(code: string, verifier: string) {
    return this.tokenRequest({ code, code_verifier: verifier, client_id: this.c.clientId!, client_secret: this.c.clientSecret!, redirect_uri: this.c.redirectUri!, grant_type: "authorization_code" });
  }
  refresh(refreshToken: string) {
    return this.tokenRequest({ refresh_token: refreshToken, client_id: this.c.clientId!, client_secret: this.c.clientSecret!, grant_type: "refresh_token" });
  }
  /** Revoga a autorização no Google (o acesso deixa de valer para este app). */
  async revoke(token: string) {
    try {
      const res = await this.f()(this.c.revokeUrl ?? "https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(15_000) });
      return res.ok || res.status === 400; // 400 = token já inválido
    } catch {
      return false;
    }
  }

  private async api<T>(token: string, url: URL, raw = false): Promise<T> {
    let res: Response;
    try {
      res = await this.f()(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new GoogleError("unavailable", "Não foi possível acessar as APIs do YouTube agora.");
    }
    if (res.ok) return (raw ? await res.text() : await res.json()) as T;
    const j = (await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
    const reason = j?.error?.errors?.[0]?.reason ?? "";
    const msg = j?.error?.message ?? "";
    if (res.status === 401) throw new GoogleError("auth", "A autorização expirou.", reason);
    if (res.status === 403 && /quota|rateLimit/i.test(reason)) throw new GoogleError("quota", "Cota da API do YouTube esgotada por hoje. A sincronização volta a tentar mais tarde.", reason);
    if (res.status === 403) throw new GoogleError("forbidden", `Sem permissão para esta consulta${msg ? `: ${msg}` : ""}.`, reason);
    if (res.status === 404) throw new GoogleError("not_found", "Recurso não encontrado no YouTube.", reason);
    throw new GoogleError(res.status === 400 ? "invalid" : "unavailable", `A API do YouTube recusou a consulta (${res.status}${msg ? `: ${msg}` : ""}).`, reason);
  }
  private data(path: string, q: Record<string, string>) {
    const u = new URL(`${this.c.dataUrl ?? "https://www.googleapis.com/youtube/v3"}/${path}`);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u;
  }

  /** Canal autorizado (channels.list mine=true). */
  async myChannel(token: string): Promise<MyChannel | null> {
    const r = await this.api<{ items?: { id: string; snippet?: { title?: string; description?: string; customUrl?: string; country?: string; publishedAt?: string; thumbnails?: { medium?: { url?: string }; default?: { url?: string } } }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean; viewCount?: string; videoCount?: string }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>(token, this.data("channels", { part: "snippet,statistics,contentDetails", mine: "true" }));
    const c = r.items?.[0];
    if (!c) return null;
    return {
      id: c.id, title: c.snippet?.title ?? "", handle: c.snippet?.customUrl ?? null, description: c.snippet?.description ?? "", country: c.snippet?.country ?? null, publishedAt: c.snippet?.publishedAt ?? null,
      thumbnailUrl: c.snippet?.thumbnails?.medium?.url ?? c.snippet?.thumbnails?.default?.url ?? null, uploads: c.contentDetails?.relatedPlaylists?.uploads ?? null,
      subscribers: c.statistics?.hiddenSubscriberCount ? null : num(c.statistics?.subscriberCount), views: num(c.statistics?.viewCount), videoCount: num(c.statistics?.videoCount),
    };
  }
  /** IDs dos envios (playlistItems, paginado). */
  async uploadIds(token: string, playlistId: string, max = 2_000) {
    const ids: string[] = [];
    let page: string | undefined;
    do {
      const r = await this.api<{ items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string }>(token, this.data("playlistItems", { part: "contentDetails", playlistId, maxResults: "50", ...(page ? { pageToken: page } : {}) }));
      for (const i of r.items ?? []) if (i.contentDetails?.videoId) ids.push(i.contentDetails.videoId);
      page = r.nextPageToken;
    } while (page && ids.length < max);
    return ids.slice(0, max);
  }
  async videos(token: string, ids: string[]): Promise<MyVideo[]> {
    const out: MyVideo[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await this.api<{ items?: { id: string; snippet?: { title?: string; publishedAt?: string; liveBroadcastContent?: string; thumbnails?: { medium?: { url?: string }; default?: { url?: string } } }; contentDetails?: { duration?: string }; status?: { privacyStatus?: string; publishAt?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(token, this.data("videos", { part: "snippet,contentDetails,statistics,status", id: ids.slice(i, i + 50).join(","), maxResults: "50" }));
      for (const v of r.items ?? []) out.push({
        id: v.id, title: v.snippet?.title ?? "", publishedAt: v.snippet?.publishedAt ?? null, durationSec: isoDuration(v.contentDetails?.duration), thumbnailUrl: v.snippet?.thumbnails?.medium?.url ?? v.snippet?.thumbnails?.default?.url ?? null,
        privacyStatus: v.status?.privacyStatus ?? null, publishAt: v.status?.publishAt ?? null, liveBroadcast: v.snippet?.liveBroadcastContent ?? null, views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount),
      });
    }
    return out;
  }

  /** YouTube Analytics API v2 — reports.query (ids=channel==MINE). */
  async analytics(token: string, q: { startDate: string; endDate: string; metrics: string[]; dimensions?: string[]; filters?: string; sort?: string; maxResults?: number; startIndex?: number; currency?: string }): Promise<AnalyticsResult> {
    const u = new URL(this.c.analyticsUrl ?? "https://youtubeanalytics.googleapis.com/v2/reports");
    u.searchParams.set("ids", "channel==MINE");
    u.searchParams.set("startDate", q.startDate);
    u.searchParams.set("endDate", q.endDate);
    u.searchParams.set("metrics", q.metrics.join(","));
    if (q.dimensions?.length) u.searchParams.set("dimensions", q.dimensions.join(","));
    if (q.filters) u.searchParams.set("filters", q.filters);
    if (q.sort) u.searchParams.set("sort", q.sort);
    if (q.maxResults) u.searchParams.set("maxResults", String(q.maxResults));
    if (q.startIndex) u.searchParams.set("startIndex", String(q.startIndex));
    if (q.currency) u.searchParams.set("currency", q.currency);
    const r = await this.api<{ columnHeaders?: AnalyticsResult["columnHeaders"]; rows?: AnalyticsResult["rows"] }>(token, u);
    return { columnHeaders: r.columnHeaders ?? [], rows: r.rows ?? [] };
  }

  /* YouTube Reporting API v1 — relatório de alcance (impressões e CTR). */
  private rep(path: string, q: Record<string, string> = {}) {
    const u = new URL(`${this.c.reportingUrl ?? "https://youtubereporting.googleapis.com/v1"}/${path}`);
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u;
  }
  async reachJob(token: string): Promise<string | null> {
    const r = await this.api<{ jobs?: { id: string; reportTypeId: string }[] }>(token, this.rep("jobs"));
    return r.jobs?.find((j) => j.reportTypeId === "channel_reach_basic_a1")?.id ?? null;
  }
  async createReachJob(token: string) {
    let res: Response;
    try {
      res = await this.f()(this.rep("jobs"), { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ reportTypeId: "channel_reach_basic_a1", name: "SEO Master — alcance" }), signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new GoogleError("unavailable", "Não foi possível acessar a YouTube Reporting API agora.");
    }
    const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!res.ok || !j.id) throw new GoogleError(res.status === 403 ? "forbidden" : "unavailable", `A YouTube Reporting API não criou o relatório de alcance (${res.status}${j.error?.message ? `: ${j.error.message}` : ""}).`);
    return j.id;
  }
  async reachReports(token: string, jobId: string, createdAfter?: string) {
    const out: { id: string; startTime: string; endTime: string; createTime: string; downloadUrl: string }[] = [];
    let page: string | undefined;
    do {
      const r = await this.api<{ reports?: typeof out; nextPageToken?: string }>(token, this.rep(`jobs/${jobId}/reports`, { ...(createdAfter ? { createdAfter } : {}), ...(page ? { pageToken: page } : {}) }));
      out.push(...(r.reports ?? []));
      page = r.nextPageToken;
    } while (page && out.length < 500);
    return out;
  }
  downloadReport(token: string, url: string) {
    return this.api<string>(token, new URL(url), true);
  }
}

/** CSV simples do relatório de alcance (sem aspas aninhadas nos campos usados). */
export function parseCsv(text: string) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = (lines.shift() ?? "").split(",").map((h) => h.trim());
  return lines.map((l) => {
    const cells = l.split(",");
    return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? "").trim()]));
  });
}
