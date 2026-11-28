import type { z } from "zod";

/** Conteúdo multimodal independente de provedor. */
export type AIContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; base64: string }
  | { type: "pdf"; base64: string; title?: string }
  | { type: "document"; title: string; text: string };

export type AIMessage = { role: "user" | "assistant"; content: string | AIContentPart[] };

export type Effort = "low" | "medium" | "high";

export type StructuredRequest<T> = {
  /** Para métricas de uso e créditos (ex.: "ideas.interview_turn"). */
  purpose: string;
  system: string;
  messages: AIMessage[];
  schema: z.ZodType<T>;
  effort?: Effort;
  maxTokens?: number;
  /**
   * Pesquisa real na web antes de responder (busca e leitura de páginas no
   * servidor do provedor). As fontes retornadas vêm dos resultados reais.
   */
  webResearch?: { maxSearches?: number };
  /** Modelo desta chamada (padrão do provedor se omitido). */
  model?: string;
  /** Modelo alternativo em caso de falha técnica do principal. */
  fallbackModel?: string | null;
  /** Cancelamento (interromper a execução). */
  signal?: AbortSignal;
};

export type AIUsage = { provider: string; model: string; inputTokens: number; outputTokens: number };

export type WebSource = { url: string; title: string };

export type StructuredResult<T> = { data: T; usage: AIUsage; /** Fontes consultadas (somente com webResearch). */ sources?: WebSource[] };

/**
 * Contrato de todo provedor de IA. Módulos dependem só desta interface;
 * trocar/acrescentar provedores (Anthropic, OpenAI, Google…) = novo adaptador.
 */
export interface AIProvider {
  readonly id: string;
  /** Indica se o provedor tem credenciais e pode atender requisições. */
  readonly available: boolean;
  generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
}

export class AIError extends Error {
  constructor(
    message: string,
    readonly code: "unavailable" | "refused" | "invalid_output" | "rate_limited" | "provider_error" | "cancelled",
    readonly retryable = false,
  ) {
    super(message);
    this.name = "AIError";
  }
}
