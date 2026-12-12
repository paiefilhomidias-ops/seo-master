import { and, desc, gte, inArray, sql } from "drizzle-orm";
import { asSystem, integrationChecks, platformIncidents, type Database } from "@seo-master/db";
import { ELEVEN_STT_MODEL, GEMINI_IMAGE_MODEL, MODEL_CATALOG, PROVIDERS, ttsPricePerM } from "@seo-master/ai";
import { INTEGRATIONS, TOGGLEABLE_INTEGRATIONS, type IntegrationDTO, type IntegrationId, type IntegrationModelDTO, type IntegrationState } from "@seo-master/contracts";
import type { Incidents } from "./incidents";
import { mask, redactText } from "./sanitize";

/** Verificação real e leve (sem custo de geração): lança erro se a integração falhar. */
export type Probe = (signal: AbortSignal) => Promise<{ detail: string; degraded?: boolean }>;
export type IntegrationDef = { configured: boolean; secret?: string | null; probe?: Probe };
export type CircuitPort = { status(providerId: string): { state: string; consecutiveFailures: number; lastError: string | null; retryAt: string | null } };

type Meta = { name: string; purpose: string; requirements: string[]; notes: string; usageProvider?: string; providerId?: string; category: IntegrationDTO["category"]; auth?: string; api?: string; limits?: string; costs?: string };
const META: Record<IntegrationId, Meta> = {
  anthropic: { name: "Claude (Anthropic)", purpose: "Sigma, agentes textuais e analíticos, chats, revisão e documentos.", requirements: ["ANTHROPIC_API_KEY"], notes: "Verificação: lista de modelos da API (sem gerar texto). Custo estimado pela tabela de preços; o valor cobrado vem da fatura.", usageProvider: "anthropic", providerId: "anthropic", category: "ai" },
  gemini: { name: "Gemini (Google)", purpose: "Imagens, thumbnails, logos e banners (Visual Studio); análise de imagens e PDFs pelos modelos Flash.", requirements: ["GEMINI_API_KEY"], notes: "Verificação: lista de modelos da API (sem gerar conteúdo). Só o modelo de imagem gera imagens.", usageProvider: "google", providerId: "google", category: "ai" },
  elevenlabs: { name: "ElevenLabs", purpose: "Narrações (VoiceScript, Voiceover Architect, Sentence Sync), vozes e transcrição (Voiceover Review).", requirements: ["ELEVENLABS_API_KEY"], notes: "Verificação: assinatura da conta (mostra a cota de caracteres informada pela própria ElevenLabs). Sem clonagem de voz.", usageProvider: "elevenlabs", providerId: "elevenlabs", category: "ai" },
  manus: { name: "Manus AI", purpose: "Pesquisa aprofundada assíncrona: concorrentes, mercado, estratégias de SEO e relatórios.", requirements: ["MANUS_API_KEY"], notes: "Verificação: task.list da API oficial v2 (sem criar tarefa nem gastar créditos). O consumo é medido em créditos Manus; o custo em dólar é confirmado na conta Manus.", usageProvider: "manus", providerId: "manus", category: "ai" },
  youtube_data: { name: "YouTube Data API", purpose: "Dados públicos de canais (SpySEO, Channel Architect, SEO e Research).", requirements: ["YOUTUBE_API_KEY"], notes: "Verificação: consulta de 1 unidade de cota. O consumo mostrado é a cota usada registrada pelo SpySEO.", category: "data", auth: "Chave de API (parâmetro key) — somente dados públicos.", api: "YouTube Data API v3", limits: "10.000 unidades de cota/dia por projeto (padrão); search.list custa 100 unidades.", costs: "Sem tarifa por uso (cota gratuita do Google Cloud)." },
  youtube_analytics: { name: "YouTube Analytics API", purpose: "Métricas privadas dos canais conectados por OAuth.", requirements: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY"], notes: "Cada usuário autoriza o próprio canal; a verificação confere a configuração e as sincronizações recentes (não usa tokens de usuários).", category: "data", auth: "OAuth 2.0 com PKCE e estado; escopos somente leitura (yt-analytics.readonly, youtube.readonly; receita só com yt-analytics-monetary.readonly).", api: "YouTube Analytics API v2 + YouTube Data API v3 (canal autorizado)", limits: "Cotas do projeto Google Cloud; cada usuário pode revogar o acesso.", costs: "Sem tarifa por uso." },
  telegram: { name: "Telegram (Bot API)", purpose: "Bot oficial: chat com agentes, aprovações e avisos.", requirements: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_URL", "TELEGRAM_WEBHOOK_SECRET"], notes: "Verificação: getMe da Bot API.", category: "messaging", auth: "Token do bot (servidor) + webhook com segredo; vínculo de conta por código de uso único.", api: "Telegram Bot API", limits: "~30 mensagens/s no total e 1/s por conversa (limites do Telegram).", costs: "Sem tarifa." },
  stripe: { name: "Stripe", purpose: "Pagamentos, assinaturas e faturas.", requirements: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "APP_PUBLIC_URL"], notes: "Verificação: saldo da conta (leitura). Os eventos vêm pelo webhook assinado.", category: "payments", auth: "Chave secreta (servidor) + assinatura do webhook.", api: "Stripe API", limits: "Limites de taxa da conta Stripe.", costs: "Tarifas por transação da Stripe." },
  storage: { name: "Armazenamento de arquivos", purpose: "Uploads, mídias, renderizações e cópias de segurança.", requirements: ["DATA_DIR"], notes: "Disco local do servidor: gravação/leitura de teste e espaço livre.", category: "infrastructure", auth: "—", api: "Disco local", limits: "Espaço livre do disco.", costs: "—" },
  notebooklm: { name: "NotebookLM", purpose: "Consulta a fontes e pesquisa fundamentada.", requirements: [], notes: "Pendente: a única API oficial (NotebookLM Enterprise, Google Cloud, v1alpha) só gerencia cadernos e fontes — não há endpoint de consulta. Nada é chamado nem simulado; a base nativa é o SEO Knowledge Studio.", providerId: "notebooklm", category: "knowledge" },
};

/** Integrações sem adaptador oficial adequado: sempre "não integrada". */
const NOT_INTEGRATED = new Set<IntegrationId>(["notebooklm"]);
const TOGGLEABLE = new Set<string>(TOGGLEABLE_INTEGRATIONS);

export type MonitorOptions = {
  /** Integrações desativadas pelo administrador. */
  disabled?: () => Set<string>;
  /** Disponibilidade real de um modelo de texto (roteador de provedores). */
  isModelAvailable?: (model: string) => boolean;
};

/** Estado real das integrações: configuração, verificações, último uso, erros e circuito. */
export class IntegrationMonitor {
  constructor(private readonly db: Database, private readonly defs: Partial<Record<IntegrationId, IntegrationDef>>, private readonly incidents: Incidents, private readonly circuit?: CircuitPort, private readonly opts: MonitorOptions = {}) {}

  private disabled(id: IntegrationId) {
    return TOGGLEABLE.has(id) && Boolean(this.opts.disabled?.().has(id));
  }

  /** Modelos/serviços do provedor com capacidades e disponibilidade real. */
  private models(id: IntegrationId, configured: boolean): IntegrationModelDTO[] {
    const pid = META[id].providerId;
    if (!pid) return [];
    const on = configured && !this.disabled(id);
    const text: IntegrationModelDTO[] = MODEL_CATALOG.filter((m) => m.providerId === pid && m.implemented).map((m) => ({
      id: m.id, label: m.label, capabilities: [...m.capabilities], available: on && (this.opts.isModelAvailable ? this.opts.isModelAvailable(m.id) : true),
      inputPerM: m.longRunning ? null : m.inputPerM, outputPerM: m.longRunning ? null : m.outputPerM, unit: m.longRunning ? "créditos Manus" : "US$ / 1M tokens",
    }));
    if (id === "gemini") text.push({ id: GEMINI_IMAGE_MODEL.id, label: GEMINI_IMAGE_MODEL.label, capabilities: ["image_generation", "image_edit", "references"], available: on, inputPerM: GEMINI_IMAGE_MODEL.inputPerM, outputPerM: GEMINI_IMAGE_MODEL.outputPerM, unit: "US$ / 1M tokens" });
    if (id === "elevenlabs")
      text.push(
        { id: "eleven_multilingual_v2", label: "Multilingual v2 / v3", capabilities: ["voice_generation"], available: on, inputPerM: ttsPricePerM("eleven_multilingual_v2"), outputPerM: null, unit: "US$ / 1M caracteres" },
        { id: "eleven_flash_v2_5", label: "Flash / Turbo v2.5", capabilities: ["voice_generation"], available: on, inputPerM: ttsPricePerM("eleven_flash_v2_5"), outputPerM: null, unit: "US$ / 1M caracteres" },
        { id: ELEVEN_STT_MODEL, label: "Scribe (transcrição)", capabilities: ["speech_to_text"], available: on, inputPerM: ttsPricePerM(ELEVEN_STT_MODEL), outputPerM: null, unit: "US$ / 1M segundos" },
      );
    return text;
  }

  async check(id: IntegrationId, userId: string | null): Promise<{ state: IntegrationState; detail: string; error: string | null; latencyMs: number | null }> {
    const def = this.defs[id];
    let res: { state: IntegrationState; detail: string; error: string | null; latencyMs: number | null };
    if (NOT_INTEGRATED.has(id) || !def) res = { state: "not_integrated", detail: META[id].notes, error: null, latencyMs: null };
    else if (this.disabled(id)) res = { state: "disabled", detail: "Desativada pelo administrador: nenhuma chamada é feita ao provedor.", error: null, latencyMs: null };
    else if (!def.configured) res = { state: "not_configured", detail: `Falta configurar: ${META[id].requirements.join(", ")}.`, error: null, latencyMs: null };
    else if (!def.probe) res = { state: "ok", detail: "Configurado (sem verificação remota disponível).", error: null, latencyMs: null };
    else {
      const t0 = Date.now();
      try {
        const r = await def.probe(AbortSignal.timeout(15_000));
        res = { state: r.degraded ? "degraded" : "ok", detail: redactText(r.detail).slice(0, 500), error: null, latencyMs: Date.now() - t0 };
      } catch (e) {
        res = { state: "down", detail: "A verificação falhou.", error: redactText(e instanceof Error ? e.message : String(e)).slice(0, 500), latencyMs: Date.now() - t0 };
        await this.incidents.record({ severity: "error", source: `integration:${id}`, code: "check_failed", message: `${META[id].name}: ${res.error}` });
      }
    }
    await asSystem(this.db, (tx) => tx.insert(integrationChecks).values({ provider: id, state: res.state, latencyMs: res.latencyMs, detail: res.detail, error: res.error, checkedBy: userId }));
    return res;
  }

  async checkAll(userId: string | null) {
    const out: Record<string, IntegrationState> = {};
    for (const id of INTEGRATIONS) out[id] = (await this.check(id, userId)).state;
    return out;
  }

  /** Último uso e consumo registrados pelos próprios módulos (sem chamar as APIs). */
  private async usage(): Promise<Partial<Record<IntegrationId, { lastUsedAt: string | null; operations: number; estimatedUsd: number | null; units?: { unit: string; amount: number } | null }>>> {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    return asSystem(this.db, async (tx) => {
      const q = async (s: ReturnType<typeof sql>) => ((await tx.execute(s)) as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? {};
      const ai = ((await tx.execute(sql`select provider, max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops, coalesce(sum(cost_micro_usd) filter (where created_at >= ${since}), 0)::bigint as micro, max(provider_unit) as unit, coalesce(sum(provider_units) filter (where created_at >= ${since}), 0)::float as units from usage_events where provider in ('anthropic','google','elevenlabs','manus') group by provider`)) as unknown as { rows: { provider: string; last: string | Date | null; ops: number; micro: string | number; unit: string | null; units: number }[] }).rows ?? [];
      const ai1 = (p: string) => { const r = ai.find((x) => x.provider === p); return r ? { lastUsedAt: r.last ? new Date(r.last).toISOString() : null, operations: Number(r.ops), estimatedUsd: Number(r.micro) / 1e6, units: r.unit ? { unit: r.unit, amount: Number(r.units) } : null } : { lastUsedAt: null, operations: 0, estimatedUsd: 0, units: null }; };
      const yt = await q(sql`select max(day) as last, coalesce(sum(units) filter (where day >= ${since.slice(0, 10)}), 0)::int as ops from spy_quota`);
      const yta = await q(sql`select max(coalesce(finished_at, created_at)) as last, count(*) filter (where created_at >= ${since})::int as ops from yta_jobs`);
      const tg = await q(sql`select max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops from telegram_messages`);
      const st = await q(sql`select max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops from billing_webhook_events`);
      const d = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
      return {
        anthropic: ai1("anthropic"), gemini: ai1("google"), elevenlabs: ai1("elevenlabs"), manus: ai1("manus"),
        youtube_data: { lastUsedAt: yt.last ? `${yt.last}T00:00:00.000Z` : null, operations: Number(yt.ops ?? 0), estimatedUsd: null },
        youtube_analytics: { lastUsedAt: d(yta.last), operations: Number(yta.ops ?? 0), estimatedUsd: null },
        telegram: { lastUsedAt: d(tg.last), operations: Number(tg.ops ?? 0), estimatedUsd: null },
        stripe: { lastUsedAt: d(st.last), operations: Number(st.ops ?? 0), estimatedUsd: null },
      };
    });
  }

  async list(): Promise<IntegrationDTO[]> {
    const usage = await this.usage();
    const { checks, incidents } = await asSystem(this.db, async (tx) => {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const checks = await tx.select().from(integrationChecks).where(gte(integrationChecks.createdAt, since)).orderBy(desc(integrationChecks.createdAt)).limit(500);
      const incidents = await tx.select().from(platformIncidents).where(and(inArray(platformIncidents.source, INTEGRATIONS.map((i) => `integration:${i}`)), gte(platformIncidents.lastAt, since))).orderBy(desc(platformIncidents.lastAt)).limit(100);
      return { checks, incidents };
    });
    return INTEGRATIONS.map((id) => {
      const def = this.defs[id];
      const last = checks.find((c) => c.provider === id);
      const configured = !NOT_INTEGRATED.has(id) && Boolean(def?.configured);
      const disabled = this.disabled(id);
      const state: IntegrationState = NOT_INTEGRATED.has(id) || !def ? "not_integrated" : disabled ? "disabled" : !configured ? "not_configured" : (last?.state as IntegrationState | undefined) ?? "degraded";
      const reg = META[id].providerId ? PROVIDERS.find((p) => p.id === META[id].providerId) : undefined;
      const errors = [
        ...checks.filter((c) => c.provider === id && c.error).map((c) => ({ at: new Date(c.createdAt).toISOString(), message: c.error! })),
        ...incidents.filter((i) => i.source === `integration:${id}`).map((i) => ({ at: new Date(i.lastAt).toISOString(), message: i.message })),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
      const u = usage[id];
      return {
        id, name: META[id].name, purpose: META[id].purpose, configured, state,
        requirements: META[id].requirements, credential: configured ? mask(def?.secret ?? null) : null,
        lastCheck: last ? { at: new Date(last.createdAt).toISOString(), state: last.state as IntegrationState, latencyMs: last.latencyMs, detail: last.detail, error: last.error } : null,
        lastUsedAt: u?.lastUsedAt ?? null,
        usage30d: u ? { operations: u.operations, estimatedUsd: u.estimatedUsd } : null,
        recentErrors: errors,
        circuit: META[id].providerId && ["anthropic", "google", "manus"].includes(META[id].providerId!) && this.circuit ? this.circuit.status(META[id].providerId!) : null,
        notes: configured && !last && !disabled ? `${META[id].notes} Ainda não verificada: use "Verificar agora".` : META[id].notes,
        category: META[id].category,
        auth: META[id].auth ?? reg?.auth ?? "—",
        api: META[id].api ?? reg?.api ?? "—",
        models: this.models(id, configured),
        limits: META[id].limits ?? reg?.limits ?? "—",
        costs: META[id].costs ?? reg?.costs ?? "—",
        enabled: !disabled,
        toggleable: TOGGLEABLE.has(id),
        providerUnits30d: u?.units ?? null,
      };
    });
  }

  /** Último estado por integração (visão geral). */
  async summary() {
    return (await this.list()).map((i) => ({ id: i.id, name: i.name, state: i.state }));
  }
}

export const integrationName = (id: IntegrationId) => META[id].name;
