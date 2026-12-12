import { z } from "zod";
import { modelSpec } from "./models";
import { AIError, type AIContentPart, type AIProvider, type Effort, type StructuredRequest, type StructuredResult } from "./types";

/*
 * Adaptador Gemini para TEXTO, RACIOCÍNIO e ANÁLISE MULTIMODAL (imagens e
 * PDFs enviados) pela API oficial do Google AI:
 *   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 *   cabeçalho x-goog-api-key (somente no servidor)
 * Saída estruturada: generationConfig.responseMimeType = application/json +
 * responseJsonSchema (gerado do esquema Zod) e validação local da resposta.
 * Geração de IMAGENS fica no GeminiImageProvider (modelo próprio de imagem):
 * os modelos de texto aqui não geram imagens.
 */

export type GeminiProviderConfig = {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  /** Somente testes: substitui o transporte HTTP. */
  fetch?: typeof fetch;
  /** Tempo limite por chamada (padrão 120 s). */
  timeoutMs?: number;
};

type GeminiPart = { text?: string; thought?: boolean; inlineData?: { mimeType: string; data: string } };
type GeminiResponse = {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
  error?: { code?: number; message?: string; status?: string };
};

const BLOCKED = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

function toParts(content: string | AIContentPart[]): GeminiPart[] {
  if (typeof content === "string") return [{ text: content }];
  return content.map((p): GeminiPart => {
    switch (p.type) {
      case "text":
        return { text: p.text };
      case "image":
        return { inlineData: { mimeType: p.mediaType, data: p.base64 } };
      case "pdf":
        return { inlineData: { mimeType: "application/pdf", data: p.base64 } };
      case "document":
        return { text: `<documento titulo="${p.title.replace(/"/g, "'")}">\n${p.text}\n</documento>` };
    }
  });
}

/** Esquema JSON aceito pelo Gemini a partir do Zod (sem metadados de dialeto). */
export function geminiJsonSchema(schema: z.ZodType) {
  const json = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

const THINKING: Record<Effort, string> = { low: "low", medium: "medium", high: "high" };

export class GeminiProvider implements AIProvider {
  readonly id = "google";
  readonly available: boolean;
  private readonly model: string;

  constructor(private readonly config: GeminiProviderConfig) {
    this.available = Boolean(config.apiKey);
    this.model = config.model ?? "gemini-3.8-flash";
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (!this.available) throw new AIError("Gemini não configurado neste ambiente (GEMINI_API_KEY ausente).", "unavailable");
    if (req.webResearch) throw new AIError("A pesquisa na internet não é oferecida pela integração Gemini desta plataforma. Escolha um modelo Claude ou Manus.", "unavailable");
    const model = req.model ?? this.model;
    const spec = modelSpec(model);
    if (!spec || spec.providerId !== this.id) throw new AIError(`O modelo ${model} não pertence ao Gemini.`, "unavailable");
    try {
      return await this.call(model, req);
    } catch (e) {
      const fb = req.fallbackModel;
      if (fb && fb !== model && e instanceof AIError && e.retryable && modelSpec(fb)?.providerId === this.id) return this.call(fb, req);
      throw e;
    }
  }

  private async call<T>(model: string, req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const url = `${this.config.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"}/models/${encodeURIComponent(model)}:generateContent`;
    const timeout = AbortSignal.timeout(this.config.timeoutMs ?? 120_000);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: toParts(m.content) })),
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: geminiJsonSchema(req.schema as z.ZodType),
        maxOutputTokens: req.maxTokens ?? 16_000,
        thinkingConfig: { thinkingLevel: THINKING[req.effort ?? "medium"] },
      },
    };
    let res: Response;
    try {
      res = await (this.config.fetch ?? fetch)(url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey! }, body: JSON.stringify(body), signal });
    } catch (e) {
      if (req.signal?.aborted) throw new AIError("Execução cancelada.", "cancelled");
      if (timeout.aborted) throw new AIError("O Gemini não respondeu dentro do tempo limite.", "provider_error", true);
      throw new AIError(`Não foi possível contatar o Gemini (${(e as Error).message}).`, "provider_error", true);
    }
    let json: GeminiResponse;
    try {
      json = (await res.json()) as GeminiResponse;
    } catch {
      throw new AIError(`O Gemini retornou uma resposta ilegível (HTTP ${res.status}).`, "provider_error", res.status >= 500);
    }
    if (!res.ok) throw mapGeminiError(res.status, json.error?.message);

    if (json.promptFeedback?.blockReason) throw new AIError(`O Gemini bloqueou a solicitação (${json.promptFeedback.blockReason}).`, "refused");
    const cand = json.candidates?.[0];
    if (!cand) throw new AIError("O Gemini não retornou conteúdo.", "invalid_output", true);
    if (cand.finishReason && BLOCKED.has(cand.finishReason)) throw new AIError(`O Gemini recusou a resposta (${cand.finishReason}).`, "refused");
    if (cand.finishReason === "MAX_TOKENS") throw new AIError("A resposta do Gemini foi interrompida por tamanho.", "invalid_output", true);
    const text = (cand.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AIError("O Gemini retornou um formato inesperado.", "invalid_output", true);
    }
    const valid = req.schema.safeParse(parsed);
    if (!valid.success) throw new AIError("A resposta do Gemini não segue o formato exigido.", "invalid_output", true);
    const u = json.usageMetadata ?? {};
    return {
      data: valid.data,
      usage: { provider: this.id, model: json.modelVersion ?? model, inputTokens: u.promptTokenCount ?? 0, outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) },
    };
  }
}

export function mapGeminiError(status: number, message?: string): AIError {
  const detail = message ? `: ${message.slice(0, 200)}` : "";
  if (status === 401 || status === 403) return new AIError("Chave da API Gemini inválida ou sem permissão.", "unavailable");
  if (status === 404) return new AIError(`Modelo Gemini não encontrado${detail}.`, "unavailable");
  if (status === 429) return new AIError("Limite de uso do Gemini atingido (cota ou taxa).", "rate_limited", true);
  if (status >= 500) return new AIError(`Falha no Gemini (${status}).`, "provider_error", true);
  return new AIError(`O Gemini recusou a requisição (${status}${detail}).`, "provider_error", false);
}
