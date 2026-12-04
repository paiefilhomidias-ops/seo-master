import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { UpdateTelegramLinkInput } from "@seo-master/contracts";
import { TelegramError, type Actor } from "./deps";
import type { TelegramService } from "./service";

export const TELEGRAM_HTTP: Record<TelegramError["code"], number> = { not_found: 404, validation_error: 400, conflict: 409, forbidden: 403, not_configured: 503, rate_limited: 429 };

/** API da página Telegram AI (/api/telegram/*), autenticada pela sessão do SEO Master. */
export function registerTelegramRoutes(app: FastifyInstance, deps: { service: TelegramService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const handle =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const res = await fn(req, getActor(req));
        return res === undefined ? reply.code(204).send() : res;
      } catch (e) {
        if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
        if (e instanceof TelegramError) return reply.code(TELEGRAM_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
        throw e;
      }
    };
  const P = "/telegram";
  app.get(`${P}/status`, handle((_r, a) => s.status(a)));
  app.post(`${P}/code`, handle((_r, a) => s.generateCode(a)));
  app.delete(`${P}/code`, handle(async (_r, a) => void (await s.links.cancelCode(a))));
  app.patch(`${P}/link`, handle((r, a) => s.links.update(a, UpdateTelegramLinkInput.parse(r.body ?? {}))));
  app.post(`${P}/link/revoke`, handle((_r, a) => s.revoke(a)));
  app.post(`${P}/test`, handle((_r, a) => s.test(a)));
  app.get(`${P}/activity`, handle((r, a) => s.links.activity(a, z.object({ before: z.iso.datetime().optional() }).parse(r.query ?? {}).before)));
}

/**
 * Webhook público do Telegram (fora da autenticação da plataforma). Só aceita requisições com o
 * segredo configurado no setWebhook; responde rápido e processa em segundo plano.
 */
export function registerTelegramWebhook(app: FastifyInstance, deps: { service: TelegramService; path?: string }) {
  app.post(deps.path ?? "/api/telegram/webhook", { bodyLimit: 1_048_576 }, async (req, reply) => {
    const r = await deps.service.webhook(req.headers["x-telegram-bot-api-secret-token"], req.body);
    if (r === "forbidden") return reply.code(401).send({ ok: false });
    if (r === "disabled") return reply.code(404).send({ ok: false });
    return reply.send({ ok: true });
  });
}
