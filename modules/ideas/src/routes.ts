import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CreateIdeaInput, SendMessageInput, UpdateBriefingInput } from "@seo-master/contracts";
import { DomainError, type Actor, type IdeaService } from "./service";

const IdParams = z.object({ id: z.uuid() });

const STATUS: Record<DomainError["code"], number> = {
  not_found: 404,
  conflict: 409,
  validation_error: 400,
  ai_unavailable: 503,
  ai_refused: 422,
  insufficient_credits: 402,
};

/**
 * Rotas HTTP do Idea Studio. A API injeta `getActor` (autenticação/tenant)
 * — o módulo não conhece o mecanismo de login.
 */
export function registerIdeaRoutes(
  app: FastifyInstance,
  deps: { service: IdeaService; getActor: (req: FastifyRequest) => Actor },
) {
  const { service, getActor } = deps;

  const handle =
    <T>(fn: (req: FastifyRequest, actor: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const result = await fn(req, getActor(req));
        return result === undefined ? reply.code(204).send() : result;
      } catch (e) {
        if (e instanceof z.ZodError) {
          return reply.code(400).send({ error: { code: "validation_error", message: "Dados inválidos.", details: z.treeifyError(e) } });
        }
        if (e instanceof DomainError) {
          return reply.code(STATUS[e.code]).send({ error: { code: e.code, message: e.message } });
        }
        throw e;
      }
    };

  const id = (req: FastifyRequest) => IdParams.parse(req.params).id;

  app.get("/ideas", handle((_req, actor) => service.list(actor)));
  app.post("/ideas", handle((req, actor) => service.create(actor, CreateIdeaInput.parse(req.body ?? {}))));
  app.get("/ideas/:id", handle((req, actor) => service.get(actor, id(req))));
  app.delete("/ideas/:id", handle((req, actor) => service.remove(actor, id(req))));
  app.post("/ideas/:id/messages", handle((req, actor) => service.sendMessage(actor, id(req), SendMessageInput.parse(req.body ?? {}))));
  app.post("/ideas/:id/retry", handle((req, actor) => service.respond(actor, id(req))));
  app.post("/ideas/:id/briefing", handle((req, actor) => service.generateBriefing(actor, id(req))));
  app.put("/ideas/:id/briefing", handle((req, actor) => {
    const body = UpdateBriefingInput.parse(req.body);
    return service.updateBriefing(actor, id(req), body.data, body.baseVersion);
  }));
  app.post("/ideas/:id/briefing/confirm", handle((req, actor) => service.confirmBriefing(actor, id(req))));
  app.post("/ideas/:id/sigma", handle((req, actor) => service.sendToSigma(actor, id(req))));
  app.post("/ideas/:id/duplicate", handle((req, actor) => service.duplicate(actor, id(req))));
  app.get("/projects/:id/context", handle((req, actor) => service.getProjectContext(actor, id(req))));
}
