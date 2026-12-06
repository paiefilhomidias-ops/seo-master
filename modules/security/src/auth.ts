import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { asSystem, authCredentials, authTokens, users, workspaceMembers, workspaces, type Database } from "@seo-master/db";
import { ForgotInput, LoginInput, RegisterInput, ResetInput, ChangePasswordInput, type ProfileInput } from "@seo-master/contracts";
import type { z } from "zod";
import type { ActivityLog } from "./activity";
import { dummyVerify, hashPassword, keyHash, needsRehash, passwordProblem, randomToken, sha256, verifyPassword } from "./crypto";
import { SecurityError } from "./errors";
import type { AttemptLimiter, LimitRule } from "./limits";
import { templates, type Mailer } from "./mailer";
import type { ActiveSession, SessionStore } from "./sessions";

export type RequestMeta = { ipHash: string | null; userAgent: string };
export type SecurityEventPort = (e: { kind: string; severity: "info" | "warning" | "critical"; userId: string | null; detail: string; ipHash?: string | null }) => Promise<void> | void;
export type NotifyPort = (userId: string, title: string, body: string) => Promise<void> | void;

export type AuthDeps = {
  db: Database;
  sessions: SessionStore;
  limiter: AttemptLimiter;
  activity: ActivityLog;
  mailer: Mailer;
  /** Endereço público do app (links dos e-mails). */
  appUrl: string;
  appName: () => string;
  /** Sal para as chaves de limite (e-mail/IP nunca em texto nas tabelas de limite). */
  salt: string;
  onSecurityEvent?: SecurityEventPort;
  notify?: NotifyPort;
  /** Nome, e-mail confirmado etc. mudaram: quem guarda a sessão em cache deve recarregar. */
  onAccountChanged?: (userId: string) => void;
};

/** Regras de tentativa: bloqueios temporários e proporcionais (nunca permanentes). */
export const RULES = {
  loginAccount: { limit: 5, windowSec: 15 * 60, lockSec: 15 * 60 },
  loginIp: { limit: 30, windowSec: 15 * 60, lockSec: 15 * 60 },
  register: { limit: 10, windowSec: 60 * 60, lockSec: 60 * 60 },
  forgot: { limit: 5, windowSec: 60 * 60, lockSec: 60 * 60 },
  reauth: { limit: 5, windowSec: 15 * 60, lockSec: 15 * 60 },
  verifySend: { limit: 5, windowSec: 60 * 60, lockSec: 60 * 60 },
} satisfies Record<string, LimitRule>;

const VERIFY_HOURS = 24;
const RESET_MINUTES = 60;
const GENERIC_LOGIN = "E-mail ou senha incorretos.";

/**
 * Contas e autenticação próprias da API: cadastro, login, logout, verificação de e-mail,
 * recuperação e troca de senha, confirmação de senha para operações sensíveis.
 * Senhas só como hash scrypt; tokens de e-mail só como SHA-256; respostas que não revelam
 * se um e-mail existe (recuperação) e tempo de login igual para e-mails inexistentes.
 */
export class AuthService {
  constructor(readonly d: AuthDeps) {}

  private k(kind: string, v: string) {
    return `${kind}:${keyHash(v.toLowerCase(), this.d.salt)}`;
  }
  private async guard(key: string, rule: LimitRule, message: string) {
    const c = await this.d.limiter.check(key);
    if (!c.allowed) throw new SecurityError("rate_limited", message, undefined, c.retryAfterSec);
    void rule;
  }
  private event(kind: string, severity: "info" | "warning" | "critical", userId: string | null, detail: string, ipHash?: string | null) {
    void Promise.resolve(this.d.onSecurityEvent?.({ kind, severity, userId, detail, ipHash })).catch(() => undefined);
  }

  get emailAvailable() {
    return this.d.mailer.available;
  }

  async register(input: z.input<typeof RegisterInput>, meta: RequestMeta) {
    const ipKey = this.k("register-ip", meta.ipHash ?? "?");
    await this.guard(ipKey, RULES.register, "Muitos cadastros a partir desta rede. Tente mais tarde.");
    const i = RegisterInput.parse(input);
    const weak = passwordProblem(i.password, { email: i.email, name: i.name });
    if (weak) throw new SecurityError("validation_error", weak);
    await this.d.limiter.hit(ipKey, RULES.register);
    const passwordHash = await hashPassword(i.password);
    const userId = randomUUID();
    await asSystem(this.d.db, async (tx) => {
      const [exists] = await tx.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, i.email));
      if (exists) throw new SecurityError("conflict", "Não foi possível criar a conta com este e-mail. Se você já tem conta, entre ou recupere a senha.");
      await tx.insert(users).values({ id: userId, email: i.email, name: i.name });
      const [ws] = await tx.insert(workspaces).values({ name: `Espaço de ${i.name.split(" ")[0]}`, createdBy: userId }).returning({ id: workspaces.id });
      await tx.insert(workspaceMembers).values({ workspaceId: ws!.id, userId, role: "owner" });
      await tx.insert(authCredentials).values({ userId, passwordHash });
    });
    await this.d.activity.record(userId, "register", "", meta);
    if (this.d.mailer.available) await this.sendVerification(userId).catch(() => undefined);
    const { token } = await this.d.sessions.create(userId, meta);
    await this.d.activity.record(userId, "login", "Após o cadastro", meta);
    return { userId, token };
  }

  async login(input: z.input<typeof LoginInput>, meta: RequestMeta) {
    const i = LoginInput.parse(input);
    const acctKey = this.k("login", i.email);
    const ipKey = this.k("login-ip", meta.ipHash ?? "?");
    for (const key of [acctKey, ipKey]) {
      const c = await this.d.limiter.check(key);
      if (!c.allowed) throw new SecurityError("locked", `Muitas tentativas. Tente de novo em ${Math.ceil(c.retryAfterSec / 60)} min ou redefina a senha.`, undefined, c.retryAfterSec);
    }
    const [row] = await asSystem(this.d.db, (tx) =>
      tx.select({ id: users.id, name: users.name, email: users.email, deletedAt: users.deletedAt, hash: authCredentials.passwordHash })
        .from(users).leftJoin(authCredentials, eq(authCredentials.userId, users.id)).where(eq(sql`lower(${users.email})`, i.email)),
    );
    const ok = row?.hash && !row.deletedAt ? await verifyPassword(i.password, row.hash) : (await dummyVerify(i.password), false);
    if (!ok) {
      const acct = await this.d.limiter.hit(acctKey, RULES.loginAccount);
      const ip = await this.d.limiter.hit(ipKey, RULES.loginIp);
      if (row && !row.deletedAt) {
        await this.d.activity.record(row.id, "login_failed", "", meta);
        if (!acct.allowed) {
          await this.d.activity.record(row.id, "login_locked", `Bloqueio de ${Math.ceil(acct.retryAfterSec / 60)} min`, meta);
          this.event("login_locked", "warning", row.id, "Várias senhas erradas seguidas: login bloqueado temporariamente.", meta.ipHash);
          if (this.d.mailer.available) await this.mail(row, "tentativas de login bloqueadas", "Houve várias tentativas de login com senha errada na sua conta. Bloqueamos novas tentativas por 15 minutos.").catch(() => undefined);
        }
      }
      if (!ip.allowed) this.event("login_ip_locked", "warning", null, "Muitas falhas de login a partir da mesma rede: bloqueio temporário.", meta.ipHash);
      throw new SecurityError("invalid_credentials", GENERIC_LOGIN);
    }
    await this.d.limiter.reset(acctKey);
    if (needsRehash(row!.hash!)) {
      const h = await hashPassword(i.password);
      await asSystem(this.d.db, (tx) => tx.update(authCredentials).set({ passwordHash: h }).where(eq(authCredentials.userId, row!.id)));
    }
    const known = await this.d.activity.knownDevice(row!.id, meta.ipHash, meta.userAgent);
    const { token } = await this.d.sessions.create(row!.id, meta);
    await this.d.activity.record(row!.id, known ? "login" : "login_new_device", "", meta);
    if (!known) {
      await Promise.resolve(this.d.notify?.(row!.id, "Novo acesso à sua conta", "Entramos na sua conta a partir de um dispositivo ou rede que não reconhecemos. Se não foi você, troque a senha e encerre as outras sessões.")).catch(() => undefined);
      if (this.d.mailer.available) await this.mail(row!, "novo acesso à sua conta", "Houve um login a partir de um dispositivo ou rede novos.").catch(() => undefined);
    }
    return { userId: row!.id, token };
  }

  async logout(session: ActiveSession, meta: RequestMeta) {
    await this.d.sessions.revoke(session.id, "logout");
    await this.d.activity.record(session.userId, "logout", "", meta);
  }

  private async mail(u: { name: string; email: string }, title: string, body: string) {
    const t = templates.notice(u.name, title, body, this.d.appName());
    await this.d.mailer.send({ to: u.email, ...t });
  }

  private async issue(userId: string, purpose: "verify_email" | "reset_password", ttlMs: number) {
    const token = randomToken();
    await asSystem(this.d.db, async (tx) => {
      // Um link válido por vez: pedidos novos invalidam os anteriores.
      await tx.update(authTokens).set({ usedAt: new Date() }).where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt)));
      await tx.insert(authTokens).values({ userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) });
    });
    return token;
  }

  private async consume(token: string, purpose: "verify_email" | "reset_password") {
    return asSystem(this.d.db, async (tx) => {
      const [t] = await tx.update(authTokens).set({ usedAt: new Date() })
        .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
        .returning();
      if (!t) throw new SecurityError("invalid_token", "Link inválido ou expirado. Peça um novo.");
      return t.userId;
    });
  }

  async sendVerification(userId: string) {
    if (!this.d.mailer.available) throw new SecurityError("email_unavailable", "O envio de e-mail não está configurado neste servidor.");
    const key = this.k("verify-send", userId);
    const r = await this.d.limiter.hit(key, RULES.verifySend);
    if (!r.allowed) throw new SecurityError("rate_limited", "Muitos envios. Tente mais tarde.", undefined, r.retryAfterSec);
    const [u] = await asSystem(this.d.db, (tx) => tx.select().from(users).where(eq(users.id, userId)));
    if (!u || u.deletedAt) throw new SecurityError("not_found", "Conta não encontrada.");
    if (u.emailVerifiedAt) return { alreadyVerified: true };
    const token = await this.issue(userId, "verify_email", VERIFY_HOURS * 3_600_000);
    await this.d.mailer.send({ to: u.email, ...templates.verify(u.name, `${this.d.appUrl}/verificar-email?token=${token}`, this.d.appName()) });
    return { alreadyVerified: false };
  }

  async verifyEmail(token: string, meta: RequestMeta) {
    const userId = await this.consume(token, "verify_email");
    await asSystem(this.d.db, (tx) => tx.update(users).set({ emailVerifiedAt: new Date() }).where(and(eq(users.id, userId), isNull(users.emailVerifiedAt))));
    this.d.onAccountChanged?.(userId);
    await this.d.activity.record(userId, "email_verified", "", meta);
    return { userId };
  }

  /** Sempre a mesma resposta (não revela se o e-mail existe). */
  async forgot(input: z.input<typeof ForgotInput>, meta: RequestMeta) {
    const i = ForgotInput.parse(input);
    if (!this.d.mailer.available) throw new SecurityError("email_unavailable", "A recuperação por e-mail não está configurada neste servidor. Fale com o suporte da plataforma.");
    for (const [key, rule] of [[this.k("forgot", i.email), RULES.forgot], [this.k("forgot-ip", meta.ipHash ?? "?"), RULES.forgot]] as const) {
      const r = await this.d.limiter.hit(key, rule);
      if (!r.allowed) throw new SecurityError("rate_limited", "Muitos pedidos de recuperação. Tente mais tarde.", undefined, r.retryAfterSec);
    }
    const [u] = await asSystem(this.d.db, (tx) => tx.select().from(users).where(eq(sql`lower(${users.email})`, i.email)));
    if (u && !u.deletedAt) {
      const token = await this.issue(u.id, "reset_password", RESET_MINUTES * 60_000);
      await this.d.activity.record(u.id, "password_reset_requested", "", meta);
      await this.d.mailer.send({ to: u.email, ...templates.reset(u.name, `${this.d.appUrl}/redefinir-senha?token=${token}`, this.d.appName()) });
    }
    return { ok: true as const };
  }

  async reset(input: z.input<typeof ResetInput>, meta: RequestMeta) {
    const i = ResetInput.parse(input);
    const userId = await this.consume(i.token, "reset_password");
    const [u] = await asSystem(this.d.db, (tx) => tx.select().from(users).where(eq(users.id, userId)));
    const weak = passwordProblem(i.password, { email: u?.email, name: u?.name });
    if (weak) throw new SecurityError("validation_error", weak);
    await this.setPassword(userId, i.password);
    // Quem abriu o link provou ter acesso ao e-mail.
    await asSystem(this.d.db, (tx) => tx.update(users).set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }).where(eq(users.id, userId)));
    this.d.onAccountChanged?.(userId);
    const n = await this.d.sessions.revokeAll(userId, "senha redefinida");
    await this.d.limiter.reset(this.k("login", u!.email));
    await this.d.activity.record(userId, "password_reset", n ? `${n} sessão(ões) encerrada(s)` : "", meta);
    this.event("password_reset", "info", userId, "Senha redefinida pelo link de e-mail; sessões encerradas.", meta.ipHash);
    return { userId };
  }

  private async setPassword(userId: string, password: string) {
    const h = await hashPassword(password);
    await asSystem(this.d.db, (tx) =>
      tx.insert(authCredentials).values({ userId, passwordHash: h }).onConflictDoUpdate({ target: authCredentials.userId, set: { passwordHash: h, passwordChangedAt: new Date() } }),
    );
  }

  private async checkPassword(userId: string, password: string) {
    const [c] = await asSystem(this.d.db, (tx) => tx.select().from(authCredentials).where(eq(authCredentials.userId, userId)));
    return c ? verifyPassword(password, c.passwordHash) : false;
  }

  /** Troca de senha: exige a senha atual; encerra as outras sessões e avisa por e-mail. */
  async changePassword(session: ActiveSession, input: z.input<typeof ChangePasswordInput>, meta: RequestMeta) {
    const i = ChangePasswordInput.parse(input);
    await this.confirmPassword(session, i.current, meta, false);
    const [u] = await asSystem(this.d.db, (tx) => tx.select().from(users).where(eq(users.id, session.userId)));
    const weak = passwordProblem(i.next, { email: u?.email, name: u?.name });
    if (weak) throw new SecurityError("validation_error", weak);
    if (i.next === i.current) throw new SecurityError("validation_error", "A nova senha precisa ser diferente da atual.");
    await this.setPassword(session.userId, i.next);
    const n = await this.d.sessions.revokeAll(session.userId, "senha alterada", session.id);
    await this.d.activity.record(session.userId, "password_changed", n ? `${n} outra(s) sessão(ões) encerrada(s)` : "", meta);
    if (this.d.mailer.available && u) await this.mail(u, "senha alterada", "A senha da sua conta foi alterada.").catch(() => undefined);
    return { revokedSessions: n };
  }

  /**
   * Confirmação de senha (operações sensíveis e troca de senha). Erros contam para o limite e
   * o bloqueio é temporário; sucesso marca a sessão como reautenticada por alguns minutos.
   */
  async confirmPassword(session: ActiveSession, password: string, meta: RequestMeta, mark = true) {
    const key = this.k("reauth", session.userId);
    const c = await this.d.limiter.check(key);
    if (!c.allowed) throw new SecurityError("locked", `Muitas tentativas. Tente de novo em ${Math.ceil(c.retryAfterSec / 60)} min.`, undefined, c.retryAfterSec);
    if (!(await this.checkPassword(session.userId, password))) {
      const r = await this.d.limiter.hit(key, RULES.reauth);
      await this.d.activity.record(session.userId, "reauth_failed", "", meta);
      if (!r.allowed) {
        // Medida proporcional: encerra a sessão atual e pede novo login (sem bloquear a conta).
        await this.d.sessions.revoke(session.id, "confirmações de senha erradas");
        await this.d.activity.record(session.userId, "suspicious_activity", "Várias confirmações de senha erradas: a sessão foi encerrada.", meta);
        this.event("reauth_locked", "warning", session.userId, "Várias confirmações de senha erradas: sessão encerrada, novo login exigido.", meta.ipHash);
      }
      throw new SecurityError("invalid_credentials", "Senha incorreta.");
    }
    await this.d.limiter.reset(key);
    if (mark) {
      await this.d.sessions.markReauth(session.id);
      await this.d.activity.record(session.userId, "reauth", "", meta);
    }
  }

  async passwordInfo(userId: string) {
    const [c] = await asSystem(this.d.db, (tx) => tx.select({ changedAt: authCredentials.passwordChangedAt }).from(authCredentials).where(eq(authCredentials.userId, userId)));
    return c ? { changedAt: c.changedAt?.toISOString() ?? null } : null;
  }

  async hasPassword(userId: string) {
    const [c] = await asSystem(this.d.db, (tx) => tx.select({ id: authCredentials.userId }).from(authCredentials).where(eq(authCredentials.userId, userId)));
    return Boolean(c);
  }

  async updateProfile(userId: string, input: z.infer<typeof ProfileInput>, meta: RequestMeta) {
    await asSystem(this.d.db, (tx) => tx.update(users).set({ name: input.name }).where(eq(users.id, userId)));
    this.d.onAccountChanged?.(userId);
    await this.d.activity.record(userId, "profile_updated", "Nome alterado", meta);
  }

  /** Limpeza dos tokens de e-mail usados ou vencidos (retenção de 30 dias). */
  async purge() {
    await asSystem(this.d.db, (tx) => tx.delete(authTokens).where(sql`${authTokens.expiresAt} < now() - interval '30 days'`));
  }
}
