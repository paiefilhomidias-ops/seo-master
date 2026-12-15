import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions } from "fastify";
import { FakeProvider } from "@seo-master/ai";
import { CapturingMailer } from "@seo-master/module-security/testing";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";

/**
 * Bloco 33 — varreduras automáticas sobre TODAS as rotas registradas (app.routeTable), com contas reais
 * (AUTH_MODE=password). Uma rota nova entra na varredura sem precisar de teste novo:
 *  1. sem sessão, nenhuma rota privada responde (só a lista pública explícita abaixo);
 *  2. usuário comum recebe 403 em toda a área administrativa;
 *  3. a conta B não lê nem altera nada da conta A trocando IDs na URL (IDs reais coletados das respostas de A);
 *  4. regras do proprietário: isento de créditos/planos só pela autorização do servidor; custo externo registrado.
 * Provedor de IA: FakeProvider (respostas simuladas) — estes testes verificam acesso e regras, não a qualidade da IA.
 */
const ORIGIN = "http://localhost:3000";
const OWNER_EMAIL = "dono-qa@plataforma.dev";
const PW = "cavalo-correto-bateria";
const MARK = `QAMARK${Math.random().toString(36).slice(2, 10)}`;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Rotas públicas por desenho (autenticação própria, webhooks assinados, links de compartilhamento). */
const PUBLIC = new Set([
  "GET /api/auth/config", "POST /api/auth/register", "POST /api/auth/login", "POST /api/auth/logout", "POST /api/auth/forgot",
  "POST /api/auth/reset", "POST /api/auth/verify", "POST /api/telegram/webhook", "POST /api/automation/pair", "POST /api/plans/webhook/stripe",
  "GET /api/shared/:token", "GET /api/shared/:token/content", "GET /api/shared/:token/text", "GET /api/shared/:token/preview/:what",
  // Bloco 34: saúde e prontidão para o orquestrador e o monitor externo (sem dados de usuário).
  "GET /api/health", "GET /api/ready",
]);

type Who = { cookie: string; email: string };
let dataDir: string;
let mail: CapturingMailer;
let app: FastifyInstance;

const config = (extra: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: "test", AUTH_MODE: "password", DATA_DIR: dataDir, PLATFORM_ADMIN_EMAILS: OWNER_EMAIL, APP_PUBLIC_URL: ORIGIN,
    ABUSE_REQUESTS_PER_MINUTE: "1000000", ABUSE_WRITES_PER_MINUTE: "1000000", ABUSE_DENIALS_PER_WINDOW: "1000000", ...extra,
  });
const boot = async (extra: Record<string, string> = {}) => {
  const a = await buildApp(config(extra), { ai: new FakeProvider().on("agents.chat.seo-agent", () => ({ reply: `resposta ${MARK}` })), db: process.env.QA_DATABASE_URL ? { kind: "postgres", url: process.env.QA_DATABASE_URL } : { kind: "pglite", dataDir: join(dataDir, "pg") }, background: false, mailer: mail });
  await a.ready();
  return a;
};
const req = (o: InjectOptions & { as?: Who }) => app.inject({ ...o, headers: { origin: ORIGIN, ...(o.as ? { cookie: o.as.cookie } : {}), ...(o.headers as Record<string, string> | undefined) } });
let n = 0;
async function register(name: string, email = `qa${++n}-${MARK.toLowerCase()}@exemplo.dev`): Promise<Who> {
  const r = await req({ method: "POST", url: "/api/auth/register", payload: { name, email, password: PW, acceptTerms: true }, headers: { "x-forwarded-for": `10.9.0.${++n}` } });
  expect(r.statusCode).toBe(200);
  const c = r.cookies.find((x) => x.name === "sm_session")!;
  return { cookie: `sm_session=${c.value}`, email };
}
async function login(email: string): Promise<Who> {
  const r = await req({ method: "POST", url: "/api/auth/login", payload: { email, password: PW }, headers: { "x-forwarded-for": `10.9.1.${++n}` } });
  expect(r.statusCode).toBe(200);
  return { cookie: `sm_session=${r.cookies.find((x) => x.name === "sm_session")!.value}`, email };
}
async function approved(o: InjectOptions & { as: Who }) {
  const first = await req(o);
  if (first.statusCode !== 428) return first;
  const ap = first.json().error.details.approval;
  expect((await req({ method: "POST", url: `/api/security/approvals/${ap.id}/confirm`, as: o.as, payload: ap.requiresPassword ? { password: PW } : {} })).statusCode).toBe(200);
  return req({ ...o, headers: { ...(o.headers as Record<string, string> | undefined), "x-approval-id": ap.id } });
}
const fill = (url: string, value: string) => url.replace(/:[A-Za-z]+/g, value).replace("*", "x");

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "sm-qa-"));
  mail = new CapturingMailer();
  app = await boot();
}, 120_000);
afterAll(async () => {
  await app?.close();
});

describe("varredura de rotas", () => {
  it("a tabela de rotas cobre a API inteira", () => {
    expect(app.routeTable.length).toBeGreaterThan(500);
    expect(app.routeTable.every((r) => r.url.startsWith("/api"))).toBe(true);
  });

  it("sem sessão: toda rota privada responde 401; as públicas são só as da lista e nenhuma dá erro interno", async () => {
    const leaks: string[] = [];
    const errors: string[] = [];
    for (const r of app.routeTable) {
      const key = `${r.method} ${r.url}`;
      const res = await req({ method: r.method as "GET", url: fill(r.url, "00000000-0000-4000-8000-000000000001"), payload: r.method === "GET" || r.method === "DELETE" ? undefined : {} });
      if (res.statusCode >= 500) errors.push(`${res.statusCode} ${key}`);
      if (PUBLIC.has(key)) continue;
      if (res.statusCode !== 401) leaks.push(`${res.statusCode} ${key}`);
    }
    expect(errors).toEqual([]);
    expect(leaks).toEqual([]);
    // Toda entrada da lista pública existe de fato (a lista não fica desatualizada em silêncio).
    for (const k of PUBLIC) expect(app.routeTable.some((r) => `${r.method} ${r.url}` === k)).toBe(true);
  }, 120_000);

  it("usuário comum: 403 em toda rota administrativa (verificação no servidor, não na interface)", async () => {
    const u = await register("Comum QA");
    // Tentativas de "se promover" pelo cliente não mudam nada.
    const forged = { "x-platform-admin": "owner", "x-owner": "1", cookie: `${u.cookie}; platformAdmin=owner; role=owner` };
    const wrong: string[] = [];
    for (const r of app.routeTable.filter((x) => x.url.startsWith("/api/admin") || x.url.startsWith("/api/marketing"))) {
      const res = await req({ method: r.method as "GET", url: fill(r.url, "00000000-0000-4000-8000-000000000001"), headers: forged, payload: r.method === "GET" || r.method === "DELETE" ? undefined : { reason: "qa", confirm: true } });
      if (res.statusCode !== 403) wrong.push(`${res.statusCode} ${r.method} ${r.url}`);
    }
    expect(wrong).toEqual([]);
    expect((await req({ method: "GET", url: "/api/session", as: u })).json().platformAdmin).toBeNull();
  }, 120_000);
});

describe("isolamento entre contas (troca de IDs em todas as rotas)", () => {
  it("a conta B não lê, não lista e não altera recursos da conta A em nenhum módulo", async () => {
    const a = await register("Conta A QA");
    const b = await register("Conta B QA");
    // A cria recursos em vários módulos, todos marcados; os IDs vêm das próprias respostas.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
    const boundary = "----smqa";
    const file = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${MARK}.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const creates: { url: string; payload?: unknown; multipart?: boolean }[] = [
      { url: "/api/workspace/projects", payload: { name: `Projeto ${MARK}` } },
      { url: "/api/workspace/conversations", payload: { text: `Oi ${MARK}`, agentSlug: "assistant" } },
      { url: "/api/workspace/tasks", payload: { title: `Tarefa ${MARK}` } },
      { url: "/api/workspace/channels", payload: { name: `Canal ${MARK}` } },
      { url: "/api/workspace/events", payload: { title: `Evento ${MARK}`, startAt: new Date(Date.now() + 86_400_000).toISOString(), endAt: new Date(Date.now() + 90_000_000).toISOString() } },
      { url: "/api/files", multipart: true },
      { url: "/api/files/folders", payload: { name: `Pasta ${MARK}` } },
      { url: "/api/ideas", payload: { title: `Ideia ${MARK}` } },
      { url: "/api/sigma/projects", payload: { title: `Sigma ${MARK}`, goal: `Objetivo ${MARK} com detalhes suficientes para o planejamento` } },
      { url: "/api/teams", payload: { name: `Equipe ${MARK}`, objective: `Objetivo ${MARK}`, members: [] } },
      { url: "/api/knowledge/libraries", payload: { name: `Biblioteca ${MARK}` } },
      { url: "/api/voice/projects", payload: { name: `Narração ${MARK}`, script: `Roteiro ${MARK}. Segunda frase do roteiro.` } },
      { url: "/api/voicescript/scripts", payload: { name: `Script ${MARK}`, text: `Texto ${MARK}. Outra frase.` } },
      { url: "/api/shorts", payload: { name: `Short ${MARK}` } },
      { url: "/api/core/memory", payload: { scope: "shared", content: `Memória ${MARK}` } },
      { url: "/api/agents/catalog/seo-agent/hire" },
    ];
    const ids = new Set<string>();
    const created: string[] = [];
    for (const c of creates) {
      const res = c.multipart
        ? await req({ method: "POST", url: c.url, as: a, payload: file, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } })
        : await req({ method: "POST", url: c.url, as: a, payload: c.payload ?? {} });
      if (res.statusCode < 300) {
        created.push(c.url);
        for (const id of res.body.match(UUID) ?? []) ids.add(id);
      }
    }
    // Recursos centrais precisam ter sido criados (senão a varredura não prova nada).
    for (const must of ["/api/workspace/projects", "/api/workspace/conversations", "/api/workspace/tasks", "/api/files"]) expect(created).toContain(must);
    // IDs também das listagens de A (ex.: mensagens, hires).
    for (const url of ["/api/workspace/conversations", "/api/agents/hires", "/api/files/list"]) for (const id of (await req({ method: "GET", url, as: a })).body.match(UUID) ?? []) ids.add(id);
    const me = (await req({ method: "GET", url: "/api/session", as: a })).json();
    ids.delete(me.user.id); // o próprio id de usuário de A aparece nas respostas; não é um recurso
    const idList = [...ids].slice(0, 80);
    expect(idList.length).toBeGreaterThan(5);

    const leaks: string[] = [];
    const errors: string[] = [];
    const routes = app.routeTable.filter((r) => !PUBLIC.has(`${r.method} ${r.url}`) && !r.url.startsWith("/api/auth") && !r.url.includes("/privacy/delete-account") && !r.url.startsWith("/api/account"));
    // Listagens e rotas sem parâmetro: nada de A aparece para B.
    for (const r of routes.filter((x) => x.method === "GET" && !x.url.includes(":"))) {
      const res = await req({ method: "GET", url: r.url, as: b });
      if (res.statusCode >= 500) errors.push(`${res.statusCode} GET ${r.url}`);
      if (res.body.includes(MARK)) leaks.push(`lista ${r.url}`);
    }
    // Rotas com parâmetro: cada ID real de A em cada rota.
    for (const r of routes.filter((x) => x.url.includes(":"))) {
      for (const id of idList) {
        const res = await req({ method: r.method as "GET", url: fill(r.url, id), as: b, payload: r.method === "GET" || r.method === "DELETE" ? undefined : { name: "Invadido", title: "Invadido", text: "Invadido" } });
        if (res.statusCode >= 500) errors.push(`${res.statusCode} ${r.method} ${r.url} ${res.body.slice(0, 160)}`);
        else if (r.method === "GET" ? res.body.includes(MARK) : res.statusCode < 300) leaks.push(`${res.statusCode} ${r.method} ${r.url} (${id})`);
      }
    }
    // Números reais da varredura para o relatório de QA (quando o runner pede).
    if (process.env.QA_STATS_FILE) appendFileSync(process.env.QA_STATS_FILE, JSON.stringify({ sweep: "idor", createdIn: created, ids: idList.length, routes: routes.length, requests: routes.filter((x) => x.method === "GET" && !x.url.includes(":")).length + routes.filter((x) => x.url.includes(":")).length * idList.length }) + "\n");
    expect(errors).toEqual([]);
    expect(leaks).toEqual([]);
    // Os recursos de A continuam intactos e acessíveis a A.
    expect(JSON.stringify((await req({ method: "GET", url: "/api/workspace/projects", as: a })).json())).toContain(`Projeto ${MARK}`);
  }, 600_000);
});

describe("proprietário", () => {
  it("isento de créditos e planos só com a autorização do servidor; usuário comum continua sujeito às regras; custo externo registrado", async () => {
    // 1) O dono se cadastra e confirma o e-mail configurado no servidor.
    const reg = await register("Dono QA", OWNER_EMAIL);
    const link = mail.lastLink(OWNER_EMAIL, "/verificar-email")!;
    await req({ method: "POST", url: "/api/auth/verify", payload: { token: link.token } });
    const ownerId = (await req({ method: "GET", url: "/api/session", as: reg })).json().user.id as string;
    const common = await register("Pagante QA");

    // 2) Reinicia com PLATFORM_OWNER_USER_ID (configuração do servidor; nada vem do navegador).
    await app.close();
    app = await boot({ PLATFORM_OWNER_USER_ID: ownerId });
    const owner = await login(OWNER_EMAIL);
    const user = await login(common.email);
    const s = (await req({ method: "GET", url: "/api/session", as: owner })).json();
    expect(s.account.owner).toBe(true);
    expect(s.platformAdmin?.role).toBe("owner");
    expect((await req({ method: "GET", url: "/api/session", as: user })).json().account.owner).toBe(false);

    // 3) Zera os créditos das duas contas (ajuste administrativo, auditado).
    for (const who of [owner, user]) {
      const ws = (await req({ method: "GET", url: "/api/session", as: who })).json();
      if (ws.credits.balance > 0) {
        const adj = await approved({ method: "POST", url: "/api/admin/billing/adjust", as: owner, payload: { workspaceId: ws.workspace.id, amount: -ws.credits.balance, reason: "QA: zerar saldo" } });
        expect(adj.statusCode).toBe(200);
      }
      expect((await req({ method: "GET", url: "/api/session", as: who })).json().credits.balance).toBe(0);
    }

    // 4) Mesmo agente, mesmo pedido: o usuário comum é bloqueado por falta de créditos; o dono não.
    const hire = async (who: Who) => (await req({ method: "POST", url: "/api/agents/catalog/seo-agent/hire", as: who })).json().hireId as string;
    const userChat = await req({ method: "POST", url: `/api/agents/hires/${await hire(user)}/chat`, as: user, payload: { text: "Analise meu canal", attachmentIds: [] } });
    expect(userChat.statusCode).toBe(402);
    expect(userChat.json().error.code).toBe("insufficient_credits");
    const ownerChat = await req({ method: "POST", url: `/api/agents/hires/${await hire(owner)}/chat`, as: owner, payload: { text: "Analise meu canal", attachmentIds: [] } });
    expect(ownerChat.statusCode).toBe(200);
    expect(ownerChat.body).toContain(MARK);
    // Saldo do dono não foi consumido; o uso aparece como isento, com o custo do provedor registrado à parte.
    expect((await req({ method: "GET", url: "/api/session", as: owner })).json().credits.balance).toBe(0);
    const perf = (await req({ method: "GET", url: "/api/admin/performance", as: owner })).json();
    expect(perf.costs.byProvider.length).toBeGreaterThan(0);

    // 5) Acesso a todos os módulos: as listagens principais respondem 200 para o dono.
    const modules = ["/api/workspace/projects", "/api/agents/catalog", "/api/sigma/projects", "/api/teams", "/api/shorts", "/api/voice/projects", "/api/voicescript/scripts", "/api/knowledge/libraries", "/api/spyseo/channels", "/api/visual/assets", "/api/core/agents", "/api/admin/overview", "/api/marketing/overview", "/api/files/list", "/api/telegram/status", "/api/automation/overview"];
    const blocked: string[] = [];
    for (const url of modules) {
      const r = await req({ method: "GET", url, as: owner });
      if (r.statusCode !== 200) blocked.push(`${r.statusCode} ${url}`);
    }
    expect(blocked).toEqual([]);

    // 6) Sem a configuração do servidor, o mesmo e-mail de dono NÃO isenta de créditos.
    await app.close();
    app = await boot();
    const again = await login(OWNER_EMAIL);
    const r = await req({ method: "POST", url: `/api/agents/hires/${await hire(again)}/chat`, as: again, payload: { text: "Analise meu canal", attachmentIds: [] } });
    expect(r.statusCode).toBe(402);
  }, 300_000);
});
