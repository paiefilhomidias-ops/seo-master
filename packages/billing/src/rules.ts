import { ELEVEN_STT_MODEL, GEMINI_IMAGE_MODEL, MODEL_CATALOG, priceOf, ttsPricePerM, type AIUsage } from "@seo-master/ai";
import { BILLING_RESOURCES, BillingRules, type BillingResource, type CreditRate, type ProviderRate } from "@seo-master/contracts";

/**
 * Regras padrão na PRIMEIRA execução (o administrador muda tudo depois):
 *  - recursos com custo de provedor (IA, imagem, voz, áudio): créditos proporcionais ao custo
 *    medido, 100 créditos por US$ 1 — a mesma conversão que a plataforma já usava (1 crédito =
 *    US$ 0,01 de custo de referência);
 *  - recursos sem custo externo (renderização de vídeo, processamento de arquivos, automações):
 *    0 crédito até o administrador definir um valor;
 *  - custos de provedores: a tabela pública de referência que já estava no código, marcada como
 *    "reference" (deve ser conferida com a fatura do provedor);
 *  - contratação sem taxa para os cinco agentes iniciais.
 */
export const INITIAL_FREE_AGENTS = ["script-agent", "seo-agent", "thumbnail-architect", "research-agent", "shorts-architect"];

export function defaultRules(): BillingRules {
  const cost: CreditRate = { mode: "cost", creditsPerUsd: 100, fixed: 0, minimum: 1 };
  const free: CreditRate = { mode: "fixed", creditsPerUsd: 100, fixed: 0, minimum: 0 };
  const rates = Object.fromEntries(BILLING_RESOURCES.map((r) => [r, ["video", "file", "automation"].includes(r) ? free : cost])) as BillingRules["rates"];
  const providerRates: ProviderRate[] = [
    ...MODEL_CATALOG.filter((m) => m.implemented && !m.longRunning).map((m) => ({ provider: m.providerId, model: m.id, label: m.label, unit: "tokens" as const, inputPerM: m.inputPerM, outputPerM: m.outputPerM, source: "reference" as const })),
    { provider: "google", model: GEMINI_IMAGE_MODEL.id, label: GEMINI_IMAGE_MODEL.label, unit: "tokens", inputPerM: GEMINI_IMAGE_MODEL.inputPerM, outputPerM: GEMINI_IMAGE_MODEL.outputPerM, source: "reference" },
    { provider: "elevenlabs", model: "eleven_multilingual_v2", label: "ElevenLabs Multilingual v2 / v3", unit: "characters", inputPerM: ttsPricePerM("eleven_multilingual_v2"), outputPerM: 0, source: "reference" },
    { provider: "elevenlabs", model: "eleven_flash_v2_5", label: "ElevenLabs Flash / Turbo", unit: "characters", inputPerM: ttsPricePerM("eleven_flash_v2_5"), outputPerM: 0, source: "reference" },
    { provider: "elevenlabs", model: ELEVEN_STT_MODEL, label: "ElevenLabs Scribe (transcrição)", unit: "seconds", inputPerM: ttsPricePerM(ELEVEN_STT_MODEL), outputPerM: 0, source: "reference" },
  ];
  return BillingRules.parse({ rates, providerRates, hire: { freeAgents: INITIAL_FREE_AGENTS, feeCredits: {} }, reserveOutputTokens: 4_000 });
}

/** Junta regras salvas com os padrões (recursos novos ganham o padrão; nada salvo é perdido). */
export function mergeRules(saved: unknown): BillingRules {
  const d = defaultRules();
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<BillingRules>;
  return BillingRules.parse({
    rates: { ...d.rates, ...(s.rates ?? {}) },
    providerRates: s.providerRates ?? d.providerRates,
    hire: { freeAgents: s.hire?.freeAgents ?? d.hire.freeAgents, feeCredits: s.hire?.feeCredits ?? d.hire.feeCredits },
    reserveOutputTokens: s.reserveOutputTokens ?? d.reserveOutputTokens,
  });
}

/** Tarifa do provedor para um modelo: exata, por prefixo (família) ou a de referência do código. */
export function providerRateOf(rules: BillingRules, usage: Pick<AIUsage, "model" | "provider">) {
  const m = usage.model ?? "";
  const exact = rules.providerRates.find((r) => r.model === m);
  if (exact) return { inputPerM: exact.inputPerM, outputPerM: exact.outputPerM };
  if (m.startsWith("eleven_") && m !== ELEVEN_STT_MODEL) {
    const fam = rules.providerRates.find((r) => r.provider === "elevenlabs" && r.model !== ELEVEN_STT_MODEL && (/flash|turbo/.test(m) ? /flash|turbo/.test(r.model) : !/flash|turbo/.test(r.model)));
    if (fam) return { inputPerM: fam.inputPerM, outputPerM: fam.outputPerM };
  }
  const prefix = rules.providerRates.filter((r) => m.startsWith(r.model)).sort((a, b) => b.model.length - a.model.length)[0];
  if (prefix) return { inputPerM: prefix.inputPerM, outputPerM: prefix.outputPerM };
  return priceOf(m);
}

/** Custo estimado do provedor em micro-US$. */
export function costMicroUsd(rules: BillingRules, usage: AIUsage) {
  if (usage.providerUnits) {
    // Unidade própria do provedor (ex.: créditos Manus): só há custo estimado se o administrador
    // informou a tarifa (US$ por milhão de unidades); senão o custo fica "a confirmar" (0 estimado).
    const r = rules.providerRates.find((x) => x.provider === usage.provider && x.unit === "credits" && (x.model === usage.model || x.model === "*")) ?? rules.providerRates.find((x) => x.provider === usage.provider && x.unit === "credits");
    return r ? Math.round(usage.providerUnits.amount * r.inputPerM) : 0;
  }
  if (!usage.inputTokens && !usage.outputTokens) return 0;
  const p = providerRateOf(rules, usage);
  return Math.round((usage.inputTokens / 1e6) * p.inputPerM * 1e6 + (usage.outputTokens / 1e6) * p.outputPerM * 1e6);
}

/** Créditos de uma operação pela regra do recurso. */
export function creditsOf(rate: CreditRate, micro: number) {
  if (rate.mode === "fixed") return rate.fixed;
  if (micro <= 0) return 0;
  return Math.max(rate.minimum, Math.ceil((micro / 1e6) * rate.creditsPerUsd));
}

/** Recurso a partir do provedor/propósito (quando o módulo não informa). */
export function inferResource(usage: Pick<AIUsage, "provider" | "model">, purpose: string): BillingResource {
  const p = purpose.toLowerCase();
  if (usage.provider === "elevenlabs") return usage.model === ELEVEN_STT_MODEL ? "audio" : "voice";
  if (usage.provider === "google" && usage.model === GEMINI_IMAGE_MODEL.id) return /thumb/.test(p) ? "thumbnail" : "image";
  if (/research|pesquisa/.test(p)) return "research";
  return "text";
}
