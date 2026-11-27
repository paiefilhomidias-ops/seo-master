import type { AIProvider, StructuredRequest, StructuredResult } from "./types";

type Responder = (req: StructuredRequest<unknown>) => unknown;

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

  on(purpose: string, responder: Responder) {
    const list = this.responders.get(purpose) ?? [];
    list.push(responder);
    this.responders.set(purpose, list);
    return this;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    const list = this.responders.get(req.purpose);
    const responder = list && (list.length > 1 ? list.shift()! : list[0]);
    if (!responder) throw new Error(`FakeProvider: nenhuma resposta registrada para "${req.purpose}"`);
    const data = req.schema.parse(responder(req as StructuredRequest<unknown>));
    return { data, usage: { provider: "fake", model: "fake", inputTokens: 0, outputTokens: 0 } };
  }
}
