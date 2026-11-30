import type { ModelInfoDTO } from "@seo-master/contracts";
import { GEMINI_IMAGE_MODEL } from "./image";
import { ELEVEN_STT_MODEL, ttsPricePerM } from "./tts";

/**
 * Catálogo de modelos. Só são "disponíveis" os modelos cujo provedor tem
 * adaptador implementado E credenciais configuradas. Novos provedores entram
 * aqui + um adaptador de AIProvider — nada mais muda.
 */
export type ModelSpec = Omit<ModelInfoDTO, "available" | "unavailableReason"> & { implemented: boolean; serverFallback: boolean };

export const MODEL_CATALOG: ModelSpec[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    provider: "Anthropic",
    inputPerM: 4,
    outputPerM: 20,
    strengths: "Raciocínio profundo, escrita de alta qualidade, tarefas complexas e pesquisa.",
    limitations: "Mais lento e mais caro que Sonnet/Haiku.",
    implemented: true,
    serverFallback: true,
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    provider: "Anthropic",
    inputPerM: 2,
    outputPerM: 10,
    strengths: "Equilíbrio entre qualidade, velocidade e custo para o trabalho do dia a dia.",
    limitations: "Menos profundo que o Opus em tarefas muito complexas.",
    implemented: true,
    serverFallback: true,
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    provider: "Anthropic",
    inputPerM: 0.1,
    outputPerM: 0.5,
    strengths: "Muito rápido e econômico para tarefas simples e de alto volume.",
    limitations: "Menor capacidade de raciocínio; preços válidos até 100 mil tokens de entrada.",
    implemented: true,
    serverFallback: false,
  },
  {
    id: "gemini",
    label: "Gemini",
    provider: "Google",
    inputPerM: 0,
    outputPerM: 0,
    strengths: "—",
    limitations: "Provedor ainda não integrado à plataforma.",
    implemented: false,
    serverFallback: false,
  },
];

export const DEFAULT_MODEL = "claude-opus-5-5";

export function modelSpec(id: string | undefined | null) {
  return MODEL_CATALOG.find((m) => m.id === id);
}

/** Preço por milhão de tokens; modelos desconhecidos usam o preço do modelo padrão (conservador). */
export function priceOf(model: string) {
  if (model.startsWith("eleven_") || model === ELEVEN_STT_MODEL) return { inputPerM: ttsPricePerM(model), outputPerM: 0 };
  if (model === GEMINI_IMAGE_MODEL.id) return { inputPerM: GEMINI_IMAGE_MODEL.inputPerM, outputPerM: GEMINI_IMAGE_MODEL.outputPerM };
  const m = MODEL_CATALOG.find((x) => x.implemented && (model === x.id || model.startsWith(x.id)));
  return m ? { inputPerM: m.inputPerM, outputPerM: m.outputPerM } : { inputPerM: 4, outputPerM: 20 };
}

/** Disponibilidade real conforme os provedores configurados no servidor. */
export function modelsInfo(configured: { anthropic: boolean }): ModelInfoDTO[] {
  return MODEL_CATALOG.map(({ implemented, serverFallback: _s, ...m }) => {
    const reason = !implemented
      ? "Provedor ainda não integrado à plataforma."
      : m.provider === "Anthropic" && !configured.anthropic
        ? "Chave da API Anthropic não configurada neste ambiente."
        : null;
    return { ...m, available: !reason, unavailableReason: reason };
  });
}
