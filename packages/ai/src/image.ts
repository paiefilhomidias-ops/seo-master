/*
 * Geração de imagens: contrato independente de provedor. Novos modelos entram
 * como novos adaptadores. Capacidades são declaradas por modelo e conferidas
 * antes de oferecer um recurso (ex.: transparência, edição).
 */

export type ImageAspect = "1:1" | "2:3" | "3:2" | "3:4" | "4:3" | "4:5" | "5:4" | "9:16" | "16:9" | "21:9";
export type ImageRequest = {
  purpose: string;
  prompt: string;
  aspect: ImageAspect;
  /** Imagens de referência/edição (ex.: a versão anterior para pedir alterações). */
  inputs?: { mimeType: string; base64: string }[];
  signal?: AbortSignal;
};
export type ImageResult = { mimeType: string; data: Buffer; text: string | null; usage: { provider: string; model: string; inputTokens: number; outputTokens: number } };
export type ImageModelInfo = {
  id: string;
  label: string;
  provider: string;
  aspects: ImageAspect[];
  /** Recursos confirmados pela documentação oficial do modelo. */
  capabilities: { edit: boolean; transparentBackground: boolean; references: boolean };
  inputPerM: number;
  outputPerM: number;
};

export interface ImageProvider {
  readonly id: string;
  readonly available: boolean;
  readonly model: ImageModelInfo;
  generate(req: ImageRequest): Promise<ImageResult>;
}

export class ImageError extends Error {
  constructor(message: string, readonly code: "unavailable" | "refused" | "provider_error" | "cancelled" | "invalid_output", readonly retryable = false) {
    super(message);
    this.name = "ImageError";
  }
}

export const GEMINI_IMAGE_MODEL: ImageModelInfo = {
  id: "gemini-2.5-flash-image",
  label: "Gemini 2.5 Flash Image",
  provider: "Google",
  aspects: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
  // Gera e edita imagens a partir de texto e imagens de referência; não gera fundo transparente (PNG opaco).
  capabilities: { edit: true, transparentBackground: false, references: true },
  inputPerM: 0.3,
  outputPerM: 30,
};

/**
 * Gemini (Google AI, API oficial `generateContent` com saída de imagem).
 * Requer GEMINI_API_KEY no servidor.
 */
export class GeminiImageProvider implements ImageProvider {
  readonly id = "google";
  readonly model = GEMINI_IMAGE_MODEL;
  constructor(private readonly opts: { apiKey?: string; fetch?: typeof fetch; baseUrl?: string } = {}) {}
  get available() {
    return Boolean(this.opts.apiKey);
  }

  async generate(req: ImageRequest): Promise<ImageResult> {
    if (!this.available) throw new ImageError("Gemini não configurado neste ambiente (GEMINI_API_KEY ausente).", "unavailable");
    const url = `${this.opts.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"}/models/${this.model.id}:generateContent`;
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.opts.apiKey! },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [...(req.inputs ?? []).map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.base64 } })), { text: req.prompt }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: req.aspect } },
        }),
        signal: req.signal ?? AbortSignal.timeout(120_000),
      });
    } catch (e) {
      if (req.signal?.aborted) throw new ImageError("Geração cancelada.", "cancelled");
      throw new ImageError("Não foi possível acessar o Gemini agora.", "provider_error", true);
    }
    const body = (await res.json().catch(() => null)) as GeminiResponse | null;
    if (!res.ok) throw new ImageError(`O Gemini recusou a geração (${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}).`, res.status === 429 || res.status >= 500 ? "provider_error" : "refused", res.status === 429 || res.status >= 500);
    if (body?.promptFeedback?.blockReason) throw new ImageError(`Pedido bloqueado pelo Gemini (${body.promptFeedback.blockReason}).`, "refused");
    const parts = body?.candidates?.[0]?.content?.parts ?? [];
    const img = parts.find((p) => p.inlineData?.data);
    if (!img?.inlineData) throw new ImageError(`O Gemini não devolveu imagem${body?.candidates?.[0]?.finishReason ? ` (${body.candidates[0].finishReason})` : ""}.`, "invalid_output");
    return {
      mimeType: img.inlineData.mimeType ?? "image/png",
      data: Buffer.from(img.inlineData.data!, "base64"),
      text: parts.map((p) => p.text).filter(Boolean).join("\n") || null,
      usage: { provider: "google", model: this.model.id, inputTokens: body?.usageMetadata?.promptTokenCount ?? 0, outputTokens: body?.usageMetadata?.candidatesTokenCount ?? 0 },
    };
  }
}

type GeminiResponse = {
  error?: { message?: string };
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
};

/** Provedor de TESTE (respostas roteirizadas); nunca usado pela aplicação em execução. */
export class FakeImageProvider implements ImageProvider {
  readonly id = "fake";
  readonly available = true;
  readonly calls: ImageRequest[] = [];
  readonly model: ImageModelInfo = { ...GEMINI_IMAGE_MODEL, id: "fake-image", label: "Imagem de teste", provider: "Teste" };
  constructor(private readonly make: (req: ImageRequest) => Buffer | Promise<Buffer>) {}
  async generate(req: ImageRequest): Promise<ImageResult> {
    this.calls.push(req);
    const data = await this.make(req);
    if (req.signal?.aborted) throw new ImageError("Geração cancelada.", "cancelled");
    return { mimeType: "image/png", data, text: null, usage: { provider: "fake", model: "fake-image", inputTokens: 100, outputTokens: 1290 } };
  }
}
