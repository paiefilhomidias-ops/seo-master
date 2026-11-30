import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AssembleInput, GenerateSegmentsInput, SegmentPatchInput, SplitScriptInput, UpdateVoiceProjectInput, VoiceProjectInput } from "@seo-master/contracts";
import { VOICE_HTTP, VoiceError, type Actor, type VoiceService } from "./service";

const Id = z.object({ id: z.uuid() });
const SERVABLE = /^(audio\/(mpeg|wav|mp4)|application\/x-subrip)$/;

/** API do ElevenLabs Sentence Sync (/api/voice/*). A chave da ElevenLabs nunca sai do servidor. */
export function registerVoiceRoutes(app: FastifyInstance, deps: { service: VoiceService; getActor: (req: FastifyRequest) => Actor }) {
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
  const V = "/voice";

  app.get(`${V}/status`, handle(() => s.status()));
  app.get(`${V}/voices`, handle(() => s.voices()));
  app.get(`${V}/models`, handle(() => s.models()));
  app.get(`${V}/projects`, handle((r, a) => s.list(a, z.object({ projectId: z.uuid().optional() }).parse(r.query ?? {}))));
  app.post(`${V}/projects`, handle((r, a) => s.create(a, VoiceProjectInput.parse(body(r)))));
  app.get(`${V}/projects/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${V}/projects/:id`, handle((r, a) => s.update(a, id(r), UpdateVoiceProjectInput.parse(body(r)))));
  app.post(`${V}/projects/:id/split`, handle((r, a) => s.split(a, id(r), SplitScriptInput.parse(body(r)))));
  app.post(`${V}/projects/:id/segments`, handle((r, a) => s.insertSegment(a, id(r), z.object({ afterId: z.uuid().nullable(), text: z.string().trim().min(1).max(2_500) }).parse(body(r)))));
  app.post(`${V}/projects/:id/merge`, handle((r, a) => s.merge(a, id(r), z.object({ ids: z.array(z.uuid()).min(2).max(20) }).parse(body(r)).ids)));
  app.put(`${V}/projects/:id/order`, handle((r, a) => s.reorder(a, id(r), z.object({ ids: z.array(z.uuid()).max(600) }).parse(body(r)).ids)));
  app.post(`${V}/projects/:id/generate`, handle((r, a) => s.generate(a, id(r), GenerateSegmentsInput.parse(body(r)))));
  app.post(`${V}/projects/:id/assemble`, handle((r, a) => s.assemble(a, id(r), AssembleInput.parse(body(r)))));
  app.post(`${V}/projects/:id/transcribe`, handle((r, a) => s.transcribe(a, id(r), z.object({ segmentIds: z.array(z.uuid()).max(600).optional() }).parse(body(r)))));
  app.get(`${V}/projects/:id/review`, handle((r, a) => s.review(a, id(r))));
  app.get(`${V}/projects/:id/jobs`, handle((r, a) => s.listJobs(a, id(r))));
  app.patch(`${V}/segments/:id`, handle((r, a) => s.patchSegment(a, id(r), SegmentPatchInput.parse(body(r)))));
  app.post(`${V}/segments/:id/split`, handle((r, a) => s.splitSegment(a, id(r), z.object({ at: z.number().int().min(1) }).parse(body(r)).at)));
  app.delete(`${V}/segments/:id`, handle((r, a) => s.removeSegment(a, id(r))));
  app.get(`${V}/segments/:id/takes`, handle((r, a) => s.takes(a, id(r))));
  app.post(`${V}/takes/:id/approve`, handle((r, a) => s.approveTake(a, id(r))));
  app.post(`${V}/takes/:id/discard`, handle((r, a) => s.discardTake(a, id(r))));
  app.post(`${V}/jobs/:id/cancel`, handle((r, a) => s.cancelJob(a, id(r))));
  app.post(`${V}/jobs/:id/retry`, handle((r, a) => s.retryJob(a, id(r))));
  app.get(`${V}/sources`, handle((_r, a) => s.sources(a)));
  app.post(`${V}/sources/import`, handle((r, a) => s.importSource(a, z.object({ ref: z.string().max(80) }).parse(body(r)).ref)));
  app.post(`${V}/import/document`, handle(async (r) => {
    const part = await r.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    if (!part) throw new VoiceError("validation_error", "Nenhum arquivo enviado.");
    return s.importDocument({ stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated });
  }));
  app.post(`${V}/files/:id/project`, handle((r, a) => s.toProject(a, id(r), z.object({ projectId: z.uuid() }).parse(body(r)).projectId)));
  app.post(`${V}/files/:id/video`, handle(async (r, a) => { await s.toVideo(a, id(r), z.object({ videoId: z.uuid() }).parse(body(r)).videoId); }));
  app.post(`${V}/files/:id/short`, handle(async (r, a) => { await s.toShort(a, id(r), z.object({ shortId: z.uuid() }).parse(body(r)).shortId); }));
  /** Áudio (frases e montagens) e legendas SRT, com Range para o reprodutor. */
  app.get(`${V}/files/:id`, async (req, reply) => {
    try {
      const f = await s.fileContent(getActor(req), id(req));
      if (!SERVABLE.test(f.mimeType)) throw new VoiceError("not_found", "Arquivo não encontrado.");
      const dl = (req.query as { download?: string })?.download === "1";
      reply.header("content-type", f.mimeType).header("x-content-type-options", "nosniff").header("accept-ranges", "bytes").header("cache-control", "private, max-age=3600").header("content-disposition", `${dl ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
      const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1;
        if (start >= f.size || start > end) return reply.code(416).header("content-range", `bytes */${f.size}`).send();
        return reply.code(206).header("content-range", `bytes ${start}-${end}/${f.size}`).header("content-length", end - start + 1).send(createReadStream(f.path, { start, end }));
      }
      return reply.header("content-length", f.size).send(createReadStream(f.path));
    } catch (e) {
      return fail(reply, e);
    }
  });
}
