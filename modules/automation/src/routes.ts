import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ApprovalDecision, CreateAutoExecution, DeviceStateInput, DeviceStepResult, PairDeviceInput, RunAutomationInput, SaveAutomationInput, UpdateAutoPolicy } from "@seo-master/contracts";
import type { UpdateAutoPolicy as UpdateAutoPolicyT } from "@seo-master/contracts";
import { AutomationError, type Actor } from "./deps";
import { deviceDTO, type DeviceRow } from "./devices";
import type { AutomationService } from "./service";

export const AUTOMATION_HTTP: Record<AutomationError["code"], number> = { not_found: 404, validation_error: 400, conflict: 409, forbidden: 403, unauthorized: 401, rate_limited: 429, ai_unavailable: 503 };
const Id = z.object({ id: z.string().uuid() });
const ListQ = z.object({
  status: z.string().max(30).optional(), agent: z.string().max(80).optional(), projectId: z.string().uuid().optional(), taskId: z.string().uuid().optional(),
  app: z.enum(["desktop", "browser", "server"]).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  active: z.enum(["1", "true"]).optional(), executionId: z.string().uuid().optional(), before: z.iso.datetime().optional(),
});

function sendError(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
  if (e instanceof AutomationError) return reply.code(AUTOMATION_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
  throw e;
}

/** API da área Automação (/api/automation/*), autenticada pela sessão do SEO Master. */
export function registerAutomationRoutes(app: FastifyInstance, deps: { service: AutomationService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const handle =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const res = await fn(req, getActor(req));
        return res === undefined ? reply.code(204).send() : res;
      } catch (e) {
        return sendError(reply, e);
      }
    };
  const P = "/automation";
  app.get(`${P}/overview`, handle((_r, a) => s.overview(a)));
  app.get(`${P}/catalog`, handle((_r, a) => s.catalog(a)));
  app.get(`${P}/policy`, handle((_r, a) => s.policy(a)));
  app.put(`${P}/policy`, handle((r, a) => s.updatePolicy(a, UpdateAutoPolicy.parse(r.body ?? {}) as UpdateAutoPolicyT)));
  app.post(`${P}/pair-codes`, handle((r, a) => s.devices.createCode(a, z.object({ kind: z.enum(["desktop", "browser"]) }).parse(r.body ?? {}).kind)));
  app.get(`${P}/devices`, handle((_r, a) => s.devices.list(a)));
  app.delete(`${P}/devices/:id`, handle(async (r, a) => void (await s.devices.revoke(a, Id.parse(r.params).id, "Desconectado pelo SEO Master.", "user"))));
  app.get(`${P}/executions`, handle((r, a) => { const q = ListQ.parse(r.query ?? {}); return s.list(a, { ...q, active: Boolean(q.active) }); }));
  app.post(`${P}/executions`, handle((r, a) => s.create(a, CreateAutoExecution.parse(r.body ?? {}))));
  app.get(`${P}/executions/:id`, handle((r, a) => s.get(a, Id.parse(r.params).id)));
  app.post(`${P}/executions/:id/pause`, handle(async (r, a) => void (await s.pause(a, Id.parse(r.params).id))));
  app.post(`${P}/executions/:id/resume`, handle(async (r, a) => void (await s.resumeExecution(a, Id.parse(r.params).id))));
  app.post(`${P}/executions/:id/cancel`, handle(async (r, a) => void (await s.cancel(a, Id.parse(r.params).id))));
  app.post(`${P}/executions/:id/save`, handle((r, a) => s.saveAutomation(a, Id.parse(r.params).id, SaveAutomationInput.parse(r.body ?? {}))));
  app.get(`${P}/approvals`, handle((r, a) => s.approvals(a, z.object({ status: z.string().optional() }).parse(r.query ?? {}).status)));
  app.post(`${P}/approvals/:id/decision`, handle(async (r, a) => void (await s.decide(a, Id.parse(r.params).id, ApprovalDecision.parse(r.body ?? {}), "web"))));
  app.get(`${P}/automations`, handle((_r, a) => s.automations(a)));
  app.post(`${P}/automations/:id/run`, handle((r, a) => s.runAutomation(a, Id.parse(r.params).id, RunAutomationInput.parse(r.body ?? {}))));
  app.delete(`${P}/automations/:id`, handle(async (r, a) => void (await s.removeAutomation(a, Id.parse(r.params).id))));
  app.get(`${P}/audit`, handle((r, a) => s.auditLog(a, ListQ.parse(r.query ?? {}))));
}

/**
 * API dos dispositivos (aplicativo desktop e extensão), FORA da sessão por cookie: autenticação por
 * token Bearer emitido no pareamento. HTTPS é exigido fora de localhost (verificado no cliente e no proxy).
 */
export function registerAutomationDeviceRoutes(app: FastifyInstance, deps: { service: AutomationService; prefix?: string }) {
  const s = deps.service;
  const P = deps.prefix ?? "/api/automation";
  const withDevice =
    <T>(fn: (req: FastifyRequest, dev: DeviceRow, reply: FastifyReply) => Promise<T>, opts: { kind?: "desktop" } = {}) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const dev = await s.devices.authenticate(req.headers.authorization);
        if (opts.kind && dev.kind !== opts.kind) throw new AutomationError("forbidden", "Disponível apenas no aplicativo desktop.");
        const res = await fn(req, dev, reply);
        return res === undefined ? reply.code(204).send() : res;
      } catch (e) {
        return sendError(reply, e);
      }
    };
  const actorOf = (d: DeviceRow) => ({ userId: d.userId, workspaceId: d.workspaceId });

  // Pareamento: código de uso único (10 min) + bloqueio por endereço após 10 tentativas recusadas em 15 min.
  const fails = new Map<string, number[]>();
  app.post(`${P}/pair`, async (req, reply) => {
    const now = Date.now();
    const recent = (fails.get(req.ip) ?? []).filter((t) => now - t < 15 * 60_000);
    if (recent.length >= 10) return reply.code(429).send({ error: { code: "rate_limited", message: "Muitas tentativas de pareamento. Aguarde 15 minutos." } });
    try {
      return await s.devices.pair(PairDeviceInput.parse(req.body ?? {}));
    } catch (e) {
      fails.set(req.ip, [...recent, now]);
      if (fails.size > 10_000) fails.clear();
      return sendError(reply, e);
    }
  });
  app.get(`${P}/device/me`, withDevice(async (_r, d) => ({ device: deviceDTO(d), policy: await s.policy(actorOf(d)) })));
  app.put(`${P}/device/state`, withDevice((r, d) => s.devices.setState(d, DeviceStateInput.parse(r.body ?? {}))));
  app.get(`${P}/device/next`, withDevice(async (r, d) => {
    const ac = new AbortController();
    r.raw.on("close", () => ac.abort());
    const w = await s.next(d, Number(z.object({ wait: z.coerce.number().int().min(0).max(25).default(20) }).parse(r.query ?? {}).wait), ac.signal);
    return { work: w };
  }));
  app.post(`${P}/device/steps/:id/result`, { bodyLimit: 2_000_000 }, withDevice((r, d) => s.report(d, Id.parse(r.params).id, DeviceStepResult.parse(r.body ?? {}))));
  app.post(`${P}/device/steps/:id/upload`, withDevice(async (r, d) => {
    const claimId = z.object({ claimId: z.string().min(8).max(80) }).parse(r.query ?? {}).claimId;
    const file = await r.file();
    if (!file) throw new AutomationError("validation_error", "Arquivo ausente.");
    return s.upload(d, Id.parse(r.params).id, claimId, { stream: file.file, name: file.filename, mimeType: file.mimetype, truncated: () => file.file.truncated });
  }, { kind: "desktop" }));
  app.get(`${P}/device/executions`, withDevice((_r, d) => s.list(actorOf(d), { limit: 30 })));
  app.get(`${P}/device/executions/:id`, withDevice((r, d) => s.get(actorOf(d), Id.parse(r.params).id)));
  app.post(`${P}/device/executions/:id/pause`, withDevice(async (r, d) => void (await s.pause(actorOf(d), Id.parse(r.params).id, "desktop")), { kind: "desktop" }));
  app.post(`${P}/device/executions/:id/resume`, withDevice(async (r, d) => void (await s.resumeExecution(actorOf(d), Id.parse(r.params).id, "desktop")), { kind: "desktop" }));
  app.post(`${P}/device/executions/:id/cancel`, withDevice(async (r, d) => void (await s.cancel(actorOf(d), Id.parse(r.params).id, "desktop")), { kind: "desktop" }));
  app.get(`${P}/device/approvals`, withDevice((_r, d) => s.approvals(actorOf(d), "pending"), { kind: "desktop" }));
  app.post(`${P}/device/approvals/:id/decision`, withDevice(async (r, d) => void (await s.decide(actorOf(d), Id.parse(r.params).id, ApprovalDecision.parse(r.body ?? {}), "desktop")), { kind: "desktop" }));
  app.post(`${P}/device/logout`, withDevice(async (_r, d) => void (await s.devices.revoke(actorOf(d), d.id, "Desconectado no próprio dispositivo.", "device"))));
}
