import { z } from "zod";
import { AnthropicProvider } from "../src";

/** Respostas simuladas da API (sem rede): pause_turn, citações e saída estruturada. */
function fakeFetch(responses: unknown[]) {
  const bodies: Record<string, unknown>[] = [];
  const fn = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const body = responses.shift() as { __status?: number };
    const status = body?.__status ?? 200;
    return new Response(JSON.stringify(status === 200 ? body : { type: "error", error: { type: "overloaded_error", message: "x" } }), { status, headers: { "content-type": "application/json", "request-id": "req_test" } });
  }) as unknown as typeof fetch;
  return { fn, bodies };
}

const msg = (content: unknown[], stop_reason: string, usage = { input_tokens: 100, output_tokens: 50 }) => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null, usage,
});

describe("AnthropicProvider — pesquisa na web", () => {
  it("retoma pause_turn, coleta fontes citadas e estrutura o relatório", async () => {
    const { fn, bodies } = fakeFetch([
      msg(
        [
          { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "x" } },
          { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [
            { type: "web_search_result", url: "https://a.org/1", title: "Fonte A", encrypted_content: "e", page_age: null },
            { type: "web_search_result", url: "https://b.org/2", title: "Fonte B", encrypted_content: "e", page_age: null },
          ] },
        ],
        "pause_turn",
      ),
      msg([{ type: "text", text: "Descoberta importante.", citations: [{ type: "web_search_result_location", url: "https://a.org/1", title: "Fonte A", cited_text: "c", encrypted_index: "i" }] }], "end_turn"),
      msg([{ type: "text", text: JSON.stringify({ resumo: "ok" }) }], "end_turn", { input_tokens: 10, output_tokens: 5 }),
    ]);
    const ai = new AnthropicProvider({ apiKey: "sk-test", fetch: fn });
    const res = await ai.generateStructured({
      purpose: "t", system: "s", messages: [{ role: "user", content: "pesquise" }], schema: z.object({ resumo: z.string() }), webResearch: { maxSearches: 3 },
    });
    expect(res.data).toEqual({ resumo: "ok" });
    expect(res.sources).toEqual([{ url: "https://a.org/1", title: "Fonte A" }]); // só as citadas
    expect(res.usage.inputTokens).toBe(210);
    expect(bodies).toHaveLength(3);
    expect((bodies[0]!.tools as { type: string }[]).map((t) => t.type)).toEqual(["web_search_20260209", "web_fetch_20260209"]);
    expect(bodies[1]!.messages).toHaveLength(2); // retomada com o conteúdo do assistente
    expect(JSON.stringify(bodies[2]!.messages)).toContain("https://a.org/1");
    expect(bodies[2]!.tools).toBeUndefined(); // fase de estruturação sem ferramentas
  });

  it("recusa vira erro de domínio", async () => {
    const { fn } = fakeFetch([msg([], "refusal")]);
    const ai = new AnthropicProvider({ apiKey: "sk-test", fetch: fn });
    await expect(ai.generateStructured({ purpose: "t", system: "s", messages: [{ role: "user", content: "x" }], schema: z.object({}), webResearch: {} })).rejects.toMatchObject({ code: "refused" });
  });
});

describe("AnthropicProvider — modelos", () => {
  it("usa o modelo pedido e só envia fallback de servidor quando o modelo aceita", async () => {
    const { fn, bodies } = fakeFetch([msg([{ type: "text", text: JSON.stringify({ a: 1 }) }], "end_turn"), msg([{ type: "text", text: JSON.stringify({ a: 2 }) }], "end_turn")]);
    const ai = new AnthropicProvider({ apiKey: "k", fetch: fn, maxRetries: 0 });
    await ai.generateStructured({ purpose: "t", system: "s", messages: [{ role: "user", content: "x" }], schema: z.object({ a: z.number() }), model: "claude-haiku-5-5" });
    await ai.generateStructured({ purpose: "t", system: "s", messages: [{ role: "user", content: "x" }], schema: z.object({ a: z.number() }), model: "claude-sonnet-5-5" });
    expect(bodies[0]!.model).toBe("claude-haiku-5-5");
    expect(bodies[0]!.fallbacks).toBeUndefined();
    expect(bodies[1]!.model).toBe("claude-sonnet-5-5");
    expect(bodies[1]!.fallbacks).toBe("default");
  });

  it("modelo alternativo após falha técnica do principal; modelo não integrado é recusado", async () => {
    const { fn, bodies } = fakeFetch([{ __status: 529 }, msg([{ type: "text", text: JSON.stringify({ a: 1 }) }], "end_turn")]);
    const ai = new AnthropicProvider({ apiKey: "k", fetch: fn, maxRetries: 0 });
    const r = await ai.generateStructured({ purpose: "t", system: "s", messages: [{ role: "user", content: "x" }], schema: z.object({ a: z.number() }), model: "claude-opus-5-5", fallbackModel: "claude-sonnet-5-5" });
    expect(r.data.a).toBe(1);
    expect(bodies.map((b) => b.model)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    await expect(ai.generateStructured({ purpose: "t", system: "s", messages: [{ role: "user", content: "x" }], schema: z.object({}), model: "gemini-3.8-flash" })).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("AnthropicProvider — streaming da saída estruturada", () => {
  it("entrega o texto parcial do campo e devolve o objeto final validado", async () => {
    const json = JSON.stringify({ reply: "Olá! Esta é uma resposta transmitida em partes.", extra: 1 });
    const chunks = [json.slice(0, 8), json.slice(8, 20), json.slice(20, 35), json.slice(35)];
    const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;
    const sse = [
      ev("message_start", { message: { id: "msg_s", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1 } } }),
      ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
      ...chunks.map((c) => ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: c } })),
      ev("content_block_stop", { index: 0 }),
      ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 30 } }),
      ev("message_stop", {}),
    ].join("");
    const bodies: Record<string, unknown>[] = [];
    const fn = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream", "request-id": "req_s" } });
    }) as unknown as typeof fetch;
    const ai = new AnthropicProvider({ apiKey: "k", fetch: fn, maxRetries: 0 });
    const parts: string[] = [];
    const r = await ai.generateStructured({
      purpose: "t", system: "s", messages: [{ role: "user", content: "x" }],
      schema: z.object({ reply: z.string(), extra: z.number() }),
      stream: { field: "reply", onText: (p) => parts.push(p) },
    });
    expect(bodies[0]!.stream).toBe(true);
    expect(r.data).toEqual({ reply: "Olá! Esta é uma resposta transmitida em partes.", extra: 1 });
    expect(r.usage.outputTokens).toBe(30);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[parts.length - 1]).toBe("Olá! Esta é uma resposta transmitida em partes.");
  });
});

describe("AnthropicProvider — autenticação, limites, erros e indisponibilidade (Bloco 33)", () => {
  const req = { purpose: "t", system: "s", messages: [{ role: "user" as const, content: "x" }], schema: z.object({ a: z.number() }) };
  const status = (s: number, type: string) => (async () => new Response(JSON.stringify({ type: "error", error: { type, message: "m" } }), { status: s, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

  it("sem chave: indisponível e nenhuma chamada é feita", async () => {
    let calls = 0;
    const ai = new AnthropicProvider({ apiKey: undefined as never, fetch: (async () => (calls++, new Response("{}"))) as unknown as typeof fetch });
    expect(ai.available).toBe(false);
    await expect(ai.generateStructured(req)).rejects.toBeTruthy();
    expect(calls).toBe(0);
  });

  it.each([
    [401, "authentication_error", "unavailable", false],
    [429, "rate_limit_error", "rate_limited", true],
    [529, "overloaded_error", "provider_error", true],
    [500, "api_error", "provider_error", true],
    [400, "invalid_request_error", "provider_error", false],
  ])("HTTP %i (%s) vira %s, repetível=%s — sem resposta inventada", async (s, type, code, retryable) => {
    const ai = new AnthropicProvider({ apiKey: "k", fetch: status(s, type), maxRetries: 0 });
    await expect(ai.generateStructured(req)).rejects.toMatchObject({ code, retryable });
  });

  it("rede indisponível vira falha técnica repetível", async () => {
    const ai = new AnthropicProvider({ apiKey: "k", fetch: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch, maxRetries: 0 });
    await expect(ai.generateStructured(req)).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });
});
