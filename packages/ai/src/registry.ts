import { MODEL_CATALOG, modelSpec } from "./models";
import type { AIError } from "./types";

/*
 * Registro de provedores de IA e saúde em tempo de execução. Um provedor só é
 * "disponível" quando tem adaptador implementado E testado, credenciais
 * configuradas e não está em falha. Provedores planejados aparecem com a
 * situação real — nunca como funcionais.
 */

export type ProviderCapability = "text" | "reasoning" | "vision" | "web_research" | "image_generation" | "voice_generation" | "knowledge_sources" | "seo_research";

export type ProviderDescriptor = {
  id: string;
  name: string;
  /** Nome usado no catálogo de modelos (`ModelSpec.provider`). */
  catalogName: string | null;
  capabilities: ProviderCapability[];
  integrated: boolean;
  /** Variável de ambiente da credencial (somente no servidor). */
  envKey: string | null;
  note: string;
};

export const PROVIDERS: ProviderDescriptor[] = [
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    catalogName: "Anthropic",
    capabilities: ["text", "reasoning", "vision", "web_research"],
    integrated: true,
    envKey: "ANTHROPIC_API_KEY",
    note: "Raciocínio, planejamento, escrita, coordenação, leitura de imagens e pesquisa na web (busca do provedor).",
  },
  {
    id: "google",
    name: "Google Gemini",
    catalogName: "Google",
    capabilities: ["image_generation", "vision", "text"],
    integrated: true,
    envKey: "GEMINI_API_KEY",
    note: "Geração e edição de imagens (Gemini 2.5 Flash Image) no Visual Production Studio pela API oficial, quando GEMINI_API_KEY estiver configurada. Não gera fundo transparente. Texto/chat com Gemini não é usado.",
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    catalogName: null,
    capabilities: ["voice_generation"],
    integrated: true,
    envKey: "ELEVENLABS_API_KEY",
    note: "Narração frase a frase (ElevenLabs Sentence Sync) pela API oficial: vozes da conta, modelos, text-to-speech com tempos e speech-to-text para conferir a pronúncia. Sem clonagem de voz.",
  },
  {
    id: "manus",
    name: "Manus AI",
    catalogName: null,
    capabilities: ["seo_research"],
    integrated: false,
    envKey: null,
    note: "Sem API oficial verificada para este uso. Não é utilizado; a pesquisa é feita pelo Claude com busca na web.",
  },
  {
    id: "notebooklm",
    name: "NotebookLM",
    catalogName: null,
    capabilities: ["knowledge_sources"],
    integrated: false,
    envKey: null,
    note: "Sem API oficial adequada. O SEO Master usa a base de conhecimento nativa — SEO Knowledge Studio — com índice e recuperação próprios.",
  },
];

export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id);

/** Provedor de um modelo do catálogo. */
export function providerOfModel(model: string | null | undefined): ProviderDescriptor | undefined {
  const spec = modelSpec(model ?? "") ?? MODEL_CATALOG.find((m) => model && model.startsWith(m.id));
  return spec ? PROVIDERS.find((p) => p.catalogName === spec.provider) : undefined;
}

/* ---------------- Saúde (disjuntor) ---------------- */

type HealthState = { failures: number; lastError: string | null; lastErrorAt: number | null; retryAt: number | null };
const TRANSIENT = new Set<AIError["code"]>(["unavailable", "rate_limited", "provider_error"]);

/**
 * Disjuntor por provedor: falhas técnicas seguidas (indisponibilidade,
 * limite, erro do provedor) abrem o circuito por um tempo crescente; o Agent
 * Core então usa o modelo alternativo ou informa a indisponibilidade. Recusas
 * e saídas inválidas não contam (não são falhas do serviço). Em memória por
 * servidor; com várias instâncias, compartilhar via Redis mantendo a interface.
 */
export class ProviderHealth {
  private readonly states = new Map<string, HealthState>();
  constructor(private readonly opts: { threshold?: number; baseCooldownMs?: number; maxCooldownMs?: number; now?: () => number } = {}) {}

  private get(id: string) {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = { failures: 0, lastError: null, lastErrorAt: null, retryAt: null }));
    return s;
  }
  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  success(providerId: string) {
    const s = this.get(providerId);
    s.failures = 0;
    s.retryAt = null;
  }

  failure(providerId: string, error: { code: AIError["code"]; message: string }) {
    if (!TRANSIENT.has(error.code)) return;
    const s = this.get(providerId);
    s.failures += 1;
    s.lastError = error.message;
    s.lastErrorAt = this.now();
    const threshold = this.opts.threshold ?? 3;
    if (s.failures >= threshold) {
      const base = this.opts.baseCooldownMs ?? 30_000;
      s.retryAt = this.now() + Math.min(this.opts.maxCooldownMs ?? 600_000, base * 2 ** (s.failures - threshold));
    }
  }

  /** Pode receber chamadas agora? (circuito fechado ou janela de nova tentativa aberta) */
  usable(providerId: string) {
    const s = this.states.get(providerId);
    return !s?.retryAt || this.now() >= s.retryAt;
  }

  status(providerId: string) {
    const s = this.states.get(providerId);
    if (!s) return { state: "unknown" as const, consecutiveFailures: 0, lastError: null, lastErrorAt: null, retryAt: null };
    const down = Boolean(s.retryAt && this.now() < s.retryAt);
    return {
      state: down ? ("down" as const) : s.failures > 0 ? ("degraded" as const) : ("ok" as const),
      consecutiveFailures: s.failures,
      lastError: s.lastError,
      lastErrorAt: s.lastErrorAt ? new Date(s.lastErrorAt).toISOString() : null,
      retryAt: down ? new Date(s.retryAt!).toISOString() : null,
    };
  }
}
