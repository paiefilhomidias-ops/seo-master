import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AIError, type AIContentPart, type AIMessage, type AIProvider, type StructuredRequest, type StructuredResult } from "./types";

export type AnthropicProviderConfig = {
  /** Lida apenas no backend. Nunca exposta ao cliente. */
  apiKey?: string;
  model?: string;
  /** Endereço da API. Explícito para não herdar variáveis de ambiente de outras ferramentas. */
  baseURL?: string;
};

function toBlocks(content: string | AIContentPart[]): Anthropic.Beta.BetaContentBlockParam[] | string {
  if (typeof content === "string") return content;
  return content.map((part): Anthropic.Beta.BetaContentBlockParam => {
    switch (part.type) {
      case "text":
        return { type: "text", text: part.text };
      case "image":
        return { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.base64 } };
      case "pdf":
        return {
          type: "document",
          title: part.title,
          source: { type: "base64", media_type: "application/pdf", data: part.base64 },
        };
      case "document":
        return { type: "document", title: part.title, source: { type: "text", media_type: "text/plain", data: part.text } };
    }
  });
}

/** Adaptador Claude (Anthropic) com saídas estruturadas validadas por Zod. */
export class AnthropicProvider implements AIProvider {
  readonly id = "anthropic";
  readonly available: boolean;
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(config: AnthropicProviderConfig) {
    this.model = config.model ?? "claude-opus-5-5";
    this.available = Boolean(config.apiKey);
    this.client = config.apiKey
      ? new Anthropic({ apiKey: config.apiKey, baseURL: config.baseURL ?? "https://api.anthropic.com" })
      : null;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (!this.client) throw new AIError("Provedor Anthropic sem chave de API configurada.", "unavailable");

    const messages: Anthropic.Beta.BetaMessageParam[] = req.messages.map((m: AIMessage) => ({
      role: m.role,
      content: toBlocks(m.content),
    }));

    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: req.maxTokens ?? 16_000,
        system: req.system,
        messages,
        output_config: { effort: req.effort ?? "medium", format: betaZodOutputFormat(req.schema as never) },
        // Em recusa por política, a API refaz a requisição no modelo de reserva padrão.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) throw new AIError("Chave da API Anthropic inválida.", "unavailable");
      if (error instanceof Anthropic.RateLimitError) throw new AIError("Limite de uso da IA atingido.", "rate_limited", true);
      if (error instanceof Anthropic.APIError) {
        const retryable = (error.status ?? 500) >= 500;
        throw new AIError(`Falha no provedor de IA (${error.status ?? "?"}).`, "provider_error", retryable);
      }
      throw new AIError("Não foi possível contatar o provedor de IA.", "provider_error", true);
    }

    if (response.stop_reason === "refusal") throw new AIError("A IA recusou esta solicitação.", "refused");
    if (response.stop_reason === "max_tokens") throw new AIError("A resposta da IA foi interrompida por tamanho.", "invalid_output", true);
    if (response.parsed_output == null) throw new AIError("A IA retornou um formato inesperado.", "invalid_output", true);

    return {
      data: response.parsed_output as T,
      usage: {
        provider: this.id,
        model: response.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    };
  }
}
