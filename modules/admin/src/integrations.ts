import { and, desc, gte, inArray, sql } from "drizzle-orm";
import { asSystem, integrationChecks, platformIncidents, type Database } from "@seo-master/db";
import { INTEGRATIONS, type IntegrationDTO, type IntegrationId, type IntegrationState } from "@seo-master/contracts";
import type { Incidents } from "./incidents";
import { mask, redactText } from "./sanitize";

/** Verificação real e leve (sem custo de geração): lança erro se a integração falhar. */
export type Probe = (signal: AbortSignal) => Promise<{ detail: string; degraded?: boolean }>;
export type IntegrationDef = { configured: boolean; secret?: string | null; probe?: Probe };
export type CircuitPort = { status(providerId: string): { state: string; consecutiveFailures: number; lastError: string | null; retryAt: string | null } };

const META: Record<IntegrationId, { name: string; purpose: string; requirements: string[]; notes: string; usageProvider?: string }> = {
  anthropic: { name: "Claude (Anthropic)", purpose: "Todos os agentes, Sigma, chats e análises.", requirements: ["ANTHROPIC_API_KEY"], notes: "Verificação: lista de modelos da API (sem gerar texto). Custo estimado pela tabela de preços; o valor cobrado vem da fatura.", usageProvider: "anthropic" },
  gemini: { name: "Gemini (Google)", purpose: "Imagens e thumbnails do Visual Studio.", requirements: ["GEMINI_API_KEY"], notes: "Verificação: lista de modelos da API (sem gerar imagem).", usageProvider: "google" },
  elevenlabs: { name: "ElevenLabs", purpose: "Narrações, vozes e transcrição.", requirements: ["ELEVENLABS_API_KEY"], notes: "Verificação: assinatura da conta (mostra a cota de caracteres informada pela própria ElevenLabs).", usageProvider: "elevenlabs" },
  youtube_data: { name: "YouTube Data API", purpose: "Dados públicos de canais (SpySEO, Channel Architect).", requirements: ["YOUTUBE_API_KEY"], notes: "Verificação: consulta de 1 unidade de cota. O consumo mostrado é a cota usada registrada pelo SpySEO." },
  youtube_analytics: { name: "YouTube Analytics API", purpose: "Métricas privadas dos canais conectados por OAuth.", requirements: ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY"], notes: "Cada usuário autoriza o próprio canal; a verificação confere a configuração e as sincronizações recentes (não usa tokens de usuários)." },
  telegram: { name: "Telegram (Bot API)", purpose: "Bot oficial: chat com agentes, aprovações e avisos.", requirements: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_URL", "TELEGRAM_WEBHOOK_SECRET"], notes: "Verificação: getMe da Bot API." },
  stripe: { name: "Stripe", purpose: "Pagamentos, assinaturas e faturas.", requirements: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "APP_PUBLIC_URL"], notes: "Verificação: saldo da conta (leitura). Os eventos vêm pelo webhook assinado." },
  storage: { name: "Armazenamento de arquivos", purpose: "Uploads, mídias, renderizações e cópias de segurança.", requirements: ["DATA_DIR"], notes: "Disco local do servidor: gravação/leitura de teste e espaço livre." },
  manus: { name: "Manus AI", purpose: "—", requirements: [], notes: "Não há integração oficial implementada no SEO Master. Nada é chamado nem simulado." },
};

/** Estado real das integrações: configuração, verificações, último uso, erros e circuito. */
export class IntegrationMonitor {
  constructor(private readonly db: Database, private readonly defs: Partial<Record<IntegrationId, IntegrationDef>>, private readonly incidents: Incidents, private readonly circuit?: CircuitPort) {}

  async check(id: IntegrationId, userId: string | null): Promise<{ state: IntegrationState; detail: string; error: string | null; latencyMs: number | null }> {
    const def = this.defs[id];
    let res: { state: IntegrationState; detail: string; error: string | null; latencyMs: number | null };
    if (id === "manus" || !def) res = { state: "not_integrated", detail: META[id].notes, error: null, latencyMs: null };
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
  private async usage(): Promise<Partial<Record<IntegrationId, { lastUsedAt: string | null; operations: number; estimatedUsd: number | null }>>> {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    return asSystem(this.db, async (tx) => {
      const q = async (s: ReturnType<typeof sql>) => ((await tx.execute(s)) as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? {};
      const ai = ((await tx.execute(sql`select provider, max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops, coalesce(sum(cost_micro_usd) filter (where created_at >= ${since}), 0)::bigint as micro from usage_events where provider in ('anthropic','google','elevenlabs') group by provider`)) as unknown as { rows: { provider: string; last: string | Date | null; ops: number; micro: string | number }[] }).rows ?? [];
      const ai1 = (p: string) => { const r = ai.find((x) => x.provider === p); return r ? { lastUsedAt: r.last ? new Date(r.last).toISOString() : null, operations: Number(r.ops), estimatedUsd: Number(r.micro) / 1e6 } : { lastUsedAt: null, operations: 0, estimatedUsd: 0 }; };
      const yt = await q(sql`select max(day) as last, coalesce(sum(units) filter (where day >= ${since.slice(0, 10)}), 0)::int as ops from spy_quota`);
      const yta = await q(sql`select max(coalesce(finished_at, created_at)) as last, count(*) filter (where created_at >= ${since})::int as ops from yta_jobs`);
      const tg = await q(sql`select max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops from telegram_messages`);
      const st = await q(sql`select max(created_at) as last, count(*) filter (where created_at >= ${since})::int as ops from billing_webhook_events`);
      const d = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
      return {
        anthropic: ai1("anthropic"), gemini: ai1("google"), elevenlabs: ai1("elevenlabs"),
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
      const configured = id !== "manus" && Boolean(def?.configured);
      const state: IntegrationState = id === "manus" || !def ? "not_integrated" : !configured ? "not_configured" : (last?.state as IntegrationState | undefined) ?? "degraded";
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
        circuit: id === "anthropic" && this.circuit ? this.circuit.status("anthropic") : null,
        notes: configured && !last ? `${META[id].notes} Ainda não verificada: use "Verificar agora".` : META[id].notes,
      };
    });
  }

  /** Último estado por integração (visão geral). */
  async summary() {
    return (await this.list()).map((i) => ({ id: i.id, name: i.name, state: i.state }));
  }
}

export const integrationName = (id: IntegrationId) => META[id].name;
