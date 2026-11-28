import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AttachInput, SetMembersInput, SuggestInput, TeamInput, UpdateTeamInput } from "@seo-master/contracts";
import { SigmaError, type Actor } from "@seo-master/module-sigma";
import type { TeamService } from "./service";

const STATUS: Record<SigmaError["code"], number> = { not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402 };
const Params = z.object({ id: z.uuid() });
const LinkParams = z.object({ id: z.uuid(), projectId: z.uuid() });

export function registerTeamRoutes(app: FastifyInstance, deps: { service: TeamService; getActor: (req: FastifyRequest) => Actor }) {
  const { service, getActor } = deps;
  const handle =
    <T>(fn: (req: FastifyRequest, actor: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: "Dados inválidos.", details: z.treeifyError(e) } });
        if (e instanceof SigmaError) return reply.code(STATUS[e.code]).send({ error: { code: e.code, message: e.message, details: e.details } });
        throw e;
      }
    };
  const id = (req: FastifyRequest) => Params.parse(req.params).id;

  app.get("/teams", handle((_r, a) => service.list(a)));
  app.post("/teams", handle((r, a) => service.create(a, TeamInput.parse(r.body ?? {}))));
  app.post("/teams/suggest", handle((r, a) => service.suggest(a, SuggestInput.parse(r.body ?? {}))));
  app.get("/teams/:id", handle((r, a) => service.get(a, id(r))));
  app.put("/teams/:id", handle((r, a) => service.update(a, id(r), UpdateTeamInput.parse(r.body ?? {}))));
  app.put("/teams/:id/members", handle((r, a) => service.setMembers(a, id(r), SetMembersInput.parse(r.body ?? {}))));
  app.post("/teams/:id/projects", handle((r, a) => service.attach(a, id(r), AttachInput.parse(r.body ?? {}).projectId)));
  app.delete("/teams/:id/projects/:projectId", handle((r, a) => { const p = LinkParams.parse(r.params); return service.detach(a, p.id, p.projectId); }));
  app.post("/teams/:id/pause", handle((r, a) => service.pause(a, id(r))));
  app.post("/teams/:id/activate", handle((r, a) => service.activate(a, id(r))));
  app.post("/teams/:id/archive", handle((r, a) => service.archive(a, id(r))));
  app.post("/teams/:id/duplicate", handle((r, a) => service.duplicate(a, id(r))));
}
