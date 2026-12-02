import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ServerResponse } from "node:http";
import { z } from "zod";
import { ApplyTemplateInput, CanvasCommandInput, CreateTemplateInput, SaveLayoutInput, UpdatePlanInput, UpdateTemplateInput } from "@seo-master/contracts";
import { SigmaError, type Actor } from "@seo-master/module-sigma";
import type { ChangeHub } from "@seo-master/events";
import type { CanvasService } from "./service";

const STATUS: Record<SigmaError["code"], number> = { not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402 };
const Params = z.object({ id: z.uuid() });
const TaskParams = z.object({ id: z.uuid(), key: z.string().min(1).max(40) });
const AgentParams = z.object({ id: z.uuid(), slug: z.string().min(1).max(80) });

export function registerCanvasRoutes(app: FastifyInstance, deps: { service: CanvasService; hub: ChangeHub; getActor: (req: FastifyRequest) => Actor }) {
  const { service, hub, getActor } = deps;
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

  app.get("/canvas/projects/:id", handle((r, a) => service.state(a, id(r))));
  app.get("/canvas/projects/:id/tasks/:key", handle((r, a) => { const p = TaskParams.parse(r.params); return service.taskDetail(a, p.id, p.key); }));
  app.get("/canvas/projects/:id/agents/:slug", handle((r, a) => { const p = AgentParams.parse(r.params); return service.agentDetail(a, p.id, p.slug); }));
  app.get("/canvas/projects/:id/history", handle((r, a) => service.history(a, id(r))));
  app.get("/canvas/projects/:id/work-tasks", handle((r, a) => service.workTasks(a, id(r))));
  app.put("/canvas/projects/:id/layout", handle((r, a) => { const b = SaveLayoutInput.parse(r.body); return service.saveLayout(a, id(r), b.data, b.baseVersion); }));
  app.delete("/canvas/projects/:id/layout", handle((r, a) => service.resetLayout(a, id(r))));
  app.put("/canvas/projects/:id/flow", handle((r, a) => { const b = UpdatePlanInput.parse(r.body); return service.proposeFlow(a, id(r), b.data, b.baseVersion); }));
  app.post("/canvas/projects/:id/command", handle((r, a) => service.command(a, id(r), CanvasCommandInput.parse(r.body).text)));
  app.post("/canvas/projects/:id/apply-template", handle((r, a) => { const b = ApplyTemplateInput.parse(r.body); return service.applyTemplate(a, id(r), b.templateId, b.replacements); }));

  app.get("/canvas/templates", handle((_r, a) => service.listTemplates(a)));
  app.post("/canvas/templates", handle((r, a) => service.createTemplate(a, CreateTemplateInput.parse(r.body))));
  app.get("/canvas/templates/:id", handle((r, a) => service.getTemplate(a, id(r))));
  app.put("/canvas/templates/:id", handle((r, a) => service.updateTemplate(a, id(r), UpdateTemplateInput.parse(r.body))));
  app.post("/canvas/templates/:id/duplicate", handle((r, a) => service.duplicateTemplate(a, id(r))));
  app.delete("/canvas/templates/:id", handle((r, a) => service.deleteTemplate(a, id(r))));
  app.get("/canvas/templates/:id/check", handle((r, a) => service.checkTemplate(a, id(r), z.object({ projectId: z.uuid() }).parse(r.query).projectId)));

  /*
   * Tempo real (Server-Sent Events): avisa o navegador quando o estado do
   * projeto muda; o cliente então busca o estado atualizado. O indicador
   * "ao vivo" do Canvas só aparece com esta conexão aberta.
   */
  const streams = new Set<ServerResponse>();
  app.addHook("onClose", async () => {
    for (const s of streams) s.end();
  });
  app.get("/canvas/projects/:id/events", async (req, reply) => {
    const projectId = id(req);
    try {
      await service.assertAccess(getActor(req), projectId);
    } catch (e) {
      if (e instanceof SigmaError) return reply.code(STATUS[e.code]).send({ error: { code: e.code, message: e.message } });
      throw e;
    }
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(`retry: 3000\nevent: ready\ndata: {}\n\n`);
    streams.add(res);
    const off = hub.subscribe(projectId, () => res.write(`event: change\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`));
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    const close = () => {
      off();
      clearInterval(ping);
      streams.delete(res);
    };
    req.raw.on("close", close);
    res.on("close", close);
  });
}
