import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { FastifyInstance, InjectOptions } from "fastify";
import { FakeProvider } from "@seo-master/ai";
import { CapturingMailer } from "@seo-master/module-security/testing";
import { buildApp } from "../src/app";
import { loadConfig } from "../src/config";

/**
 * Bloco 28 — autenticação, autorização e isolamento com contas REAIS (AUTH_MODE=password):
 * cadastro, login, sessão por cookie, CSRF, bloqueio, aprovações, privacidade e isolamento entre usuários.
 */
const ORIGIN = "http://localhost:3000";
const OWNER_EMAIL = "dono@plataforma.dev";
const PW = "cavalo-correto-bateria";
let app: FastifyInstance;
let mail: CapturingMailer;

beforeAll(async () => {
  mail = new CapturingMailer();
  const dir = mkdtempSync(join(tmpdir(), "sm-sec-"));
  app = await buildApp(loadConfig({ NODE_ENV: "test", AUTH_MODE: "password", DATA_DIR: dir, PLATFORM_ADMIN_EMAILS: OWNER_EMAIL, APP_PUBLIC_URL: ORIGIN }), { ai: new FakeProvider(), db: { kind: "pglite" }, background: false, mailer: mail });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
});

type Who = { cookie: string; email: string };
const H = (w?: Who, extra: Record<string, string> = {}) => ({ origin: ORIGIN, ...(w ? { cookie: w.cookie } : {}), ...extra });
const req = (o: InjectOptions & { as?: Who }) => app.inject({ ...o, headers: { ...H(o.as), ...(o.headers as Record<string, string> | undefined) } });
const cookieOf = (res: Awaited<ReturnType<typeof app.inject>>) => {
  const c = res.cookies.find((x) => x.name === "sm_session");
  return c ? `sm_session=${c.value}` : "";
};
let n = 0;
async function register(name: string, email = `pessoa${++n}@exemplo.dev`): Promise<Who> {
  const r = await req({ method: "POST", url: "/api/auth/register", payload: { name, email, password: PW, acceptTerms: true }, headers: { "x-forwarded-for": `10.0.0.${n}` } });
  expect(r.statusCode).toBe(200);
  return { cookie: cookieOf(r), email };
}
/** Executa uma operação sensível: 428 → aprova (com senha se pedido) → repete com a aprovação. */
async function approved(o: InjectOptions & { as: Who }, password = PW) {
  const first = await req(o);
  if (first.statusCode !== 428) return first;
  const ap = first.json().error.details.approval;
  const c = await req({ method: "POST", url: `/api/security/approvals/${ap.id}/confirm`, as: o.as, payload: ap.requiresPassword ? { password } : {} });
  expect(c.statusCode).toBe(200);
  return req({ ...o, headers: { ...(o.headers as Record<string, string> | undefined), "x-approval-id": ap.id } });
}

function multipart(name: string, type: string, content: Buffer) {
  const boundary = "----smsec";
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { payload: body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

describe("autenticação", () => {
  it("cadastro cria sessão em cookie HttpOnly; sem sessão a API responde 401", async () => {
    const r = await req({ method: "POST", url: "/api/auth/register", payload: { name: "Ana", email: "ana@exemplo.dev", password: PW, acceptTerms: true } });
    expect(r.statusCode).toBe(200);
    const c = r.cookies.find((x) => x.name === "sm_session")!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe("Lax");
    expect(r.headers["cache-control"]).toBe("no-store");
    const s = await req({ method: "GET", url: "/api/session", as: { cookie: `sm_session=${c.value}`, email: "" } });
    expect(s.statusCode).toBe(200);
    expect(s.json()).toMatchObject({ user: { email: "ana@exemplo.dev" }, account: { mode: "password", emailVerified: false, owner: false } });
    expect((await req({ method: "GET", url: "/api/session" })).statusCode).toBe(401);
    expect((await req({ method: "GET", url: "/api/session", as: { cookie: "sm_session=forjado-forjado-forjado-forjado", email: "" } })).statusCode).toBe(401);
    // O cookie de desenvolvimento não vale com login por senha.
    expect((await req({ method: "GET", url: "/api/session", headers: { cookie: "sm_dev_user=demo-a" } })).statusCode).toBe(401);
    // Senha fraca e termos não aceitos são recusados no servidor.
    expect((await req({ method: "POST", url: "/api/auth/register", payload: { name: "X", email: "x@exemplo.dev", password: "1234567890", acceptTerms: true } })).statusCode).toBe(400);
    expect((await req({ method: "POST", url: "/api/auth/register", payload: { name: "Xavier", email: "x@exemplo.dev", password: PW, acceptTerms: false } })).statusCode).toBe(400);
  });

  it("cabeçalhos de segurança e recusa de origem externa (CSRF)", async () => {
    const u = await register("Bia");
    const ok = await req({ method: "GET", url: "/api/session", as: u });
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
    expect(ok.headers["x-frame-options"]).toBe("DENY");
    expect(ok.headers["referrer-policy"]).toBe("no-referrer");
    const evil = await req({ method: "POST", url: "/api/workspace/projects", as: u, payload: { name: "Ataque" }, headers: { origin: "https://site-malicioso.com" } });
    expect(evil.statusCode).toBe(403);
    expect(evil.json().error.code).toBe("csrf_rejected");
    const cross = await app.inject({ method: "POST", url: "/api/workspace/projects", payload: { name: "Ataque" }, headers: { cookie: u.cookie, "sec-fetch-site": "cross-site" } });
    expect(cross.statusCode).toBe(403);
    // Pareamento da extensão (código de uso único, sem cookie) vem de chrome-extension:// e não é CSRF.
    const pair = await app.inject({ method: "POST", url: "/api/automation/pair", payload: { code: "XXXX-0000", kind: "browser", name: "Ext" }, headers: { origin: "chrome-extension://abcdefghijklmnop" } });
    expect(pair.statusCode).not.toBe(403);
  });

  it("login com mensagem genérica, bloqueio temporário após erros e logout que encerra a sessão", async () => {
    const u = await register("Caio");
    const bad = (email: string) => req({ method: "POST", url: "/api/auth/login", payload: { email, password: "senha-errada-1" }, headers: { "x-forwarded-for": "10.9.9.9" } });
    const a = await bad("ninguem@exemplo.dev");
    const b = await bad(u.email);
    expect(a.statusCode).toBe(401);
    expect(a.json().error.message).toBe(b.json().error.message);
    for (let i = 0; i < 4; i++) await bad(u.email);
    const locked = await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: PW }, headers: { "x-forwarded-for": "10.9.9.9" } });
    expect(locked.statusCode).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    // A atividade da conta mostra as tentativas.
    const act = (await req({ method: "GET", url: "/api/account/activity", as: u })).json() as { kind: string }[];
    expect(act.map((x) => x.kind)).toContain("login_locked");
    const out = await req({ method: "POST", url: "/api/auth/logout", as: u });
    expect(out.statusCode).toBe(200);
    expect((await req({ method: "GET", url: "/api/session", as: u })).statusCode).toBe(401);
  });

  it("recuperação e verificação por e-mail (links de uso único) e troca de senha", async () => {
    const u = await register("Davi");
    const verify = mail.lastLink(u.email, "/verificar-email")!;
    expect(verify.url.startsWith(`${ORIGIN}/verificar-email?token=`)).toBe(true);
    expect((await req({ method: "POST", url: "/api/auth/verify", payload: { token: verify.token } })).statusCode).toBe(200);
    expect((await req({ method: "POST", url: "/api/auth/verify", payload: { token: verify.token } })).statusCode).toBe(400);
    expect((await req({ method: "GET", url: "/api/session", as: u })).json().account.emailVerified).toBe(true);

    expect((await req({ method: "POST", url: "/api/auth/forgot", payload: { email: u.email } })).json()).toEqual({ ok: true });
    expect((await req({ method: "POST", url: "/api/auth/forgot", payload: { email: "nao-existe@exemplo.dev" } })).json()).toEqual({ ok: true });
    const reset = mail.lastLink(u.email, "/redefinir-senha")!;
    expect((await req({ method: "POST", url: "/api/auth/reset", payload: { token: reset.token, password: "nova-senha-segura-2" } })).statusCode).toBe(200);
    // Redefinir encerra todas as sessões.
    expect((await req({ method: "GET", url: "/api/session", as: u })).statusCode).toBe(401);
    const login = await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: "nova-senha-segura-2" } });
    expect(login.statusCode).toBe(200);
    const me = { cookie: cookieOf(login), email: u.email };
    expect((await req({ method: "POST", url: "/api/account/password", as: me, payload: { current: "errada-errada", next: "terceira-senha-boa" } })).statusCode).toBe(401);
    expect((await req({ method: "POST", url: "/api/account/password", as: me, payload: { current: "nova-senha-segura-2", next: "terceira-senha-boa" } })).statusCode).toBe(200);
    expect((await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: "terceira-senha-boa" } })).statusCode).toBe(200);
  });

  it("sessões: lista, encerra uma e encerra as outras com aprovação", async () => {
    const u = await register("Eva");
    const l2 = await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: PW }, headers: { "user-agent": "Firefox/120 Windows" } });
    const l3 = await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: PW } });
    const s2 = { cookie: cookieOf(l2), email: u.email };
    const s3 = { cookie: cookieOf(l3), email: u.email };
    const list = (await req({ method: "GET", url: "/api/account/sessions", as: u })).json() as { id: string; current: boolean; device: string }[];
    expect(list).toHaveLength(3);
    expect(list.filter((x) => x.current)).toHaveLength(1);
    const other = list.find((x) => !x.current && x.device.includes("Firefox"))!;
    // Outro usuário não encerra sessões alheias.
    const intruder = await register("Intruso");
    expect((await req({ method: "DELETE", url: `/api/account/sessions/${other.id}`, as: intruder })).statusCode).toBe(404);
    expect((await req({ method: "DELETE", url: `/api/account/sessions/${other.id}`, as: u })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: "/api/session", as: s2 })).statusCode).toBe(401);
    const pending = await req({ method: "POST", url: "/api/account/sessions/revoke-others", as: u });
    expect(pending.statusCode).toBe(428);
    expect((await req({ method: "GET", url: "/api/session", as: s3 })).statusCode).toBe(200);
    const done = await approved({ method: "POST", url: "/api/account/sessions/revoke-others", as: u });
    expect(done.json()).toEqual({ revoked: 1 });
    expect((await req({ method: "GET", url: "/api/session", as: s3 })).statusCode).toBe(401);
    expect((await req({ method: "GET", url: "/api/session", as: u })).statusCode).toBe(200);
  });
});

describe("isolamento entre usuários", () => {
  it("projetos, conversas, arquivos, canais, tarefas e aprovações de outra conta são inacessíveis", async () => {
    const a = await register("Fábio");
    const b = await register("Gabi");
    const p = await req({ method: "POST", url: "/api/workspace/projects", as: a, payload: { name: "Projeto secreto" } });
    expect(p.statusCode).toBe(200);
    const pid = p.json().id as string;
    const up = multipart("segredo.png", "image/png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]));
    const f = await req({ method: "POST", url: "/api/files", as: a, ...up, headers: up.headers });
    expect(f.statusCode).toBe(201);
    const fid = f.json().id as string;
    const conv = await req({ method: "POST", url: "/api/workspace/conversations", as: a, payload: { text: "", agentSlug: "assistant" } });
    expect(conv.statusCode).toBe(200);
    const cid = conv.json().id as string;
    const ch = await req({ method: "POST", url: "/api/workspace/channels", as: a, payload: { name: "Canal da A" } });
    const chid = (ch.json() as { id: string; name: string }[]).find((c) => c.name === "Canal da A")!.id;
    const t = await req({ method: "POST", url: "/api/workspace/tasks", as: a, payload: { title: "Tarefa da A" } });
    const tid = t.json().id as string;

    // Leitura direta por ID (troca de parâmetro na URL) → 404.
    for (const url of [`/api/workspace/projects/${pid}`, `/api/files/${fid}/content`, `/api/workspace/conversations/${cid}`, `/api/workspace/tasks/${tid}`]) {
      const r = await req({ method: "GET", url, as: b });
      expect([403, 404]).toContain(r.statusCode);
    }
    // Listagens não vazam nada.
    expect(JSON.stringify((await req({ method: "GET", url: "/api/workspace/projects", as: b })).json())).not.toContain("Projeto secreto");
    expect(JSON.stringify((await req({ method: "GET", url: "/api/workspace/conversations", as: b })).json())).not.toContain(cid);
    expect(JSON.stringify((await req({ method: "GET", url: "/api/workspace/channels", as: b })).json())).not.toContain("Canal da A");
    expect(JSON.stringify((await req({ method: "GET", url: "/api/workspace/tasks", as: b })).json())).not.toContain("Tarefa da A");
    // Escrita/exclusão em recurso alheio: nem cria pedido de aprovação, só 404.
    expect((await req({ method: "POST", url: `/api/workspace/projects/${pid}/delete`, as: b, payload: { confirmName: "Projeto secreto" } })).statusCode).toBe(404);
    expect((await req({ method: "DELETE", url: `/api/workspace/conversations/${cid}`, as: b })).statusCode).toBe(404);
    expect([403, 404]).toContain((await req({ method: "PATCH", url: `/api/workspace/projects/${pid}`, as: b, payload: { name: "Invadido" } })).statusCode);
    expect([403, 404]).toContain((await req({ method: "PUT", url: `/api/workspace/channels/${chid}`, as: b, payload: { name: "Invadido" } })).statusCode);
    expect((await req({ method: "GET", url: "/api/security/approvals", as: b })).json()).toEqual([]);
    // Anexar arquivo alheio numa conversa própria é recusado.
    expect((await req({ method: "POST", url: "/api/workspace/conversations", as: b, payload: { text: "oi", attachmentIds: [fid] } })).statusCode).toBe(400);
    // O dono continua com acesso total.
    expect((await req({ method: "GET", url: `/api/workspace/projects/${pid}`, as: a })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: `/api/files/${fid}/content`, as: a })).statusCode).toBe(200);

    // Aprovação de A não serve para B (nem sabendo o id).
    const pend = await req({ method: "DELETE", url: `/api/workspace/conversations/${cid}`, as: a });
    expect(pend.statusCode).toBe(428);
    const apId = pend.json().error.details.approval.id as string;
    expect((await req({ method: "GET", url: `/api/security/approvals/${apId}`, as: b })).statusCode).toBe(404);
    expect((await req({ method: "POST", url: `/api/security/approvals/${apId}/confirm`, as: b, payload: {} })).statusCode).toBe(404);
    expect((await req({ method: "POST", url: `/api/security/approvals/${apId}/reject`, as: a })).json().status).toBe("rejected");
    expect((await req({ method: "DELETE", url: `/api/workspace/conversations/${cid}`, as: a, headers: { "x-approval-id": apId } })).statusCode).toBe(428);
    expect((await approved({ method: "DELETE", url: `/api/workspace/conversations/${cid}`, as: a })).statusCode).toBe(204);
    expect((await req({ method: "GET", url: `/api/workspace/conversations/${cid}`, as: a })).statusCode).toBe(404);
  });

  it("varredura de IDs leva a uma pausa temporária e vira evento de segurança", async () => {
    const u = await register("Hugo");
    let last = 0;
    for (let i = 0; i < 45; i++) last = (await req({ method: "GET", url: `/api/workspace/projects/00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, as: u })).statusCode;
    expect(last).toBe(429);
    // A pausa é temporária e só desta conta: outra conta segue normal.
    const other = await register("Outra pessoa");
    expect((await req({ method: "GET", url: "/api/session", as: other })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: "/api/session", as: u })).headers["retry-after"]).toBeDefined();
  });
});

describe("proprietário e administração", () => {
  it("cadastrar o e-mail do dono NÃO dá acesso administrativo até o e-mail ser confirmado", async () => {
    const o = await register("Dono", OWNER_EMAIL);
    const s = (await req({ method: "GET", url: "/api/session", as: o })).json();
    expect(s.platformAdmin).toBeNull();
    expect((await req({ method: "GET", url: "/api/admin/overview", as: o })).statusCode).toBe(403);
    const link = mail.lastLink(OWNER_EMAIL, "/verificar-email")!;
    await req({ method: "POST", url: "/api/auth/verify", payload: { token: link.token } });
    const s2 = (await req({ method: "GET", url: "/api/session", as: o })).json();
    expect(s2.platformAdmin).not.toBeNull();
    expect((await req({ method: "GET", url: "/api/admin/overview", as: o })).statusCode).toBe(200);
    // Conta comum continua sem acesso.
    const c = await register("Comum");
    expect((await req({ method: "GET", url: "/api/admin/overview", as: c })).statusCode).toBe(403);
  });
});

describe("privacidade", () => {
  it("exporta os próprios dados (com aprovação e senha) e exclui a conta com senha e frase", async () => {
    const u = await register("Íris");
    const other = await register("Jonas");
    await req({ method: "POST", url: "/api/workspace/projects", as: u, payload: { name: "Projeto da Íris" } });
    await req({ method: "POST", url: "/api/workspace/projects", as: other, payload: { name: "Projeto do Jonas" } });
    const wrong = await req({ method: "POST", url: "/api/privacy/exports", as: u });
    expect(wrong.statusCode).toBe(428);
    expect(wrong.json().error.details.approval.requiresPassword).toBe(true);
    const ap = wrong.json().error.details.approval.id;
    expect((await req({ method: "POST", url: `/api/security/approvals/${ap}/confirm`, as: u, payload: {} })).statusCode).toBe(401);
    expect((await req({ method: "POST", url: `/api/security/approvals/${ap}/confirm`, as: u, payload: { password: "errada-errada" } })).statusCode).toBe(401);
    const ex = await approved({ method: "POST", url: "/api/privacy/exports", as: u });
    expect(ex.statusCode).toBe(200);
    let list: { id: string; status: string }[] = [];
    for (let i = 0; i < 50; i++) {
      list = (await req({ method: "GET", url: "/api/privacy/exports", as: u })).json();
      if (list[0]?.status === "ready") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(list[0]!.status).toBe("ready");
    expect((await req({ method: "GET", url: `/api/privacy/exports/${list[0]!.id}/download`, as: other })).statusCode).toBe(404);
    const dl = await req({ method: "GET", url: `/api/privacy/exports/${list[0]!.id}/download`, as: u });
    expect(dl.statusCode).toBe(200);
    const text = gunzipSync(dl.rawPayload).toString();
    expect(text).toContain("Projeto da Íris");
    expect(text).not.toContain("Projeto do Jonas");
    expect(text).not.toContain("password_hash");

    const acct = (await req({ method: "GET", url: "/api/account", as: u })).json();
    expect(acct).toMatchObject({ mode: "password", owner: false, counts: { projects: 1 } });
    expect(acct.retention.length).toBeGreaterThan(3);
    expect((await req({ method: "POST", url: "/api/privacy/delete-account", as: u, payload: { password: PW, confirmation: "excluir" } })).statusCode).toBe(400);
    expect((await req({ method: "POST", url: "/api/privacy/delete-account", as: u, payload: { password: "errada-errada", confirmation: "EXCLUIR MINHA CONTA" } })).statusCode).toBe(401);
    expect((await req({ method: "POST", url: "/api/privacy/delete-account", as: u, payload: { password: PW, confirmation: "EXCLUIR MINHA CONTA" } })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: "/api/session", as: u })).statusCode).toBe(401);
    expect((await req({ method: "POST", url: "/api/auth/login", payload: { email: u.email, password: PW } })).statusCode).toBe(401);
    expect((await req({ method: "GET", url: "/api/session", as: other })).statusCode).toBe(200);
  });

  it("conversa privada por padrão; compartilhar é escolha de quem criou", async () => {
    const a = await register("Kelly");
    const conv = (await req({ method: "POST", url: "/api/workspace/conversations", as: a, payload: { text: "" } })).json();
    expect(conv).toMatchObject({ visibility: "private", mine: true });
    expect((await req({ method: "PATCH", url: `/api/workspace/conversations/${conv.id}`, as: a, payload: { visibility: "workspace" } })).statusCode).toBe(200);
    expect((await req({ method: "GET", url: `/api/workspace/conversations/${conv.id}`, as: a })).json().visibility).toBe("workspace");
    expect((await req({ method: "GET", url: `/api/workspace/conversations/${conv.id}/access`, as: a })).json()).toEqual([]);
  });
});
