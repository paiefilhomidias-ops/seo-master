import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeProvider } from "@seo-master/ai";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";

const noUpdates = {
  idea: null, goal: null, audience: null, niche: null, format: null, duration: null, visualStyle: null,
  narrativeStyle: null, newReferences: [], newConstraints: [], newPreferences: [], newNotes: [], skippedTopics: [],
};

async function setup(ai = new FakeProvider()) {
  const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
  return buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai, db: { kind: "pglite" } });
}

function multipart(name: string, type: string, content: Buffer) {
  const boundary = "----smtest";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload: body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("API", () => {
  it("sessão, upload, entrevista e isolamento por usuário", async () => {
    const app = await setup(
      new FakeProvider().on("ideas.interview_turn", () => ({ reply: "Qual o público?", title: "Canal de receitas", updates: noUpdates, readyForBriefing: false })),
    );
    const asA = { cookie: "sm_dev_user=demo-a" };
    const asB = { cookie: "sm_dev_user=demo-b" };

    const session = await app.inject({ method: "GET", url: "/api/session", headers: asA });
    expect(session.json().user.name).toBe("Usuário Demo A");

    const up = multipart("notas.md", "text/markdown", Buffer.from("# Notas\nReceitas veganas rápidas"));
    const file = await app.inject({ method: "POST", url: "/api/files", ...up, headers: { ...up.headers, ...asA } });
    expect(file.statusCode).toBe(201);

    const created = await app.inject({
      method: "POST", url: "/api/ideas", headers: asA, payload: { text: "Canal de receitas", attachmentIds: [file.json().id] },
    });
    expect(created.statusCode).toBe(200);
    const idea = created.json();
    expect(idea.messages[0].attachments[0].name).toBe("notas.md");

    expect((await app.inject({ method: "GET", url: `/api/ideas/${idea.id}`, headers: asB })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/ideas", headers: asB })).json()).toEqual([]);

    // B não consegue usar o arquivo de A
    const other = await app.inject({ method: "POST", url: "/api/ideas", headers: asB, payload: {} });
    const steal = await app.inject({
      method: "POST", url: `/api/ideas/${other.json().id}/messages`, headers: asB, payload: { text: "oi", attachmentIds: [file.json().id] },
    });
    expect(steal.statusCode).toBe(400);
    await app.close();
  });

  it("rejeita arquivo cujo conteúdo não bate com o tipo", async () => {
    const app = await setup();
    const fake = multipart("x.pdf", "application/pdf", Buffer.from("not a pdf"));
    const res = await app.inject({ method: "POST", url: "/api/files", ...fake });
    expect(res.statusCode).toBe(415);
    await app.close();
  });

  it("retorna 503 claro quando a IA não está configurada, mantendo a mensagem salva", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { db: { kind: "pglite" } });
    const s = await app.inject({ method: "GET", url: "/api/session" });
    expect(s.json().aiConfigured).toBe(false);
    const res = await app.inject({ method: "POST", url: "/api/ideas", payload: { text: "Ideia" } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("ai_unavailable");
    const list = await app.inject({ method: "GET", url: "/api/ideas" });
    const detail = await app.inject({ method: "GET", url: `/api/ideas/${list.json()[0].id}` });
    expect(detail.json().messages[0].content).toBe("Ideia");
    await app.close();
  });

  it("valida entrada", async () => {
    const app = await setup();
    expect((await app.inject({ method: "GET", url: "/api/ideas/nao-e-uuid" })).statusCode).toBe(400);
    await app.close();
  });
});

describe("API do Sigma", () => {
  it("lista agentes, cria projeto e isola por usuário", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const ai = new FakeProvider().on("sigma.chat", () => ({ reply: "Qual é o objetivo?", actions: [], memory: [], projectName: "Canal de culinária" }));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai, db: { kind: "pglite" }, background: false });
    const agents = await app.inject({ method: "GET", url: "/api/sigma/agents" });
    expect(agents.json().length).toBe(5);
    const created = await app.inject({ method: "POST", url: "/api/sigma/projects", headers: { cookie: "sm_dev_user=demo-a" }, payload: { text: "Quero um canal de culinária" } });
    expect(created.statusCode).toBe(200);
    expect(created.json().name).toBe("Canal de culinária");
    expect(created.json().messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    const other = await app.inject({ method: "GET", url: `/api/sigma/projects/${created.json().id}`, headers: { cookie: "sm_dev_user=demo-b" } });
    expect(other.statusCode).toBe(404);
    const bad = await app.inject({ method: "POST", url: `/api/sigma/projects/${created.json().id}/plan/approve`, headers: { cookie: "sm_dev_user=demo-a" } });
    expect(bad.statusCode).toBe(409);
    await app.close();
  });
});

describe("API do Marketplace", () => {
  it("créditos na sessão, contratação gratuita e isolamento", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const s = await app.inject({ method: "GET", url: "/api/session", headers: A });
    expect(s.json().credits).toEqual({ balance: 1000, plan: "Gratuito" });
    const ov = await app.inject({ method: "GET", url: "/api/agents/overview", headers: A });
    expect(ov.json().firstVisit).toBe(true);
    const hire = await app.inject({ method: "POST", url: "/api/agents/catalog/research-agent/hire", headers: A });
    expect(hire.statusCode).toBe(200);
    const hireId = hire.json().hireId;
    expect((await app.inject({ method: "GET", url: "/api/session", headers: A })).json().credits.balance).toBe(1000);
    expect((await app.inject({ method: "GET", url: `/api/agents/hires/${hireId}`, headers: { cookie: "sm_dev_user=demo-b" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/agents/catalog/../hire", headers: A })).statusCode).toBe(404);
    const off = await app.inject({ method: "PATCH", url: `/api/agents/hires/${hireId}`, headers: A, payload: { status: "inactive" } });
    expect(off.json().status).toBe("inactive");
    await app.close();
  });
});

describe("API do AI Agent Studio", () => {
  it("modelos com disponibilidade real, criação, ativação e uso no Marketplace", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const models = (await app.inject({ method: "GET", url: "/api/studio/models", headers: A })).json();
    expect(models.find((m: { id: string }) => m.id === "gemini-3.8-flash")).toMatchObject({ available: false, capabilities: expect.arrayContaining(["vision", "pdf"]) });
    expect(models.find((m: { id: string }) => m.id === "manus-standard")).toMatchObject({ available: false, longRunning: true });
    const { defaultConfig } = await import("@seo-master/agents");
    const created = await app.inject({ method: "POST", url: "/api/studio/agents", headers: A, payload: { config: defaultConfig("Meu Agente"), note: "" } });
    expect(created.statusCode).toBe(200);
    const id = created.json().id;
    const act = await app.inject({ method: "POST", url: `/api/studio/agents/${id}/activate`, headers: A, payload: { active: true } });
    expect(act.json().status).toBe("active");
    const hires = (await app.inject({ method: "GET", url: "/api/agents/hires", headers: A })).json();
    expect(hires.some((h: { agent: { name: string; origin: string } }) => h.agent.name === "Meu Agente" && h.agent.origin === "custom")).toBe(true);
    expect((await app.inject({ method: "GET", url: `/api/studio/agents/${id}`, headers: { cookie: "sm_dev_user=demo-b" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/files/${id}/content`, headers: A })).statusCode).toBe(404);
    await app.close();
  });
});

describe("API do Agent Canvas", () => {
  it("estado, layout, isolamento e tempo real (SSE)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const ai = new FakeProvider().on("sigma.chat", () => ({ reply: "Certo.", actions: [], memory: [], projectName: "Canal" }));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai, db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    const id = (await app.inject({ method: "POST", url: "/api/sigma/projects", headers: A, payload: { text: "Quero um canal" } })).json().id;

    const st = await app.inject({ method: "GET", url: `/api/canvas/projects/${id}`, headers: A });
    expect(st.statusCode).toBe(200);
    expect(st.json().sigma.state).toBe("available");
    expect((await app.inject({ method: "GET", url: `/api/canvas/projects/${id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/canvas/projects/${id}/events`, headers: B })).statusCode).toBe(404);
    const layout = { data: { positions: { sigma: { x: 1, y: 2 } }, groups: [] }, baseVersion: 0 };
    expect((await app.inject({ method: "PUT", url: `/api/canvas/projects/${id}/layout`, headers: A, payload: layout })).json().version).toBe(1);
    expect((await app.inject({ method: "PUT", url: `/api/canvas/projects/${id}/layout`, headers: A, payload: layout })).statusCode).toBe(409);
    expect((await app.inject({ method: "PUT", url: `/api/canvas/projects/${id}/layout`, headers: A, payload: { ...layout, data: { positions: {}, groups: [{ id: "g", name: "", color: "x", members: [] }] } } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/canvas/templates", headers: A })).json()).toEqual([]);

    // SSE: conexão real; uma mensagem ao Sigma gera o evento "change".
    const addr = await app.listen({ port: 0, host: "127.0.0.1" });
    const ctrl = new AbortController();
    const res = await fetch(`${addr}/api/canvas/projects/${id}/events`, { headers: A, signal: ctrl.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const until = async (needle: string) => {
      while (!buf.includes(needle)) buf += dec.decode((await reader.read()).value);
    };
    await until("event: ready");
    await app.inject({ method: "POST", url: `/api/sigma/projects/${id}/messages`, headers: A, payload: { text: "Oi" } });
    await until("event: change");
    ctrl.abort();
    await app.close();
  });
});

describe("API de Equipes", () => {
  it("cria, valida, associa e isola por usuário", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const ai = new FakeProvider()
      .on("sigma.chat", () => ({ reply: "Certo.", actions: [], memory: [], projectName: "Canal" }))
      .on("teams.suggest", () => ({ members: [{ agentSlug: "script-agent", responsibility: "Roteiros" }, { agentSlug: "seo-agent", responsibility: "SEO" }], leaderSlug: null, recommendedHires: [], rationale: "ok" }));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai, db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    await app.inject({ method: "POST", url: "/api/agents/catalog/script-agent/hire", headers: A });
    const pid = (await app.inject({ method: "POST", url: "/api/sigma/projects", headers: A, payload: { text: "Quero um canal" } })).json().id;
    expect((await app.inject({ method: "POST", url: "/api/teams", headers: A, payload: { name: "X", members: [{ agentSlug: "seo-agent" }] } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/teams", headers: A, payload: { name: "X", color: "roxo" } })).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/teams", headers: A, payload: { name: "Roteiro", members: [{ agentSlug: "script-agent", responsibility: "Roteiros" }], leaderSlug: "script-agent" } });
    expect(created.statusCode).toBe(200);
    const id = created.json().id;
    const att = await app.inject({ method: "POST", url: `/api/teams/${id}/projects`, headers: A, payload: { projectId: pid } });
    expect(att.json().linkedProjects).toHaveLength(1);
    const canvas = (await app.inject({ method: "GET", url: `/api/canvas/projects/${pid}`, headers: A })).json();
    expect(canvas.teams).toEqual([{ id, name: "Roteiro", color: "neutral", status: "active", leaderSlug: "script-agent", members: ["script-agent"] }]);
    expect((await app.inject({ method: "GET", url: `/api/teams/${id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/teams/${id}/pause`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/teams", headers: B })).json()).toEqual([]);
    // Sugestão do Sigma: só agentes contratados entram como membros.
    const sug = await app.inject({ method: "POST", url: "/api/teams/suggest", headers: A, payload: { objective: "Canal de finanças" } });
    expect(sug.json().members.map((m: { agentSlug: string }) => m.agentSlug)).toEqual(["script-agent"]);
    await app.close();
  });
});

describe("API do Shorts Architect", () => {
  it("upload com direitos, mídia com Range, exportação e isolamento", async () => {
    const { readFileSync } = await import("node:fs");
    const dir = mkdtempSync(join(tmpdir(), "sm-api-"));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    const s = (await app.inject({ method: "POST", url: "/api/shorts", headers: A, payload: { name: "Teste" } })).json();
    expect(s.capabilities).toMatchObject({ rendering: true, youtubePublishing: false, speechToText: false });
    const video = readFileSync(join(__dirname, "../../../e2e/fixtures/aula-teste.mp4"));
    const form = (fields: Record<string, string>, name: string, type: string, content: Buffer) => {
      const boundary = "----smshorts";
      const parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
      const body = Buffer.concat([...parts, Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      return { payload: body, headers: { ...A, "content-type": `multipart/form-data; boundary=${boundary}` } };
    };
    // Sem declarar direitos de uso, o envio é recusado.
    const noRights = await app.inject({ method: "POST", url: `/api/shorts/${s.id}/media`, ...form({ role: "source" }, "v.mp4", "video/mp4", video) });
    expect(noRights.statusCode).toBe(400);
    expect(noRights.json().error.message).toMatch(/direitos/);
    expect((await app.inject({ method: "POST", url: `/api/shorts/${s.id}/media`, ...form({ role: "source", rights: "own" }, "x.pdf", "application/pdf", Buffer.from("%PDF-")) })).statusCode).toBe(400);
    const up = await app.inject({ method: "POST", url: `/api/shorts/${s.id}/media`, ...form({ role: "source", rights: "licensed" }, "aula.mp4", "video/mp4", video) });
    expect(up.statusCode).toBe(200);
    const m = up.json().media[0];
    expect(m).toMatchObject({ status: "ready", rights: "licensed", probe: { width: 1280, height: 720 } });
    const range = await app.inject({ method: "GET", url: m.url, headers: { ...A, range: "bytes=10-19" } });
    expect(range.statusCode).toBe(206);
    expect(range.headers["content-range"]).toBe(`bytes 10-19/${video.length}`);
    expect(range.rawPayload.equals(video.subarray(10, 20))).toBe(true);
    expect((await app.inject({ method: "GET", url: m.url, headers: { ...A, range: `bytes=${video.length + 5}-` } })).statusCode).toBe(416);
    expect((await app.inject({ method: "GET", url: m.url, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/shorts/${s.id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/shorts/${s.id}/media`, ...form({ role: "source", rights: "own" }, "aula.mp4", "video/mp4", video), headers: { ...form({ role: "source", rights: "own" }, "aula.mp4", "video/mp4", video).headers, ...B } })).statusCode).toBe(404);
    // Sem roteiro, o SEO é recusado; sem legendas, não há SRT; render valida a montagem.
    expect((await app.inject({ method: "GET", url: `/api/shorts/${s.id}/export/captions.srt`, headers: A })).statusCode).toBe(409);
    const render = await app.inject({ method: "POST", url: `/api/shorts/${s.id}/render`, headers: A });
    expect(render.statusCode).toBe(400);
    expect(render.json().error.details).toEqual([expect.stringContaining("vazia")]);
    const meta = await app.inject({ method: "GET", url: `/api/shorts/${s.id}/export/metadata.txt`, headers: A });
    expect(meta.headers["content-disposition"]).toContain("attachment");
    expect(meta.body).toContain("STATUS: não aprovado");
    await app.close();
  });
});

describe("API do Agent Core", () => {
  it("execuções, custos, provedores, memória, comunicação, tarefas e isolamento", async () => {
    const out = { summary: "Pesquisa feita", deliverable: "Fontes e achados da pesquisa. ".repeat(4), assumptions: [], openQuestions: [], requests: [] };
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 500 })
      .on("agents.chat.research-agent", () => ({ reply: "Resposta do agente." }))
      .on("agents.task.research-agent", () => out);
    const app = await setup(ai);
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    const hireId = (await app.inject({ method: "POST", url: "/api/agents/catalog/research-agent/hire", headers: A })).json().hireId;

    // Chat do Marketplace passa pelo núcleo e fica registrado com custo.
    expect((await app.inject({ method: "POST", url: `/api/agents/hires/${hireId}/chat`, headers: A, payload: { text: "oi", attachmentIds: [] } })).statusCode).toBe(200);
    const runs = (await app.inject({ method: "GET", url: "/api/core/runs", headers: A })).json();
    expect(runs[0]).toMatchObject({ agentSlug: "research-agent", module: "marketplace", status: "succeeded" });
    expect((await app.inject({ method: "GET", url: "/api/core/runs", headers: B })).json()).toEqual([]);
    const stats = (await app.inject({ method: "GET", url: "/api/core/stats?days=7", headers: A })).json();
    expect(stats.byModule.some((m: { module: string }) => m.module === "marketplace")).toBe(true);

    // Provedores: só o Claude é integrado; os demais aparecem como não integrados.
    const providers = (await app.inject({ method: "GET", url: "/api/core/providers", headers: A })).json();
    expect(providers.find((p: { id: string }) => p.id === "anthropic")).toMatchObject({ integrated: true });
    // Gemini e Manus têm adaptador, mas sem chave ficam indisponíveis; NotebookLM não tem API adequada.
    expect(providers.find((p: { id: string }) => p.id === "google")).toMatchObject({ integrated: true, configured: false, available: false });
    expect(providers.find((p: { id: string }) => p.id === "elevenlabs")).toMatchObject({ integrated: true, configured: false, available: false });
    expect(providers.find((p: { id: string }) => p.id === "manus")).toMatchObject({ integrated: true, configured: false, available: false });
    expect(providers.find((p: { id: string }) => p.id === "notebooklm")).toMatchObject({ integrated: false, available: false });
    const agents = (await app.inject({ method: "GET", url: "/api/core/agents", headers: A })).json();
    expect(agents.some((x: { slug: string; kind: string }) => x.slug === "sigma" && x.kind === "system")).toBe(true);

    // Memória: criar, editar, remover; B não vê nem altera.
    const mem = await app.inject({ method: "POST", url: "/api/core/memory", headers: A, payload: { scope: "agent", agentSlug: "research-agent", content: "Prefere fontes primárias." } });
    expect(mem.statusCode).toBe(200);
    const memId = mem.json().id;
    expect((await app.inject({ method: "PUT", url: `/api/core/memory/${memId}`, headers: B, payload: { content: "x" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/api/core/memory/${memId}`, headers: A, payload: { content: "Prefere fontes oficiais." } })).json().content).toBe("Prefere fontes oficiais.");
    expect((await app.inject({ method: "POST", url: "/api/core/memory", headers: A, payload: { scope: "agent", agentSlug: "nao-existe", content: "x" } })).statusCode).toBe(400);

    // Instrução do usuário: só para agentes contratados; entregue na próxima tarefa.
    expect((await app.inject({ method: "POST", url: "/api/core/comms/instruction", headers: A, payload: { toSlug: "seo-agent", body: "oi" } })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/api/core/comms/instruction", headers: A, payload: { toSlug: "research-agent", body: "Cite as datas das fontes." } })).statusCode).toBe(200);

    // Tarefa individual: executa pelo núcleo; o resultado aguarda aprovação (autonomia Assistido).
    const t = await app.inject({ method: "POST", url: "/api/core/tasks", headers: A, payload: { agentSlug: "research-agent", title: "Pesquisar tendências", objective: "Levantar tendências do nicho" } });
    expect(t.statusCode).toBe(200);
    let task = t.json();
    for (let i = 0; i < 50 && !["awaiting_approval", "done", "failed"].includes(task.status); i++) {
      await new Promise((r) => setTimeout(r, 100));
      task = (await app.inject({ method: "GET", url: `/api/core/tasks/${task.id}`, headers: A })).json();
    }
    expect(task.status).toBe("awaiting_approval");
    expect(ai.calls.at(-1)!.messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n")).toContain("Cite as datas das fontes.");
    expect((await app.inject({ method: "GET", url: `/api/core/tasks/${task.id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/core/tasks/${task.id}/approve`, headers: A })).json().status).toBe("done");
    expect((await app.inject({ method: "POST", url: `/api/core/tasks/${task.id}/cancel`, headers: A })).statusCode).toBe(409);
    const comms = (await app.inject({ method: "GET", url: "/api/core/comms", headers: A })).json();
    expect(comms.some((c: { type: string; status: string }) => c.type === "instruction" && c.status === "delivered")).toBe(true);
    expect((await app.inject({ method: "DELETE", url: `/api/core/memory/${memId}`, headers: A })).statusCode).toBe(204);
    await app.close();
  });
});

describe("API do Projects & AI Workspace", () => {
  it("projeto, upload em streaming com Range, conversa assíncrona, tarefas, busca e isolamento", async () => {
    const ai = new FakeProvider({ inputTokens: 1_000, outputTokens: 200 }).on("workspace.chat.assistant", () => ({ reply: "Olá do Assistente" }));
    const app = await setup(ai);
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    const created = await app.inject({ method: "POST", url: "/api/workspace/projects", headers: A, payload: { name: "Receitas rápidas", tags: ["receitas"] } });
    expect(created.statusCode).toBe(200);
    const pid = created.json().id;
    expect((await app.inject({ method: "GET", url: `/api/workspace/projects/${pid}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/workspace/projects", headers: A, payload: { name: "x" } })).statusCode).toBe(400);

    // Upload: assinatura conferida; Range para mídia; tipo inválido recusado.
    const bad = multipart("falso.pdf", "application/pdf", Buffer.from("texto"));
    expect((await app.inject({ method: "POST", url: `/api/workspace/projects/${pid}/files`, ...bad, headers: { ...bad.headers, ...A } })).statusCode).toBe(400);
    const md = multipart("notas.md", "text/markdown", Buffer.from("# Notas\nAbacaxi e hortelã"));
    const up = await app.inject({ method: "POST", url: `/api/workspace/projects/${pid}/files?category=Roteiros&shared=0`, ...md, headers: { ...md.headers, ...A } });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ category: "Roteiros", sharedWithAgents: false, preview: "text" });
    const fileId = up.json().fileId;
    const part = await app.inject({ method: "GET", url: `/api/workspace/files/${fileId}/content`, headers: { ...A, range: "bytes=0-6" } });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe("# Notas");
    expect(part.headers["content-security-policy"]).toContain("sandbox");
    expect((await app.inject({ method: "GET", url: `/api/workspace/files/${fileId}/content`, headers: B })).statusCode).toBe(404);
    const dl = await app.inject({ method: "GET", url: `/api/workspace/files/${fileId}/content?download=1`, headers: A });
    expect(dl.headers["content-disposition"]).toContain("attachment");

    // Conversa no projeto: resposta assíncrona.
    const conv = await app.inject({ method: "POST", url: "/api/workspace/conversations", headers: A, payload: { text: "Ideias de receitas", projectId: pid } });
    expect(conv.statusCode).toBe(200);
    let c = conv.json();
    for (let i = 0; i < 50 && c.messages.at(-1).status === "generating"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      c = (await app.inject({ method: "GET", url: `/api/workspace/conversations/${c.id}`, headers: A })).json();
    }
    expect(c.messages.at(-1)).toMatchObject({ status: "complete", content: "Olá do Assistente" });
    expect((await app.inject({ method: "GET", url: `/api/workspace/conversations/${c.id}`, headers: B })).statusCode).toBe(404);

    // Tarefa, agenda, busca.
    const t = await app.inject({ method: "POST", url: "/api/workspace/tasks", headers: A, payload: { projectId: pid, title: "Gravar episódio 1", dueDate: "2030-05-10" } });
    expect(t.statusCode).toBe(200);
    const cal = (await app.inject({ method: "GET", url: "/api/workspace/calendar?from=2030-05-01&to=2030-05-31", headers: A })).json();
    expect(cal.map((x: { title: string }) => x.title)).toContain("Gravar episódio 1");
    const s = (await app.inject({ method: "GET", url: "/api/workspace/search?q=hortel%C3%A3", headers: A })).json();
    expect(s.files[0]).toMatchObject({ name: "notas.md" });
    expect((await app.inject({ method: "GET", url: "/api/workspace/search?q=hortel%C3%A3", headers: B })).json().files).toEqual([]);
    // Exclusão é operação sensível: sem aprovação, nada acontece (428 com a descrição do servidor).
    const del = (confirmName: string) => ({ method: "POST" as const, url: `/api/workspace/projects/${pid}/delete`, payload: { confirmName } });
    const pending = await app.inject({ ...del("errado"), headers: A });
    expect(pending.statusCode).toBe(428);
    const ap = pending.json().error.details.approval;
    expect(ap.summary).toContain("Receitas rápidas");
    expect((await app.inject({ ...del("errado"), headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/security/approvals/${ap.id}/confirm`, headers: B, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/security/approvals/${ap.id}/confirm`, headers: A, payload: {} })).statusCode).toBe(200);
    expect((await app.inject({ ...del("errado"), headers: { ...A, "x-approval-id": ap.id } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `/api/security/approvals/${ap.id}`, headers: A })).json().status).toBe("failed");
    // A aprovação é de uso único.
    const again = await app.inject({ ...del("Receitas rápidas"), headers: { ...A, "x-approval-id": ap.id } });
    expect(again.statusCode).toBe(428);
    const ap2 = again.json().error.details.approval;
    await app.inject({ method: "POST", url: `/api/security/approvals/${ap2.id}/confirm`, headers: A, payload: {} });
    expect((await app.inject({ ...del("Receitas rápidas"), headers: { ...A, "x-approval-id": ap2.id } })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: `/api/security/approvals/${ap2.id}`, headers: A })).json().status).toBe("executed");
    await app.close();
  });
});

describe("API do Channel Architect", () => {
  it("entrevista com edição parcial das respostas, decisões parciais, exportação e isolamento", async () => {
    const NO = { desiredName: null, nameIdeas: [], niche: null, subniche: null, mainTheme: null, audience: null, ageRange: null, audienceInterests: [], goals: null, differentiators: [], competitors: [], personality: null, positioning: null, communicationStyle: null, visualIdentity: null, contentTypes: [], videoFormats: [], frequency: null, growthGoals: null, preferences: [], constraints: [], notes: [], skippedTopics: [] };
    const ai = new FakeProvider().on("channels.interview", () => ({ reply: "E o público?", updates: { ...NO, niche: "Culinária", mainTheme: "Receitas rápidas" }, readyToBuild: false }));
    const app = await setup(ai);
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    expect((await app.inject({ method: "GET", url: "/api/channels/status", headers: A })).json()).toMatchObject({ dataApi: false, oauth: false });
    const s0 = (await app.inject({ method: "POST", url: "/api/channels/start", headers: A, payload: { mode: "create" } })).json();
    const s1 = (await app.inject({ method: "POST", url: `/api/channel-sessions/${s0.id}/messages`, headers: A, payload: { text: "Canal de receitas rápidas" } })).json();
    expect(s1.facts).toMatchObject({ niche: "Culinária", mainTheme: "Receitas rápidas" });
    // Editar UMA resposta não apaga as outras.
    const s2 = (await app.inject({ method: "PATCH", url: `/api/channel-sessions/${s0.id}/facts`, headers: A, payload: { frequency: "2 por semana" } })).json();
    expect(s2.facts).toMatchObject({ niche: "Culinária", mainTheme: "Receitas rápidas", frequency: "2 por semana" });
    expect((await app.inject({ method: "GET", url: `/api/channel-sessions/${s0.id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/channels/${s0.channelId}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/channels", headers: B })).json()).toEqual([]);
    // Reformulação: decisões parciais aceitas; busca pública sem chave = erro claro (503).
    const r0 = (await app.inject({ method: "POST", url: "/api/channels/start", headers: A, payload: { mode: "reformulate", name: "Canal Antigo" } })).json();
    expect((await app.inject({ method: "POST", url: `/api/channel-sessions/${r0.id}/snapshot`, headers: A, payload: { handle: "@antigo", fetchPublic: true } })).statusCode).toBe(503);
    expect((await app.inject({ method: "POST", url: `/api/channel-sessions/${r0.id}/snapshot`, headers: A, payload: { title: "Canal Antigo", description: "Receitas", recentTitles: ["Bolo de caneca"] } })).json().snapshot).toMatchObject({ source: "user_provided" });
    const d = await app.inject({ method: "PUT", url: `/api/channel-sessions/${r0.id}/decisions`, headers: A, payload: { decisions: { name: "preserve" } } });
    expect(d.statusCode).toBe(200);
    expect(d.json().decisions).toEqual({ name: "preserve" });
    // Sem manual ainda: exportação responde 404 com mensagem.
    expect((await app.inject({ method: "GET", url: `/api/channels/${s0.channelId}/manual.md`, headers: A })).statusCode).toBe(404);
    await app.close();
  });
});

describe("API do ElevenLabs Sentence Sync", () => {
  it("sem chave: status honesto, roteiro dividido e geração recusada com 503", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-voice-"));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    expect((await app.inject({ method: "GET", url: "/api/voice/status", headers: A })).json()).toMatchObject({ available: false, quota: null });
    expect((await app.inject({ method: "GET", url: "/api/voice/voices", headers: A })).json()).toEqual([]);
    const v = (await app.inject({ method: "POST", url: "/api/voice/projects", headers: A, payload: { name: "Ep. 1", script: "Olá. Tudo bem? Vamos começar." } })).json();
    expect(v.segments.map((s: { text: string; status: string }) => [s.text, s.status])).toEqual([["Olá.", "missing"], ["Tudo bem?", "missing"], ["Vamos começar.", "missing"]]);
    const gen = await app.inject({ method: "POST", url: `/api/voice/projects/${v.id}/generate`, headers: A, payload: {} });
    expect(gen.statusCode).toBe(503);
    expect(gen.json().error.message).toContain("ELEVENLABS_API_KEY");
    expect((await app.inject({ method: "GET", url: `/api/voice/projects/${v.id}`, headers: B })).statusCode).toBe(404);
    await app.close();
  });
});

describe("API do VoiceScript Architect", () => {
  it("cria, adapta pelo Agent Core, aplica o aceito, envia à narração com as pausas e isola por workspace", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sm-api-vs-"));
    const ai = new FakeProvider().on("voicescript.adapt", () => ({
      analysis: [], edits: [{ from: "s2", to: "s2", text: "Tudo certo por aí?", kind: "naturalidade", reason: "Mais falado." }],
      pauses: [{ after: "s1", ms: 600, reason: "Respiro." }], emphasis: [], intonation: [], pronunciation: [], notes: "",
    }));
    const app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "dev", DATA_DIR: dir }), { ai, db: { kind: "pglite" }, background: false });
    const A = { cookie: "sm_dev_user=demo-a" };
    const B = { cookie: "sm_dev_user=demo-b" };
    const s = (await app.inject({ method: "POST", url: "/api/voicescript/scripts", headers: A, payload: { name: "Ep. 1", text: "Olá. Tudo bem? Vamos começar.", style: "conversacional" } })).json();
    expect(s.current).toMatchObject({ number: 1, kind: "original" });
    expect((await app.inject({ method: "GET", url: `/api/voicescript/scripts/${s.id}`, headers: B })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/voicescript/scripts/${s.id}/adapt`, headers: B, payload: {} })).statusCode).toBe(404);
    const bad = await app.inject({ method: "POST", url: `/api/voicescript/scripts/${s.id}/adapt`, headers: A, payload: { style: "rap" } });
    expect(bad.statusCode).toBe(400);
    const ad = (await app.inject({ method: "POST", url: `/api/voicescript/scripts/${s.id}/adapt`, headers: A, payload: {} })).json();
    const prop = ad.script.proposal;
    expect(prop.edits[0]).toMatchObject({ from: 2, text: "Tudo certo por aí?", decision: "pending" });
    await app.inject({ method: "POST", url: `/api/voicescript/proposals/${prop.id}/decide`, headers: A, payload: { decisions: { e1: "accepted", p1: "accepted" } } });
    const ap = (await app.inject({ method: "POST", url: `/api/voicescript/proposals/${prop.id}/apply`, headers: A })).json();
    expect(ap.script.current.text).toBe("Olá. Tudo certo por aí? Vamos começar.");
    expect(ap.script.originalText).toBe("Olá. Tudo bem? Vamos começar.");
    const sent = (await app.inject({ method: "POST", url: `/api/voicescript/scripts/${s.id}/voice`, headers: A, payload: {} })).json();
    expect(sent).toMatchObject({ created: true, segments: 3, pausesApplied: 1 });
    const v = (await app.inject({ method: "GET", url: `/api/voice/projects/${sent.voiceProjectId}`, headers: A })).json();
    expect(v.segments.map((x: { pauseAfterMs: number | null }) => x.pauseAfterMs)).toEqual([600, null, null]);
    expect((await app.inject({ method: "GET", url: "/api/voicescript/scripts", headers: B })).json()).toEqual([]);
    const runs = (await app.inject({ method: "GET", url: "/api/core/runs?module=voice", headers: A })).json();
    expect(JSON.stringify(runs)).toContain("voicescript-architect");
    await app.close();
  });
});
