import type { ModelInfoDTO } from "@seo-master/contracts";
import { GEMINI_IMAGE_MODEL } from "./image";
import { ELEVEN_STT_MODEL, ttsPricePerM } from "./tts";

/**
 * Catálogo de modelos de TEXTO/RACIOCÍNIO usados pelos agentes (AIProvider).
 * Imagem (ImageProvider) e voz (TTSProvider) têm catálogos próprios.
 *
 * Só são "disponíveis" os modelos cujo provedor tem adaptador implementado E
 * credenciais configuradas. As capacidades seguem a documentação oficial de
 * cada modelo (nunca presumidas pela família): a seleção recusa um modelo que
 * não ofereça o recurso exigido pela tarefa.
 */
export type ModelCapability =
  /** Texto e conversa. */
  | "text"
  /** Raciocínio extenso (planejamento, estratégia). */
  | "reasoning"
  /** Leitura de imagens enviadas. */
  | "vision"
  /** Leitura de PDFs enviados. */
  | "pdf"
  /** Pesquisa na web executada pelo provedor, com fontes reais. */
  | "web_research"
  /** Saída JSON validada por esquema. */
  | "structured";

export type ModelSpec = Omit<ModelInfoDTO, "available" | "unavailableReason" | "capabilities" | "longRunning"> & {
  /** Identificador do provedor em PROVIDERS (registry). */
  providerId: string;
  implemented: boolean;
  serverFallback: boolean;
  capabilities: ModelCapability[];
  /** Escalas relativas (1 = menor) usadas na seleção automática. */
  quality: 1 | 2 | 3;
  speed: 1 | 2 | 3;
  /** Execução longa e assíncrona (minutos), não adequada a conversas em tempo real. */
  longRunning?: boolean;
};

export const MODEL_CATALOG: ModelSpec[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    provider: "Anthropic",
    providerId: "anthropic",
    inputPerM: 4,
    outputPerM: 20,
    strengths: "Raciocínio profundo, escrita de alta qualidade, tarefas complexas e pesquisa.",
    limitations: "Mais lento e mais caro que Sonnet/Haiku.",
    implemented: true,
    serverFallback: true,
    capabilities: ["text", "reasoning", "vision", "pdf", "web_research", "structured"],
    quality: 3,
    speed: 1,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    provider: "Anthropic",
    providerId: "anthropic",
    inputPerM: 2,
    outputPerM: 10,
    strengths: "Equilíbrio entre qualidade, velocidade e custo para o trabalho do dia a dia.",
    limitations: "Menos profundo que o Opus em tarefas muito complexas.",
    implemented: true,
    serverFallback: true,
    capabilities: ["text", "reasoning", "vision", "pdf", "web_research", "structured"],
    quality: 2,
    speed: 2,
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    provider: "Anthropic",
    providerId: "anthropic",
    inputPerM: 0.1,
    outputPerM: 0.5,
    strengths: "Muito rápido e econômico para tarefas simples e de alto volume.",
    limitations: "Menor capacidade de raciocínio; preços válidos até 100 mil tokens de entrada.",
    implemented: true,
    serverFallback: false,
    capabilities: ["text", "vision", "pdf", "web_research", "structured"],
    quality: 1,
    speed: 3,
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "Google",
    providerId: "google",
    inputPerM: 0.75,
    outputPerM: 3.75,
    strengths: "Multimodal (texto, imagem, PDF) com raciocínio ajustável; bom para analisar imagens e thumbnails.",
    limitations: "Não gera imagens (use o Gemini Image no Visual Studio). Pesquisa na web do Gemini não é usada pela plataforma. Preço introdutório — conferir na fatura.",
    implemented: true,
    serverFallback: false,
    capabilities: ["text", "reasoning", "vision", "pdf", "structured"],
    quality: 2,
    speed: 2,
  },
  {
    id: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash-Lite",
    provider: "Google",
    providerId: "google",
    inputPerM: 0.25,
    outputPerM: 1.5,
    strengths: "Rápido e econômico para classificação, extração e leitura de imagens em volume.",
    limitations: "Raciocínio limitado; não gera imagens; sem pesquisa na web pela plataforma.",
    implemented: true,
    serverFallback: false,
    capabilities: ["text", "vision", "pdf", "structured"],
    quality: 1,
    speed: 3,
  },
  {
    id: "manus-standard",
    label: "Manus (pesquisa aprofundada)",
    provider: "Manus",
    providerId: "manus",
    inputPerM: 0,
    outputPerM: 0,
    strengths: "Tarefas de investigação autônomas: pesquisa de mercado, concorrentes e relatórios com navegação real.",
    limitations: "Execução assíncrona de minutos; cobrança em créditos Manus (custo confirmado na conta Manus); sem leitura de imagens enviadas por esta integração; entrada limitada a ~5 mil tokens.",
    implemented: true,
    serverFallback: false,
    capabilities: ["text", "reasoning", "web_research", "structured"],
    quality: 3,
    speed: 1,
    longRunning: true,
  },
];

export const DEFAULT_MODEL = "claude-opus-5-5";

export function modelSpec(id: string | undefined | null) {
  if (!id) return undefined;
  return MODEL_CATALOG.find((m) => m.id === id) ?? MODEL_CATALOG.find((m) => id.startsWith(`${m.id}-`));
}

/** Capacidades que faltam a um modelo para a tarefa (vazio = atende). */
export function missingCapabilities(model: string, required: ModelCapability[]) {
  const spec = modelSpec(model);
  if (!spec) return required;
  return required.filter((c) => !spec.capabilities.includes(c));
}

export const CAPABILITY_LABEL: Record<ModelCapability, string> = {
  text: "texto",
  reasoning: "raciocínio",
  vision: "leitura de imagens",
  pdf: "leitura de PDF",
  web_research: "pesquisa na internet",
  structured: "saída estruturada",
};

/** Preço por milhão de tokens; modelos desconhecidos usam o preço do modelo padrão (conservador). */
export function priceOf(model: string) {
  if (model.startsWith("eleven_") || model === ELEVEN_STT_MODEL) return { inputPerM: ttsPricePerM(model), outputPerM: 0 };
  if (model === GEMINI_IMAGE_MODEL.id) return { inputPerM: GEMINI_IMAGE_MODEL.inputPerM, outputPerM: GEMINI_IMAGE_MODEL.outputPerM };
  const m = MODEL_CATALOG.find((x) => x.implemented && (model === x.id || model.startsWith(x.id)));
  return m ? { inputPerM: m.inputPerM, outputPerM: m.outputPerM } : { inputPerM: 4, outputPerM: 20 };
}

/** Situação de configuração por provedor (id do registro → configurado e ativo). */
export type ProviderAvailability = Record<string, boolean | { configured: boolean; disabledReason?: string | null }>;

function providerReason(spec: ModelSpec, configured: ProviderAvailability) {
  if (!spec.implemented) return "Provedor ainda não integrado à plataforma.";
  const c = configured[spec.providerId];
  const ok = typeof c === "object" ? c.configured : Boolean(c);
  if (typeof c === "object" && c.disabledReason) return c.disabledReason;
  if (!ok) return spec.providerId === "anthropic" ? "Chave da API Anthropic não configurada neste ambiente." : spec.providerId === "google" ? "Chave da API Gemini (GEMINI_API_KEY) não configurada neste ambiente." : spec.providerId === "manus" ? "Chave da API Manus (MANUS_API_KEY) não configurada neste ambiente." : "Provedor não configurado neste ambiente.";
  return null;
}

/** Disponibilidade real conforme os provedores configurados no servidor. */
export function modelsInfo(configured: ProviderAvailability): ModelInfoDTO[] {
  return MODEL_CATALOG.map(({ implemented: _i, serverFallback: _s, providerId: _p, quality: _q, speed: _sp, longRunning, ...m }, i) => {
    const reason = providerReason(MODEL_CATALOG[i]!, configured);
    return { ...m, longRunning: Boolean(longRunning), available: !reason, unavailableReason: reason };
  });
}

export type SelectionCriteria = {
  required: ModelCapability[];
  /** Preferência: qualidade (padrão), custo ou velocidade. */
  prefer?: "quality" | "cost" | "speed";
  /** Restringe a um provedor (sem trocar de provedor automaticamente). */
  providerId?: string;
  /** Permite execuções longas e assíncronas (ex.: Manus); por padrão ficam de fora. */
  allowLongRunning?: boolean;
  isAvailable: (model: string) => boolean;
};

/**
 * Seleção automática: só considera modelos disponíveis que ofereçam TODAS as
 * capacidades exigidas; ordena por preferência. Retorna null se nenhum atende
 * (a tarefa então falha com mensagem clara — nunca um modelo incapaz).
 */
export function selectModel(c: SelectionCriteria): string | null {
  const cost = (m: ModelSpec) => m.inputPerM + m.outputPerM;
  const candidates = MODEL_CATALOG.filter(
    (m) => m.implemented && (!c.providerId || m.providerId === c.providerId) && (c.allowLongRunning || !m.longRunning) && missingCapabilities(m.id, c.required).length === 0 && c.isAvailable(m.id),
  );
  const prefer = c.prefer ?? "quality";
  candidates.sort((a, b) => (prefer === "cost" ? cost(a) - cost(b) : prefer === "speed" ? b.speed - a.speed || cost(a) - cost(b) : b.quality - a.quality || cost(a) - cost(b)));
  return candidates[0]?.id ?? null;
}
