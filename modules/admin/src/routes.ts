import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ADMIN_LEVELS, AdminUserQuery, MKT_PERMISSION_LABEL, ReactivateUserInput, ResolveIncidentInput, SuspendUserInput, UpdatePlatformSettings, type MktPermission } from "@seo-master/contracts";
import type { VerifiedAdmin } from "@seo-master/module-marketing";
import { ADMIN_HTTP, AdminError } from "./errors";
import type { AdminService } from "./service";

const Id = z.object({ id: z.string().uuid() });
const Slug = z.object({ slug: z.string().min(1).max(80) });
const Range = z.object({ from: z.string().optional(), to: z.string().optional() });
const Confirmed = z.object({ reason: z.string().trim().max(300).default(""), confirm: z.boolean().default(false) });

function sendError(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) {
    const confirm = e.issues.some((i) => i.path[0] === "confirm");
    return reply.code(confirm ? 428 : 400).send({ error: { code: confirm ? "confirmation_required" : "validation_error", message: confirm ? "Esta ação precisa de confirmação." : (e.issues[0]?.message ?? "Dados inválidos.") } });
  }
  if (e instanceof AdminError) return reply.code(ADMIN_HTTP[e.code]).send({ error: { code: e.code, message: e.message, ...(e.detail ? { details: e.detail } : {}) } });
  const code = (e as { code?: string })?.code;
  if (code === "forbidden") return reply.code(403).send({ error: { code, message: (e as Error).message } });
  throw e;
}

/**
 * Rotas do Admin Panel (/api/admin/...). Cada rota verifica no backend o administrador e a
 * permissão exigida; ações sensíveis exigem confirmação explícita e ficam na auditoria.
 */
export function registerAdminRoutes(app: FastifyInstance, deps: { service: AdminService; getUserId: (req: FastifyRequest) => string; ipHash: (req: FastifyRequest) => string | null }) {
  const s = deps.service;
  const route =
    <T>(perm: MktPermission | null, fn: (req: FastifyRequest, a: VerifiedAdmin, reply: FastifyReply) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const a = await s.require(deps.getUserId(req), perm ?? undefined);
        const r = await fn(req, a, reply);
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        return sendError(reply, e);
      }
    };
  const body = (req: FastifyRequest) => req.body ?? {};
  const ip = deps.ipHash;

  /* Níveis de permissão (definição pública para administradores). */
  app.get("/admin/levels", route(null, async (_r, a) => ({
    me: { role: a.role, principal: a.principal, permissions: a.permissions },
    levels: Object.entries(ADMIN_LEVELS).map(([role, l]) => ({ role, label: l.label, rank: l.rank, description: l.description, defaults: l.defaults })),
    permissions: MKT_PERMISSION_LABEL,
  })));

  /* 1. Visão geral */
  app.get("/admin/overview", route(null, (req, a) => s.overview(a, z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query ?? {}).days)));

  /* 2. Usuários */
  app.get("/admin/users", route("users", (req, a) => s.users(a, AdminUserQuery.parse(req.query ?? {}))));
  app.get("/admin/users/:id", route("users", (req, a) => s.user(a, Id.parse(req.params).id, ip(req))));
  app.post("/admin/users/:id/suspend", route("users_manage", (req, a) => s.suspend(a, Id.parse(req.params).id, SuspendUserInput.parse(body(req)), ip(req))));
  app.post("/admin/users/:id/reactivate", route("users_manage", (req, a) => s.reactivate(a, Id.parse(req.params).id, ReactivateUserInput.parse(body(req)), ip(req))));

  /* 3. Planos e assinaturas (planos/pacotes: /admin/billing/... do Bloco 25) */
  app.get("/admin/subscriptions", route("billing", (_r, a) => s.subscriptions(a)));

  /* 4. Financeiro */
  app.get("/admin/finance", route("financial", (req, a) => s.finance(a, Range.parse(req.query ?? {}))));

  /* 5. Agentes e equipes */
  app.get("/admin/agents", route("agents", (_r, a) => s.agents(a)));
  app.get("/admin/agents/runs", route("agents", (req, a) => s.runs(a, z.object({ agent: z.string().max(80).optional(), status: z.enum(["running", "succeeded", "failed", "cancelled"]).optional(), limit: z.coerce.number().int().min(1).max(300).optional() }).parse(req.query ?? {}))));
  app.post("/admin/agents/:slug/status", route("agents", (req, a) => s.setAgentEnabled(a, Slug.parse(req.params).slug, Confirmed.extend({ enabled: z.boolean() }).parse(body(req)))));

  /* 6. Integrações */
  app.get("/admin/integrations", route("integrations", (_r, a) => s.integrationsList(a)));
  app.post("/admin/integrations/:slug/check", route("integrations", (req, a) => s.checkIntegration(a, Slug.parse(req.params).slug)));
  app.post("/admin/integrations/:slug/status", route("integrations", (req, a) => s.setIntegrationEnabled(a, Slug.parse(req.params).slug, Confirmed.extend({ enabled: z.boolean() }).parse(body(req)))));

  /* 8. Logs e segurança */
  app.get("/admin/logs/audit", route("security", (req) => s.d.audit.list(z.object({ from: z.string().optional(), to: z.string().optional(), action: z.string().max(60).optional(), targetId: z.string().max(80).optional(), source: z.enum(["admin", "billing", "marketing"]).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query ?? {}))));
  app.get("/admin/logs/audit/verify", route("security", () => s.d.audit.verify()));
  app.get("/admin/logs/security", route("security", (req) => s.d.security.list(z.object({ kind: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query ?? {}))));
  app.get("/admin/incidents", route("security", (req) => s.d.incidents.list(z.object({ status: z.enum(["open", "resolved", "all"]).default("open"), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query ?? {}))));
  app.post("/admin/incidents/:id/resolve", route("security", (req, a) => s.resolveIncident(a, Id.parse(req.params).id, ResolveIncidentInput.parse(body(req)).resolution)));

  /* 9. Configurações */
  app.get("/admin/settings", route("settings", (_r, a) => s.settingsView(a)));
  app.put("/admin/settings", route("settings", (req, a) => s.updateSettings(a, UpdatePlatformSettings.parse(body(req)), ip(req))));
  app.get("/admin/settings/versions", route("settings", () => s.d.settings.versions()));
  app.post("/admin/settings/versions/:version/restore", route("settings", (req, a) => s.restoreSettings(a, z.object({ version: z.coerce.number().int().min(1) }).parse(req.params).version, Confirmed.parse(body(req)), ip(req))));

  /* Recuperação após falhas e cópias de segurança */
  app.get("/admin/recovery", route("recovery", () => s.d.recovery.dto()));
  app.post("/admin/recovery/run", route("recovery", (_r, a) => s.runRecovery(a)));
  app.post("/admin/backups", route("recovery", (_r, a) => s.createBackup(a)));
  app.get("/admin/backups/:id/download", route("recovery", async (req, a, reply) => {
    const f = await s.downloadBackup(a, Id.parse(req.params).id, ip(req));
    reply.header("content-type", "application/gzip").header("content-disposition", `attachment; filename="${f.fileName}"`).header("cache-control", "no-store");
    return reply.send(f.bytes);
  }));
}
