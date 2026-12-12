import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import type { AgentCoreService } from "@seo-master/agent-core";
import {
  DAILY_METRICS, SCOPE_LABEL, YT_SCOPES,
  type Availability, type ConnectionDTO, type DailyMetrics, type IntegrationStatus,
} from "@seo-master/contracts";
import { asSystem, channels, withUser, ytaCache, ytaConnections, ytaDaily, ytaEvents, ytaJobs, ytaOauthStates, ytaReachDaily, ytaReachReports, ytaSnapshots, ytaVideos, type Database, type Tx } from "@seo-master/db";
import { TokenCipher, pkce, randomToken, sha256 } from "./crypto";
import { GoogleClient, GoogleError, parseCsv, type AnalyticsResult, type GoogleConfig } from "./google";
import { addDays, isoDay, normalizeCtr } from "./periods";

export type Actor = { userId: string; workspaceId: string };
export type AnalyticsErrorCode = "not_found" | "conflict" | "validation_error" | "unavailable" | "not_configured" | "reauth_required" | "forbidden" | "insufficient_credits";
export class AnalyticsError extends Error {
  constructor(readonly code: AnalyticsErrorCode, message: string) {
    super(message);
  }
}
export const ANALYTICS_HTTP: Record<AnalyticsErrorCode, number> = { not_found: 404, conflict: 409, validation_error: 400, unavailable: 503, not_configured: 503, reauth_required: 409, forbidden: 403, insufficient_credits: 402 };

export type AnalyticsDeps = {
  db: Database; core: AgentCoreService;
  google: GoogleConfig; encryptionKey?: string;
  storage: { put(key: string, data: Buffer): Promise<void> };
  log?: { error: (o: unknown, m?: string) => void };
  /** Diretório de trabalho para exportar PDF (LibreOffice). */
  workDir?: string;
  /** Aviso ao usuário (central de notificações): conexão desconectada pelo Google. */
  notify?: (n: { workspaceId: string; userId: string; kind: string; title: string; body: string; href: string; dedupeKey: string }) => Promise<void>;
};
export type ConnRow = typeof ytaConnections.$inferSelect;

const DAY_MS = 86_400_000;
const FIRST_SYNC_DAYS = 730;
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const HISTORY_FLOOR = "2019-01-01"; // creatorContentType existe a partir de 01/01/2019

/** Converte linhas da Analytics API em objetos pelo nome da coluna. */
export function rowsOf(r: AnalyticsResult) {
  const names = r.columnHeaders.map((h) => h.name);
  return r.rows.map((row) => Object.fromEntries(names.map((n, i) => [n, row[i]])) as Record<string, string | number>);
}
export function metricsOf(o: Record<string, string | number>, withRevenue: boolean): DailyMetrics {
  const m = Object.fromEntries(DAILY_METRICS.map((k) => [k, Number(o[k] ?? 0)])) as unknown as DailyMetrics;
  if (withRevenue) m.estimatedRevenue = o.estimatedRevenue === undefined ? null : Number(o.estimatedRevenue);
  return m;
}

/**
 * YouTube Analytics do SEO Master: conexão OAuth 2.0 de canais do próprio
 * usuário, sincronização assíncrona com as APIs oficiais e base para painel,
 * vídeos, Shorts, comparações, histórico, relatórios e agentes.
 */
export class AnalyticsService {
  readonly google: GoogleClient;
  readonly cipher: TokenCipher | null;
  private queue: string[] = [];
  private loop: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private refreshing = new Map<string, Promise<string>>();

  constructor(readonly d: AnalyticsDeps) {
    this.google = new GoogleClient(d.google);
    this.cipher = TokenCipher.valid(d.encryptionKey) ? new TokenCipher(d.encryptionKey!) : null;
  }
  tx<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.d.db, a.userId, fn);
  }

  /* ---------------- Estado da integração ---------------- */

  status(): IntegrationStatus {
    const missing: IntegrationStatus["missing"] = [];
    if (!this.d.google.clientId) missing.push({ key: "GOOGLE_OAUTH_CLIENT_ID", description: "ID do cliente OAuth 2.0 (tipo “Aplicativo da Web”) criado no Google Cloud Console." });
    if (!this.d.google.clientSecret) missing.push({ key: "GOOGLE_OAUTH_CLIENT_SECRET", description: "Chave secreta do mesmo cliente OAuth (fica só no servidor)." });
    if (!this.d.google.redirectUri) missing.push({ key: "GOOGLE_OAUTH_REDIRECT_URI", description: "Endereço de retorno autorizado no cliente OAuth, terminando em /api/analytics/oauth/callback." });
    if (!this.cipher) missing.push({ key: "TOKEN_ENCRYPTION_KEY", description: "Chave de 32 bytes em base64 para criptografar os tokens (gere com: openssl rand -base64 32)." });
    return {
      configured: missing.length === 0, missing, redirectUri: this.d.google.redirectUri ?? null,
      scopes: [{ scope: YT_SCOPES.youtube, label: SCOPE_LABEL[YT_SCOPES.youtube]!, required: true }, { scope: YT_SCOPES.analytics, label: SCOPE_LABEL[YT_SCOPES.analytics]!, required: true }, { scope: YT_SCOPES.monetary, label: SCOPE_LABEL[YT_SCOPES.monetary]!, required: false }],
      apis: ["YouTube Data API v3", "YouTube Analytics API", "YouTube Reporting API"],
      steps: [
        "No Google Cloud Console, crie (ou escolha) um projeto e ative YouTube Data API v3, YouTube Analytics API e YouTube Reporting API.",
        "Configure a tela de consentimento OAuth com os escopos somente leitura listados (enquanto o app não for verificado pelo Google, só usuários de teste cadastrados conseguem conectar).",
        "Crie um ID do cliente OAuth do tipo “Aplicativo da Web” e cadastre o endereço de retorno.",
        "Defina as variáveis no servidor (apps/api/.env) e reinicie a API.",
      ],
    };
  }
  private requireReady() {
    if (!this.google.configured || !this.cipher) throw new AnalyticsError("not_configured", "A integração com o YouTube ainda não está configurada neste ambiente. Veja o que falta em “Configuração da integração”.");
    return this.cipher;
  }

  /* ---------------- OAuth 2.0 ---------------- */

  /** Inicia a autorização: estado anti-CSRF (guardado como hash) + PKCE; devolve a URL do Google. */
  async startAuthorization(a: Actor, p: { includeRevenue: boolean }) {
    const cipher = this.requireReady();
    const state = randomToken();
    const { verifier, challenge } = pkce();
    await this.tx(a, async (tx) => {
      await tx.delete(ytaOauthStates).where(and(eq(ytaOauthStates.userId, a.userId), lte(ytaOauthStates.expiresAt, new Date())));
      await tx.insert(ytaOauthStates).values({ workspaceId: a.workspaceId, userId: a.userId, stateHash: sha256(state), codeVerifierEnc: cipher.encrypt(verifier), includeRevenue: p.includeRevenue, expiresAt: new Date(Date.now() + 10 * 60_000) });
    });
    return this.google.authorizationUrl({ state, challenge, includeRevenue: p.includeRevenue });
  }

  /** Retorno do Google: valida estado e usuário, troca o código, confere os escopos concedidos e conecta o canal. */
  async completeAuthorization(a: Actor, q: { code?: string; state?: string; error?: string }) {
    const cipher = this.requireReady();
    if (!q.state) throw new AnalyticsError("validation_error", "Retorno de autorização sem estado.");
    const st = await this.tx(a, async (tx) => {
      const [s] = await tx.select().from(ytaOauthStates).where(and(eq(ytaOauthStates.stateHash, sha256(q.state!)), eq(ytaOauthStates.userId, a.userId), eq(ytaOauthStates.workspaceId, a.workspaceId)));
      if (s) await tx.delete(ytaOauthStates).where(eq(ytaOauthStates.id, s.id));
      return s;
    });
    if (!st || new Date(st.expiresAt).getTime() < Date.now()) throw new AnalyticsError("validation_error", "Pedido de autorização inválido ou expirado. Tente conectar novamente.");
    if (q.error) throw new AnalyticsError("forbidden", q.error === "access_denied" ? "Você cancelou a autorização no Google. Nada foi conectado." : `O Google não autorizou (${q.error}).`);
    if (!q.code) throw new AnalyticsError("validation_error", "Retorno de autorização sem código.");
    const tokens = await this.google.exchangeCode(q.code, cipher.decrypt(st.codeVerifierEnc)).catch((e) => {
      throw this.mapGoogle(e);
    });
    // Consentimento granular: só segue com as permissões obrigatórias realmente concedidas.
    const missing = [YT_SCOPES.youtube, YT_SCOPES.analytics].filter((s) => !tokens.scopes.includes(s));
    if (missing.length) {
      await this.google.revoke(tokens.refreshToken ?? tokens.accessToken);
      throw new AnalyticsError("forbidden", `Permissões necessárias não foram concedidas: ${missing.map((s) => SCOPE_LABEL[s]).join("; ")}. Conecte de novo e marque essas opções.`);
    }
    const ch = await this.google.myChannel(tokens.accessToken).catch((e) => {
      throw this.mapGoogle(e);
    });
    if (!ch) {
      await this.google.revoke(tokens.refreshToken ?? tokens.accessToken);
      throw new AnalyticsError("not_found", "Esta conta Google não tem um canal do YouTube. Escolha a conta (ou a conta de marca) dona do canal.");
    }
    const { id, jobId, reconnected } = await this.tx(a, async (tx) => {
      const [prev] = await tx.select().from(ytaConnections).where(and(eq(ytaConnections.workspaceId, a.workspaceId), eq(ytaConnections.youtubeChannelId, ch.id)));
      const refreshEnc = tokens.refreshToken ? cipher.encrypt(tokens.refreshToken) : prev?.refreshTokenEnc ?? null;
      if (!refreshEnc) throw new AnalyticsError("forbidden", "O Google não enviou a autorização de acesso contínuo. Remova o acesso do SEO Master na sua Conta Google e conecte de novo.");
      const values = {
        workspaceId: a.workspaceId, youtubeChannelId: ch.id, title: ch.title, handle: ch.handle, thumbnailUrl: ch.thumbnailUrl, description: ch.description, country: ch.country,
        channelPublishedAt: ch.publishedAt ? new Date(ch.publishedAt) : null, uploadsPlaylistId: ch.uploads, scopes: tokens.scopes, status: "active" as const,
        refreshTokenEnc: refreshEnc, accessTokenEnc: cipher.encrypt(tokens.accessToken), accessTokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
        revenueStatus: tokens.scopes.includes(YT_SCOPES.monetary) ? "unknown" : "not_granted", lastError: null, connectedBy: a.userId, connectedAt: new Date(), updatedAt: new Date(),
      };
      const [c] = prev ? await tx.update(ytaConnections).set(values).where(eq(ytaConnections.id, prev.id)).returning() : await tx.insert(ytaConnections).values(values).returning();
      await tx.insert(ytaSnapshots).values({ workspaceId: a.workspaceId, connectionId: c!.id, subscribers: ch.subscribers, views: ch.views, videoCount: ch.videoCount });
      await tx.insert(ytaEvents).values({ workspaceId: a.workspaceId, connectionId: c!.id, kind: prev ? "reconnected" : "connected", detail: `${prev ? "Canal reconectado" : "Canal conectado"} com as permissões: ${tokens.scopes.filter((s) => SCOPE_LABEL[s]).map((s) => SCOPE_LABEL[s]).join("; ")}.` });
      const [j] = await tx.insert(ytaJobs).values({ workspaceId: a.workspaceId, connectionId: c!.id, trigger: "connected", createdBy: a.userId }).returning();
      return { id: c!.id, jobId: j!.id, reconnected: Boolean(prev) };
    });
    this.enqueue(jobId);
    return { id, reconnected };
  }

  private mapGoogle(e: unknown) {
    if (!(e instanceof GoogleError)) return e;
    const code: AnalyticsErrorCode = e.code === "auth" ? "reauth_required" : e.code === "forbidden" ? "forbidden" : e.code === "not_found" ? "not_found" : e.code === "invalid" ? "validation_error" : "unavailable";
    return new AnalyticsError(code, e.message);
  }

  /** Token de acesso válido (renova com o refresh token quando faltar menos de 1 minuto). */
  async accessToken(connId: string, force = false): Promise<string> {
    const running = this.refreshing.get(connId);
    if (running) return running;
    const p = (async () => {
      const cipher = this.requireReady();
      const c = await asSystem(this.d.db, async (tx) => (await tx.select().from(ytaConnections).where(eq(ytaConnections.id, connId)))[0]);
      if (!c) throw new AnalyticsError("not_found", "Conexão não encontrada.");
      if (c.status !== "active" || !c.refreshTokenEnc) throw new AnalyticsError("reauth_required", "Reconecte o canal para continuar recebendo dados.");
      if (!force && c.accessTokenEnc && c.accessTokenExpiresAt && new Date(c.accessTokenExpiresAt).getTime() - Date.now() > 60_000) return cipher.decrypt(c.accessTokenEnc);
      try {
        const t = await this.google.refresh(cipher.decrypt(c.refreshTokenEnc));
        await asSystem(this.d.db, (tx) => tx.update(ytaConnections).set({ accessTokenEnc: cipher.encrypt(t.accessToken), accessTokenExpiresAt: new Date(Date.now() + t.expiresIn * 1000), ...(t.scopes.length ? { scopes: t.scopes } : {}), ...(t.refreshToken ? { refreshTokenEnc: cipher.encrypt(t.refreshToken) } : {}) }).where(eq(ytaConnections.id, connId)));
        return t.accessToken;
      } catch (e) {
        if (e instanceof GoogleError && e.code === "auth") {
          await asSystem(this.d.db, async (tx) => {
            await tx.update(ytaConnections).set({ status: "reauth_required", accessTokenEnc: null, lastError: e.message }).where(eq(ytaConnections.id, connId));
            await tx.insert(ytaEvents).values({ workspaceId: c.workspaceId, connectionId: connId, kind: "reauth_required", detail: "A autorização foi revogada ou expirou no Google. É preciso reconectar o canal." });
          });
          await this.d.notify?.({ workspaceId: c.workspaceId, userId: c.connectedBy, kind: "integration_disconnected", title: `YouTube Analytics desconectado: ${c.title}`, body: "A autorização foi revogada ou expirou no Google. Reconecte o canal para voltar a receber dados.", href: `/metricas/${connId}`, dedupeKey: `integration:yta:${connId}:${Math.floor(Date.now() / 86_400_000)}` }).catch((err) => this.d.log?.error({ err }, "analytics: aviso de desconexão"));
          throw new AnalyticsError("reauth_required", e.message);
        }
        throw this.mapGoogle(e);
      }
    })().finally(() => this.refreshing.delete(connId));
    this.refreshing.set(connId, p);
    return p;
  }
  /** Executa uma chamada com o token do canal; em 401, renova uma vez e repete. */
  async withToken<T>(connId: string, fn: (token: string) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.accessToken(connId));
    } catch (e) {
      if (e instanceof GoogleError && e.code === "auth") return fn(await this.accessToken(connId, true));
      throw e;
    }
  }

  /** Desconectar: revoga no Google e apaga os tokens; os dados já coletados ficam (ou são excluídos, se pedido). */
  async disconnect(a: Actor, id: string, opts: { deleteData: boolean }) {
    const c = await this.tx(a, (tx) => this.load(tx, a, id));
    if (c.refreshTokenEnc && this.cipher) await this.google.revoke(this.cipher.decrypt(c.refreshTokenEnc));
    await this.tx(a, async (tx) => {
      if (opts.deleteData) return void (await tx.delete(ytaConnections).where(eq(ytaConnections.id, id)));
      await tx.update(ytaConnections).set({ status: "disconnected", refreshTokenEnc: null, accessTokenEnc: null, accessTokenExpiresAt: null, nextSyncAt: null, updatedAt: new Date() }).where(eq(ytaConnections.id, id));
      await tx.insert(ytaEvents).values({ workspaceId: a.workspaceId, connectionId: id, kind: "disconnected", detail: "Canal desconectado: autorização revogada no Google e tokens apagados. Os dados já coletados continuam disponíveis." });
    });
  }

  /* ---------------- Conexões ---------------- */

  async load(tx: Tx, a: Actor, id: string) {
    const [c] = await tx.select().from(ytaConnections).where(and(eq(ytaConnections.id, id), eq(ytaConnections.workspaceId, a.workspaceId)));
    if (!c) throw new AnalyticsError("not_found", "Canal conectado não encontrado.");
    return c;
  }

  revenueAvailability(c: ConnRow): Availability {
    if (!c.scopes.includes(YT_SCOPES.monetary)) return { status: "no_permission", reason: "A permissão de receita não foi concedida. Reconecte marcando “incluir receita estimada” se quiser ver este dado." };
    if (c.revenueStatus === "unavailable") return { status: "not_monetized", reason: "O YouTube não forneceu dados de receita para este canal (canal fora do Programa de Parcerias ou sem permissão de receita na conta)." };
    if (c.revenueStatus === "unknown") return { status: "pending", reason: "Aguardando a primeira sincronização." };
    return { status: "available", reason: null };
  }
  reachAvailability(c: ConnRow, coverageFrom: string | null): Availability {
    if (c.reachStatus === "unavailable") return { status: "no_permission", reason: "A YouTube Reporting API não liberou o relatório de alcance (impressões e CTR) para este canal." };
    if (!coverageFrom) return { status: "pending", reason: "O YouTube gera o primeiro relatório de alcance cerca de 48 horas depois da conexão (com até 30 dias de histórico). Impressões e CTR aparecem a partir daí." };
    return { status: "available", reason: null };
  }

  async dto(tx: Tx, c: ConnRow): Promise<ConnectionDTO> {
    const [job] = await tx.select({ step: ytaJobs.step, status: ytaJobs.status }).from(ytaJobs).where(and(eq(ytaJobs.connectionId, c.id), inArray(ytaJobs.status, ["queued", "running"]))).limit(1);
    const [snap] = await tx.select().from(ytaSnapshots).where(eq(ytaSnapshots.connectionId, c.id)).orderBy(desc(ytaSnapshots.takenAt)).limit(1);
    const [cov] = await tx.select({ d: sql<string | null>`min(${ytaReachDaily.day})` }).from(ytaReachDaily).where(eq(ytaReachDaily.connectionId, c.id));
    const [ch] = c.channelId ? await tx.select({ id: channels.id, name: channels.name }).from(channels).where(eq(channels.id, c.channelId)) : [];
    return {
      id: c.id, youtubeChannelId: c.youtubeChannelId, title: c.title, handle: c.handle, thumbnailUrl: c.thumbnailUrl, description: c.description, country: c.country, channelPublishedAt: iso(c.channelPublishedAt),
      url: c.handle ? `https://www.youtube.com/${c.handle.startsWith("@") ? c.handle : `@${c.handle}`}` : `https://www.youtube.com/channel/${c.youtubeChannelId}`,
      status: c.status, scopes: c.scopes.filter((s) => SCOPE_LABEL[s]).map((s) => ({ scope: s, label: SCOPE_LABEL[s]! })),
      capabilities: { analytics: c.scopes.includes(YT_SCOPES.analytics), channelData: c.scopes.includes(YT_SCOPES.youtube), revenue: this.revenueAvailability(c), reach: this.reachAvailability(c, cov?.d ?? null) },
      currency: c.currency, channel: ch ?? null, agentAccess: (c.agentAccess as Record<string, boolean>) ?? {}, shareRevenue: c.shareRevenue,
      subscribers: snap?.subscribers ?? null, views: snap?.views ?? null, videoCount: snap?.videoCount ?? null, statsAt: iso(snap?.takenAt),
      lastSyncedAt: iso(c.lastSyncedAt), nextSyncAt: iso(c.nextSyncAt), dataThrough: c.dataThrough, lastError: c.lastError, syncing: Boolean(job), syncStep: job?.step ?? null, connectedAt: iso(c.connectedAt)!,
    };
  }
  async list(a: Actor) {
    return this.tx(a, async (tx) => {
      const rows = await tx.select().from(ytaConnections).where(eq(ytaConnections.workspaceId, a.workspaceId)).orderBy(asc(ytaConnections.title));
      const out: ConnectionDTO[] = [];
      for (const r of rows) out.push(await this.dto(tx, r));
      return out;
    });
  }
  async get(a: Actor, id: string) {
    return this.tx(a, async (tx) => this.dto(tx, await this.load(tx, a, id)));
  }
  async events(a: Actor, id: string) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      return (await tx.select().from(ytaEvents).where(eq(ytaEvents.connectionId, id)).orderBy(desc(ytaEvents.createdAt)).limit(100)).map((e) => ({ id: e.id, kind: e.kind, detail: e.detail, createdAt: iso(e.createdAt)! }));
    });
  }

  /** Canal da plataforma vinculado, moeda e permissões de compartilhamento com agentes. */
  async updateSettings(a: Actor, id: string, p: { channelId?: string | null; currency?: string; agentAccess?: Record<string, boolean | undefined>; shareRevenue?: boolean }) {
    await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, id);
      if (p.channelId && !(await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.id, p.channelId), eq(channels.workspaceId, a.workspaceId)))).length) throw new AnalyticsError("validation_error", "Canal da plataforma inválido.");
      const access = p.agentAccess ? { ...((c.agentAccess as Record<string, boolean>) ?? {}), ...Object.fromEntries(Object.entries(p.agentAccess).filter(([, v]) => v !== undefined)) } : undefined;
      await tx.update(ytaConnections).set({ ...(p.channelId !== undefined ? { channelId: p.channelId } : {}), ...(p.currency ? { currency: p.currency } : {}), ...(access ? { agentAccess: access } : {}), ...(p.shareRevenue !== undefined ? { shareRevenue: p.shareRevenue } : {}), updatedAt: new Date() }).where(eq(ytaConnections.id, id));
      // Moeda nova: a receita guardada foi pedida em outra moeda — limpa o cache e refaz na próxima sincronização.
      if (p.currency && p.currency !== c.currency) {
        await tx.delete(ytaCache).where(eq(ytaCache.connectionId, id));
        await tx.update(ytaConnections).set({ dataThrough: null }).where(eq(ytaConnections.id, id));
      }
      if (access) await tx.insert(ytaEvents).values({ workspaceId: a.workspaceId, connectionId: id, kind: "permissions", detail: `Compartilhamento com agentes atualizado: ${Object.entries(access).filter(([, v]) => v).map(([k]) => k).join(", ") || "nenhum"}${p.shareRevenue ?? c.shareRevenue ? " (com receita)" : ""}.` });
    });
    return this.get(a, id);
  }

  /* ---------------- Cache de consultas sob demanda ---------------- */

  async cached<T>(connId: string, workspaceId: string, key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
    const [hit] = await asSystem(this.d.db, (tx) => tx.select().from(ytaCache).where(and(eq(ytaCache.connectionId, connId), eq(ytaCache.key, key))));
    if (hit && new Date(hit.expiresAt).getTime() > Date.now()) return hit.data as T;
    try {
      const data = await fetcher();
      await asSystem(this.d.db, (tx) => tx.insert(ytaCache).values({ workspaceId, connectionId: connId, key, data: data as object, expiresAt: new Date(Date.now() + ttlMs) }).onConflictDoUpdate({ target: [ytaCache.connectionId, ytaCache.key], set: { data: data as object, fetchedAt: new Date(), expiresAt: new Date(Date.now() + ttlMs) } }));
      return data;
    } catch (e) {
      // Sem acesso agora: usa a última resposta guardada (o chamador informa a data).
      if (hit) return hit.data as T;
      throw e instanceof GoogleError ? this.mapGoogle(e) : e;
    }
  }
  /** Consulta à Analytics API com o token do canal (erros traduzidos). */
  async query(c: ConnRow, q: Parameters<GoogleClient["analytics"]>[1]) {
    try {
      return await this.withToken(c.id, (t) => this.google.analytics(t, q));
    } catch (e) {
      throw this.mapGoogle(e);
    }
  }

  /* ---------------- Sincronização (fila) ---------------- */

  async sync(a: Actor, id: string) {
    const jobId = await this.tx(a, async (tx) => {
      const c = await this.load(tx, a, id);
      if (c.status !== "active") throw new AnalyticsError("reauth_required", "Reconecte o canal para sincronizar.");
      if ((await tx.select({ id: ytaJobs.id }).from(ytaJobs).where(and(eq(ytaJobs.connectionId, id), inArray(ytaJobs.status, ["queued", "running"])))).length) throw new AnalyticsError("conflict", "A sincronização deste canal já está em andamento.");
      return (await tx.insert(ytaJobs).values({ workspaceId: a.workspaceId, connectionId: id, trigger: "manual", createdBy: a.userId }).returning())[0]!.id;
    });
    this.enqueue(jobId);
    return this.get(a, id);
  }
  enqueue(id: string) {
    if (!this.queue.includes(id)) this.queue.push(id);
    if (!this.loop) this.loop = this.drain().finally(() => (this.loop = null));
  }
  async idle() {
    while (this.loop) await this.loop;
  }
  private async drain() {
    while (this.queue.length) await this.runJob(this.queue.shift()!);
  }
  async resumeAll() {
    const rows = await asSystem(this.d.db, async (tx) => {
      await tx.update(ytaJobs).set({ status: "queued" }).where(eq(ytaJobs.status, "running"));
      return tx.select({ id: ytaJobs.id }).from(ytaJobs).where(eq(ytaJobs.status, "queued")).orderBy(asc(ytaJobs.createdAt));
    });
    rows.forEach((r) => this.enqueue(r.id));
    return rows.length;
  }
  /** Sincronização diária automática dos canais ativos. */
  async tick(now = new Date()) {
    const ids = await asSystem(this.d.db, async (tx) => {
      const due = await tx.select().from(ytaConnections).where(and(eq(ytaConnections.status, "active"), lte(ytaConnections.nextSyncAt, now)));
      const out: string[] = [];
      for (const c of due) {
        if ((await tx.select({ id: ytaJobs.id }).from(ytaJobs).where(and(eq(ytaJobs.connectionId, c.id), inArray(ytaJobs.status, ["queued", "running"])))).length) continue;
        out.push((await tx.insert(ytaJobs).values({ workspaceId: c.workspaceId, connectionId: c.id, trigger: "schedule", createdBy: c.connectedBy }).returning())[0]!.id);
      }
      return out;
    });
    ids.forEach((id) => this.enqueue(id));
    return ids.length;
  }
  startScheduler(intervalMs = 15 * 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.d.log?.error({ err: e }, "sincronização do YouTube Analytics")), intervalMs);
    this.timer.unref?.();
  }
  stopScheduler() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async step(jobId: string, step: string) {
    await asSystem(this.d.db, (tx) => tx.update(ytaJobs).set({ step, updatedAt: new Date() }).where(eq(ytaJobs.id, jobId)));
  }
  private async runJob(jobId: string) {
    const job = await asSystem(this.d.db, async (tx) => {
      const [j] = await tx.select().from(ytaJobs).where(eq(ytaJobs.id, jobId));
      if (!j || j.status !== "queued") return null;
      return (await tx.update(ytaJobs).set({ status: "running", attempts: j.attempts + 1, updatedAt: new Date() }).where(and(eq(ytaJobs.id, jobId), eq(ytaJobs.status, "queued"))).returning())[0] ?? null;
    });
    if (!job) return;
    try {
      await this.collect(job.connectionId, jobId);
      await asSystem(this.d.db, (tx) => tx.update(ytaJobs).set({ status: "done", step: null, finishedAt: new Date(), updatedAt: new Date() }).where(eq(ytaJobs.id, jobId)));
    } catch (e) {
      const err = this.mapGoogle(e);
      const msg = err instanceof AnalyticsError ? err.message : "Falha inesperada na sincronização.";
      if (!(err instanceof AnalyticsError)) this.d.log?.error({ err: e, jobId }, "falha na sincronização do YouTube Analytics");
      await asSystem(this.d.db, async (tx) => {
        await tx.update(ytaJobs).set({ status: "failed", error: msg, finishedAt: new Date(), updatedAt: new Date() }).where(eq(ytaJobs.id, jobId));
        const [c] = await tx.select().from(ytaConnections).where(eq(ytaConnections.id, job.connectionId));
        if (c) {
          await tx.update(ytaConnections).set({ lastError: msg, nextSyncAt: c.status === "active" ? new Date(Date.now() + 6 * 3_600_000) : null }).where(eq(ytaConnections.id, c.id));
          await tx.insert(ytaEvents).values({ workspaceId: c.workspaceId, connectionId: c.id, kind: "sync_failed", detail: `Sincronização não concluída: ${msg}` });
        }
      });
    }
  }

  /** Coleta completa de um canal (ordem: Data API → Analytics API → Reporting API → resumo para agentes). */
  private async collect(connId: string, jobId: string) {
    const conn = async () => (await asSystem(this.d.db, (tx) => tx.select().from(ytaConnections).where(eq(ytaConnections.id, connId))))[0]!;
    let c = await conn();
    const ws = c.workspaceId;
    const g = this.google;

    // 1) Canal e vídeos (YouTube Data API).
    await this.step(jobId, "Canal e vídeos");
    const ch = await this.withToken(connId, (t) => g.myChannel(t));
    if (!ch || ch.id !== c.youtubeChannelId) throw new AnalyticsError("forbidden", "A autorização atual não corresponde mais a este canal. Reconecte com a conta dona do canal.");
    const ids = ch.uploads ? await this.withToken(connId, (t) => g.uploadIds(t, ch.uploads!)) : [];
    const vids = await this.withToken(connId, (t) => g.videos(t, ids));
    await asSystem(this.d.db, async (tx) => {
      await tx.update(ytaConnections).set({ title: ch.title, handle: ch.handle, thumbnailUrl: ch.thumbnailUrl, description: ch.description, country: ch.country, uploadsPlaylistId: ch.uploads }).where(eq(ytaConnections.id, connId));
      await tx.insert(ytaSnapshots).values({ workspaceId: ws, connectionId: connId, subscribers: ch.subscribers, views: ch.views, videoCount: ch.videoCount });
      const now = new Date();
      for (const v of vids) {
        const vals = { title: v.title, publishedAt: v.publishedAt ? new Date(v.publishedAt) : null, durationSec: v.durationSec, thumbnailUrl: v.thumbnailUrl, privacyStatus: v.privacyStatus, publishAt: v.publishAt ? new Date(v.publishAt) : null, liveBroadcast: v.liveBroadcast, views: v.views, likes: v.likes, comments: v.comments, statsAt: now };
        await tx.insert(ytaVideos).values({ workspaceId: ws, connectionId: connId, youtubeVideoId: v.id, ...vals }).onConflictDoUpdate({ target: [ytaVideos.connectionId, ytaVideos.youtubeVideoId], set: vals });
      }
    });

    // 2) Métricas diárias processadas (Analytics API): total do canal e por tipo de conteúdo.
    await this.step(jobId, "Métricas diárias");
    const today = isoDay(new Date());
    const start = c.dataThrough ? addDays(c.dataThrough, -5) : addDays(today, -(FIRST_SYNC_DAYS - 1));
    const wantRevenue = c.scopes.includes(YT_SCOPES.monetary) && c.revenueStatus !== "unavailable";
    const fetchDaily = async (revenue: boolean) => {
      const metrics = [...DAILY_METRICS, ...(revenue ? ["estimatedRevenue"] : [])];
      const base = { startDate: start, endDate: today, metrics, sort: "day", ...(revenue ? { currency: c.currency } : {}) };
      const all = await this.withToken(connId, (t) => g.analytics(t, { ...base, dimensions: ["day"] }));
      const types = await this.withToken(connId, (t) => g.analytics(t, { ...base, dimensions: ["day", "creatorContentType"], sort: "day" }));
      return { all, types };
    };
    let revenueOk = wantRevenue;
    let daily: Awaited<ReturnType<typeof fetchDaily>>;
    try {
      daily = await fetchDaily(wantRevenue);
    } catch (e) {
      if (!(wantRevenue && e instanceof GoogleError && e.code === "forbidden")) throw e;
      revenueOk = false;
      daily = await fetchDaily(false);
      await asSystem(this.d.db, async (tx) => {
        await tx.update(ytaConnections).set({ revenueStatus: "unavailable" }).where(eq(ytaConnections.id, connId));
        await tx.insert(ytaEvents).values({ workspaceId: ws, connectionId: connId, kind: "revenue_unavailable", detail: "O YouTube não liberou métricas de receita para este canal; as demais métricas seguem normalmente." });
      });
    }
    const upserts: { day: string; contentType: string; metrics: DailyMetrics }[] = [
      ...rowsOf(daily.all).map((r) => ({ day: String(r.day), contentType: "ALL", metrics: metricsOf(r, revenueOk) })),
      ...rowsOf(daily.types).map((r) => ({ day: String(r.day), contentType: String(r.creatorContentType), metrics: metricsOf(r, revenueOk) })),
    ];
    const dataThrough = upserts.reduce<string | null>((m, r) => (!m || r.day > m ? r.day : m), c.dataThrough);
    await asSystem(this.d.db, async (tx) => {
      for (let i = 0; i < upserts.length; i += 400) {
        const chunk = upserts.slice(i, i + 400).map((u) => ({ workspaceId: ws, connectionId: connId, ...u, fetchedAt: new Date() }));
        await tx.insert(ytaDaily).values(chunk).onConflictDoUpdate({ target: [ytaDaily.connectionId, ytaDaily.day, ytaDaily.contentType], set: { metrics: sql`excluded.metrics`, fetchedAt: sql`excluded.fetched_at` } });
      }
      await tx.update(ytaConnections).set({ dataThrough, ...(revenueOk ? { revenueStatus: "available" } : {}) }).where(eq(ytaConnections.id, connId));
    });

    // 3) Tipo de cada vídeo (Shorts × vídeos × ao vivo) pela dimensão creatorContentType.
    await this.step(jobId, "Tipos de conteúdo");
    const pending = await asSystem(this.d.db, (tx) => tx.select().from(ytaVideos).where(and(eq(ytaVideos.connectionId, connId), sql`(${ytaVideos.contentType} is null or ${ytaVideos.publishedAt} > now() - interval '60 days')`)));
    for (let i = 0; i < pending.length; i += 200) {
      const batch = pending.slice(i, i + 200);
      const oldest = batch.reduce<string>((m, v) => (v.publishedAt && isoDay(new Date(v.publishedAt)) < m ? isoDay(new Date(v.publishedAt)) : m), today);
      const r = await this.withToken(connId, (t) => g.analytics(t, { startDate: oldest < HISTORY_FLOOR ? HISTORY_FLOOR : oldest, endDate: today, metrics: ["views"], dimensions: ["video", "creatorContentType"], filters: `video==${batch.map((v) => v.youtubeVideoId).join(",")}`, sort: "-views", maxResults: 200 }));
      const best = new Map<string, { type: string; views: number }>();
      for (const row of rowsOf(r)) {
        const k = String(row.video), views = Number(row.views);
        if (!best.has(k) || best.get(k)!.views < views) best.set(k, { type: String(row.creatorContentType), views });
      }
      await asSystem(this.d.db, async (tx) => {
        for (const [vid, b] of best) await tx.update(ytaVideos).set({ contentType: b.type }).where(and(eq(ytaVideos.connectionId, connId), eq(ytaVideos.youtubeVideoId, vid)));
      });
    }

    // 4) Alcance: impressões e CTR (Reporting API, relatório diário por vídeo).
    await this.step(jobId, "Impressões e CTR");
    await this.syncReach(connId).catch(async (e) => {
      if (e instanceof AnalyticsError && e.code === "reauth_required") throw e;
      const msg = e instanceof GoogleError || e instanceof AnalyticsError ? e.message : "falha inesperada";
      if (!(e instanceof GoogleError || e instanceof AnalyticsError)) this.d.log?.error({ err: e }, "relatório de alcance");
      await asSystem(this.d.db, async (tx) => {
        await tx.update(ytaConnections).set({ reachStatus: e instanceof GoogleError && e.code === "forbidden" ? "unavailable" : c.reachStatus }).where(eq(ytaConnections.id, connId));
        await tx.insert(ytaEvents).values({ workspaceId: ws, connectionId: connId, kind: "reach_failed", detail: `Impressões e CTR não atualizados: ${msg}` });
      });
    });

    // 5) Resumo para os agentes autorizados (últimos 28 dias processados).
    await this.step(jobId, "Resumo para agentes");
    c = await conn();
    await this.buildDigest(c).catch((e) => this.d.log?.error({ err: e }, "resumo do YouTube Analytics para agentes"));
    await asSystem(this.d.db, async (tx) => {
      await tx.update(ytaConnections).set({ lastSyncedAt: new Date(), lastError: null, nextSyncAt: new Date(Date.now() + DAY_MS), updatedAt: new Date() }).where(eq(ytaConnections.id, connId));
      await tx.insert(ytaEvents).values({ workspaceId: ws, connectionId: connId, kind: "synced", detail: `Sincronização concluída: ${vids.length} vídeo(s), métricas processadas até ${dataThrough ?? "—"}.` });
    });
  }

  /** Relatório de alcance: cria o job uma vez e importa os relatórios diários (substituindo dias retroativos). */
  private async syncReach(connId: string) {
    const g = this.google;
    let c = (await asSystem(this.d.db, (tx) => tx.select().from(ytaConnections).where(eq(ytaConnections.id, connId))))[0]!;
    if (!c.reachJobId) {
      const existing = await this.withToken(connId, (t) => g.reachJob(t));
      const jobId = existing ?? (await this.withToken(connId, (t) => g.createReachJob(t)));
      await asSystem(this.d.db, async (tx) => {
        await tx.update(ytaConnections).set({ reachJobId: jobId, reachStatus: "pending" }).where(eq(ytaConnections.id, connId));
        await tx.insert(ytaEvents).values({ workspaceId: c.workspaceId, connectionId: connId, kind: "reach_job", detail: existing ? "Relatório de alcance (impressões e CTR) já existente reaproveitado." : "Relatório de alcance (impressões e CTR) solicitado ao YouTube. Os primeiros dados chegam em cerca de 48 horas, com até 30 dias de histórico." });
      });
      c = { ...c, reachJobId: jobId };
    }
    const reports = (await this.withToken(connId, (t) => g.reachReports(t, c.reachJobId!, c.reachProcessedUntil ? new Date(c.reachProcessedUntil).toISOString() : undefined))).sort((x, y) => x.createTime.localeCompare(y.createTime));
    const done = new Set((await asSystem(this.d.db, (tx) => tx.select({ id: ytaReachReports.reportId }).from(ytaReachReports).where(eq(ytaReachReports.connectionId, connId)))).map((r) => r.id));
    let last = c.reachProcessedUntil ? new Date(c.reachProcessedUntil) : null;
    let imported = 0;
    for (const rep of reports.filter((r) => !done.has(r.id)).slice(0, 90)) {
      const csv = await this.withToken(connId, (t) => g.downloadReport(t, rep.downloadUrl));
      const rows = parseCsv(csv);
      const norm = normalizeCtr(rows.map((r) => Number(r.video_thumbnail_impressions_ctr || 0)));
      const day = rep.startTime.slice(0, 10);
      await asSystem(this.d.db, async (tx) => {
        // Dados retroativos (backfill) substituem o dia inteiro.
        await tx.delete(ytaReachDaily).where(and(eq(ytaReachDaily.connectionId, connId), eq(ytaReachDaily.day, day)));
        const vals = rows.filter((r) => r.video_id).map((r) => ({ workspaceId: c.workspaceId, connectionId: connId, day: r.date ? `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}` : day, youtubeVideoId: r.video_id!, impressions: Number(r.video_thumbnail_impressions || 0), ctr: norm(Number(r.video_thumbnail_impressions_ctr || 0)), reportId: rep.id }));
        for (let i = 0; i < vals.length; i += 400) await tx.insert(ytaReachDaily).values(vals.slice(i, i + 400)).onConflictDoUpdate({ target: [ytaReachDaily.connectionId, ytaReachDaily.day, ytaReachDaily.youtubeVideoId], set: { impressions: sql`excluded.impressions`, ctr: sql`excluded.ctr`, reportId: sql`excluded.report_id` } });
        await tx.insert(ytaReachReports).values({ workspaceId: c.workspaceId, connectionId: connId, reportId: rep.id, day, reportCreatedAt: new Date(rep.createTime), rows: vals.length });
      });
      imported++;
      if (!last || new Date(rep.createTime) > last) last = new Date(rep.createTime);
    }
    await asSystem(this.d.db, (tx) => tx.update(ytaConnections).set({ reachProcessedUntil: last, reachStatus: done.size + imported > 0 ? "active" : "pending" }).where(eq(ytaConnections.id, connId)));
  }

  /** Resumo compacto (últimos 28 dias processados) que os agentes autorizados recebem pelo Agent Core. */
  private async buildDigest(c: ConnRow) {
    if (!c.dataThrough) return;
    const to = c.dataThrough, from = addDays(to, -27);
    const rows = await asSystem(this.d.db, (tx) => tx.select().from(ytaDaily).where(and(eq(ytaDaily.connectionId, c.id), gte(ytaDaily.day, from), lte(ytaDaily.day, to))));
    const sum = (type: string, k: keyof DailyMetrics) => rows.filter((r) => r.contentType === type).reduce((s, r) => s + Number((r.metrics as DailyMetrics)[k] ?? 0), 0);
    const block = (type: string) => ({ views: sum(type, "views"), engagedViews: sum(type, "engagedViews"), minutes: sum(type, "estimatedMinutesWatched"), netSubscribers: sum(type, "subscribersGained") - sum(type, "subscribersLost"), likes: sum(type, "likes"), comments: sum(type, "comments"), shares: sum(type, "shares"), revenue: c.revenueStatus === "available" ? sum(type, "estimatedRevenue") : null });
    const top = await this.query(c, { startDate: from, endDate: to, metrics: ["views", "estimatedMinutesWatched", "averageViewDuration", "averageViewPercentage", "subscribersGained", "likes"], dimensions: ["video", "creatorContentType"], sort: "-views", maxResults: 50 });
    const vids = await asSystem(this.d.db, (tx) => tx.select({ id: ytaVideos.youtubeVideoId, title: ytaVideos.title, publishedAt: ytaVideos.publishedAt }).from(ytaVideos).where(eq(ytaVideos.connectionId, c.id)));
    const title = new Map(vids.map((v) => [v.id, v.title]));
    const reach = await asSystem(this.d.db, (tx) => tx.select({ video: ytaReachDaily.youtubeVideoId, impressions: sql<number>`sum(${ytaReachDaily.impressions})`, clicks: sql<number>`sum(${ytaReachDaily.impressions} * (${ytaReachDaily.ctr})::numeric)` }).from(ytaReachDaily).where(and(eq(ytaReachDaily.connectionId, c.id), gte(ytaReachDaily.day, from), lte(ytaReachDaily.day, to))).groupBy(ytaReachDaily.youtubeVideoId));
    const reachBy = new Map(reach.map((r) => [r.video, { impressions: Number(r.impressions), ctr: Number(r.impressions) ? Number(r.clicks) / Number(r.impressions) : null }]));
    const videos = rowsOf(top).map((r) => ({ id: String(r.video), title: title.get(String(r.video)) ?? String(r.video), type: String(r.creatorContentType), views: Number(r.views), minutes: Number(r.estimatedMinutesWatched), avgViewPct: Number(r.averageViewPercentage), avgViewDuration: Number(r.averageViewDuration), subscribersGained: Number(r.subscribersGained), impressions: reachBy.get(String(r.video))?.impressions ?? null, ctr: reachBy.get(String(r.video))?.ctr ?? null }));
    const published = vids.filter((v) => v.publishedAt && isoDay(new Date(v.publishedAt)) >= from).length;
    const digest = { generatedAt: new Date().toISOString(), period: { from, to }, channel: c.title, currency: c.currency, all: block("ALL"), long: block("VIDEO_ON_DEMAND"), shorts: block("SHORTS"), published, videos, reachAvailable: reach.length > 0 };
    await asSystem(this.d.db, (tx) => tx.update(ytaConnections).set({ agentDigest: digest }).where(eq(ytaConnections.id, c.id)));
  }

  async jobs(a: Actor, id: string) {
    return this.tx(a, async (tx) => {
      await this.load(tx, a, id);
      return (await tx.select().from(ytaJobs).where(eq(ytaJobs.connectionId, id)).orderBy(desc(ytaJobs.createdAt)).limit(20)).map((j) => ({ id: j.id, status: j.status, step: j.step, error: j.error, trigger: j.trigger, createdAt: iso(j.createdAt)! }));
    });
  }

  /** Para o SpySEO: métricas do PRÓPRIO canal (últimos 28 dias processados), se o compartilhamento estiver liberado. */
  async ownerMetricsFor(a: Actor, youtubeChannelId: string) {
    const c = await this.tx(a, async (tx) => (await tx.select().from(ytaConnections).where(and(eq(ytaConnections.workspaceId, a.workspaceId), eq(ytaConnections.youtubeChannelId, youtubeChannelId), ne(ytaConnections.status, "disconnected"))))[0]);
    if (!c) return null;
    if (!(c.agentAccess as Record<string, boolean>)?.spyseo) throw new AnalyticsError("forbidden", "O compartilhamento com o SpySEO está desligado nas permissões deste canal no YouTube Analytics.");
    if (!c.dataThrough) throw new AnalyticsError("conflict", "Aguarde a primeira sincronização do YouTube Analytics.");
    const to = c.dataThrough, from = addDays(to, -27);
    const t = await this.cached(c.id, a.workspaceId, `totals:${from}:${to}:ALL`, 6 * 3_600_000, async () => rowsOf(await this.query(c, { startDate: from, endDate: to, metrics: ["views", "averageViewDuration", "averageViewPercentage"] }))[0] ?? null);
    const reach = await this.tx(a, (tx) => tx.select({ impressions: sql<number>`coalesce(sum(${ytaReachDaily.impressions}),0)`, clicks: sql<number>`coalesce(sum(${ytaReachDaily.impressions} * (${ytaReachDaily.ctr})::numeric),0)`, days: sql<number>`count(distinct ${ytaReachDaily.day})` }).from(ytaReachDaily).where(and(eq(ytaReachDaily.connectionId, c.id), gte(ytaReachDaily.day, from), lte(ytaReachDaily.day, to))));
    const r = reach[0]!;
    const covered = Number(r.days) >= 28;
    return {
      period: `${from} a ${to} (YouTube Analytics${covered ? "" : "; impressões/CTR sem os 28 dias completos"})`,
      avgViewDurationSec: t ? Math.round(Number(t.averageViewDuration)) : null,
      avgViewPct: t ? Math.round(Number(t.averageViewPercentage) * 10) / 10 : null,
      impressions: covered ? Number(r.impressions) : null,
      ctrPct: covered && Number(r.impressions) ? Math.round((Number(r.clicks) / Number(r.impressions)) * 1000) / 10 : null,
    };
  }
}

