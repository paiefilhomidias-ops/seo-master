import type {} from "@fastify/multipart";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ChannelElement, ChannelManual, DecisionsInput, EditManualInput, GenerateAssetInput, GenerateSectionInput, MANUAL_SECTIONS, SnapshotInput, StartChannelInput, ChannelTurnInput, UpdateFactsInput } from "@seo-master/contracts";
import { CHANNEL_HTTP, ChannelError, toChannelError } from "./errors";
import type { Actor, ChannelService, Stage } from "./service";

const Id = z.object({ id: z.uuid() });
const Sub = z.object({ id: z.uuid(), sub: z.uuid() });

/** API do Channel Architect (/api/channels/* e /api/channel-sessions/*). */
export function registerChannelRoutes(app: FastifyInstance, deps: { service: ChannelService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    const err = toChannelError(e);
    if (err instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: err.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(err) } });
    if (err instanceof ChannelError) return reply.code(CHANNEL_HTTP[err.code]).send({ error: { code: err.code, message: err.message } });
    throw err;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        return fail(reply, e);
      }
    };
  const id = (r: FastifyRequest) => Id.parse(r.params).id;
  const sub = (r: FastifyRequest) => Sub.parse(r.params);
  const body = (r: FastifyRequest) => r.body ?? {};

  app.get("/channels/status", handle(async () => s.youtubeStatus()));
  app.get("/channels", handle((r, a) => s.list(a, { archived: (r.query as { archived?: string })?.archived === "1" })));
  app.post("/channels/start", handle((r, a) => s.start(a, StartChannelInput.parse(body(r)))));
  app.get("/channels/:id", handle((r, a) => s.get(a, id(r))));
  app.patch("/channels/:id", handle((r, a) => s.update(a, id(r), z.object({ name: z.string().trim().min(2).max(120).optional(), handle: z.string().trim().max(200).nullable().optional(), niche: z.string().trim().max(200).nullable().optional() }).parse(body(r)))));
  app.post("/channels/:id/archive", handle((r, a) => s.setArchived(a, id(r), z.object({ archived: z.boolean() }).parse(body(r)).archived)));
  app.post("/channels/:id/delete", handle((r, a) => s.remove(a, id(r), z.object({ confirmName: z.string().max(200) }).parse(body(r)).confirmName)));
  app.get("/channels/:id/events", handle((r, a) => s.events(a, id(r))));
  app.get("/channels/:id/versions/:v", handle((r, a) => s.version(a, id(r), z.coerce.number().int().positive().parse((r.params as { v: string }).v))));
  app.post("/channels/:id/versions/:v/restore", handle((r, a) => s.restoreAsDraft(a, id(r), z.coerce.number().int().positive().parse((r.params as { v: string }).v))));
  app.put("/channels/:id/draft", handle((r, a) => s.editDraft(a, id(r), EditManualInput.parse(body(r)).manual)));
  app.post("/channels/:id/draft/discard", handle((r, a) => s.discardDraft(a, id(r))));
  app.post("/channels/:id/approve", handle((r, a) => s.approve(a, id(r))));
  app.get("/channels/:id/manual.md", async (req, reply) => {
    try {
      const v = z.object({ version: z.coerce.number().int().positive().optional() }).parse(req.query ?? {}).version;
      const m = await s.markdown(getActor(req), id(req), v);
      return reply.header("content-type", "text/markdown; charset=utf-8").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(m.name)}`).send(m.body);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post("/channels/:id/assets/generate", handle((r, a) => s.generateAsset(a, id(r), GenerateAssetInput.parse(body(r)))));
  app.post("/channels/:id/assets", handle((r, a) => s.addAsset(a, id(r), z.object({ fileId: z.uuid(), kind: z.enum(["logo", "profile", "banner", "element", "thumbnail_template", "reference"]), label: z.string().trim().max(300).default("") }).parse(body(r)))));
  app.post("/channels/:id/assets/:sub/status", handle((r, a) => s.setAssetStatus(a, sub(r).id, sub(r).sub, z.object({ status: z.enum(["approved", "proposal", "discarded"]) }).parse(body(r)).status)));
  app.get("/channels/:id/assets/:sub/png", async (req, reply) => {
    try {
      const p = await s.png(getActor(req), sub(req).id, sub(req).sub);
      return reply.header("content-type", "image/png").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(p.name)}`).send(p.data);
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Peças do canal (SVG em sandbox, sem scripts). */
  app.get("/channels/:id/files/:sub", async (req, reply) => {
    try {
      const f = await s.assetContent(getActor(req), sub(req).id, sub(req).sub);
      const download = (req.query as { download?: string })?.download === "1";
      return reply
        .header("content-type", f.mimeType)
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .header("cache-control", "private, max-age=3600")
        .header("content-disposition", `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
        .send(f.data);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post("/channels/:id/agents", handle((r, a) => s.authorizeAgent(a, id(r), z.object({ hireId: z.uuid() }).parse(body(r)).hireId)));
  app.delete("/channels/:id/agents/:sub", handle((r, a) => s.removeAgent(a, sub(r).id, sub(r).sub)));
  app.post("/channels/:id/teams", handle((r, a) => s.attachTeam(a, id(r), z.object({ teamId: z.uuid() }).parse(body(r)).teamId)));
  app.delete("/channels/:id/teams/:sub", handle((r, a) => s.detachTeam(a, sub(r).id, sub(r).sub)));
  app.post("/channels/:id/projects", handle((r, a) => { const b = z.object({ projectId: z.uuid(), linked: z.boolean() }).parse(body(r)); return s.linkProject(a, id(r), b.projectId, b.linked); }));

  /* Sessões (entrevista e construção) */
  app.get("/channel-sessions/:id", handle((r, a) => s.session(a, id(r))));
  app.post("/channel-sessions/:id/messages", handle((r, a) => s.turn(a, id(r), ChannelTurnInput.parse(body(r)))));
  app.post("/channel-sessions/:id/respond", handle((r, a) => s.respond(a, id(r))));
  app.patch("/channel-sessions/:id/facts", handle((r, a) => {
    // Só os campos enviados (o schema completo preencheria os demais com valores padrão e apagaria respostas).
    const raw = body(r) as Record<string, unknown>;
    const parsed = UpdateFactsInput.parse(raw) as Record<string, unknown>;
    return s.updateFacts(a, id(r), Object.fromEntries(Object.keys(raw).filter((k) => k in parsed).map((k) => [k, parsed[k]])));
  }));
  app.post("/channel-sessions/:id/stage", handle((r, a) => s.setStage(a, id(r), z.object({ stage: z.string().max(20) }).parse(body(r)).stage as Stage)));
  app.post("/channel-sessions/:id/snapshot", handle((r, a) => s.setSnapshot(a, id(r), SnapshotInput.parse(body(r)))));
  app.post("/channel-sessions/:id/analysis", handle((r, a) => s.analyze(a, id(r))));
  app.put("/channel-sessions/:id/decisions", handle((r, a) => s.setDecisions(a, id(r), DecisionsInput.parse(body(r)).decisions as Record<string, "preserve">)));
  app.post("/channel-sessions/:id/generate/:section", handle((r, a) => {
    const section = z.enum(MANUAL_SECTIONS).parse((r.params as { section: string }).section);
    return s.generate(a, id(r), section, GenerateSectionInput.parse(body(r)).feedback);
  }));
  app.post("/channel-sessions/:id/cancel", handle((r, a) => s.cancelSession(a, id(r))));
  void ChannelElement;
  void ChannelManual;
}
