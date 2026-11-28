import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AvatarRequest, CustomAgentConfig, InterviewInput, SaveAgentInput, TestRunInput, WorkflowGraph } from "@seo-master/contracts";
import { MarketplaceError, type Actor } from "./service";
import type { StudioService } from "./studio";
import type { WorkflowService } from "./workflows";

const STATUS: Record<MarketplaceError["code"], number> = {
  not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402, plan_limit: 403,
};
const Id = z.object({ id: z.uuid() });

export function registerStudioRoutes(app: FastifyInstance, deps: { studio: StudioService; workflows: WorkflowService; getActor: (req: FastifyRequest) => Actor }) {
  const { studio, workflows, getActor } = deps;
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

  /* ---- Catálogos ---- */
  app.get("/studio/models", handle(async () => studio.models()));
  app.get("/studio/tools", handle(async () => studio.tools()));

  /* ---- Agentes ---- */
  app.get("/studio/agents", handle((_r, a) => studio.list(a)));
  app.post("/studio/agents", handle((r, a) => {
    const b = SaveAgentInput.parse(r.body);
    return studio.create(a, b.config, b.note || "Criação do agente");
  }));
  app.get("/studio/agents/:id", handle((r, a) => studio.get(a, id(r))));
  app.put("/studio/agents/:id", handle((r, a) => {
    const b = SaveAgentInput.parse(r.body);
    return studio.save(a, id(r), b.config, b.note, b.baseVersion);
  }));
  app.delete("/studio/agents/:id", handle((r, a) => studio.remove(a, id(r))));
  app.post("/studio/agents/:id/duplicate", handle((r, a) => studio.duplicate(a, id(r))));
  app.post("/studio/agents/:id/activate", handle((r, a) => studio.setActive(a, id(r), z.object({ active: z.boolean() }).parse(r.body).active)));
  app.post("/studio/agents/:id/restore", handle((r, a) => studio.restore(a, id(r), z.object({ version: z.number().int().min(1) }).parse(r.body).version)));
  app.get("/studio/agents/:id/export", handle(async (r, a) => studio.exportConfig(await studio.get(a, id(r)))));
  app.post("/studio/import", handle((r, a) => studio.importConfig(a, r.body)));
  app.post("/studio/agents/:id/submit", handle((r, a) => studio.submitForReview(a, id(r))));
  app.post("/studio/interview", handle((r, a) => studio.interview(a, InterviewInput.parse(r.body).transcript)));
  app.post("/studio/generate", handle((r, a) => studio.generateConfig(a, InterviewInput.parse(r.body).transcript)));
  app.post("/studio/agents/:id/improve", handle((r, a) => studio.improveInstructions(a, id(r), CustomAgentConfig.parse((r.body as { config?: unknown })?.config))));
  app.post("/studio/agents/:id/test", handle((r, a) => {
    const body = (r.body ?? {}) as { config?: unknown };
    return studio.test(a, id(r), TestRunInput.parse(r.body), body.config ? CustomAgentConfig.parse(body.config) : undefined);
  }));
  app.post("/studio/agents/:id/avatar", handle((r, a) => studio.generateAvatar(a, id(r), AvatarRequest.parse(r.body))));
  app.delete("/studio/agents/:id/memory/:memoryId", handle((r, a) => studio.deleteMemory(a, id(r), z.object({ memoryId: z.uuid() }).parse(r.params).memoryId)));
  app.put("/studio/agents/:id/projects/:projectId", handle((r, a) =>
    studio.setProjectSettings(a, id(r), z.object({ projectId: z.uuid() }).parse(r.params).projectId, z.object({ extraInstructions: z.string().max(4_000) }).parse(r.body).extraInstructions),
  ));

  /* ---- Workflows ---- */
  app.get("/workflows", handle((_r, a) => workflows.list(a)));
  app.post("/workflows", handle((r, a) => workflows.create(a, z.object({ name: z.string().trim().min(2).max(80), description: z.string().max(500).default("") }).parse(r.body))));
  app.get("/workflows/:id", handle((r, a) => workflows.get(a, id(r))));
  app.put("/workflows/:id", handle((r, a) =>
    workflows.update(a, id(r), z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().max(500).optional(), graph: WorkflowGraph.optional(), baseVersion: z.number().int() }).parse(r.body)),
  ));
  app.delete("/workflows/:id", handle((r, a) => workflows.remove(a, id(r))));
  app.get("/workflows/:id/runs", handle((r, a) => workflows.runs(a, id(r))));
  app.post("/workflows/:id/runs", handle((r, a) => workflows.start(a, id(r), z.object({ input: z.record(z.string(), z.string().max(8_000)) }).parse(r.body).input)));
  app.get("/workflow-runs/:id", handle((r, a) => workflows.run(a, id(r))));
  app.post("/workflow-runs/:id/approve", handle((r, a) => workflows.approve(a, id(r), z.object({ nodeId: z.string().min(1).max(60) }).parse(r.body).nodeId)));
  app.post("/workflow-runs/:id/cancel", handle((r, a) => workflows.cancel(a, id(r))));
}
