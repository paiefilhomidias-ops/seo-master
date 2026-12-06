import "@fastify/cookie";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  ChangePasswordInput, DeleteAccountInput, ForgotInput, LoginInput, ProfileInput, ReauthInput, RegisterInput, ResetInput, VerifyInput,
  type AccountDTO, type ConnectedIntegrationDTO,
} from "@seo-master/contracts";
import type { ActivityLog } from "./activity";
import type { ApprovalService } from "./approvals";
import type { AuthService, RequestMeta } from "./auth";
import { SecurityError } from "./errors";
import type { PrivacyService } from "./privacy";
import { RETENTION_POLICY } from "./privacy";
import { SESSION_ABSOLUTE_DAYS, SESSION_COOKIE, type ActiveSession, type SessionStore } from "./sessions";

export function sendSecurityError(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
  if (e instanceof SecurityError) {
    if (e.retryAfterSec) reply.header("Retry-After", String(e.retryAfterSec));
    return reply.code(e.status).send({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } });
  }
  throw e;
}

export type Who = { userId: string; workspaceId: string; session: ActiveSession | null };

export type SecurityRouteDeps = {
  auth: AuthService;
  sessions: SessionStore;
  activity: ActivityLog;
  approvals: ApprovalService;
  privacy: PrivacyService;
  mode: "password" | "dev";
  secureCookie: boolean;
  meta: (req: FastifyRequest) => RequestMeta;
  who: (req: FastifyRequest) => Who;
  isOwner: (userId: string) => Promise<boolean>;
  account: (userId: string) => Promise<Pick<AccountDTO, "user" | "workspaces" | "counts">>;
  integrations: (who: Who) => Promise<ConnectedIntegrationDTO[]>;
  /** Avisos de segurança para a administração (logs de segurança). */
  onEvent?: (e: { kind: string; userId: string; detail: string; req: FastifyRequest }) => void;
};

const body = (r: FastifyRequest) => (r.body ?? {}) as Record<string, unknown>;
const Id = z.object({ id: z.string().uuid() });

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "lax", secure, maxAge: SESSION_ABSOLUTE_DAYS * 86_400 });
}
export function clearSessionCookie(reply: FastifyReply, secure: boolean) {
  reply.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: "lax", secure });
}

/** Rotas públicas de autenticação (/api/auth/...): fora da sessão. */
export function registerAuthRoutes(app: FastifyInstance, d: SecurityRouteDeps) {
  const P = "/api/auth";
  const route = <T>(fn: (req: FastifyRequest, reply: FastifyReply) => Promise<T>) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (d.mode !== "password") return reply.code(404).send({ error: { code: "not_found", message: "Login por senha desativado neste servidor." } });
    try {
      const r = await fn(req, reply);
      return r === undefined ? reply.code(204).send() : r;
    } catch (e) {
      return sendSecurityError(reply, e);
    }
  };
  app.get(`${P}/config`, async () => ({ mode: d.mode, emailAvailable: d.auth.emailAvailable }));
  app.post(`${P}/register`, route(async (req, reply) => {
    const r = await d.auth.register(RegisterInput.parse(body(req)), d.meta(req));
    setSessionCookie(reply, r.token, d.secureCookie);
    return { ok: true, emailVerificationSent: d.auth.emailAvailable };
  }));
  app.post(`${P}/login`, route(async (req, reply) => {
    const r = await d.auth.login(LoginInput.parse(body(req)), d.meta(req));
    setSessionCookie(reply, r.token, d.secureCookie);
    return { ok: true };
  }));
  app.post(`${P}/logout`, route(async (req, reply) => {
    const s = await d.sessions.resolve(req.cookies?.[SESSION_COOKIE]);
    if (s) await d.auth.logout(s, d.meta(req));
    clearSessionCookie(reply, d.secureCookie);
    return { ok: true };
  }));
  app.post(`${P}/forgot`, route(async (req) => d.auth.forgot(ForgotInput.parse(body(req)), d.meta(req))));
  app.post(`${P}/reset`, route(async (req, reply) => {
    await d.auth.reset(ResetInput.parse(body(req)), d.meta(req));
    clearSessionCookie(reply, d.secureCookie);
    return { ok: true };
  }));
  app.post(`${P}/verify`, route(async (req) => {
    await d.auth.verifyEmail(VerifyInput.parse(body(req)).token, d.meta(req));
    return { ok: true };
  }));
}

/** Rotas autenticadas: Minha conta, sessões, atividade, aprovações e privacidade. */
export function registerAccountRoutes(api: FastifyInstance, d: SecurityRouteDeps) {
  const route = <T>(fn: (req: FastifyRequest, w: Who, reply: FastifyReply) => Promise<T>) => async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const r = await fn(req, d.who(req), reply);
      return r === undefined ? reply.code(204).send() : r;
    } catch (e) {
      return sendSecurityError(reply, e);
    }
  };
  const needPassword = (w: Who) => {
    if (!w.session) throw new SecurityError("conflict", "Disponível apenas com login por senha.");
    return w.session;
  };

  api.get("/account", route(async (_req, w): Promise<AccountDTO> => {
    const base = await d.account(w.userId);
    const pwd = d.mode === "password" ? await d.auth.passwordInfo(w.userId) : null;
    return { ...base, mode: d.mode, emailAvailable: d.auth.emailAvailable, owner: await d.isOwner(w.userId), passwordChangedAt: pwd?.changedAt ?? null, retention: RETENTION_POLICY };
  }));
  api.patch("/account", route(async (req, w) => {
    await d.auth.updateProfile(w.userId, ProfileInput.parse(body(req)), d.meta(req));
    return { ok: true };
  }));
  api.post("/account/resend-verification", route(async (_req, w) => d.auth.sendVerification(w.userId)));
  api.post("/account/password", route(async (req, w) => d.auth.changePassword(needPassword(w), ChangePasswordInput.parse(body(req)), d.meta(req))));
  api.post("/account/reauth", route(async (req, w) => {
    await d.auth.confirmPassword(needPassword(w), ReauthInput.parse(body(req)).password, d.meta(req));
    return { ok: true };
  }));
  api.get("/account/sessions", route(async (_req, w) => (w.session ? d.sessions.list(w.userId, w.session.id) : [])));
  api.delete("/account/sessions/:id", route(async (req, w) => {
    const s = needPassword(w);
    const { id } = Id.parse(req.params);
    if (id === s.id) throw new SecurityError("validation_error", "Para encerrar esta sessão, use Sair.");
    if (!(await d.sessions.revoke(id, "encerrada pelo titular", w.userId))) throw new SecurityError("not_found", "Sessão não encontrada.");
    await d.activity.record(w.userId, "session_revoked", "", d.meta(req));
    return { ok: true };
  }));
  // Protegida pela aprovação (sessions.revoke_all): o guarda só deixa chegar aqui depois de aprovada.
  api.post("/account/sessions/revoke-others", route(async (req, w) => {
    const s = needPassword(w);
    const n = await d.sessions.revokeAll(w.userId, "encerradas pelo titular", s.id);
    await d.activity.record(w.userId, "sessions_revoked", `${n} sessão(ões)`, d.meta(req));
    return { revoked: n };
  }));
  api.get("/account/activity", route(async (_req, w) => d.activity.list(w.userId)));
  api.get("/account/integrations", route(async (_req, w) => d.integrations(w)));

  api.get("/security/approvals", route(async (_req, w) => d.approvals.list(w.userId)));
  api.get("/security/approvals/:id", route(async (req, w) => d.approvals.get(w.userId, Id.parse(req.params).id)));
  api.post("/security/approvals/:id/confirm", route(async (req, w) => {
    const { id } = Id.parse(req.params);
    const pw = z.object({ password: z.string().max(200).optional() }).parse(body(req)).password;
    const r = await d.approvals.confirm(w.userId, id, async () => {
      const s = needPassword(w);
      if (!pw) throw new SecurityError("reauth_required", "Confirme com a sua senha.");
      await d.auth.confirmPassword(s, pw, d.meta(req));
    });
    await d.activity.record(w.userId, "approval_confirmed", r.summary, d.meta(req));
    return r;
  }));
  api.post("/security/approvals/:id/reject", route(async (req, w) => {
    const r = await d.approvals.reject(w.userId, Id.parse(req.params).id);
    await d.activity.record(w.userId, "approval_rejected", r.summary, d.meta(req));
    return r;
  }));

  api.get("/privacy/exports", route(async (_req, w) => d.privacy.listExports(w.userId)));
  // Protegida pela aprovação (account.export).
  api.post("/privacy/exports", route(async (req, w) => d.privacy.requestExport(w.userId, d.meta(req))));
  api.get("/privacy/exports/:id/download", async (req, reply) => {
    try {
      const w = d.who(req);
      const f = await d.privacy.download(w.userId, Id.parse(req.params).id, d.meta(req));
      return reply.header("Content-Type", "application/gzip").header("Content-Disposition", `attachment; filename="${f.filename}"`).header("Cache-Control", "no-store").send(f.data);
    } catch (e) {
      return sendSecurityError(reply, e);
    }
  });
  /** Exclusão da conta: senha + frase de confirmação, verificadas aqui (sem depender da interface). */
  api.post("/privacy/delete-account", route(async (req, w, reply) => {
    const i = DeleteAccountInput.parse(body(req));
    if (d.mode === "password") await d.auth.confirmPassword(needPassword(w), i.password, d.meta(req), false);
    const r = await d.privacy.deleteAccount(w.userId, { owner: await d.isOwner(w.userId) }, d.meta(req));
    d.onEvent?.({ kind: "account_deleted", userId: w.userId, detail: "Conta excluída pelo titular.", req });
    clearSessionCookie(reply, d.secureCookie);
    return r;
  }));
}
