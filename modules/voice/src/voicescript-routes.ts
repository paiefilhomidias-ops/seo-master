import type {} from "@fastify/multipart";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CreateVoiceScriptInput, DecideInput, SaveVersionInput, SendToVoiceInput, SentencePatchInput, UpdateVoiceScriptInput, VoiceScriptAdaptInput } from "@seo-master/contracts";
import { VOICE_HTTP, VoiceError, type Actor } from "./service";
import type { VoiceScriptService } from "./voicescript";

const Id = z.object({ id: z.uuid() });

/** API do VoiceScript Architect (/api/voicescript/*). */
export function registerVoiceScriptRoutes(app: FastifyInstance, deps: { service: VoiceScriptService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof VoiceError) return reply.code(VOICE_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
    throw e;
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
  const body = (r: FastifyRequest) => r.body ?? {};
  const P = "/voicescript";

  app.get(`${P}/scripts`, handle((r, a) => s.list(a, z.object({ projectId: z.uuid().optional(), q: z.string().max(200).optional(), archived: z.enum(["1", "0"]).optional() }).transform((q) => ({ ...q, archived: q.archived === "1" })).parse(r.query ?? {}))));
  app.post(`${P}/scripts`, handle((r, a) => s.create(a, CreateVoiceScriptInput.parse(body(r)))));
  app.get(`${P}/scripts/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${P}/scripts/:id`, handle((r, a) => s.update(a, id(r), UpdateVoiceScriptInput.parse(body(r)))));
  app.delete(`${P}/scripts/:id`, handle(async (r, a) => { await s.remove(a, id(r)); }));
  app.post(`${P}/scripts/:id/duplicate`, handle((r, a) => s.duplicate(a, id(r))));
  app.get(`${P}/scripts/:id/versions/:n`, handle((r, a) => { const p = z.object({ id: z.uuid(), n: z.coerce.number().int().min(1) }).parse(r.params); return s.getVersion(a, p.id, p.n); }));
  app.post(`${P}/scripts/:id/versions`, handle((r, a) => s.saveVersion(a, id(r), SaveVersionInput.parse(body(r)))));
  app.post(`${P}/scripts/:id/restore`, handle((r, a) => s.restore(a, id(r), z.object({ version: z.number().int().min(1) }).parse(body(r)).version)));
  app.patch(`${P}/scripts/:id/sentence`, handle((r, a) => s.patchSentence(a, id(r), SentencePatchInput.parse(body(r)))));
  app.post(`${P}/scripts/:id/adapt`, handle((r, a) => s.adapt(a, id(r), VoiceScriptAdaptInput.parse(body(r)))));
  app.get(`${P}/scripts/:id/proposals`, handle((r, a) => s.proposals(a, id(r))));
  app.post(`${P}/proposals/:id/decide`, handle((r, a) => s.decide(a, id(r), DecideInput.parse(body(r)).decisions)));
  app.post(`${P}/proposals/:id/apply`, handle((r, a) => s.apply(a, id(r))));
  app.post(`${P}/proposals/:id/discard`, handle((r, a) => s.discard(a, id(r))));
  app.post(`${P}/scripts/:id/voice`, handle((r, a) => s.sendToVoice(a, id(r), SendToVoiceInput.parse(body(r)))));
  app.post(`${P}/scripts/:id/project-file`, handle((r, a) => s.saveToProject(a, id(r), z.object({ format: z.enum(["txt", "md"]).default("md") }).parse(body(r)).format)));
  app.post(`${P}/scripts/:id/sigma`, handle((r, a) => s.deliverToSigma(a, id(r))));
  app.post(`${P}/from-voice/:id`, handle((r, a) => s.fromVoice(a, id(r))));
  app.get(`${P}/sources`, handle((_r, a) => s.sources(a)));
  app.post(`${P}/sources/import`, handle((r, a) => s.importSource(a, z.object({ ref: z.string().max(80) }).parse(body(r)).ref)));
  app.post(`${P}/import/document`, handle(async (r) => {
    const part = await r.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    if (!part) throw new VoiceError("validation_error", "Nenhum arquivo enviado.");
    return s.importDocument({ stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated });
  }));
}
