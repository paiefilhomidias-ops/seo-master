import { CAPABILITY_LABEL, DEFAULT_MODEL, missingCapabilities, modelSpec, type ModelCapability } from "./models";
import { providerById } from "./registry";
import { AIError, type AIContentPart, type AIProvider, type StructuredRequest, type StructuredResult } from "./types";

/**
 * Capacidades exigidas por uma requisição: imagens → leitura de imagens,
 * PDF → leitura de PDF, pesquisa na web → web_research. Toda saída dos
 * agentes é estruturada.
 */
export function requiredCapabilities(req: Pick<StructuredRequest<unknown>, "messages" | "webResearch">): ModelCapability[] {
  const caps = new Set<ModelCapability>(["text", "structured"]);
  for (const m of req.messages) {
    if (typeof m.content === "string") continue;
    for (const p of m.content as AIContentPart[]) {
      if (p.type === "image") caps.add("vision");
      if (p.type === "pdf") caps.add("pdf");
    }
  }
  if (req.webResearch) caps.add("web_research");
  return [...caps];
}

export const describeMissing = (model: string, missing: ModelCapability[]) =>
  `O modelo ${modelSpec(model)?.label ?? model} não oferece ${missing.map((c) => CAPABILITY_LABEL[c]).join(", ")}, necessário(s) para esta tarefa.`;

export type RouterConfig = {
  providers: AIProvider[];
  defaultModel?: string;
  /** Integrações desativadas pelo administrador (id do provedor → motivo). Consultado a cada chamada. */
  disabled?: () => Record<string, string>;
};

/**
 * Camada central de provedores: um único AIProvider para todo o sistema que
 * despacha cada chamada ao adaptador do provedor do modelo (Anthropic,
 * Gemini, Manus…). Agentes e módulos dependem só desta interface — trocar ou
 * acrescentar um provedor = registrar um adaptador.
 *
 * Regras:
 *  - modelo sem adaptador, sem credencial ou com integração desativada → erro claro (nunca simulação);
 *  - modelo que não oferece as capacidades exigidas → erro claro (nunca troca silenciosa);
 *  - alternativo (fallbackModel) entre provedores DIFERENTES só é usado quando o
 *    chamador o passou explicitamente (configuração do agente/contratação) e ele
 *    atende às mesmas capacidades; caso contrário, o alternativo é descartado.
 */
export class ProviderRouter implements AIProvider {
  readonly id = "router";
  readonly defaultModel: string;
  private readonly byId: Map<string, AIProvider>;

  constructor(private readonly config: RouterConfig) {
    this.byId = new Map(config.providers.map((p) => [p.id, p]));
    this.defaultModel = config.defaultModel ?? DEFAULT_MODEL;
  }

  provider(id: string) {
    return this.byId.get(id);
  }

  /** A IA padrão da plataforma está pronta (provedor do modelo padrão configurado e ativo). */
  get available() {
    return this.isModelAvailable(this.defaultModel);
  }

  unavailableReason(model: string): string | null {
    const spec = modelSpec(model);
    if (!spec || !spec.implemented) return `O modelo "${model}" não está disponível na plataforma.`;
    const name = providerById(spec.providerId)?.name ?? spec.provider;
    const off = this.config.disabled?.()[spec.providerId];
    if (off) return `A integração ${name} está desativada pelo administrador${off === "disabled" ? "" : ` (${off})`}.`;
    const p = this.byId.get(spec.providerId);
    if (!p) return `A integração ${name} não está instalada neste servidor.`;
    if (!p.available) return `A integração ${name} não está configurada neste ambiente (credencial ausente).`;
    return null;
  }

  isModelAvailable(model: string) {
    return this.unavailableReason(model) === null;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const model = req.model ?? this.defaultModel;
    const required = requiredCapabilities(req);
    const reason = this.unavailableReason(model);
    const missing = missingCapabilities(model, required);
    const spec = modelSpec(model)!;

    // Alternativo só se compatível: mesmas capacidades e disponível.
    const fb = req.fallbackModel && req.fallbackModel !== model && this.isModelAvailable(req.fallbackModel) && missingCapabilities(req.fallbackModel, required).length === 0 ? req.fallbackModel : null;
    const fbSpec = fb ? modelSpec(fb) : undefined;

    if (reason || missing.length) {
      // Principal indisponível: o alternativo configurado (compatível) assume; senão, erro claro.
      if (fb && reason) return this.dispatch(fb, { ...req, model: fb, fallbackModel: null });
      throw new AIError(reason ?? describeMissing(model, missing), "unavailable");
    }

    const sameProvider = fbSpec?.providerId === spec.providerId;
    try {
      return await this.dispatch(model, { ...req, model, fallbackModel: sameProvider ? fb : null });
    } catch (e) {
      if (fb && !sameProvider && e instanceof AIError && e.retryable && e.code !== "cancelled") return this.dispatch(fb, { ...req, model: fb, fallbackModel: null });
      throw e;
    }
  }

  private dispatch<T>(model: string, req: StructuredRequest<T>) {
    const spec = modelSpec(model)!;
    return this.byId.get(spec.providerId)!.generateStructured(req);
  }
}
