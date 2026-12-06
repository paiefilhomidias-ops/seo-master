import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { eq, sql } from "drizzle-orm";
import {
  accountActivity, agentConversations, asSystem, authSessions, billingPayments, createDb, projects, retainedRecords, users, withUser, workspaceMembers, workspaces, type DbHandle,
} from "@seo-master/db";
import {
  AbuseMonitor, ActivityLog, ApprovalService, AttemptLimiter, AuthService, PrivacyService, SecurityError, SessionStore, hashPassword, normalizeOrigins, originAllowed,
  passwordProblem, verifyPassword, type PrivacyStorage,
} from "../src";
import { CapturingMailer } from "../src/testing";

let h: DbHandle;
let mailer: CapturingMailer;
let sessions: SessionStore;
let activity: ActivityLog;
let limiter: AttemptLimiter;
let auth: AuthService;
let approvals: ApprovalService;
let privacy: PrivacyService;
const events: string[] = [];
const blobs = new Map<string, Buffer>();
const storage: PrivacyStorage = {
  put: async (k, d) => void blobs.set(k, d),
  read: async (k) => {
    const b = blobs.get(k);
    if (!b) throw new Error("não existe");
    return b;
  },
  remove: async (k) => void blobs.delete(k),
  removePrefix: async (p) => {
    for (const k of [...blobs.keys()]) if (k.startsWith(`${p}/`)) blobs.delete(k);
  },
};
const meta = (ua = "Mozilla/5.0 (X11; Linux x86_64) Chrome/130", ip = "ip-1") => ({ ipHash: ip, userAgent: ua });
const PW = "cavalo-correto-bateria";
let n = 0;
const email = () => `pessoa${++n}-${randomUUID().slice(0, 6)}@exemplo.dev`;

beforeAll(async () => {
  h = await createDb({ kind: "pglite" });
  mailer = new CapturingMailer();
  sessions = new SessionStore(h.db);
  activity = new ActivityLog(h.db);
  limiter = new AttemptLimiter(h.db);
  auth = new AuthService({ db: h.db, sessions, limiter, activity, mailer, appUrl: "http://app.test", appName: () => "SEO Master", salt: "sal", onSecurityEvent: (e) => void events.push(e.kind) });
  approvals = new ApprovalService(h.db);
  privacy = new PrivacyService({ db: h.db, storage, activity, sessions });
});
afterAll(async () => {
  await privacy?.idle();
  await h?.close();
});

async function register(name = "Maria Teste") {
  const e = email();
  const r = await auth.register({ name, email: e, password: PW, acceptTerms: true }, meta(undefined, `ip-${randomUUID()}`));
  const [ws] = await asSystem(h.db, (tx) => tx.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(eq(workspaceMembers.userId, r.userId)));
  return { ...r, email: e, workspaceId: ws!.id };
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof SecurityError ? e.code : (e as Error).message;
  }
};

describe("senhas", () => {
  it("scrypt com sal e verificação em tempo constante", async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$65536$8$1$")).toBe(true);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(`${PW}x`, a)).toBe(false);
    expect(await verifyPassword(PW, "lixo")).toBe(false);
  });
  it("recusa senhas comuns, repetidas ou com o e-mail", () => {
    expect(passwordProblem("1234567890")).toMatch(/comum/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repetir/);
    expect(passwordProblem("joaosilva2024!", { email: "joaosilva@x.com" })).toMatch(/e-mail/);
    expect(passwordProblem(PW, { email: "x@y.com" })).toBeNull();
  });
});

describe("cadastro, login e bloqueio temporário", () => {
  it("cadastra com workspace próprio e e-mail único (sem diferenciar maiúsculas)", async () => {
    const u = await register();
    expect(u.token.length).toBeGreaterThan(30);
    expect(await sessions.resolve(u.token)).toMatchObject({ userId: u.userId });
    expect(await code(auth.register({ name: "Outra", email: u.email.toUpperCase(), password: PW, acceptTerms: true }, meta(undefined, "ip-x")))).toBe("conflict");
    expect(mailer.lastLink(u.email, "/verificar-email")).not.toBeNull();
    const [cred] = await asSystem(h.db, (tx) => tx.execute(sql`select password_hash from auth_credentials where user_id = ${u.userId}`)).then((r) => (r as unknown as { rows: { password_hash: string }[] }).rows);
    expect(cred!.password_hash).not.toContain(PW);
  });

  it("mensagem genérica para e-mail inexistente e senha errada; bloqueia a conta após 5 erros", async () => {
    const u = await register();
    const m = meta(undefined, "ip-lock");
    let msgUnknown = "";
    try {
      await auth.login({ email: "nao-existe@exemplo.dev", password: PW }, m);
    } catch (e) {
      msgUnknown = (e as Error).message;
    }
    let msgWrong = "";
    try {
      await auth.login({ email: u.email, password: "errada-errada" }, m);
    } catch (e) {
      msgWrong = (e as Error).message;
    }
    expect(msgUnknown).toBe(msgWrong);
    for (let i = 0; i < 4; i++) expect(await code(auth.login({ email: u.email, password: "errada-errada" }, m))).toBe("invalid_credentials");
    // Bloqueada: nem a senha certa entra durante o bloqueio (temporário).
    expect(await code(auth.login({ email: u.email, password: PW }, m))).toBe("locked");
    expect(events).toContain("login_locked");
    const kinds = (await activity.list(u.userId)).map((a) => a.kind);
    expect(kinds).toContain("login_locked");
    // O bloqueio vence sozinho (simulado aqui movendo o prazo) — nada é permanente.
    await asSystem(h.db, (tx) => tx.execute(sql`update auth_rate_limits set locked_until = now() - interval '1 second', window_start = now() - interval '1 hour'`));
    expect(await code(auth.login({ email: u.email, password: PW }, m))).toBe("ok");
  });

  it("login de dispositivo novo é registrado", async () => {
    const u = await register();
    await auth.login({ email: u.email, password: PW }, meta("Firefox/120 Windows", "ip-novo"));
    expect((await activity.list(u.userId)).map((a) => a.kind)).toContain("login_new_device");
  });
});

describe("sessões", () => {
  it("revoga uma, todas as outras, e expira por inatividade", async () => {
    const u = await register();
    const b = await auth.login({ email: u.email, password: PW }, meta());
    const c = await auth.login({ email: u.email, password: PW }, meta());
    const sa = (await sessions.resolve(u.token))!;
    expect((await sessions.list(u.userId, sa.id)).length).toBe(3);
    const sc = (await sessions.resolve(c.token))!;
    // Outro usuário não revoga sessão alheia.
    const other = await register();
    expect(await sessions.revoke(sc.id, "x", other.userId)).toBe(false);
    expect(await sessions.revoke(sc.id, "x", u.userId)).toBe(true);
    expect(await sessions.resolve(c.token)).toBeNull();
    expect(await sessions.revokeAll(u.userId, "outras", sa.id)).toBe(1);
    expect(await sessions.resolve(b.token)).toBeNull();
    expect(await sessions.resolve(u.token)).not.toBeNull();
    await asSystem(h.db, (tx) => tx.update(authSessions).set({ lastUsedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(authSessions.id, sa.id)));
    sessions.clearCache();
    expect(await sessions.resolve(u.token)).toBeNull();
    expect(await sessions.resolve("curto")).toBeNull();
  });

  it("troca de senha exige a atual e encerra as outras sessões", async () => {
    const u = await register();
    const other = await auth.login({ email: u.email, password: PW }, meta());
    const s = (await sessions.resolve(u.token))!;
    expect(await code(auth.changePassword(s, { current: "errada-errada", next: "nova-senha-forte-1" }, meta()))).toBe("invalid_credentials");
    const r = await auth.changePassword(s, { current: PW, next: "nova-senha-forte-1" }, meta());
    expect(r.revokedSessions).toBe(1);
    expect(await sessions.resolve(other.token)).toBeNull();
    expect(await code(auth.login({ email: u.email, password: PW }, meta()))).toBe("invalid_credentials");
    expect(await code(auth.login({ email: u.email, password: "nova-senha-forte-1" }, meta()))).toBe("ok");
  });

  it("confirmações de senha erradas em série encerram a sessão (medida proporcional)", async () => {
    const u = await register();
    const s = (await sessions.resolve(u.token))!;
    for (let i = 0; i < 5; i++) expect(await code(auth.confirmPassword(s, "errada-errada", meta()))).toBe("invalid_credentials");
    sessions.clearCache();
    expect(await sessions.resolve(u.token)).toBeNull();
    expect(events).toContain("reauth_locked");
  });
});

describe("recuperação de senha e verificação de e-mail", () => {
  it("link único, com prazo, que encerra as sessões", async () => {
    const u = await register();
    const before = mailer.sent.length;
    expect(await auth.forgot({ email: "ninguem@exemplo.dev" }, meta(undefined, "ip-f1"))).toEqual({ ok: true });
    expect(mailer.sent.length).toBe(before);
    await auth.forgot({ email: u.email }, meta(undefined, "ip-f2"));
    const link = mailer.lastLink(u.email, "/redefinir-senha")!;
    expect(link.url).toContain("http://app.test/redefinir-senha?token=");
    await auth.reset({ token: link.token, password: "senha-redefinida-9" }, meta());
    expect(await sessions.resolve(u.token)).toBeNull();
    expect(await code(auth.reset({ token: link.token, password: "outra-senha-boa-9" }, meta()))).toBe("invalid_token");
    expect(await code(auth.login({ email: u.email, password: "senha-redefinida-9" }, meta()))).toBe("ok");
  });
  it("verifica o e-mail pelo link", async () => {
    const u = await register();
    const link = mailer.lastLink(u.email, "/verificar-email")!;
    await auth.verifyEmail(link.token, meta());
    const [row] = await asSystem(h.db, (tx) => tx.select().from(users).where(eq(users.id, u.userId)));
    expect(row!.emailVerifiedAt).not.toBeNull();
    expect(await code(auth.verifyEmail(link.token, meta()))).toBe("invalid_token");
  });
});

describe("aprovações de operações sensíveis", () => {
  it("só executa depois de aprovada, uma vez, para o mesmo alvo e usuário", async () => {
    const u = await register();
    const s = (await sessions.resolve(u.token))!;
    const target = { targetType: "project", targetId: randomUUID(), summary: "Excluir o projeto X", details: ["Apaga tarefas"] };
    const a = await approvals.create(u.userId, u.workspaceId, "project.delete", target, true);
    expect(a.status).toBe("pending");
    expect(await approvals.claim(u.userId, a.id, "project.delete", target.targetId)).toBeNull();
    // Senha obrigatória.
    expect(await code(approvals.confirm(u.userId, a.id, async () => auth.confirmPassword(s, "errada-errada", meta())))).toBe("invalid_credentials");
    await approvals.confirm(u.userId, a.id, async () => auth.confirmPassword(s, PW, meta()));
    const other = await register();
    expect(await approvals.claim(other.userId, a.id, "project.delete", target.targetId)).toBeNull();
    expect(await approvals.claim(u.userId, a.id, "project.delete", randomUUID())).toBeNull();
    expect(await approvals.claim(u.userId, a.id, "file.delete", target.targetId)).toBeNull();
    expect(await approvals.claim(u.userId, a.id, "project.delete", target.targetId)).not.toBeNull();
    expect(await approvals.claim(u.userId, a.id, "project.delete", target.targetId)).toBeNull();
    await approvals.finish(a.id, true, "ok");
    expect((await approvals.get(u.userId, a.id)).status).toBe("executed");
    expect(await code(approvals.get(other.userId, a.id))).toBe("not_found");
  });
  it("pedidos expiram", async () => {
    const u = await register();
    const a = await approvals.create(u.userId, u.workspaceId, "file.delete", { targetType: "file", targetId: "f", summary: "x", details: [] }, false);
    await asSystem(h.db, (tx) => tx.execute(sql`update security_approvals set expires_at = now() - interval '1 minute' where id = ${a.id}`));
    expect(await code(approvals.confirm(u.userId, a.id, async () => undefined))).toBe("conflict");
    expect((await approvals.get(u.userId, a.id)).status).toBe("expired");
  });
});

describe("privacidade (LGPD)", () => {
  it("exporta só os dados do titular, sem segredos", async () => {
    const a = await register("Ana Export");
    const b = await register("Bruno Export");
    await withUser(h.db, a.userId, (tx) => tx.insert(projects).values({ workspaceId: a.workspaceId, name: "Projeto da Ana", createdBy: a.userId }));
    await withUser(h.db, b.userId, (tx) => tx.insert(projects).values({ workspaceId: b.workspaceId, name: "Projeto do Bruno", createdBy: b.userId }));
    const ex = await privacy.requestExport(a.userId, meta());
    await privacy.idle();
    const list = await privacy.listExports(a.userId);
    expect(list[0]).toMatchObject({ id: ex.id, status: "ready" });
    expect(await code(privacy.download(b.userId, ex.id, meta()))).toBe("not_found");
    const f = await privacy.download(a.userId, ex.id, meta());
    const text = gunzipSync(f.data).toString();
    const data = JSON.parse(text);
    expect(data.account.email).toBe(a.email);
    expect(text).toContain("Projeto da Ana");
    expect(text).not.toContain("Projeto do Bruno");
    expect(text).not.toContain(b.email);
    expect(text).not.toMatch(/scrypt\$/);
    expect(data.tables.auth_sessions?.[0]).toBeDefined();
    expect(Object.keys(data.tables.auth_sessions[0])).not.toContain("token_hash");
    expect(data.omittedColumns.auth_sessions).toContain("token_hash");
  });

  it("exclui a conta: dados apagados, cadastro anonimizado, registros fiscais mantidos", async () => {
    const u = await register("Carla Exclui");
    await withUser(h.db, u.userId, (tx) => tx.insert(projects).values({ workspaceId: u.workspaceId, name: "Some", createdBy: u.userId }));
    await asSystem(h.db, (tx) => tx.insert(billingPayments).values({ workspaceId: u.workspaceId, userId: u.userId, kind: "pack", status: "paid", amountCents: 990, currency: "brl", description: "Pacote", paidAt: new Date() }));
    blobs.set(`${u.workspaceId}/arquivo`, Buffer.from("x"));
    expect(await code(privacy.deleteAccount(u.userId, { owner: true }, meta()))).toBe("forbidden");
    const r = await privacy.deleteAccount(u.userId, { owner: false }, meta());
    expect(r.deletedWorkspaces).toBe(1);
    const [row] = await asSystem(h.db, (tx) => tx.select().from(users).where(eq(users.id, u.userId)));
    expect(row!.email).toBe(`excluido+${u.userId}@contas.invalid`);
    expect(row!.deletedAt).not.toBeNull();
    expect(await asSystem(h.db, (tx) => tx.select().from(workspaces).where(eq(workspaces.id, u.workspaceId)))).toHaveLength(0);
    expect(await asSystem(h.db, (tx) => tx.select().from(accountActivity).where(eq(accountActivity.userId, u.userId)))).toHaveLength(0);
    const kept = await asSystem(h.db, (tx) => tx.select().from(retainedRecords).where(eq(retainedRecords.formerUserId, u.userId)));
    expect(kept).toHaveLength(1);
    expect(blobs.has(`${u.workspaceId}/arquivo`)).toBe(false);
    expect(await sessions.resolve(u.token)).toBeNull();
    expect(await code(auth.login({ email: u.email, password: PW }, meta()))).toBe("invalid_credentials");
    // O e-mail fica livre para um novo cadastro.
    expect(await code(auth.register({ name: "Carla Nova", email: u.email, password: PW, acceptTerms: true }, meta(undefined, "ip-nova")))).toBe("ok");
  });

  it("a atividade da conta é somente inclusão fora da exclusão autorizada", async () => {
    const u = await register();
    await expect(asSystem(h.db, (tx) => tx.delete(accountActivity).where(eq(accountActivity.userId, u.userId)))).rejects.toThrow();
  });
});

describe("conversas privadas por padrão (RLS)", () => {
  it("outro membro do workspace não vê nem apaga conversa privada", async () => {
    const a = await register("Ana Conversa");
    const b = await register("Beto Conversa");
    await asSystem(h.db, (tx) => tx.insert(workspaceMembers).values({ workspaceId: a.workspaceId, userId: b.userId, role: "editor" }));
    const [conv] = await withUser(h.db, a.userId, (tx) => tx.insert(agentConversations).values({ workspaceId: a.workspaceId, title: "Pessoal", createdBy: a.userId }).returning());
    expect(conv!.visibility).toBe("private");
    expect(await withUser(h.db, b.userId, (tx) => tx.select().from(agentConversations).where(eq(agentConversations.id, conv!.id)))).toHaveLength(0);
    const del = await withUser(h.db, b.userId, (tx) => tx.delete(agentConversations).where(eq(agentConversations.id, conv!.id)).returning());
    expect(del).toHaveLength(0);
    await withUser(h.db, a.userId, (tx) => tx.update(agentConversations).set({ visibility: "workspace" }).where(eq(agentConversations.id, conv!.id)));
    expect(await withUser(h.db, b.userId, (tx) => tx.select().from(agentConversations).where(eq(agentConversations.id, conv!.id)))).toHaveLength(1);
    // Mesmo compartilhada, só quem criou apaga.
    expect(await withUser(h.db, b.userId, (tx) => tx.delete(agentConversations).where(eq(agentConversations.id, conv!.id)).returning())).toHaveLength(0);
    expect(await withUser(h.db, a.userId, (tx) => tx.delete(agentConversations).where(eq(agentConversations.id, conv!.id)).returning())).toHaveLength(1);
  });
});

describe("HTTP: origem e abuso", () => {
  const allowed = normalizeOrigins(["http://localhost:3000/", "https://app.exemplo.com,lixo"]);
  it("CSRF: aceita a própria origem e recusa outras em métodos que mudam estado", () => {
    expect(allowed.has("https://app.exemplo.com")).toBe(true);
    expect(originAllowed({ method: "POST", headers: { origin: "http://localhost:3000" } }, allowed)).toBe(true);
    expect(originAllowed({ method: "POST", headers: { origin: "https://malicioso.com" } }, allowed)).toBe(false);
    expect(originAllowed({ method: "DELETE", headers: { origin: "null" } }, allowed)).toBe(false);
    expect(originAllowed({ method: "POST", headers: { "sec-fetch-site": "cross-site" } }, allowed)).toBe(false);
    expect(originAllowed({ method: "POST", headers: { "sec-fetch-site": "same-origin" } }, allowed)).toBe(true);
    expect(originAllowed({ method: "GET", headers: { origin: "https://malicioso.com" } }, allowed)).toBe(true);
  });
  it("pausa temporária após varredura de IDs", () => {
    const seen: string[] = [];
    const m = new AbuseMonitor({ perMinute: 1000, writesPerMinute: 1000, denialThreshold: 5, denialWindowMs: 60_000, coolDownMs: 60_000, onEvent: (e) => void seen.push(e.kind) });
    for (let i = 0; i < 5; i++) m.after("u1", { userId: "u1", ipHash: null, path: "/x", method: "GET", status: 404 });
    expect(seen).toEqual(["access_scan"]);
    expect(m.before("u1", "GET")).toBeGreaterThan(0);
    expect(m.before("u2", "GET")).toBe(0);
  });
});
