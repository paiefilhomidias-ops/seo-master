import { z } from "zod";
import { AIError, GeminiProvider, ManusProvider, ProviderRouter, geminiJsonSchema, modelsInfo, providerOfModel, requiredCapabilities, selectModel, type AIProvider, type StructuredRequest } from "../src";

/** Transporte HTTP simulado: confere o formato exato das APIs oficiais sem rede. */
function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const Out = z.object({ verdict: z.string(), score: z.number() });
const req = (over: Partial<StructuredRequest<z.infer<typeof Out>>> = {}): StructuredRequest<z.infer<typeof Out>> => ({ purpose: "t", system: "sys", messages: [{ role: "user", content: "oi" }], schema: Out, ...over });

describe("GeminiProvider (texto e análise multimodal, API oficial)", () => {
  it("generateContent: endpoint, chave no cabeçalho, instrução de sistema, imagem inline, esquema JSON, raciocínio, tokens", async () => {
    const f = fakeFetch(() =>
      json({
        candidates: [{ content: { parts: [{ text: "pensando", thought: true }, { text: '{"verdict":"boa","score":8}' }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 10 },
        modelVersion: "gemini-3.8-flash",
      }),
    );
    const g = new GeminiProvider({ apiKey: "gk", fetch: f.fn });
    const r = await g.generateStructured(
      req({
        model: "gemini-3.8-flash",
        effort: "low",
        messages: [
          { role: "user", content: [{ type: "image", mediaType: "image/png", base64: "AAA" }, { type: "text", text: "Avalie a thumbnail" }] },
          { role: "assistant", content: "ok" },
          { role: "user", content: [{ type: "pdf", base64: "PDF" }] },
        ],
      }),
    );
    expect(f.calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
    expect((f.calls[0]!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("gk");
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(body.systemInstruction).toEqual({ parts: [{ text: "sys" }] });
    expect(body.contents[0].parts[0]).toEqual({ inlineData: { mimeType: "image/png", data: "AAA" } });
    expect(body.contents[1].role).toBe("model");
    expect(body.contents[2].parts[0].inlineData.mimeType).toBe("application/pdf");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema.required).toEqual(["verdict", "score"]);
    expect(body.generationConfig.responseJsonSchema.$schema).toBeUndefined();
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
    expect(r.data).toEqual({ verdict: "boa", score: 8 });
    expect(r.usage).toEqual({ provider: "google", model: "gemini-3.8-flash", inputTokens: 120, outputTokens: 40 });
  });

  it("valida a resposta, mapeia bloqueios e erros oficiais; não oferece pesquisa na web; sem chave fica indisponível", async () => {
    const cases: [Response, string, boolean][] = [
      [json({ candidates: [{ content: { parts: [{ text: '{"verdict":1}' }] } }] }), "invalid_output", true],
      [json({ candidates: [{ content: { parts: [{ text: "não é json" }] } }] }), "invalid_output", true],
      [json({ promptFeedback: { blockReason: "SAFETY" } }), "refused", false],
      [json({ candidates: [{ finishReason: "PROHIBITED_CONTENT" }] }), "refused", false],
      [json({ candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }] }), "invalid_output", true],
      [json({ error: { code: 403, message: "API key not valid", status: "PERMISSION_DENIED" } }, 403), "unavailable", false],
      [json({ error: { code: 429, message: "quota", status: "RESOURCE_EXHAUSTED" } }, 429), "rate_limited", true],
      [json({ error: { code: 503, message: "overloaded" } }, 503), "provider_error", true],
      [json({ error: { code: 400, message: "bad schema" } }, 400), "provider_error", false],
    ];
    for (const [res, code, retryable] of cases) {
      const g = new GeminiProvider({ apiKey: "k", fetch: (async () => res) as unknown as typeof fetch });
      const e = await g.generateStructured(req({ model: "gemini-3.1-flash-lite" })).catch((x) => x);
      expect(e).toBeInstanceOf(AIError);
      expect([e.code, e.retryable]).toEqual([code, retryable]);
    }
    await expect(new GeminiProvider({ apiKey: "k" }).generateStructured(req({ model: "gemini-3.8-flash", webResearch: {} }))).rejects.toMatchObject({ code: "unavailable" });
    await expect(new GeminiProvider({}).generateStructured(req())).rejects.toMatchObject({ code: "unavailable" });
    await expect(new GeminiProvider({ apiKey: "k" }).generateStructured(req({ model: "claude-opus-5-5" }))).rejects.toMatchObject({ code: "unavailable" });
  });

  it("alternativo só dentro do Gemini e só para falhas técnicas", async () => {
    let n = 0;
    const f = fakeFetch(() => (n++ === 0 ? json({ error: { code: 503 } }, 503) : json({ candidates: [{ content: { parts: [{ text: '{"verdict":"x","score":1}' }] } }] })));
    const g = new GeminiProvider({ apiKey: "k", fetch: f.fn });
    const r = await g.generateStructured(req({ model: "gemini-3.8-flash", fallbackModel: "gemini-3.1-flash-lite" }));
    expect(f.calls[1]!.url).toContain("gemini-3.1-flash-lite");
    expect(r.usage.model).toBe("gemini-3.1-flash-lite");
    n = 0;
    const g2 = new GeminiProvider({ apiKey: "k", fetch: fakeFetch(() => json({ error: { code: 503 } }, 503)).fn });
    await expect(g2.generateStructured(req({ model: "gemini-3.8-flash", fallbackModel: "claude-opus-5-5" }))).rejects.toMatchObject({ code: "provider_error" });
  });
});

describe("ManusProvider (API oficial v2, tarefas assíncronas)", () => {
  it("cria a tarefa privada e não interativa com esquema, acompanha o estado, lê o resultado estruturado e registra créditos", async () => {
    let polls = 0;
    const f = fakeFetch((url) => {
      if (url.endsWith("/task.create")) return json({ ok: true, request_id: "r1", task_id: "t1", task_url: "https://manus.im/app/t1", task_title: "x" });
      if (url.includes("/task.detail")) return json({ ok: true, task: { id: "t1", status: polls++ < 1 ? "running" : "stopped", credit_usage: 42, task_url: "https://manus.im/app/t1" } });
      if (url.includes("/task.listMessages")) return json({ ok: true, messages: [{ type: "status_update", status_update: { agent_status: "stopped" } }, { type: "structured_output_result", structured_output_result: { success: true, value: { verdict: "mercado aquecido", score: 7 } } }], has_more: false });
      return json({ ok: false, error: { code: "not_found" } }, 404);
    });
    const m = new ManusProvider({ apiKey: "mk", fetch: f.fn, sleep: async () => {} });
    const r = await m.generateStructured(req({ model: "manus-standard", purpose: "research.market" }));
    const create = f.calls[0]!;
    expect(create.url).toBe("https://api.manus.ai/v2/task.create");
    expect((create.init.headers as Record<string, string>)["x-manus-api-key"]).toBe("mk");
    const body = JSON.parse(String(create.init.body));
    expect(body).toMatchObject({ agent_profile: "standard", interactive_mode: false, hide_in_task_list: true, share_visibility: "private" });
    expect(body.message.content).toContain("sys");
    expect(body.structured_output_schema.required).toEqual(["verdict", "score"]);
    expect(body.structured_output_schema.additionalProperties).toBe(false);
    expect(f.calls.filter((c) => c.url.includes("task.detail"))).toHaveLength(2);
    expect(r.data).toEqual({ verdict: "mercado aquecido", score: 7 });
    expect(r.usage).toEqual({ provider: "manus", model: "manus-standard", inputTokens: 0, outputTokens: 0, providerUnits: { unit: "manus_credits", amount: 42 } });
    expect(r.externalRef).toEqual({ id: "t1", url: "https://manus.im/app/t1" });
  });

  it("pedido de confirmação, erro, tempo limite e cancelamento interrompem a tarefa (task.stop)", async () => {
    for (const status of ["waiting", "error"]) {
      const f = fakeFetch((url) => (url.endsWith("/task.create") ? json({ ok: true, task_id: "t2" }) : url.includes("task.detail") ? json({ ok: true, task: { status } }) : json({ ok: true })));
      await expect(new ManusProvider({ apiKey: "k", fetch: f.fn, sleep: async () => {} }).generateStructured(req({ model: "manus-standard" }))).rejects.toBeInstanceOf(AIError);
      expect(f.calls.at(-1)!.url).toBe("https://api.manus.ai/v2/task.stop");
      expect(JSON.parse(String(f.calls.at(-1)!.init.body))).toEqual({ task_id: "t2" });
    }
    const f = fakeFetch((url) => (url.endsWith("/task.create") ? json({ ok: true, task_id: "t3" }) : url.includes("task.detail") ? json({ ok: true, task: { status: "running" } }) : json({ ok: true })));
    await expect(new ManusProvider({ apiKey: "k", fetch: f.fn, sleep: async () => {}, timeoutMs: -1 }).generateStructured(req({ model: "manus-standard" }))).rejects.toThrow(/tempo limite/);
    expect(f.calls.at(-1)!.url).toContain("task.stop");
  });

  it("resultado sem sucesso ou fora do esquema é erro; erros oficiais mapeados; imagens recusadas; sem chave indisponível", async () => {
    const done = (value: unknown, success = true) =>
      fakeFetch((url) => (url.endsWith("/task.create") ? json({ ok: true, task_id: "t" }) : url.includes("task.detail") ? json({ ok: true, task: { status: "stopped", credit_usage: 5 } }) : json({ ok: true, messages: [{ type: "structured_output_result", structured_output_result: { success, value, error: success ? null : "sem dados" } }] })));
    await expect(new ManusProvider({ apiKey: "k", fetch: done({ verdict: "", score: 0 }, false).fn, sleep: async () => {} }).generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "invalid_output", usage: { providerUnits: { amount: 5 } } });
    await expect(new ManusProvider({ apiKey: "k", fetch: done({ verdict: 3 }).fn, sleep: async () => {} }).generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "invalid_output" });
    await expect(new ManusProvider({ apiKey: "k", fetch: fakeFetch(() => json({ ok: false, error: { code: "unauthenticated", message: "bad key" } }, 401)).fn }).generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "unavailable" });
    await expect(new ManusProvider({ apiKey: "k", fetch: fakeFetch(() => json({ ok: false, error: { code: "rate_limited" } }, 429)).fn }).generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "rate_limited", retryable: true });
    await expect(new ManusProvider({ apiKey: "k" }).generateStructured(req({ model: "manus-standard", messages: [{ role: "user", content: [{ type: "image", mediaType: "image/png", base64: "A" }] }] }))).rejects.toMatchObject({ code: "unavailable" });
    await expect(new ManusProvider({ apiKey: "k" }).generateStructured(req({ model: "manus-standard", system: "x".repeat(20_000) }))).rejects.toThrow(/longa demais/);
    await expect(new ManusProvider({}).generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "unavailable" });
  });

  it("verificação da credencial usa task.list", async () => {
    const f = fakeFetch(() => json({ ok: true, tasks: [] }));
    await new ManusProvider({ apiKey: "k", fetch: f.fn }).probe();
    expect(f.calls[0]!.url).toBe("https://api.manus.ai/v2/task.list?limit=1");
  });
});

/** Adaptador de teste que registra os modelos chamados. */
function stub(id: string, available = true, fail?: AIError): AIProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    id,
    available,
    calls,
    async generateStructured<T>(r: StructuredRequest<T>) {
      calls.push(r.model!);
      if (fail) throw fail;
      return { data: { verdict: id, score: 1 } as T, usage: { provider: id, model: r.model!, inputTokens: 1, outputTokens: 1 } };
    },
  };
}

describe("ProviderRouter (camada central) e seleção por capacidade", () => {
  it("despacha pelo provedor do modelo e informa disponibilidade real por modelo", async () => {
    const a = stub("anthropic");
    const g = stub("google");
    const r = new ProviderRouter({ providers: [a, g, stub("manus", false)] });
    expect(r.available).toBe(true);
    await r.generateStructured(req({ model: "gemini-3.8-flash" }));
    await r.generateStructured(req());
    expect(g.calls).toEqual(["gemini-3.8-flash"]);
    expect(a.calls).toEqual(["claude-opus-5-5"]);
    expect(r.isModelAvailable("manus-standard")).toBe(false);
    expect(r.unavailableReason("manus-standard")).toMatch(/não está configurada/);
    await expect(r.generateStructured(req({ model: "manus-standard" }))).rejects.toMatchObject({ code: "unavailable" });
    expect(r.unavailableReason("gpt-9")).toMatch(/não está disponível/);
  });

  it("integração desativada pelo administrador não é usada", async () => {
    const off: Record<string, string> = { google: "disabled" };
    const r = new ProviderRouter({ providers: [stub("anthropic"), stub("google")], disabled: () => off });
    expect(r.unavailableReason("gemini-3.8-flash")).toMatch(/desativada pelo administrador/);
    await expect(r.generateStructured(req({ model: "gemini-3.8-flash" }))).rejects.toMatchObject({ code: "unavailable" });
    delete off.google;
    expect(r.isModelAvailable("gemini-3.8-flash")).toBe(true);
  });

  it("recusa modelo sem a capacidade exigida (pesquisa na web, imagens) — nunca troca em silêncio", async () => {
    const g = stub("google");
    const r = new ProviderRouter({ providers: [stub("anthropic"), g, stub("manus")] });
    await expect(r.generateStructured(req({ model: "gemini-3.8-flash", webResearch: {} }))).rejects.toThrow(/pesquisa na internet/);
    await expect(r.generateStructured(req({ model: "manus-standard", messages: [{ role: "user", content: [{ type: "image", mediaType: "image/png", base64: "A" }] }] }))).rejects.toThrow(/leitura de imagens/);
    expect(g.calls).toEqual([]);
    expect(requiredCapabilities({ messages: [{ role: "user", content: [{ type: "pdf", base64: "x" }] }], webResearch: { maxSearches: 2 } }).sort()).toEqual(["pdf", "structured", "text", "web_research"]);
  });

  it("alternativo de outro provedor só quando configurado, compatível e em falha técnica", async () => {
    const a = stub("anthropic", true, new AIError("caiu", "provider_error", true));
    const g = stub("google");
    const r = new ProviderRouter({ providers: [a, g] });
    const res = await r.generateStructured(req({ model: "claude-opus-5-5", fallbackModel: "gemini-3.8-flash" }));
    expect(res.data.verdict).toBe("google");
    // Recusa não troca de provedor.
    const refused = new ProviderRouter({ providers: [stub("anthropic", true, new AIError("não", "refused")), g] });
    await expect(refused.generateStructured(req({ fallbackModel: "gemini-3.8-flash" }))).rejects.toMatchObject({ code: "refused" });
    // Alternativo incompatível (sem pesquisa na web) é descartado.
    await expect(r.generateStructured(req({ fallbackModel: "gemini-3.8-flash", webResearch: {} }))).rejects.toMatchObject({ code: "provider_error" });
  });

  it("seleção automática considera capacidade, disponibilidade, custo e velocidade", () => {
    const all = () => true;
    expect(selectModel({ required: ["text", "structured"], isAvailable: all })).toBe("claude-opus-5-5");
    expect(selectModel({ required: ["text", "structured"], prefer: "cost", isAvailable: all })).toBe("claude-haiku-5-5");
    expect(selectModel({ required: ["vision"], providerId: "google", prefer: "cost", isAvailable: all })).toBe("gemini-3.1-flash-lite");
    expect(selectModel({ required: ["web_research"], providerId: "google", isAvailable: all })).toBeNull();
    expect(selectModel({ required: ["web_research"], isAvailable: (m) => m.startsWith("manus") })).toBeNull();
    expect(selectModel({ required: ["web_research"], allowLongRunning: true, isAvailable: (m) => m.startsWith("manus") })).toBe("manus-standard");
  });

  it("catálogo: provedores dos modelos e disponibilidade conforme credenciais", () => {
    expect(providerOfModel("gemini-3.8-flash")?.id).toBe("google");
    expect(providerOfModel("manus-standard")?.id).toBe("manus");
    const info = modelsInfo({ anthropic: true, google: false, manus: { configured: true, disabledReason: "Desativada pelo administrador." } });
    expect(info.find((m) => m.id === "claude-sonnet-5-5")).toMatchObject({ available: true, capabilities: expect.arrayContaining(["web_research"]) });
    expect(info.find((m) => m.id === "gemini-3.8-flash")).toMatchObject({ available: false, unavailableReason: expect.stringMatching(/GEMINI_API_KEY/) });
    expect(info.find((m) => m.id === "manus-standard")).toMatchObject({ available: false, longRunning: true, unavailableReason: "Desativada pelo administrador." });
    expect(geminiJsonSchema(z.object({ a: z.string().optional() })).required).toBeUndefined();
  });
});
