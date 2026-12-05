import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CheckoutInput, ConfirmedCostInput, HistoryQuery } from "@seo-master/contracts";
import { PLANS_HTTP, PlansError } from "./errors";
import type { Actor, PlansService } from "./service";

const Id = z.object({ id: z.string().uuid() });
const Range = z.object({ from: z.string().optional(), to: z.string().optional() });
const Key = z.object({ idempotencyKey: z.string().min(8).max(100) });

/** Erros vindos de outros módulos (ex.: verificação de administrador) com código e status próprios. */
type CodedError = Error & { code?: string };

function sendError(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
  if (e instanceof PlansError) return reply.code(PLANS_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
  if ((e as CodedError)?.code === "forbidden") return reply.code(403).send({ error: { code: "forbidden", message: (e as Error).message } });
  throw e;
}

/**
 * Rotas do usuário (/plans/...) e do administrador (/admin/billing/...). Toda rota de administração
 * verifica no backend o administrador da plataforma com a permissão "billing".
 */
export function registerPlansRoutes(
  app: FastifyInstance,
  deps: { service: PlansService; getActor: (req: FastifyRequest) => Actor; requireAdmin: (userId: string) => Promise<{ userId: string }>; ownerUserId: string | null },
) {
  const s = deps.service;
  const user =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, deps.getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        return sendError(reply, e);
      }
    };
  const admin =
    <T>(fn: (req: FastifyRequest, adminId: string) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const a = await deps.requireAdmin(deps.getActor(req).userId);
        const r = await fn(req, a.userId);
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        return sendError(reply, e);
      }
    };
  const id = (req: FastifyRequest) => Id.parse(req.params).id;
  const body = (req: FastifyRequest) => req.body ?? {};
  const range = (req: FastifyRequest) => Range.parse(req.query ?? {});

  /* Usuário */
  app.get("/plans/catalog", user((_r, a) => s.catalog(a)));
  app.get("/plans/wallet", user((_r, a) => s.wallet(a)));
  app.get("/plans/history", user((req, a) => s.history(a, HistoryQuery.parse(req.query ?? {}))));
  app.get("/plans/usage-costs", user((_r, a) => s.usageCosts(a)));
  app.get("/plans/subscription", user((_r, a) => s.subscription(a)));
  app.get("/plans/payments", user((_r, a) => s.payments(a)));
  app.get("/plans/payments/:id", user((req, a) => s.payment(a, id(req))));
  app.post("/plans/checkout", user((req, a) => s.checkout(a, CheckoutInput.parse(body(req)))));
  app.post("/plans/change", user((req, a) => {
    const i = z.object({ planId: z.string().uuid() }).and(Key).parse(body(req));
    return s.changePlan(a, i.planId, i.idempotencyKey);
  }));
  app.post("/plans/cancel", user((_r, a) => s.cancel(a)));
  app.post("/plans/resume", user((req, a) => s.resume(a, Key.parse(body(req)).idempotencyKey)));
  app.post("/plans/portal", user((_r, a) => s.portal(a)));

  /* Administração */
  const A = "/admin/billing";
  app.get(`${A}/plans`, admin(() => s.adminPlans()));
  app.post(`${A}/plans`, admin((req, u) => s.createPlan(u, body(req))));
  app.put(`${A}/plans/:id`, admin((req, u) => s.updatePlan(u, id(req), body(req))));
  app.post(`${A}/plans/:id/status`, admin((req, u) => s.setPlanStatus(u, id(req), z.object({ status: z.enum(["active", "inactive"]) }).parse(body(req)).status)));
  app.delete(`${A}/plans/:id`, admin((req, u) => s.deletePlan(u, id(req))));
  app.get(`${A}/packs`, admin(() => s.adminPacks()));
  app.post(`${A}/packs`, admin((req, u) => s.createPack(u, body(req))));
  app.put(`${A}/packs/:id`, admin((req, u) => s.updatePack(u, id(req), body(req))));
  app.post(`${A}/packs/:id/status`, admin((req, u) => s.setPackStatus(u, id(req), z.object({ status: z.enum(["active", "inactive"]) }).parse(body(req)).status)));
  app.delete(`${A}/packs/:id`, admin((req, u) => s.deletePack(u, id(req))));
  app.get(`${A}/rules`, admin(() => s.rules()));
  app.put(`${A}/rules`, admin((req, u) => s.updateRules(u, body(req))));
  app.get(`${A}/costs`, admin((req) => s.providerCosts(range(req))));
  app.get(`${A}/costs/events`, admin((req) => s.costEvents({ ...range(req), ...z.object({ provider: z.string().max(40).optional() }).parse(req.query ?? {}) })));
  app.get(`${A}/costs/confirmed`, admin(() => s.confirmedCosts()));
  app.post(`${A}/costs/confirmed`, admin((req, u) => s.addConfirmedCost(u, ConfirmedCostInput.parse(body(req)))));
  app.delete(`${A}/costs/confirmed/:id`, admin(async (req, u) => void (await s.deleteConfirmedCost(u, id(req)))));
  app.get(`${A}/revenue`, admin((req) => s.revenue(range(req))));
  app.get(`${A}/consumption`, admin((req) => s.consumptionByUser(range(req), deps.ownerUserId)));
  app.post(`${A}/adjust`, admin((req, u) => s.adjust(u, z.object({ workspaceId: z.string().uuid(), amount: z.number().int(), reason: z.string().max(300) }).parse(body(req)))));
  app.get(`${A}/audit`, admin(() => s.auditLog()));
  app.get(`${A}/status`, admin(async () => ({ payments: s.d.stripe.configured, stripeKey: Boolean(s.d.stripe.client), webhookSecret: Boolean(s.d.stripe.cfg.webhookSecret), ownerConfigured: Boolean(deps.ownerUserId) })));
}

/**
 * Webhook do Stripe (fora da sessão). O corpo é lido BRUTO para verificar a assinatura; só então o
 * evento é processado. Assinatura inválida → 400; falha no processamento → 500 (o Stripe reenvia).
 */
export function registerStripeWebhook(app: FastifyInstance, deps: { service: PlansService; path?: string }) {
  void app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 1_048_576 }, (_req, b, done) => done(null, b));
    scope.post(deps.path ?? "/api/plans/webhook/stripe", async (req, reply) => {
      let event;
      try {
        event = deps.service.d.stripe.verify(req.body as Buffer, req.headers["stripe-signature"] as string | undefined);
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, "webhook do Stripe recusado");
        return reply.code(400).send({ error: { code: "invalid_signature", message: "Assinatura inválida." } });
      }
      try {
        const r = await deps.service.handleEvent(event);
        return { received: true, result: r };
      } catch (e) {
        req.log.error({ err: String(e), type: event.type, id: event.id }, "falha ao processar webhook do Stripe");
        return reply.code(500).send({ error: { code: "processing_failed", message: "Falha ao processar o evento." } });
      }
    });
  });
}
