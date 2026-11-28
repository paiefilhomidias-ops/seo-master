import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CreateCustomAgentInput, HireSettingsDTO } from "@seo-master/contracts";
import { MarketplaceError, type Actor, type MarketplaceService } from "./service";

const STATUS: Record<MarketplaceError["code"], number> = {
  not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402, plan_limit: 403,
};
const Id = z.object({ id: z.uuid() });
const Slug = z.object({ slug: z.string().regex(/^[a-z0-9-]{2,60}$/) });
const ChatBody = z.object({ conversationId: z.uuid().optional(), text: z.string().trim().max(20_000).default(""), attachmentIds: z.array(z.uuid()).max(10).default([]) });

export function registerMarketplaceRoutes(app: FastifyInstance, deps: { service: MarketplaceService; getActor: (req: FastifyRequest) => Actor }) {
  const { service, getActor } = deps;
  const handle =
    <T>(fn: (req: FastifyRequest, actor: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: "Dados inválidos.", details: z.treeifyError(e) } });
        if (e instanceof MarketplaceError) return reply.code(STATUS[e.code]).send({ error: { code: e.code, message: e.message } });
        throw e;
      }
    };
  const id = (r: FastifyRequest) => Id.parse(r.params).id;

  app.get("/agents/overview", handle((_r, a) => service.overview(a)));
  app.get("/agents/catalog", handle((_r, a) => service.catalog(a)));
  app.get("/agents/catalog/:slug", handle((r, a) => service.listing(a, Slug.parse(r.params).slug)));
  app.post("/agents/catalog/:slug/hire", handle((r, a) => service.hire(a, Slug.parse(r.params).slug)));
  app.get("/agents/hires", handle((_r, a) => service.hires(a)));
  app.get("/agents/hires/:id", handle((r, a) => service.detail(a, id(r))));
  app.patch("/agents/hires/:id", handle((r, a) => service.setStatus(a, id(r), z.object({ status: z.enum(["active", "inactive"]) }).parse(r.body).status)));
  app.put("/agents/hires/:id/settings", handle((r, a) => service.updateSettings(a, id(r), HireSettingsDTO.parse(r.body ?? {}))));
  app.post("/agents/hires/:id/projects", handle((r, a) => service.addToProject(a, id(r), z.object({ projectId: z.uuid() }).parse(r.body).projectId)));
  app.delete("/agents/hires/:id/projects/:projectId", handle((r, a) => service.removeFromProject(a, id(r), z.object({ projectId: z.uuid() }).parse(r.params).projectId)));
  app.post("/agents/hires/:id/chat", handle((r, a) => service.chat(a, id(r), ChatBody.parse(r.body ?? {}))));
  app.get("/agents/conversations/:id", handle((r, a) => service.conversation(a, id(r))));
  app.post("/agents/conversations/:id/retry", handle((r, a) => service.respond(a, id(r))));
  app.post("/agents/custom", handle((r, a) => service.createCustomAgent(a, CreateCustomAgentInput.parse(r.body))));
  app.post("/agents/custom/:id/submit", handle((r, a) => service.submitForReview(a, id(r))));
}
