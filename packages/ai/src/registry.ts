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
  /** Categoria da integração. */
  category: "llm" | "image" | "voice" | "research" | "knowledge";
  /** Nome usado no catálogo de modelos (`ModelSpec.provider`). */
  catalogName: string | null;
  capabilities: ProviderCapability[];
  /** Adaptador implementado e testado contra a API oficial. */
  integrated: boolean;
  /** Variável de ambiente da credencial (somente no servidor). */
  envKey: string | null;
  /** Método de autenticação da API oficial. */
  auth: string;
  /** API oficial utilizada. */
  api: string;
  /** Serviços/recursos usados pela plataforma (além dos modelos do catálogo). */
  services: string[];
  /** Limites conhecidos (documentação do fornecedor). */
  limits: string;
  /** Custos conhecidos (tabela de referência; conferir na fatura). */
  costs: string;
  note: string;
};

export const PROVIDERS: ProviderDescriptor[] = [
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    category: "llm",
    catalogName: "Anthropic",
    capabilities: ["text", "reasoning", "vision", "web_research"],
    integrated: true,
    envKey: "ANTHROPIC_API_KEY",
    auth: "Chave de API no cabeçalho x-api-key (servidor).",
    api: "Claude Messages API (api.anthropic.com/v1/messages) com saídas estruturadas e ferramentas de busca/leitura da web do servidor.",
    services: ["Mensagens", "Saída estruturada", "Leitura de imagens e PDF", "Pesquisa na web (web_search/web_fetch)"],
    limits: "Limites de taxa por organização (RPM/TPM) definidos no Console Anthropic; 429 aplica nova tentativa com espera.",
    costs: "Por milhão de tokens: Opus 5.5 US$ 4/20 · Sonnet 5.5 US$ 2/10 · Haiku 5.5 US$ 0,10/0,50; pesquisa na web cobrada por busca.",
    note: "Raciocínio, planejamento, escrita, coordenação, leitura de imagens e pesquisa na web (busca do provedor). Provedor principal do Sigma e dos agentes textuais.",
  },
  {
    id: "google",
    name: "Google Gemini",
    category: "llm",
    catalogName: "Google",
    capabilities: ["text", "reasoning", "vision", "image_generation"],
    integrated: true,
    envKey: "GEMINI_API_KEY",
    auth: "Chave de API no cabeçalho x-goog-api-key (servidor).",
    api: "Gemini API generateContent (generativelanguage.googleapis.com/v1beta).",
    services: ["Texto e análise multimodal (Gemini 3.8 Flash, 3.1 Flash-Lite)", "Geração e edição de imagens (Gemini 2.5 Flash Image — Visual Studio, thumbnails, logos, banners)"],
    limits: "Cotas por projeto (RPM/RPD) conforme o nível da conta no Google AI Studio. Só o modelo de imagem gera imagens; nenhum gera fundo transparente.",
    costs: "Por milhão de tokens: 3.8 Flash US$ 0,75/3,75 (introdutório) · 3.1 Flash-Lite US$ 0,25/1,50 · 2.5 Flash Image US$ 0,30 entrada / US$ 30 saída (~US$ 0,039 por imagem).",
    note: "Leitura de imagens/PDF e texto pelos modelos Flash; geração de imagens apenas pelo modelo de imagem (Visual Production Studio).",
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    category: "voice",
    catalogName: null,
    capabilities: ["voice_generation"],
    integrated: true,
    envKey: "ELEVENLABS_API_KEY",
    auth: "Chave de API no cabeçalho xi-api-key (servidor).",
    api: "ElevenLabs API v1 (vozes, modelos, text-to-speech com tempos, speech-to-text, assinatura).",
    services: ["Vozes da conta (próprias/licenciadas)", "Narração com velocidade e parâmetros de voz", "Transcrição para conferência (Voiceover Review)"],
    limits: "Cota de caracteres do plano da conta ElevenLabs e concorrência por plano. Sem clonagem de voz.",
    costs: "Por milhão de caracteres (referência): Multilingual/v3 ≈ US$ 100 · Flash/Turbo ≈ US$ 50; transcrição por hora de áudio.",
    note: "Narração frase a frase (Sentence Sync, VoiceScript, Voiceover Architect) pela API oficial. Sem clonagem de voz.",
  },
  {
    id: "manus",
    name: "Manus AI",
    category: "research",
    catalogName: "Manus",
    capabilities: ["seo_research", "web_research", "text"],
    integrated: true,
    envKey: "MANUS_API_KEY",
    auth: "Chave de API no cabeçalho x-manus-api-key (servidor).",
    api: "Manus API v2 (api.manus.ai/v2: task.create, task.detail, task.listMessages, task.stop, task.list).",
    services: ["Tarefas de pesquisa aprofundada com resultado estruturado (perfil standard)"],
    limits: "task.create 10/min; task.detail e task.listMessages 100/min; texto de entrada ~5 mil tokens por mensagem; execução de minutos.",
    costs: "Cobrança em créditos Manus (credit_usage por tarefa) — custo em dólar confirmado na conta Manus.",
    note: "Pesquisa aprofundada assíncrona (concorrentes, mercado, relatórios) pela API oficial, quando MANUS_API_KEY estiver configurada. Sem modo interativo, tarefas privadas.",
  },
  {
    id: "notebooklm",
    name: "NotebookLM",
    category: "knowledge",
    catalogName: null,
    capabilities: ["knowledge_sources"],
    integrated: false,
    envKey: null,
    auth: "—",
    api: "Somente a API do NotebookLM Enterprise (Google Cloud, v1alpha): gestão de cadernos e fontes, sem consulta/chat.",
    services: [],
    limits: "Exige licença Gemini Enterprise/Google Cloud; não há endpoint de consulta às fontes.",
    costs: "—",
    note: "Pendente: não há API oficial adequada para consultar fontes (a API Enterprise só gerencia cadernos). O SEO Master usa a base nativa — SEO Knowledge Studio.",
  },
];

export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id);

/** Provedor de um modelo do catálogo. */
export function providerOfModel(model: string | null | undefined): ProviderDescriptor | undefined {
  const spec = modelSpec(model ?? "") ?? MODEL_CATALOG.find((m) => model && model.startsWith(m.id));
  return spec ? PROVIDERS.find((p) => p.id === spec.providerId) : undefined;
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
