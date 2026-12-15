import { Readable } from "node:stream";
import Fastify, { type FastifyRequest } from "fastify";
import { RuntimeMetrics, instrumentApp } from "./perf";
import { PerformanceService, registerPerformanceRoutes } from "./performance";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { join } from "node:path";
import { AnthropicProvider, GeminiProvider, ManusProvider, ProviderRouter, type AIProvider, type ProviderAvailability } from "@seo-master/ai";
import { asSystem, createDb, users, withUser, workspaces, type DbConfig, type DbHandle, type QueryMonitor } from "@seo-master/db";
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { IdeaService, registerIdeaRoutes } from "@seo-master/module-ideas";
import { SigmaService, registerSigmaRoutes, registerSigmaSubscribers } from "@seo-master/module-sigma";
import { CreditService } from "@seo-master/billing";
import { AgentDirectory, MarketplaceService, StudioService, WorkflowService, registerMarketplaceRoutes, registerStudioRoutes } from "@seo-master/module-agents";
import { modelsInfo } from "@seo-master/ai";
import { ChangeHub, OutboxDispatcher } from "@seo-master/events";
import { CanvasService, registerCanvasRoutes } from "@seo-master/module-canvas";
import { TeamService, registerTeamRoutes, teamContextPort } from "@seo-master/module-teams";
import { ShortsService, registerShortsRoutes } from "@seo-master/module-shorts";
import { AgentCoreService, registerCoreRoutes } from "@seo-master/agent-core";
import { WorkspaceService, registerWorkspaceRoutes } from "@seo-master/module-workspace";
import { ChannelService, YouTubeDataClient, registerChannelRoutes } from "@seo-master/module-channels";
import { VideoStudioService, registerVisualRoutes } from "@seo-master/module-visual";
import { VoiceReviewService, VoiceScriptService, VoiceoverService, registerVoiceReviewRoutes, registerVoiceRoutes, registerVoiceScriptRoutes } from "@seo-master/module-voice";
import { KnowledgeService, registerKnowledgeRoutes, type SafeFetchDeps } from "@seo-master/module-knowledge";
import { SpyService, YouTubePublicClient, registerSpyRoutes } from "@seo-master/module-spyseo";
import { AnalyticsQueries, AnalyticsReports, AnalyticsService, registerAnalyticsRoutes, type GoogleConfig } from "@seo-master/module-analytics";
import { MarketingService, PlatformAdmins, registerMarketingRoutes } from "@seo-master/module-marketing";
import { PlansService, StripeGateway, registerPlansRoutes, registerStripeWebhook } from "@seo-master/module-plans";
import { TelegramClient, TelegramService, registerTelegramRoutes, registerTelegramWebhook } from "@seo-master/module-telegram";
import { AutomationService, registerAutomationDeviceRoutes, registerAutomationRoutes } from "@seo-master/module-automation";
import { AdminAuditLog, AdminService, Incidents, IntegrationMonitor, PlatformPolicy, Recovery, SecurityLog, SettingsService, SuspensionCache, ipHash, registerAdminRoutes } from "@seo-master/module-admin";
import { mkdirSync } from "node:fs";
import { ElevenLabsProvider, GeminiImageProvider, type ImageProvider, type TTSProvider } from "@seo-master/ai";
import type { SessionDTO } from "@seo-master/contracts";
import {
  AbuseMonitor, ActivityLog, ApprovalService, AttemptLimiter, AuthService, PrivacyService, RequestLimiter, SessionStore, SmtpMailer, normalizeOrigins, originAllowed,
  registerAccountRoutes, registerApprovalGuard, registerAuthRoutes, registerSecurityHeaders, sendRetry, type Mailer, type SecurityRouteDeps,
} from "@seo-master/module-security";
import { files as filesTable } from "@seo-master/db";
import { createDevAuth, createPasswordAuth, seedDevUsers, UnauthorizedError, type Session } from "./auth";
import { accountInfo, integrationsFor } from "./account";
import { sensitiveRoutes } from "./sensitive";
import type { Config } from "./config";
import { registerFileRoutes } from "./files";
import { FileCore } from "@seo-master/files";
import { FileService, registerFilesRoutes, registerSharedLinkRoutes } from "@seo-master/module-files";
import { LocalDiskStorage, type FileStorage, type MediaStorage } from "./storage";
import { integrationProbes } from "./integration-probes";
import { NavigationService, registerNavigationRoutes } from "./navigation";

declare module "fastify" {
  interface FastifyRequest {
    session?: Session;
  }
  interface FastifyInstance {
    perf: { metrics: RuntimeMetrics; db: QueryMonitor; pool: (() => { total: number; idle: number; waiting: number; max: number }) | null };
    sigma: SigmaService;
    voiceReview: VoiceReviewService;
    events: OutboxDispatcher;
    telegram: TelegramService;
    marketing: MarketingService;
    automation: AutomationService;
    plans: PlansService;
    admin: AdminService;
    /** Bloco 33: todas as rotas registradas (método + URL), para as varreduras de segurança e QA. */
    routeTable: ReadonlyArray<{ method: string; url: string }>;
    integrationMonitor: IntegrationMonitor;
  }
}

export type AppOverrides = { /** E-mail transacional (testes: caixa de saída em memória). */ mailer?: Mailer; ai?: AIProvider; image?: ImageProvider; tts?: TTSProvider; web?: SafeFetchDeps; /** fetch da YouTube Data API e das miniaturas públicas (testes). */ youtube?: { fetch: typeof fetch; imageFetch?: typeof fetch; apiKey?: string }; /** Google OAuth + APIs do YouTube Analytics (testes). */ google?: GoogleConfig & { encryptionKey?: string }; storage?: FileStorage; db?: DbConfig; /** Bot API do Telegram (testes: fetch simulado e sem espera entre mensagens). */ telegram?: { token?: string; fetch?: typeof fetch; mode?: "webhook" | "polling" | "off"; webhookSecret?: string; appUrl?: string; paceMs?: number }; /** Desliga o processamento automático em segundo plano (testes). */ background?: boolean; /** Automação: prazo de posse das etapas e intervalo do agendador (testes). */ automation?: { leaseSeconds?: number; schedulerMs?: number }; /** Stripe (testes: HTTP simulado e segredos de teste). */ stripe?: { secretKey?: string; webhookSecret?: string; fetch?: typeof fetch } };

export async function buildApp(config: Config, overrides: AppOverrides = {}) {
  const bootAt = new Date();
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.cookie", "req.headers.authorization", 'req.headers["x-telegram-bot-api-secret-token"]'] },
    bodyLimit: 1_000_000,
    // IP real do cliente atrás do Next (rewrite) ou de um proxy reverso confiável.
    trustProxy: config.TRUST_PROXY === "false" ? false : config.TRUST_PROXY === "loopback" ? ["127.0.0.1", "::1"] : config.TRUST_PROXY.split(",").map((v) => v.trim()),
  });

  // Registro somente leitura das rotas (usado pelas varreduras de segurança/QA; não muda o roteamento).
  const routeTable: { method: string; url: string }[] = [];
  app.addHook("onRoute", (r) => {
    for (const m of [r.method].flat()) if (m !== "HEAD") routeTable.push({ method: String(m), url: r.url });
  });
  app.decorate("routeTable", routeTable);

  const dbConfig: DbConfig =
    overrides.db ?? (config.DATABASE_URL ? { kind: "postgres", url: config.DATABASE_URL } : { kind: "pglite", dataDir: join(config.DATA_DIR, "pg"), restoreFrom: config.DB_RESTORE_FILE || undefined });
  const handle: DbHandle = await createDb(dbConfig, { slowQueryMs: config.SLOW_QUERY_MS, poolMax: config.DB_POOL_MAX });
  // Bloco 32: métricas reais do processo (rotas, memória, CPU, event loop) e consultas lentas.
  const runtimeMetrics = new RuntimeMetrics(config.SLOW_REQUEST_MS);
  instrumentApp(app, runtimeMetrics);
  app.decorate("perf", { metrics: runtimeMetrics, db: handle.monitor, pool: handle.pool ?? null });
  if (handle.restoredFrom) app.log.warn({ file: handle.restoredFrom }, "banco restaurado a partir da cópia de segurança");

  // Admin Panel (Bloco 26): configurações globais, suspensões, incidentes e política por requisição.
  // Ficam antes dos módulos porque a política vale para toda a plataforma (inclusive o Agent Core).
  const ownerUserId = config.PLATFORM_OWNER_USER_ID || null;
  const ipSalt = config.TOKEN_ENCRYPTION_KEY ?? config.DATA_DIR;
  const adminAudit = new AdminAuditLog(handle.db);
  const incidents = new Incidents(handle.db, app.log);
  const platformSettings = new SettingsService(handle.db, { maxUploadMb: config.MAX_UPLOAD_MB });
  const suspensions = new SuspensionCache(handle.db);
  const securityLog = new SecurityLog(handle.db, incidents, () => platformSettings.current.notifications.unauthorizedAlertThreshold);
  const policy = new PlatformPolicy({ db: handle.db, settings: platformSettings, suspensions, security: securityLog, ownerUserId });
  const reqIp = (req: FastifyRequest) => ipHash(req.ip, ipSalt);

  // Camada central de provedores (Bloco 29): um adaptador por API oficial, credenciais só no
  // servidor, integrações ativadas/desativadas pelo administrador (aplicado a cada chamada).
  const disabledIntegrations = () => new Set(platformSettings.current.integrations.disabled ?? []);
  const PROVIDER_INTEGRATION: Record<string, string> = { anthropic: "anthropic", google: "gemini", manus: "manus", elevenlabs: "elevenlabs" };
  const manus = new ManusProvider({ apiKey: config.MANUS_API_KEY });
  const router = new ProviderRouter({
    providers: [new AnthropicProvider({ apiKey: config.ANTHROPIC_API_KEY, model: config.SEO_MASTER_AI_MODEL }), new GeminiProvider({ apiKey: config.GEMINI_API_KEY }), manus],
    defaultModel: config.SEO_MASTER_AI_MODEL,
    disabled: () => {
      const off = disabledIntegrations();
      return Object.fromEntries(Object.entries(PROVIDER_INTEGRATION).filter(([, i]) => off.has(i)).map(([p]) => [p, "disabled"]));
    },
  });
  const ai: AIProvider = overrides.ai ?? router;
  /** Integração desativada no admin: o adaptador fica indisponível (nenhuma chamada sai). */
  const gate = <T extends { available: boolean }>(target: T, integration: string): T =>
    new Proxy(target, { get: (t, p) => (p === "available" ? t.available && !disabledIntegrations().has(integration) : Reflect.get(t, p, t)) });
  const image: ImageProvider = gate(overrides.image ?? new GeminiImageProvider({ apiKey: config.GEMINI_API_KEY }), "gemini");
  const tts: TTSProvider = gate(overrides.tts ?? new ElevenLabsProvider({ apiKey: config.ELEVENLABS_API_KEY }), "elevenlabs");
  const providerAvailability = (): ProviderAvailability => {
    const off = disabledIntegrations();
    const entry = (configured: boolean, integration: string) => ({ configured, disabledReason: off.has(integration) ? "Integração desativada pelo administrador." : null });
    return { anthropic: entry(overrides.ai ? overrides.ai.available : Boolean(config.ANTHROPIC_API_KEY), "anthropic"), google: entry(Boolean(config.GEMINI_API_KEY), "gemini"), manus: entry(Boolean(config.MANUS_API_KEY), "manus") };
  };
  const storage = overrides.storage ?? new LocalDiskStorage(join(config.DATA_DIR, "uploads"));

  // Segurança (Bloco 28): contas com senha, sessões no servidor, e-mail, aprovações e privacidade.
  const production = config.NODE_ENV === "production";
  const mailer: Mailer = overrides.mailer ?? new SmtpMailer({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE, user: config.SMTP_USER, pass: config.SMTP_PASS, from: config.SMTP_FROM });
  const sessionStore = new SessionStore(handle.db);
  const accountActivity = new ActivityLog(handle.db);
  const attempts = new AttemptLimiter(handle.db);
  const approvals = new ApprovalService(handle.db);
  // Avisos de segurança ao titular: central de notificações do workspace de cliente dele.
  const notifyUser = async (userId: string, title: string, body: string) => {
    const ws = await asSystem(handle.db, (tx) => tx.select({ id: workspaces.id }).from(workspaces).where(and(eq(workspaces.createdBy, userId), eq(workspaces.kind, "customer"))).limit(1));
    if (ws[0]) await workspace.notifications.push({ workspaceId: ws[0].id, userId, kind: "system", title, body, href: "/conta", dedupeKey: `security:${userId}:${title}:${Math.floor(Date.now() / 600_000)}` });
  };
  const authService = new AuthService({
    db: handle.db, sessions: sessionStore, limiter: attempts, activity: accountActivity, mailer,
    appUrl: (config.APP_PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, ""), appName: () => "SEO Master", salt: ipSalt,
    onSecurityEvent: (e) => securityLog.record({ kind: e.kind, severity: e.severity, userId: e.userId, ipHash: e.ipHash ?? null, detail: e.detail }),
    notify: notifyUser,
    onAccountChanged: (userId) => passwordAuth?.forget(userId),
  });
  const mode = config.AUTH_MODE;
  if (mode === "dev") await seedDevUsers(handle.db);
  const passwordAuth: ReturnType<typeof createPasswordAuth> | null = mode === "password" ? createPasswordAuth(handle.db, sessionStore) : null;
  const resolveSession = passwordAuth ?? createDevAuth(handle.db);
  // Concessão mensal de créditos do plano (idempotente; verificada no máximo uma vez por hora por workspace).
  const granted = new Map<string, number>();
  const ensureGrant = async (workspaceId: string) => {
    const last = granted.get(workspaceId) ?? 0;
    if (Date.now() - last < 3_600_000) return;
    await credits.ensurePeriodGrant(workspaceId);
    granted.set(workspaceId, Date.now());
  };

  // Créditos (plano + consumo de IA) e Marketplace: o diretório de agentes é a
  // única fonte de agentes para o Sigma (contratados, ativos e autorizados por projeto).
  const credits = new CreditService(handle.db, { ownerUserId: config.PLATFORM_OWNER_USER_ID || null });
  // Disponibilidade real de modelos: provedor implementado + credenciais configuradas.
  const directory = new AgentDirectory({ isModelAvailable: (id) => (ai.isModelAvailable ? ai.isModelAvailable(id) : modelsInfo(providerAvailability()).some((m) => m.id === id && m.available) || !ai.available) });
  // Agent Core: núcleo único de execução de todos os agentes (identidade, modelo,
  // limites, custos, falhas, memória, comunicação e tarefas). Credenciais ficam no servidor.
  const agentCoreService = new AgentCoreService({
    db: handle.db, ai, credits, resolver: directory, configured: () => ({ anthropic: ai.isModelAvailable ? ai.isModelAvailable("claude-opus-5-5") : ai.available, elevenlabs: tts.available, google: (ai.isModelAvailable?.("gemini-3.8-flash") ?? false) || image.available, manus: ai.isModelAvailable?.("manus-standard") ?? false }), log: app.log, policy: (actor, slug, kind) => policy.agentBlocked(actor.userId, slug, kind),
    // Execução de agente recusada (ferramenta/dado não autorizado ou agente bloqueado) vira evento de segurança.
    onDenied: (e) => void securityLog.record({ kind: "agent_denied", severity: "warning", userId: e.actor.userId, detail: `${e.agentSlug}: ${e.reason}` }).catch(() => undefined),
  });
  const agentCore = agentCoreService.core;
  const marketplace = new MarketplaceService({ db: handle.db, ai, credits, directory, agentCore });
  const studio = new StudioService({ db: handle.db, ai, credits, directory, storage, anthropicConfigured: ai.available, providerAvailability, agentCore });
  const workflowService = new WorkflowService({ db: handle.db, ai, credits, directory, agentCore });
  // Sinal de mudança por projeto: alimenta as atualizações em tempo real do Agent Canvas.
  const changes = new ChangeHub();
  const sigma = new SigmaService({ db: handle.db, ai, directory: marketplace.directory, credits, notify: changes.publish, teams: teamContextPort, agentCore, onStatus: (id, st) => void workspace.notifications.onSigmaStatus(id, st) }, app.log);
  const canvas = new CanvasService({ db: handle.db, sigma });
  const teams = new TeamService({ db: handle.db, ai, credits, sigma, directory: marketplace.directory, agentCore });
  // Shorts Architect: mídia pesada em streaming + render assíncrono com ffmpeg.
  const media: MediaStorage = "writeStream" in storage ? (storage as MediaStorage) : new LocalDiskStorage(join(config.DATA_DIR, "uploads"));
  // File & Storage (Bloco 30): todo envio passa pelo núcleo (tipo real, segurança, cota do plano, deduplicação, versões).
  // Avisos de segundo plano para a central de notificações (o workspace é criado logo abaixo).
  const pushNotice = (n: Parameters<WorkspaceService["notifications"]["push"]>[0]): Promise<void> => workspace.notifications.push(n);
  const fileCore = new FileCore({
    db: handle.db, storage: media, log: app.log,
    notify: (n): Promise<void> => pushNotice(n),
    quota: (tx, ws) => credits.storageQuota(tx, ws),
    clamd: config.CLAMAV_HOST ? { host: config.CLAMAV_HOST, port: config.CLAMAV_PORT } : null,
  });
  const shorts = new ShortsService({ db: handle.db, ai, credits, directory, sigma, storage: media, workDir: join(config.DATA_DIR, "work"), log: app.log, agentCore });
  // Projects & AI Workspace: projetos, conversas, arquivos, tarefas, agenda, notificações e busca.
  const workspace = new WorkspaceService({ db: handle.db, core: agentCoreService, sigma, marketplace, teams, directory, storage: media, fileCore, log: app.log });
  // Channel Architect: identidade, estratégia e diretrizes de canais (YouTube Data API oficial, se configurada).
  const channelsService = new ChannelService({ db: handle.db, core: agentCoreService, directory, storage: media, youtube: new YouTubeDataClient({ apiKey: config.YOUTUBE_API_KEY }), log: app.log });
  // Visual Production Studio: geração (Gemini/vetor), Asset Creator, composição e clipe de profundidade.
  const visual = new VideoStudioService({ db: handle.db, core: agentCoreService, credits, image, storage: media, log: app.log });
  const knowledge = new KnowledgeService({ db: handle.db, core: agentCoreService, storage: media, files: fileCore, web: overrides.web, log: app.log });
  // Nova versão reindexa as fontes do Knowledge Studio; arquivo excluído sai do índice.
  fileCore.on({
    version: (a, oldId, newId) => knowledge.onFileVersion(a, oldId, newId),
    removed: async (a, id) => { if (a) await knowledge.onFileRemoved(a, id); },
  });
  const fileService = new FileService({
    db: handle.db, core: fileCore, storage: media, appUrl: config.APP_PUBLIC_URL ?? null,
    integrations: {
      toProject: (a, projectId, fileId) => workspace.files.attach(a, projectId, [fileId]),
      toKnowledge: (a, libraryId, fileId) => knowledge.addExistingFile(a, libraryId, fileId, ""),
    },
  });
  const voice = new VoiceoverService({
    db: handle.db, tts, credits, storage: media, log: app.log, core: agentCoreService,
    integrations: { addToVideo: (a, videoId, fileId) => visual.addAudioFile(a, videoId, fileId, "narration"), addToShort: (a, shortId, fileId) => shorts.addGeneratedAudio(a, shortId, fileId) },
  });
  const voiceScripts = new VoiceScriptService({
    db: handle.db, core: agentCoreService, voice, storage: media, sigma,
    saveFile: async (a, f) => ({ fileId: (await fileService.upload(a, { stream: Readable.from(f.buf), name: f.name, mimeType: f.mimeType }, { folderId: null, projectId: f.projectId })).id }),
  });
  // Voiceover Review (Bloco 15): análise real de narrações; envios passam pelo File Manager.
  const voiceReview = new VoiceReviewService({
    db: handle.db, tts, credits, storage: media, voice, scripts: voiceScripts, core: agentCoreService, sigma, log: app.log,
    saveFile: async (a, f) => ({ fileId: (await fileService.upload(a, { stream: Readable.from(f.buf), name: f.name, mimeType: f.mimeType }, { folderId: null, projectId: f.projectId })).id }),
    uploadFile: async (a, f, projectId) => ({ fileId: (await fileService.upload(a, f, { folderId: null, projectId })).id }),
  });
  sigma.setVoiceReview({ request: async (a, projectId) => { const r = await voiceReview.requestFromSigma(a, projectId); return { id: r.id, name: r.name }; } });
  const analytics = new AnalyticsService({
    db: handle.db, core: agentCoreService, storage: media, log: app.log, workDir: join(config.DATA_DIR, "work"),
    notify: pushNotice,
    encryptionKey: overrides.google?.encryptionKey ?? config.TOKEN_ENCRYPTION_KEY,
    google: overrides.google ?? { clientId: config.GOOGLE_OAUTH_CLIENT_ID, clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET, redirectUri: config.GOOGLE_OAUTH_REDIRECT_URI },
  });
  const analyticsQueries = new AnalyticsQueries(analytics);
  const analyticsReports = new AnalyticsReports(analytics, analyticsQueries);
  const spy = new SpyService({
    db: handle.db, core: agentCoreService, storage: media, log: app.log, imageFetch: overrides.youtube?.imageFetch,
    notify: pushNotice,
    youtube: new YouTubePublicClient({ apiKey: overrides.youtube?.apiKey ?? config.YOUTUBE_API_KEY, fetch: overrides.youtube?.fetch }),
    integrations: {
      toKnowledge: (a, libraryId, title, text) => knowledge.addText(a, libraryId, { title, text, kind: "text", category: "SpySEO" }),
      askSigma: async (a, text, fileId) => ({ id: (await sigma.create(a, { text, attachmentIds: [fileId] })).id }),
      ownerMetricsFromAnalytics: (a, youtubeChannelId) => analytics.ownerMetricsFor(a, youtubeChannelId),
    },
  });
  // SEO Master Workspace (Bloco 21): o SpySEO executa tarefas de análise de concorrentes (relatório estratégico real).
  workspace.setSpyExecutor({
    available: async (a) => (await spy.list(a)).some((c) => c.lastSyncedAt),
    run: async (a, t) => {
      const synced = (await spy.list(a)).filter((c) => c.lastSyncedAt);
      if (!synced.length) throw new Error("Nenhum canal do SpySEO coletado ainda.");
      const ids = [...synced.filter((c) => c.role === "protagonist"), ...synced.filter((c) => c.role !== "protagonist")].slice(0, 6).map((c) => c.id);
      const r = await spy.createReport(a, { kind: "strategic", channelIds: ids, instructions: `${t.title}\n${t.description}`.slice(0, 1_000), projectId: t.projectId });
      const an = r.data.interpretation as { summary?: string } | null;
      return { reportId: r.id, title: r.title, summary: an?.summary ?? "Relatório estratégico gerado." };
    },
  });
  // Telegram AI (Bloco 22): bot oficial ligado aos serviços centrais. O token fica só no servidor.
  const tgToken = overrides.telegram?.token ?? config.TELEGRAM_BOT_TOKEN;
  const tgClient = tgToken ? new TelegramClient({ token: tgToken, fetch: overrides.telegram?.fetch }) : null;
  const telegram = new TelegramService(
    {
      db: handle.db, workspace, sigma, core: agentCoreService, storage: media, log: app.log, isSuspended: (id) => suspensions.has(id),
      client: tgClient,
      config: {
        token: tgToken ?? null,
        mode: overrides.telegram?.mode ?? config.TELEGRAM_MODE,
        webhookUrl: config.TELEGRAM_WEBHOOK_URL ?? null,
        webhookSecret: overrides.telegram?.webhookSecret ?? config.TELEGRAM_WEBHOOK_SECRET ?? null,
        appUrl: overrides.telegram?.appUrl ?? config.APP_PUBLIC_URL ?? null,
      },
      integrations: {
        spyChannels: async (a) => (await spy.list(a)).filter((c) => c.lastSyncedAt).map((c) => ({ name: c.title })),
        spyReport: async (a, request) => {
          const synced = (await spy.list(a)).filter((c) => c.lastSyncedAt);
          if (!synced.length) throw new Error("Nenhum canal do SpySEO coletado ainda.");
          const ids = [...synced.filter((c) => c.role === "protagonist"), ...synced.filter((c) => c.role !== "protagonist")].slice(0, 6).map((c) => c.id);
          const r = await spy.createReport(a, { kind: "strategic", channelIds: ids, instructions: request.slice(0, 1_000), projectId: null });
          const md = await spy.reportMarkdown(a, r.id);
          const an = r.data.interpretation as { summary?: string } | null;
          return { title: r.title, summary: an?.summary ?? "Relatório estratégico gerado.", markdown: typeof md === "string" ? md : (md as { body: string }).body };
        },
        channelManuals: async (a) => (await channelsService.list(a)).filter((c) => c.currentVersion || c.hasDraft).map((c) => ({ id: c.id, name: c.name })),
        channelManual: async (a, id) => {
          const m = await channelsService.markdown(a, id);
          return { name: m.name.replace(/\.md$/, ""), markdown: m.body };
        },
        moduleContext: {
          "spyseo-analyst": async (a) => {
            const chans = (await spy.list(a)).slice(0, 12);
            const reps = (await spy.reports(a)).slice(0, 5);
            if (!chans.length) return "Nenhum canal monitorado no SpySEO.";
            return [
              "Canais monitorados (dados públicos da YouTube Data API):",
              ...chans.map((c) => `- ${c.title} (${c.role === "protagonist" ? "seu canal" : "concorrente"}; nicho: ${c.niche || "—"}; última coleta: ${c.lastSyncedAt ?? "nunca"}; métricas: ${JSON.stringify(c.metrics ?? {}).slice(0, 300)})`),
              reps.length ? "Relatórios recentes:" : "",
              ...reps.map((r) => `- ${r.title} (${r.createdAt.slice(0, 10)}): ${String((r.data.interpretation as { summary?: string } | null)?.summary ?? "").slice(0, 400)}`),
            ].filter(Boolean).join("\n");
          },
          "channel-architect": async (a) => {
            const list = (await channelsService.list(a)).slice(0, 10);
            if (!list.length) return "Nenhum canal criado no Channel Architect.";
            return ["Canais no Channel Architect:", ...list.map((c) => `- ${c.name}${c.handle ? ` (@${c.handle})` : ""}: ${c.description.slice(0, 300)} — nicho ${c.niche ?? "—"}; manual ${c.currentVersion ? `v${c.currentVersion} aprovado` : c.hasDraft ? "em rascunho" : "não criado"}`)].join("\n");
          },
          "voiceover-architect": async (a) => {
            const list = (await voice.list(a)).slice(0, 10);
            if (!list.length) return "Nenhum projeto de narração no Voiceover Architect.";
            return ["Projetos de narração:", ...list.map((v) => `- ${v.name}: voz ${v.voiceName ?? "—"}; ${v.withAudio}/${v.segments} trechos com áudio; atualizado em ${v.updatedAt.slice(0, 10)}`)].join("\n");
          },
        },
      },
    },
    { paceMs: overrides.telegram?.paceMs },
  );
  app.decorate("telegram", telegram);
  // Marketing AI (Bloco 23): exclusivo dos administradores da plataforma; execuções num workspace interno.
  const platformAdmins = new PlatformAdmins(handle.db, config.PLATFORM_ADMIN_EMAILS.split(","), ownerUserId);
  // Com cadastro aberto, o e-mail do dono só vale depois de confirmado (ninguém "vira dono" cadastrando o e-mail).
  platformAdmins.setRequireVerified(mode === "password");
  platformAdmins.setAuditHook((e) => adminAudit.append({ ...e, actorLabel: e.actorUserId && e.actorLabel === e.actorUserId ? undefined : e.actorLabel }));
  const marketing = new MarketingService({ db: handle.db, ai, admins: platformAdmins, health: agentCoreService.core.health, web: overrides.web, log: app.log });
  app.decorate("marketing", marketing);
  // Desktop Automation (Bloco 24): aplicativo desktop e extensão pareados; etapas validadas no servidor.
  const automation = new AutomationService({ db: handle.db, core: agentCoreService, directory, workspace, credits, log: app.log, leaseSeconds: overrides.automation?.leaseSeconds, isSuspended: (id) => suspensions.has(id) });
  app.decorate("automation", automation);
  // Plans & Credits (Bloco 25): planos/pacotes administráveis, carteira, Stripe (Checkout + webhooks assinados).
  const plans = new PlansService({
    db: handle.db, credits, log: app.log,
    stripe: new StripeGateway({ secretKey: overrides.stripe?.secretKey ?? config.STRIPE_SECRET_KEY, webhookSecret: overrides.stripe?.webhookSecret ?? config.STRIPE_WEBHOOK_SECRET, appUrl: config.APP_PUBLIC_URL ?? "http://localhost:3000", fetch: overrides.stripe?.fetch }),
  });
  app.decorate("plans", plans);

  // Admin Panel (Bloco 26): integrações verificadas pelas APIs oficiais, recuperação e serviço.
  const integrations = new IntegrationMonitor(
    handle.db,
    integrationProbes({
      config, db: handle.db, tts: tts as never, telegram: tgClient, stripe: plans.d.stripe,
      youtube: { apiKey: overrides.youtube?.apiKey, fetch: overrides.youtube?.fetch },
      google: overrides.google ? { ...overrides.google, encryptionKey: overrides.google.encryptionKey } : { clientId: config.GOOGLE_OAUTH_CLIENT_ID, clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET, redirectUri: config.GOOGLE_OAUTH_REDIRECT_URI, encryptionKey: config.TOKEN_ENCRYPTION_KEY },
    }),
    incidents,
    { status: (id) => { const st = agentCoreService.core.health?.status(id); return st ? { state: st.state, consecutiveFailures: st.consecutiveFailures, lastError: st.lastError, retryAt: st.retryAt } : { state: "closed", consecutiveFailures: 0, lastError: null, retryAt: null }; } },
    { disabled: disabledIntegrations, isModelAvailable: (m) => (ai.isModelAvailable ? ai.isModelAvailable(m) : ai.available) },
  );
  app.decorate("integrationMonitor", integrations);
  const embedded = dbConfig.kind === "pglite" && Boolean(dbConfig.dataDir);
  if (embedded) mkdirSync(config.DATA_DIR, { recursive: true });
  const recovery = new Recovery({
    db: handle.db, dataDir: embedded ? config.DATA_DIR : null, audit: adminAudit, incidents, settings: platformSettings,
    expireHolds: () => credits.expireHolds(), dump: embedded ? handle.dump : undefined, bootAt,
  });
  // Navegação global (Bloco 31): pesquisa unificada, preferências, atividades e painel.
  const navigation = new NavigationService({
    db: handle.db, workspace, marketplace, studio, teams, files: fileService, knowledge, channels: channelsService, spy,
    admin: (userId) => platformAdmins.dto(userId),
    isOwner: async (userId) => Boolean(ownerUserId && ownerUserId === userId) || Boolean((await platformAdmins.of(userId))?.principal),
    credits: (a) => withUser(handle.db, a.userId, (tx) => marketplace.credits(tx, a)),
    disabledModules: () => platformSettings.publicDTO().disabledModules ?? [],
    agentName: (slug) => agentCoreService.name(slug),
    configured: {
      analytics: Boolean(overrides.google ?? (config.GOOGLE_OAUTH_CLIENT_ID && config.GOOGLE_OAUTH_CLIENT_SECRET && config.GOOGLE_OAUTH_REDIRECT_URI && config.TOKEN_ENCRYPTION_KEY)),
      telegram: Boolean(tgToken) && (overrides.telegram?.mode ?? config.TELEGRAM_MODE) !== "off",
    },
    log: app.log,
  });
  const adminService = new AdminService({ db: handle.db, admins: platformAdmins, audit: adminAudit, incidents, security: securityLog, settings: platformSettings, suspensions, integrations, recovery, plans, ownerUserId, startedAt: bootAt });
  app.decorate("admin", adminService);
  const performance = new PerformanceService({
    db: handle.db, metrics: runtimeMetrics, queries: handle.monitor, pool: handle.pool ?? null, dataDir: config.DATA_DIR,
    embeddedDb: dbConfig.kind === "pglite", integrations, admins: platformAdmins, audit: adminAudit,
  });
  const privacy = new PrivacyService({
    db: handle.db, storage: media, activity: accountActivity, sessions: sessionStore, log: app.log,
    onEvent: async (e) => {
      passwordAuth?.forget(e.userId);
      await securityLog.record({ kind: e.kind, severity: "info", userId: e.userId, detail: e.detail });
    },
  });
  // Retenção e exclusão definitiva (LGPD): sessões, tokens, limites, atividade, exportações, registros fiscais
  // vencidos e conteúdo de arquivos que estão na lixeira há mais de 30 dias.
  const retention = async () => {
    await sessionStore.purge();
    await authService.purge();
    await attempts.purge();
    await accountActivity.purge();
    await approvals.expire();
    await approvals.purge();
    await privacy.purge();
    // Lixeira com mais de 30 dias: exclusão definitiva com contagem de referências (conteúdo idêntico compartilhado).
    await fileCore.purgeExpired();
    await fileService.expireUploads();
  };
  const retentionTimer = overrides.background === false ? null : setInterval(() => void retention().catch((err) => app.log.error({ err }, "segurança: retenção")), 6 * 3_600_000);
  retentionTimer?.unref();
  // Falhas críticas avisam os administradores (central de notificações do workspace de cliente de cada um).
  incidents.setNotifier(async (nt) => {
    for (const a of await platformAdmins.list()) {
      const ws = await asSystem(handle.db, (tx) => tx.select({ id: workspaces.id }).from(workspaces).where(and(eq(workspaces.createdBy, a.userId), eq(workspaces.kind, "customer"))).limit(1));
      if (ws[0]) await workspace.notifications.push({ workspaceId: ws[0].id, userId: a.userId, kind: "system", title: nt.title, body: nt.body, href: nt.href, dedupeKey: `${nt.dedupeKey}:${a.userId}` });
    }
  }, () => platformSettings.current.notifications.notifyAdminsOnCritical);
  // Configurações e suspensões valem desde a primeira requisição (também nos testes).
  app.addHook("onReady", async () => {
    await platformSettings.load();
    await suspensions.reload();
  });
  let integrationTimer: NodeJS.Timeout | null = null;
  const billingTimer = overrides.background === false ? null : setInterval(() => void plans.maintenance().catch((err) => app.log.error({ err }, "plans: manutenção")), 10 * 60_000);
  billingTimer?.unref();
  const events = new OutboxDispatcher(handle.db, app.log);
  registerSigmaSubscribers(events, sigma);
  app.decorate("sigma", sigma);
  app.decorate("voiceReview", voiceReview);
  app.decorate("events", events);
  if (overrides.background !== false) {
    app.addHook("onReady", async () => {
      // Recuperação após falhas críticas: detecta queda anterior; os módulos retomam o próprio trabalho e
      // a recuperação central fecha o que ficou preso (execuções, reservas), verifica auditoria e disco.
      recovery.detectUncleanShutdown();
      events.start();
      const resumed = await sigma.runner.resumeAll();
      const jobs = await shorts.runner.resumeAll();
      const coreTasks = await agentCoreService.tasks.resumeAll();
      const chats = await workspace.conversations.recover();
      const visualJobs = await visual.resumeAll();
      if (visualJobs) app.log.info({ visualJobs }, "trabalhos visuais retomados");
      const kbJobs = await knowledge.resumeAll();
      if (kbJobs) app.log.info({ kbJobs }, "processamento de fontes retomado");
      const voiceJobs = await voice.resumeAll();
      const reviews = await voiceReview.resumeAll();
      if (reviews) app.log.info({ reviews }, "revisões de narração retomadas");
      const spyJobs = await spy.resumeAll();
      if (spyJobs) app.log.info({ spyJobs }, "coletas do SpySEO retomadas");
      spy.startScheduler();
      const ytaJobs = await analytics.resumeAll();
      if (ytaJobs) app.log.info({ ytaJobs }, "sincronizações do YouTube Analytics retomadas");
      analytics.startScheduler();
      workspace.notifications.startScheduler();
      await telegram.start();
      await platformAdmins.sync();
      await marketing.resume();
      marketing.startScheduler();
      const autoJobs = await automation.resume();
      if (autoJobs) app.log.info({ autoJobs }, "automações retomadas após reinício");
      automation.startScheduler(overrides.automation?.schedulerMs);
      if (voiceJobs) app.log.info({ voiceJobs }, "trabalhos de voz retomados");
      if (chats) app.log.info({ chats }, "gerações de conversas interrompidas pelo reinício marcadas para nova tentativa");
      if (coreTasks) app.log.info({ coreTasks }, "tarefas do Agent Core retomadas");
      if (jobs) app.log.info({ jobs }, "tarefas do Shorts retomadas");
      if (resumed) app.log.info({ resumed }, "projetos do Sigma retomados");
      const step = (step: string, label: string, n: number) => recovery.addBootStep({ step, label, ok: true, affected: n, detail: n ? `${n} retomado(s) após o reinício.` : "Nada pendente." });
      step("sigma", "Projetos do Sigma", resumed);
      step("shorts", "Trabalhos do Shorts", jobs);
      step("core_tasks", "Tarefas do Agent Core", coreTasks);
      step("conversations", "Conversas interrompidas", chats);
      step("visual", "Trabalhos visuais", visualJobs);
      step("knowledge", "Processamento de fontes", kbJobs);
      step("voice", "Trabalhos de voz", voiceJobs);
      step("spyseo", "Coletas do SpySEO", spyJobs);
      step("analytics", "Sincronizações do YouTube Analytics", ytaJobs);
      step("automation", "Automações", autoJobs);
      const fileJobs = await fileCore.resume();
      step("files", "Processamento de arquivos", fileJobs);
      const boot = await recovery.run("boot");
      if (boot && !boot.ok) app.log.warn({ results: boot.results.filter((r) => !r.ok) }, "recuperação no início com falhas");
      recovery.start(app.log);
      // Verificação automática das integrações (intervalo nas configurações; 0 = desligada).
      const tick = async () => {
        const min = platformSettings.current.integrations.autoCheckMinutes;
        if (min > 0) await integrations.checkAll(null).catch((err) => app.log.error({ err }, "verificação de integrações"));
      };
      let last = 0;
      integrationTimer = setInterval(() => {
        const min = platformSettings.current.integrations.autoCheckMinutes;
        if (min > 0 && Date.now() - last >= min * 60_000) { last = Date.now(); void tick(); }
      }, 60_000);
      integrationTimer.unref();
    });
  }
  // Encerramento ordenado: para eventos, espera o motor e só então fecha o banco.
  app.addHook("onClose", async () => {
    fileCore.stop();
    if (billingTimer) clearInterval(billingTimer);
    if (retentionTimer) clearInterval(retentionTimer);
    await privacy.idle();
    if (integrationTimer) clearInterval(integrationTimer);
    await events.stop();
    await sigma.runner.idle();
    await workflowService.idle();
    await shorts.runner.idle();
    await agentCoreService.tasks.idle();
    await workspace.idle();
    await visual.idle();
    await voice.idle();
    spy.stopScheduler();
    await spy.idle();
    analytics.stopScheduler();
    workspace.notifications.stopScheduler();
    await telegram.stop();
    await telegram.idle();
    marketing.stop();
    await marketing.idle();
    automation.stop();
    await automation.idle();
    await analytics.idle();
    await knowledge.idle();
    await handle.close();
    recovery.markCleanShutdown();
  });

  // Último acesso (no máximo uma gravação a cada 5 minutos por usuário).
  const seen = new Map<string, number>();
  const touchLastSeen = (userId: string) => {
    const t = seen.get(userId) ?? 0;
    if (Date.now() - t < 300_000) return;
    seen.set(userId, Date.now());
    void asSystem(handle.db, (tx) => tx.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, userId))).catch(() => undefined);
  };

  await app.register(cookie);
  registerSecurityHeaders(app, { production });

  // CSRF: métodos que mudam estado só com Origin/Sec-Fetch-Site da própria aplicação. Clientes com
  // token Bearer (dispositivos) e webhooks assinados não usam o cookie de sessão.
  const allowedOrigins = normalizeOrigins([config.APP_PUBLIC_URL, config.WEB_ORIGINS]);
  const authIpLimiter = new RequestLimiter(60, 60_000);
  // Rotas que não usam a sessão do navegador (autenticadas por código de uso único): o pareamento
  // da extensão vem da origem chrome-extension:// e não carrega cookie — sem risco de CSRF.
  const cookieless = new Set(["/api/automation/pair"]);
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    if (!req.headers.authorization && !cookieless.has(req.url.split("?")[0]!) && !originAllowed(req, allowedOrigins)) {
      void securityLog.record({ kind: "csrf_rejected", severity: "warning", method: req.method, path: req.url.split("?")[0], status: 403, ipHash: reqIp(req), detail: `Origem recusada: ${String(req.headers.origin ?? req.headers["sec-fetch-site"] ?? "?").slice(0, 120)}` }).catch(() => undefined);
      return reply.code(403).send({ error: { code: "csrf_rejected", message: "Origem da requisição não permitida." } });
    }
    if (req.url.startsWith("/api/auth/")) {
      const r = authIpLimiter.take(reqIp(req) ?? req.ip);
      if (!r.allowed) return sendRetry(reply, r.retryAfterSec);
    }
  });

  // Monitor de abuso: limite por sessão e pausa temporária para varredura de IDs (403/404 em série).
  const abuse = new AbuseMonitor({
    perMinute: config.ABUSE_REQUESTS_PER_MINUTE, writesPerMinute: config.ABUSE_WRITES_PER_MINUTE, denialThreshold: config.ABUSE_DENIALS_PER_WINDOW, denialWindowMs: 5 * 60_000, coolDownMs: 5 * 60_000,
    onEvent: (e) => {
      void securityLog.record({ kind: e.kind, severity: "warning", userId: e.userId, method: e.method, path: e.path, status: e.status, ipHash: e.ipHash, detail: e.detail }).catch(() => undefined);
      if (e.userId) void accountActivity.record(e.userId, "suspicious_activity", e.detail, { ipHash: e.ipHash }).catch(() => undefined);
    },
  });

  const meta = (req: FastifyRequest) => ({ ipHash: reqIp(req), userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) });
  const securityDeps: SecurityRouteDeps = {
    auth: authService, sessions: sessionStore, activity: accountActivity, approvals, privacy, mode, secureCookie: production, meta,
    who: (req) => ({ userId: req.session!.userId, workspaceId: req.session!.workspaceId, session: req.session!.auth }),
    isOwner: async (userId) => Boolean(ownerUserId && ownerUserId === userId) || Boolean((await platformAdmins.of(userId))?.principal),
    account: (userId) => accountInfo(handle.db, userId),
    integrations: (w) => integrationsFor(handle.db, w),
  };
  // Autenticação pública (cadastro, login, recuperação, verificação): fora da sessão.
  registerAuthRoutes(app, securityDeps);
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  // Saúde e prontidão (Bloco 34): sem login e sem detalhes internos (versões, caminhos, contagens).
  // /api/health = processo vivo (reinício automático). /api/ready = banco responde e o diretório de
  // dados aceita escrita (balanceador e monitor externo). Detalhes ficam em Admin → Desempenho.
  // A etapa só é informada fora da produção (a interface mostra a faixa "ambiente de homologação").
  const stage = config.DEPLOY_STAGE === "homologacao" ? { stage: "homologacao" as const } : {};
  app.get("/api/health", async (_req, reply) => reply.header("cache-control", "no-store").send({ status: "ok", ...stage }));
  app.get("/api/ready", async (_req, reply) => {
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
    const checks: Record<string, "ok" | "falhou"> = { database: "ok", storage: "ok" };
    try {
      await within(handle.db.execute(sql`select 1`));
    } catch (e) {
      checks.database = "falhou";
      app.log.error({ err: (e as Error).message }, "prontidão: banco indisponível");
    }
    try {
      const probe = join(config.DATA_DIR, `.ready-${process.pid}`);
      await within(mkdir(config.DATA_DIR, { recursive: true }).then(() => writeFile(probe, "ok")).then(() => rm(probe, { force: true })));
    } catch (e) {
      checks.storage = "falhou";
      app.log.error({ err: (e as Error).message }, "prontidão: diretório de dados sem escrita");
    }
    const ok = checks.database === "ok" && checks.storage === "ok";
    return reply.code(ok ? 200 : 503).header("cache-control", "no-store").send({ status: ok ? "ready" : "unavailable", checks, database: dbConfig.kind === "postgres" ? "postgres" : "embedded" });
  });

  // Webhook do Telegram: fora da autenticação da plataforma, protegido pelo segredo do setWebhook.
  registerTelegramWebhook(app, { service: telegram });
  // Dispositivos da automação: autenticados por token Bearer (fora da sessão por cookie).
  registerAutomationDeviceRoutes(app, { service: automation });
  // Links de compartilhamento de arquivos: públicos (sem sessão), com validade, revogação e limite por IP.
  const sharedLinkLimiter = new RequestLimiter(120, 60_000);
  await app.register(async (pub) => registerSharedLinkRoutes(pub, { service: fileService, limiter: async (req) => sharedLinkLimiter.take(reqIp(req) ?? req.ip).allowed }), { prefix: "/api" });
  // Webhook do Stripe: fora da sessão, verificado pela assinatura (corpo bruto).
  registerStripeWebhook(app, { service: plans });

  await app.register(
    async (api) => {
      api.addHook("preHandler", async (req, reply) => {
        try {
          req.session = await resolveSession(req);
          const wait = abuse.before(req.session.userId, req.method);
          if (wait) return sendRetry(reply, wait);
          // Política da plataforma no servidor: suspensão, manutenção, módulos/agentes desativados, envio.
          const path = req.url.replace(/^\/api/, "").split("?")[0]!;
          const denied = policy.check({ userId: req.session.userId, method: req.method, path, contentType: req.headers["content-type"], contentLength: Number(req.headers["content-length"] ?? 0), ipHash: reqIp(req) });
          if (denied && (denied.code === "maintenance" || denied.code === "module_disabled") && (await platformAdmins.of(req.session.userId))) {
            /* administradores mantêm o acesso para operar a plataforma */
          } else if (denied) return reply.code(denied.status).send({ error: { code: denied.code, message: denied.message } });
          touchLastSeen(req.session.userId);
          await ensureGrant(req.session.workspaceId);
        } catch (e) {
          if (e instanceof UnauthorizedError) return reply.code(401).send({ error: { code: "unauthorized", message: "Sua sessão terminou. Entre de novo." } });
          throw e;
        }
      });
      const getSession = (req: FastifyRequest) => req.session!;
      // Operações sensíveis: o servidor descreve, o titular aprova (senha quando exigido) e só então executa.
      registerApprovalGuard(api, {
        service: approvals, routes: sensitiveRoutes(handle.db, platformAdmins),
        who: (req) => (req.session ? { userId: req.session.userId, workspaceId: req.session.workspaceId } : null),
        hasPassword: (userId) => (mode === "password" ? authService.hasPassword(userId) : Promise.resolve(false)),
        record: (userId, kind, detail, req) => {
          if (kind !== "approval_requested") void accountActivity.record(userId, kind, detail, meta(req)).catch(() => undefined);
        },
      });
      api.addHook("onResponse", async (req, reply) => {
        if (req.session) abuse.after(req.session.userId, { userId: req.session.userId, ipHash: reqIp(req), path: req.url.split("?")[0]!, method: req.method, status: reply.statusCode });
      });
      // Tentativas de acesso administrativo sem permissão viram eventos de segurança.
      api.addHook("onResponse", async (req, reply) => {
        if (reply.statusCode === 403 && req.session && /^\/api\/(admin|marketing\/admin)(\/|$)/.test(req.url))
          await securityLog.record({ kind: "unauthorized_admin_access", severity: "warning", userId: req.session.userId, method: req.method, path: req.url.split("?")[0], status: 403, ipHash: reqIp(req) });
      });

      api.get("/session", async (req): Promise<SessionDTO> => {
        const s = getSession(req);
        const c = await withUser(handle.db, s.userId, (tx) => marketplace.credits(tx, s));
        return {
          user: { id: s.userId, name: s.name, email: s.email }, workspace: { id: s.workspaceId, name: s.workspaceName }, aiConfigured: ai.available, credits: { balance: c.balance, plan: c.plan.name },
          platformAdmin: await platformAdmins.dto(s.userId), platform: platformSettings.publicDTO(),
          account: { mode, emailVerified: s.emailVerified, emailAvailable: authService.emailAvailable, owner: await securityDeps.isOwner(s.userId) },
        };
      });
      registerAccountRoutes(api, securityDeps);
      registerNavigationRoutes(api, { service: navigation, getSession });
      registerFileRoutes(api, { db: handle.db, storage, core: fileCore, getSession });
      registerFilesRoutes(api, { service: fileService, getActor: getSession, quota: (a) => withUser(handle.db, a.userId, (tx) => credits.storageQuota(tx, a.workspaceId)) });
      registerIdeaRoutes(api, { service: new IdeaService({ db: handle.db, ai, files: storage, credits, agentCore }), getActor: getSession });
      registerMarketplaceRoutes(api, { service: marketplace, getActor: getSession });
      registerStudioRoutes(api, { studio, workflows: workflowService, getActor: getSession });
      registerSigmaRoutes(api, { service: sigma, getActor: getSession });
      registerCanvasRoutes(api, { service: canvas, hub: changes, getActor: getSession });
      registerTeamRoutes(api, { service: teams, getActor: getSession });
      registerShortsRoutes(api, { service: shorts, getActor: getSession });
      registerCoreRoutes(api, { service: agentCoreService, db: handle.db, getActor: getSession });
      registerWorkspaceRoutes(api, { service: workspace, getActor: getSession });
      registerChannelRoutes(api, { service: channelsService, getActor: getSession });
      registerVisualRoutes(api, { service: visual, getActor: getSession });
      registerVoiceRoutes(api, { service: voice, getActor: getSession });
      registerVoiceScriptRoutes(api, { service: voiceScripts, getActor: getSession });
      registerVoiceReviewRoutes(api, { service: voiceReview, getActor: getSession });
      registerKnowledgeRoutes(api, { service: knowledge, getActor: getSession });
      registerSpyRoutes(api, { service: spy, getActor: getSession });
      registerAnalyticsRoutes(api, { service: analytics, queries: analyticsQueries, reports: analyticsReports, getActor: getSession });
      registerTelegramRoutes(api, { service: telegram, getActor: getSession });
      registerAutomationRoutes(api, { service: automation, getActor: getSession });
      registerMarketingRoutes(api, { service: marketing, admins: platformAdmins, getUserId: (req) => getSession(req).userId });
      registerPlansRoutes(api, { service: plans, getActor: getSession, requireAdmin: (userId) => platformAdmins.require(userId, "billing"), ownerUserId });
      registerAdminRoutes(api, { service: adminService, getUserId: (req) => getSession(req).userId, ipHash: reqIp });
      // Admin → Desempenho (Bloco 32): métricas reais do processo, banco, filas, armazenamento e custos.
      registerPerformanceRoutes(api, { service: performance, admins: platformAdmins, audit: adminAudit, getUserId: (req) => getSession(req).userId });
    },
    { prefix: "/api" },
  );

  app.setErrorHandler((error, req, reply) => {
    req.log.error({ err: error }, "erro não tratado");
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) void incidents.record({ severity: "error", source: "api", code: (error as { code?: string }).code ?? "internal_error", message: `${req.method} ${req.routeOptions?.url ?? req.url.split("?")[0]}: ${(error as Error).message}` });
    reply.code(status).send({
      error: { code: status >= 500 ? "internal_error" : "bad_request", message: status >= 500 ? "Erro interno." : (error as Error).message },
    });
  });

  return app;
}
