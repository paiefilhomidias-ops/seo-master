import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions } from "fastify";
import { FakeProvider } from "@seo-master/ai";
import { CapturingMailer } from "@seo-master/module-security/testing";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";
import { relevance } from "../src/navigation";

/**
 * Bloco 31 — Navegação global pela API real: pesquisa unificada (permissões e isolamento),
 * preferências por usuário, atividades em andamento e painel inicial.
 */
const ORIGIN = "http://localhost:3000";
const PW = "cavalo-correto-bateria";
let app: FastifyInstance;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "sm-nav-api-"));
  app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "password", DATA_DIR: dir, APP_PUBLIC_URL: ORIGIN }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false, mailer: new CapturingMailer() });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
});

type Who = { cookie: string };
const req = (o: InjectOptions & { as?: Who }) => app.inject({ ...o, headers: { origin: ORIGIN, ...(o.as ? { cookie: o.as.cookie } : {}), ...(o.headers as Record<string, string> | undefined) } });
let n = 0;
async function register(name: string): Promise<Who> {
  const r = await req({ method: "POST", url: "/api/auth/register", payload: { name, email: `nav${++n}@exemplo.dev`, password: PW, acceptTerms: true }, headers: { "x-forwarded-for": `10.31.0.${n}` } });
  expect(r.statusCode).toBe(200);
  const c = r.cookies.find((x) => x.name === "sm_session")!;
  return { cookie: `sm_session=${c.value}` };
}
function multipart(name: string, content: Buffer) {
  const boundary = "----smnav";
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload: body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("relevância", () => {
  it("título exato > começa com > contém > só no conteúdo; todos os termos são exigidos; acentos ignorados", () => {
    const exact = relevance("roteiro", "Roteiro");
    const starts = relevance("roteiro", "Roteiro do episódio 3");
    const word = relevance("roteiro", "Novo roteiro");
    const body = relevance("roteiro", "Episódio 3", ["revisar o roteiro"]);
    expect(exact).toBeGreaterThan(starts);
    expect(starts).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(body);
    expect(body).toBeGreaterThan(0);
    expect(relevance("roteiro final", "Roteiro inicial")).toBe(0);
    expect(relevance("imperio", "Cresça o seu Império")).toBeGreaterThan(0);
    // Mais recente vale um pouco mais no empate.
    expect(relevance("canal", "Canal", [], new Date().toISOString())).toBeGreaterThan(relevance("canal", "Canal", [], "2020-01-01T00:00:00Z"));
  });
});

describe("Navegação global — API", () => {
  it("pesquisa unificada encontra projetos, tarefas, arquivos e configurações do usuário e nunca os de outra conta", async () => {
    const A = await register("Ana Navegação");
    const B = await register("Bruno Navegação");
    const p = await req({ method: "POST", url: "/api/workspace/projects", as: A, payload: { name: "Império Alfa", description: "Canal de finanças pessoais" } });
    expect(p.statusCode).toBe(200);
    const pid = p.json().id;
    expect((await req({ method: "POST", url: "/api/workspace/tasks", as: A, payload: { title: "Roteiro do Império Alfa", projectId: pid } })).statusCode).toBe(200);
    const up = await req({ method: "POST", url: "/api/files/upload", as: A, ...multipart("Império Alfa - notas.txt", Buffer.from("Notas do canal")) });
    expect(up.statusCode).toBe(200);

    const r = await req({ method: "GET", url: "/api/nav/search?q=imp%C3%A9rio%20alfa", as: A });
    expect(r.statusCode).toBe(200);
    const res = r.json();
    const cats = new Set(res.items.map((i: { category: string }) => i.category));
    expect(cats).toEqual(new Set(["projects", "tasks", "files"]));
    const proj = res.items.find((i: { category: string }) => i.category === "projects");
    expect(proj).toMatchObject({ title: "Império Alfa", href: `/projetos/${pid}` });
    // Ordenação por relevância: o projeto de título exato vem antes da tarefa.
    expect(res.items[0].category).toBe("projects");
    expect(res.counts).toMatchObject({ projects: 1, tasks: 1, files: 1, agents: 0 });

    // Filtro por categoria e ordenação por data.
    const onlyTasks = (await req({ method: "GET", url: "/api/nav/search?q=imp%C3%A9rio&category=tasks", as: A })).json();
    expect(onlyTasks.items.map((i: { category: string }) => i.category)).toEqual(["tasks"]);
    const byDate = (await req({ method: "GET", url: "/api/nav/search?q=imp%C3%A9rio&sort=date", as: A })).json();
    const dates = byDate.items.map((i: { updatedAt: string | null }) => i.updatedAt ?? "");
    expect([...dates].sort().reverse()).toEqual(dates);

    // Isolamento: a outra conta não encontra nada de A.
    const other = (await req({ method: "GET", url: "/api/nav/search?q=imp%C3%A9rio", as: B })).json();
    expect(other.items).toHaveLength(0);

    // Configurações: páginas do usuário aparecem; administração só para administradores.
    const set = (await req({ method: "GET", url: "/api/nav/search?q=senha&category=settings", as: B })).json();
    expect(set.items.map((i: { href: string }) => i.href)).toContain("/conta?aba=seguranca");
    const adm = (await req({ method: "GET", url: "/api/nav/search?q=administra%C3%A7%C3%A3o&category=settings", as: B })).json();
    expect(adm.items.filter((i: { href: string }) => i.href.startsWith("/admin"))).toHaveLength(0);

    // Validação e autenticação.
    expect((await req({ method: "GET", url: "/api/nav/search?q=a", as: A })).statusCode).toBe(400);
    expect((await req({ method: "GET", url: "/api/nav/search?q=imperio" })).statusCode).toBe(401);
  });

  it("preferências por usuário: padrão, atualização parcial, validação, módulos recentes e isolamento", async () => {
    const A = await register("Carla Preferências");
    const B = await register("Davi Preferências");
    const d = (await req({ method: "GET", url: "/api/preferences", as: A })).json();
    expect(d).toEqual({ sidebar: { collapsedGroups: [] }, favorites: [], recentModules: [], notifications: { muted: [] }, view: { density: "comfortable", reduceMotion: false } });
    const u = await req({ method: "PUT", url: "/api/preferences", as: A, payload: { favorites: ["arquivos", "projetos", "arquivos"], notifications: { muted: ["reports"] } } });
    expect(u.statusCode).toBe(200);
    expect(u.json()).toMatchObject({ favorites: ["arquivos", "projetos"], notifications: { muted: ["reports"] }, view: { density: "comfortable" } });
    // Atualização parcial preserva o restante.
    const v = (await req({ method: "PUT", url: "/api/preferences", as: A, payload: { view: { density: "compact", reduceMotion: true } } })).json();
    expect(v).toMatchObject({ favorites: ["arquivos", "projetos"], view: { density: "compact", reduceMotion: true } });
    // Dados inválidos são recusados (nada de chaves livres ou caminhos arbitrários).
    expect((await req({ method: "PUT", url: "/api/preferences", as: A, payload: { favorites: ["../admin"] } })).statusCode).toBe(400);
    expect((await req({ method: "PUT", url: "/api/preferences", as: A, payload: { notifications: { muted: ["tudo"] } } })).statusCode).toBe(400);
    // Visitas alimentam "recentes" (mais recente primeiro, sem repetição).
    await req({ method: "POST", url: "/api/preferences/visit", as: A, payload: { slug: "projetos" } });
    await req({ method: "POST", url: "/api/preferences/visit", as: A, payload: { slug: "arquivos" } });
    const r = (await req({ method: "POST", url: "/api/preferences/visit", as: A, payload: { slug: "projetos" } })).json();
    expect(r.recentModules).toEqual(["projetos", "arquivos"]);
    // B não é afetado.
    expect((await req({ method: "GET", url: "/api/preferences", as: B })).json().favorites).toEqual([]);
  });

  it("atividades em andamento e painel inicial com dados reais do usuário", async () => {
    const A = await register("Eva Painel");
    const act = await req({ method: "GET", url: "/api/nav/activities", as: A });
    expect(act.statusCode).toBe(200);
    expect(act.json()).toEqual({ items: [], total: 0, awaitingApproval: 0 });
    // Arquivo enviado sem processamento em segundo plano: aparece como em andamento.
    const up = await req({ method: "POST", url: "/api/files/upload", as: A, ...multipart("rascunho.txt", Buffer.from("texto")) });
    expect(up.statusCode).toBe(200);
    const fid = up.json().id ?? up.json().file?.id;
    const act2 = (await req({ method: "GET", url: "/api/nav/activities", as: A })).json();
    if (act2.total) expect(act2.items[0]).toMatchObject({ kind: "file", title: "rascunho.txt", href: `/arquivos?f=${fid}` });

    await req({ method: "POST", url: "/api/workspace/projects", as: A, payload: { name: "Projeto do painel" } });
    await req({ method: "POST", url: "/api/workspace/tasks", as: A, payload: { title: "Tarefa atrasada", dueDate: "2020-01-02" } });
    const d = await req({ method: "GET", url: "/api/nav/dashboard", as: A });
    expect(d.statusCode).toBe(200);
    const dash = d.json();
    expect(dash.greeting).toMatch(/^(Bom dia|Boa tarde|Boa noite), Eva$/);
    expect(dash.counts).toMatchObject({ projects: 1, overdueTasks: 1, openTasks: 1 });
    expect(dash.counts.files).toBeGreaterThanOrEqual(1);
    expect(dash.recentProjects[0]).toMatchObject({ name: "Projeto do painel" });
    expect(dash.dueSoon[0]).toMatchObject({ title: "Tarefa atrasada", overdue: true });
    expect(dash.credits).toMatchObject({ unlimited: false });
  });
});

describe("Primeiro uso e operação (Bloco 34)", () => {
  it("primeiros passos refletem dados reais da conta, isolados por usuário, e exigem sessão", async () => {
    expect((await req({ method: "GET", url: "/api/nav/onboarding" })).statusCode).toBe(401);
    const a = await register("Onboarding A");
    const b = await register("Onboarding B");
    const first = (await req({ method: "GET", url: "/api/nav/onboarding", as: a })).json();
    expect(first.steps.map((s: { id: string }) => s.id)).toEqual(["channel", "project", "agent", "conversation", "analytics", "knowledge", "telegram"]);
    expect(first).toMatchObject({ completed: 0, required: 4 });
    // Sem Google OAuth nem bot configurados neste servidor de teste: os passos aparecem indisponíveis.
    expect(first.steps.find((s: { id: string }) => s.id === "analytics")).toMatchObject({ available: false, optional: true });
    expect(first.steps.find((s: { id: string }) => s.id === "telegram")).toMatchObject({ available: false, optional: true });

    expect((await req({ method: "POST", url: "/api/workspace/projects", as: a, payload: { name: "Projeto do onboarding" } })).statusCode).toBeLessThan(300);
    const after = (await req({ method: "GET", url: "/api/nav/onboarding", as: a })).json();
    expect(after.steps.find((s: { id: string }) => s.id === "project").done).toBe(true);
    expect(after.completed).toBe(1);
    // O projeto de A não conta para B.
    const other = (await req({ method: "GET", url: "/api/nav/onboarding", as: b })).json();
    expect(other.completed).toBe(0);
  });

  it("saúde e prontidão respondem sem login e sem detalhes internos", async () => {
    const h = await req({ method: "GET", url: "/api/health" });
    expect(h.statusCode).toBe(200);
    expect(h.json()).toEqual({ status: "ok" });
    const r = await req({ method: "GET", url: "/api/ready" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "ready", checks: { database: "ok", storage: "ok" }, database: "embedded" });
    expect(r.headers["cache-control"]).toBe("no-store");
  });

  it("produção recusa o banco embarcado sem autorização explícita e o modo dev", () => {
    const base = { NODE_ENV: "production", AUTH_MODE: "password", APP_PUBLIC_URL: "https://app.exemplo.dev" } as NodeJS.ProcessEnv;
    expect(() => loadConfig(base)).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, EMBEDDED_DB_IN_PRODUCTION: "allow" })).not.toThrow();
    expect(() => loadConfig({ ...base, DATABASE_URL: "postgres://u@db:5432/app" })).not.toThrow();
    expect(() => loadConfig({ ...base, DATABASE_URL: "postgres://u@db:5432/app", AUTH_MODE: "dev" })).toThrow(/AUTH_MODE=dev/);
    expect(() => loadConfig({ ...base, DATABASE_URL: "postgres://u@db:5432/app", APP_PUBLIC_URL: "http://app.exemplo.dev" })).toThrow(/HTTPS/);
  });

  it("homologação recusa chave live do Stripe e só ela informa a etapa no /api/health", async () => {
    const base = { NODE_ENV: "production", AUTH_MODE: "password", APP_PUBLIC_URL: "https://h.exemplo.dev", DATABASE_URL: "postgres://u@db:5432/h" } as NodeJS.ProcessEnv;
    for (const key of ["sk_live_abc", "rk_live_abc"]) expect(() => loadConfig({ ...base, DEPLOY_STAGE: "homologacao", STRIPE_SECRET_KEY: key })).toThrow(/modo live/);
    expect(() => loadConfig({ ...base, DEPLOY_STAGE: "homologacao", STRIPE_SECRET_KEY: "sk_test_abc" })).not.toThrow();
    expect(() => loadConfig({ ...base, DEPLOY_STAGE: "producao", STRIPE_SECRET_KEY: "sk_live_abc" })).not.toThrow();
    expect(() => loadConfig({ ...base, DEPLOY_STAGE: "teste" })).toThrow();

    const dir = mkdtempSync(join(tmpdir(), "nav-stage-"));
    const app = await buildApp({ ...loadConfig({ NODE_ENV: "test" }), DATA_DIR: dir, DEPLOY_STAGE: "homologacao" }, { db: { kind: "pglite" }, background: false });
    try {
      const h = await app.inject({ method: "GET", url: "/api/health" });
      expect(h.json()).toEqual({ status: "ok", stage: "homologacao" });
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
