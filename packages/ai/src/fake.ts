import { AIError, type AIProvider, type StructuredRequest, type StructuredResult } from "./types";

type Responder = (req: StructuredRequest<unknown>) => unknown | Promise<unknown>;

/**
 * Provedor determinístico para TESTES AUTOMATIZADOS. Responde a partir de
 * funções registradas por propósito e valida a saída com o mesmo schema Zod
 * que o provedor real usa. Nunca é usado pela aplicação em execução.
 */
export class FakeProvider implements AIProvider {
  readonly id = "fake";
  readonly available = true;
  readonly calls: StructuredRequest<unknown>[] = [];
  private readonly responders = new Map<string, Responder[]>();

  /** `usage`: tokens informados por chamada (para testar orçamento e custos). */
  constructor(private readonly usagePerCall = { inputTokens: 0, outputTokens: 0 }) {}

  on(purpose: string, responder: Responder) {
    const list = this.responders.get(purpose) ?? [];
    list.push(responder);
    this.responders.set(purpose, list);
    return this;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    // Exato primeiro; depois prefixos registrados com "*" (ex.: "agents.task.custom-*").
    const list =
      this.responders.get(req.purpose) ??
      [...this.responders.entries()].find(([k]) => k.endsWith("*") && req.purpose.startsWith(k.slice(0, -1)))?.[1];
    const responder = list && (list.length > 1 ? list.shift()! : list[0]);
    if (!responder) throw new Error(`FakeProvider: nenhuma resposta registrada para "${req.purpose}"`);
    if (req.signal?.aborted) throw new AIError("Execução cancelada.", "cancelled");
    const data = req.schema.parse(await responder(req as StructuredRequest<unknown>));
    // Streaming do provedor de teste: entrega o texto do campo pedido em partes crescentes.
    const text = req.stream ? (data as Record<string, unknown>)?.[req.stream.field] : undefined;
    if (req.stream && typeof text === "string" && text.length) {
      const step = Math.max(1, Math.ceil(text.length / 4));
      for (let n = step; n < text.length + step; n += step) {
        if (req.signal?.aborted) break;
        req.stream.onText(text.slice(0, n));
        await new Promise((r) => setImmediate(r));
      }
    }
    if (req.signal?.aborted) throw new AIError("Execução cancelada.", "cancelled");
    return { data, usage: { provider: "fake", model: "fake", ...this.usagePerCall } };
  }
}
