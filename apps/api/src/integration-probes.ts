import { mkdirSync, readFileSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { asSystem, type Database } from "@seo-master/db";
import type { TTSProvider } from "@seo-master/ai";
import type { IntegrationDef } from "@seo-master/module-admin";
import type { IntegrationId } from "@seo-master/contracts";
import type { StripeGateway } from "@seo-master/module-plans";
import type { TelegramClient } from "@seo-master/module-telegram";
import type { Config } from "./config";

/** Falha de HTTP com o status, sem repetir o corpo (que pode ecoar credenciais). */
async function ok(res: Response, what: string) {
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status}${res.status === 401 || res.status === 403 ? " (credencial recusada)" : ""}`);
  return res;
}

/**
 * Verificações reais e leves de cada integração, sempre pelas APIs oficiais e sem gerar
 * conteúdo (nenhum custo de tokens/caracteres). Os segredos ficam só aqui no servidor.
 */
export function integrationProbes(o: {
  config: Config;
  db: Database;
  tts: TTSProvider & { quota?: (signal?: AbortSignal) => Promise<{ tier: string; used: number; limit: number } | null> };
  telegram: TelegramClient | null;
  stripe: StripeGateway;
  youtube: { apiKey?: string; fetch?: typeof fetch };
  google: { clientId?: string; clientSecret?: string; redirectUri?: string; encryptionKey?: string };
}): Partial<Record<IntegrationId, IntegrationDef>> {
  const c = o.config;
  const yKey = o.youtube.apiKey ?? c.YOUTUBE_API_KEY;
  const yFetch = o.youtube.fetch ?? fetch;
  return {
    anthropic: {
      configured: Boolean(c.ANTHROPIC_API_KEY),
      secret: c.ANTHROPIC_API_KEY,
      probe: async (signal) => {
        const r = await ok(await fetch("https://api.anthropic.com/v1/models?limit=20", { headers: { "x-api-key": c.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" }, signal }), "Anthropic");
        const j = (await r.json()) as { data?: { id: string }[] };
        const has = (j.data ?? []).some((m) => m.id === c.SEO_MASTER_AI_MODEL);
        return { detail: `Chave aceita; ${j.data?.length ?? 0} modelo(s) listados${has ? `, inclui ${c.SEO_MASTER_AI_MODEL}` : ""}.` };
      },
    },
    gemini: {
      configured: Boolean(c.GEMINI_API_KEY),
      secret: c.GEMINI_API_KEY,
      probe: async (signal) => {
        const r = await ok(await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=50", { headers: { "x-goog-api-key": c.GEMINI_API_KEY! }, signal }), "Gemini");
        const j = (await r.json()) as { models?: { name: string }[] };
        return { detail: `Chave aceita; ${j.models?.length ?? 0} modelo(s) disponíveis.` };
      },
    },
    manus: {
      configured: Boolean(c.MANUS_API_KEY),
      secret: c.MANUS_API_KEY,
      // API oficial v2: listar tarefas valida a chave sem criar tarefa nem gastar créditos.
      probe: async (signal) => {
        const r = await ok(await fetch("https://api.manus.ai/v2/task.list?limit=1", { headers: { "x-manus-api-key": c.MANUS_API_KEY! }, signal }), "Manus");
        const j = (await r.json()) as { ok?: boolean; error?: { code?: string } };
        if (j.ok === false) throw new Error(`Manus: ${j.error?.code ?? "erro"}`);
        return { detail: "Chave aceita pela API Manus v2 (task.list)." };
      },
    },
    elevenlabs: {
      configured: Boolean(c.ELEVENLABS_API_KEY) && o.tts.available,
      secret: c.ELEVENLABS_API_KEY,
      probe: async (signal) => {
        const q = await o.tts.quota?.(signal);
        if (!q) return { detail: "Chave aceita (a chave não tem permissão para ler a assinatura; cota desconhecida)." };
        const pct = q.limit ? Math.round((q.used / q.limit) * 100) : 0;
        return { detail: `Plano ${q.tier || "—"}: ${q.used.toLocaleString("pt-BR")} de ${q.limit.toLocaleString("pt-BR")} caracteres usados (${pct}%).`, degraded: pct >= 95 };
      },
    },
    youtube_data: {
      configured: Boolean(yKey),
      secret: yKey,
      probe: async (signal) => {
        await ok(await yFetch(`https://www.googleapis.com/youtube/v3/i18nRegions?part=snippet&hl=pt_BR&key=${encodeURIComponent(yKey!)}`, { signal }), "YouTube Data API");
        return { detail: "Chave aceita (consulta de 1 unidade de cota)." };
      },
    },
    youtube_analytics: {
      configured: Boolean(o.google.clientId && o.google.clientSecret && o.google.redirectUri && o.google.encryptionKey),
      secret: o.google.clientSecret,
      // Sem token de usuário: a verificação lê as conexões e sincronizações reais registradas.
      probe: async () => {
        const [r] = (await asSystem(o.db, (tx) => tx.execute(sql`select (select count(*)::int from yta_connections) as conns, (select count(*)::int from yta_jobs where status = 'failed' and created_at >= now() - interval '24 hours') as failed, (select count(*)::int from yta_jobs where created_at >= now() - interval '24 hours') as jobs`)) as unknown as { rows: { conns: number; failed: number; jobs: number }[] }).rows;
        const failed = Number(r?.failed ?? 0);
        return { detail: `OAuth configurado; ${r?.conns ?? 0} canal(is) conectado(s); ${r?.jobs ?? 0} sincronização(ões) nas últimas 24 h, ${failed} com falha.`, degraded: failed > 0 && failed === Number(r?.jobs ?? 0) };
      },
    },
    telegram: {
      configured: Boolean(o.telegram),
      secret: c.TELEGRAM_BOT_TOKEN,
      probe: async () => {
        const me = await o.telegram!.call<{ username?: string }>("getMe", {}, 15_000);
        return { detail: `Bot @${me.username ?? "?"} respondeu (modo ${c.TELEGRAM_MODE}).` };
      },
    },
    stripe: {
      configured: o.stripe.configured,
      secret: c.STRIPE_SECRET_KEY,
      probe: async () => {
        const b = await o.stripe.client!.balance.retrieve();
        return { detail: `Conta ${b.livemode ? "em produção" : "de teste"} respondeu; webhook ${o.stripe.cfg.webhookSecret ? "com segredo configurado" : "SEM segredo (eventos não serão aceitos)"}.`, degraded: !o.stripe.cfg.webhookSecret };
      },
    },
    storage: {
      configured: true,
      secret: null,
      probe: async () => {
        const dir = join(c.DATA_DIR, "uploads");
        mkdirSync(dir, { recursive: true });
        const f = join(dir, `.probe-${process.pid}`);
        writeFileSync(f, "ok");
        if (readFileSync(f, "utf8") !== "ok") throw new Error("Leitura diferente da gravação.");
        unlinkSync(f);
        const st = statfsSync(dir);
        const freeMb = Math.floor((Number(st.bavail) * Number(st.bsize)) / 1_048_576);
        return { detail: `Disco local gravável; ${freeMb.toLocaleString("pt-BR")} MB livres.`, degraded: freeMb < 512 };
      },
    },
  };
}
