import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CoreTaskStatus, CreateCoreTaskInput, CreateMemoryInput, SendInstructionInput, TaskDecisionInput, UpdateMemoryInput } from "@seo-master/contracts";
import { withUser } from "@seo-master/db";
import type { Database } from "@seo-master/db";
import { CORE_HTTP, CoreError } from "./errors";
import type { CoreActor } from "./execute";
import type { AgentCoreService } from "./service";

const Params = z.object({ id: z.uuid() });
const RunsQuery = z.object({ agentSlug: z.string().max(80).optional(), module: z.string().max(40).optional(), status: z.enum(["running", "succeeded", "failed", "cancelled"]).optional(), refId: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(500).optional() });
const StatsQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
const MemoryQuery = z.object({ scope: z.enum(["project", "agent", "shared", "team"]).optional(), agentSlug: z.string().max(80).optional(), projectId: z.uuid().optional(), teamId: z.uuid().optional() });
const CommsQuery = z.object({ projectId: z.uuid().optional(), agentSlug: z.string().max(80).optional() });
const TasksQuery = z.object({ agentSlug: z.string().max(80).optional(), status: CoreTaskStatus.optional() });

/** API do Agent Core: monitoramento, provedores, identidades, memória, comunicação e tarefas. */
export function registerCoreRoutes(app: FastifyInstance, deps: { service: AgentCoreService; db: Database; getActor: (req: FastifyRequest) => CoreActor }) {
  const { service: s, getActor } = deps;
  const handle =
    <T>(fn: (req: FastifyRequest, actor: CoreActor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: "Dados inválidos.", details: z.treeifyError(e) } });
        if (e instanceof CoreError) return reply.code(CORE_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
        throw e;
      }
    };
  const id = (req: FastifyRequest) => Params.parse(req.params).id;
  const memoryById = async (a: CoreActor, memId: string) => {
    const m = (await s.memory.list(a)).find((x) => x.id === memId);
    if (!m) throw new CoreError("not_found", "Memória não encontrada.");
    return m;
  };

  app.get("/core/providers", handle(async () => s.providers()));
  app.get("/core/agents", handle((_r, a) => s.identities(a)));
  app.get("/core/runs", handle((r, a) => s.runs(a, RunsQuery.parse(r.query ?? {}))));
  app.get("/core/stats", handle((r, a) => s.stats(a, StatsQuery.parse(r.query ?? {}).days)));

  app.get("/core/memory", handle(async (r, a) => {
    await s.warm(a);
    return s.memory.list(a, MemoryQuery.parse(r.query ?? {}));
  }));
  app.post("/core/memory", handle(async (r, a) => {
    const known = new Set((await s.warm(a)).map((x) => x.def.slug));
    const memId = await s.memory.create(a, CreateMemoryInput.parse(r.body ?? {}), (slug) => known.has(slug));
    return memoryById(a, memId);
  }));
  app.put("/core/memory/:id", handle(async (r, a) => {
    await s.memory.update(a, id(r), UpdateMemoryInput.parse(r.body ?? {}).content);
    return memoryById(a, id(r));
  }));
  app.delete("/core/memory/:id", handle(async (r, a) => {
    await s.memory.remove(a, id(r));
  }));

  app.get("/core/comms", handle(async (r, a) => {
    await s.warm(a);
    const q = CommsQuery.parse(r.query ?? {});
    return withUser(deps.db, a.userId, (tx) => s.comms.list(tx, a.workspaceId, q));
  }));
  /** Instrução do usuário a um agente: entregue no contexto da próxima tarefa dele (nunca dispara execução). */
  app.post("/core/comms/instruction", handle(async (r, a) => {
    const input = SendInstructionInput.parse(r.body ?? {});
    const all = await s.warm(a);
    if (!all.some((x) => x.def.slug === input.toSlug && x.status === "active")) throw new CoreError("agent_unavailable", "Envie instruções só a agentes contratados e ativos.");
    const msgId = await withUser(deps.db, a.userId, (tx) =>
      s.comms.send(tx, a, { projectId: input.projectId, fromKind: "user", toSlug: input.toSlug, type: "instruction", subject: "Instrução do usuário", body: input.body }),
    );
    if (!msgId) throw new CoreError("validation_error", "Mensagem vazia.");
    return { id: msgId };
  }));
  app.post("/core/comms/:id/resolve", handle(async (r, a) => {
    const ok = await withUser(deps.db, a.userId, (tx) => s.comms.resolve(tx, a.workspaceId, id(r)));
    if (!ok) throw new CoreError("not_found", "Mensagem não encontrada.");
  }));

  app.get("/core/tasks", handle((r, a) => s.tasks.list(a, TasksQuery.parse(r.query ?? {}))));
  app.post("/core/tasks", handle(async (r, a) => {
    await s.warm(a);
    return s.tasks.create(a, CreateCoreTaskInput.parse(r.body ?? {}));
  }));
  app.get("/core/tasks/:id", handle((r, a) => s.tasks.get(a, id(r))));
  app.post("/core/tasks/:id/approve", handle((r, a) => s.tasks.approve(a, id(r))));
  app.post("/core/tasks/:id/request-changes", handle((r, a) => s.tasks.requestChanges(a, id(r), TaskDecisionInput.parse(r.body ?? {}).feedback)));
  app.post("/core/tasks/:id/pause", handle((r, a) => s.tasks.pause(a, id(r))));
  app.post("/core/tasks/:id/resume", handle((r, a) => s.tasks.resume(a, id(r))));
  app.post("/core/tasks/:id/cancel", handle((r, a) => s.tasks.cancel(a, id(r))));
}
