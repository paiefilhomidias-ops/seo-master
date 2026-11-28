import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AddSharedKnowledgeInput, SigmaSendInput, TaskActionInput, UpdatePlanInput, UpdateSettingsInput } from "@seo-master/contracts";
import { SigmaError, type Actor } from "./core";
import type { SigmaService } from "./service";

const STATUS: Record<SigmaError["code"], number> = { not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402 };
const Params = z.object({ id: z.uuid() });
const TaskParams = z.object({ id: z.uuid(), key: z.string().min(1).max(40) });

export function registerSigmaRoutes(app: FastifyInstance, deps: { service: SigmaService; getActor: (req: FastifyRequest) => Actor }) {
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
  const task = (req: FastifyRequest) => TaskParams.parse(req.params);

  app.get("/sigma/agents", handle((_r, a) => service.agents(a)));
  app.get("/sigma/projects", handle((_r, a) => service.list(a)));
  app.post("/sigma/projects", handle((r, a) => service.create(a, SigmaSendInput.parse(r.body ?? {}))));
  app.get("/sigma/projects/:id", handle((r, a) => service.get(a, id(r))));
  app.get("/sigma/projects/:id/execution", handle((r, a) => service.executionGraph(a, id(r))));
  app.post("/sigma/projects/:id/messages", handle((r, a) => service.send(a, id(r), SigmaSendInput.parse(r.body ?? {}))));
  app.post("/sigma/projects/:id/retry", handle((r, a) => service.respond(a, id(r))));
  app.post("/sigma/projects/:id/plan", handle((r, a) => service.generatePlan(a, id(r), z.object({ instructions: z.string().max(5_000).optional() }).parse(r.body ?? {}).instructions)));
  app.put("/sigma/projects/:id/plan", handle((r, a) => {
    const body = UpdatePlanInput.parse(r.body);
    return service.updatePlan(a, id(r), body.data, body.baseVersion);
  }));
  app.post("/sigma/projects/:id/plan/approve", handle((r, a) => service.approvePlan(a, id(r))));
  app.patch("/sigma/projects/:id/settings", handle((r, a) => service.updateSettings(a, id(r), UpdateSettingsInput.parse(r.body ?? {}))));
  app.post("/sigma/projects/:id/pause", handle((r, a) => service.pause(a, id(r))));
  app.post("/sigma/projects/:id/resume", handle((r, a) => service.resume(a, id(r))));
  app.post("/sigma/projects/:id/delivery/accept", handle((r, a) => service.acceptDelivery(a, id(r))));
  app.post("/sigma/projects/:id/memory/shared", handle((r, a) => service.addSharedKnowledge(a, id(r), AddSharedKnowledgeInput.parse(r.body).content)));
  app.post("/sigma/projects/:id/tasks/:key/approve", handle((r, a) => service.approveTask(a, task(r).id, task(r).key)));
  app.post("/sigma/projects/:id/tasks/:key/rerun", handle((r, a) => service.rerunTask(a, task(r).id, task(r).key, TaskActionInput.parse(r.body ?? {}))));
  app.post("/sigma/projects/:id/tasks/:key/accept", handle((r, a) => service.acceptTaskResult(a, task(r).id, task(r).key)));
  app.post("/sigma/projects/:id/tasks/:key/cancel", handle((r, a) => service.cancelTask(a, task(r).id, task(r).key)));
}
