import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AUDIO_KINDS, AssetListQuery, CompositionInput, SaveVideoInput, VideoInput, DirectionInput, EditOperation, GenerateInput, RenderInput, ReorderScenesInput, ReviseInput, SaveCompositionInput, ScenePlanInput, UpdateAssetInput, VisualKind } from "@seo-master/contracts";
import { VISUAL_HTTP, VisualError, type Actor } from "./service";
import { AUDIO_MIME, type VideoStudioService } from "./video";

const Id = z.object({ id: z.uuid() });

/** API do Visual Production Studio (/api/visual/*). */
export function registerVisualRoutes(app: FastifyInstance, deps: { service: VideoStudioService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof VisualError) return reply.code(VISUAL_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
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
  const V = "/visual";

  app.get(`${V}/status`, handle(async () => s.status()));
  // Biblioteca
  app.get(`${V}/assets`, handle((r, a) => { const q = AssetListQuery.parse(r.query ?? {}); return s.listAssets(a, { ...q, archived: q.archived === "1" }); }));
  app.get(`${V}/assets/:id`, handle((r, a) => s.getAsset(a, id(r))));
  app.patch(`${V}/assets/:id`, handle((r, a) => s.updateAsset(a, id(r), UpdateAssetInput.parse(body(r)))));
  app.post(`${V}/assets/:id/duplicate`, handle((r, a) => s.duplicateAsset(a, id(r))));
  app.delete(`${V}/assets/:id`, handle((r, a) => s.deleteAsset(a, id(r))));
  app.post(`${V}/assets/:id/version`, handle((r, a) => s.setCurrentVersion(a, id(r), z.object({ version: z.number().int().positive() }).parse(body(r)).version)));
  app.post(`${V}/assets/:id/edit`, handle((r, a) => s.edit(a, id(r), EditOperation.parse(body(r)))));
  app.post(`${V}/assets/:id/revise`, handle((r, a) => s.revise(a, id(r), ReviseInput.parse(body(r)).instructions)));
  app.post(`${V}/assets/:id/project`, handle((r, a) => s.addToProject(a, id(r), z.object({ projectId: z.uuid() }).parse(body(r)).projectId)));
  app.get(`${V}/assets/:id/export`, async (req, reply) => {
    try {
      const q = z.object({ format: z.enum(["png", "jpeg", "webp"]).default("png"), version: z.coerce.number().int().positive().optional() }).parse(req.query ?? {});
      const f = await s.exportAsset(getActor(req), id(req), q.format, q.version);
      return reply.header("content-type", f.mimeType).header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`).send(f.data);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post(`${V}/assets/upload`, handle(async (r, a) => {
    const q = z.object({ kind: VisualKind.default("reference"), projectId: z.uuid().optional(), channelId: z.uuid().optional() }).parse(r.query ?? {});
    const part = await r.file({ limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
    if (!part) throw new VisualError("validation_error", "Nenhum arquivo enviado.");
    return s.upload(a, { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated }, { kind: q.kind, projectId: q.projectId ?? null, channelId: q.channelId ?? null });
  }));
  /** Arquivos do Studio (imagens e clipes), com Range para vídeo; SVG nunca é servido aqui. */
  app.get(`${V}/files/:id`, async (req, reply) => {
    try {
      const f = await s.fileContent(getActor(req), id(req));
      if (!/^(image\/(png|jpeg|webp)|video\/mp4)$/.test(f.mimeType) && !AUDIO_MIME.test(f.mimeType)) throw new VisualError("not_found", "Arquivo não encontrado.");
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
  // Geração e trabalhos
  app.post(`${V}/generate`, handle((r, a) => s.generate(a, GenerateInput.parse(body(r)))));
  app.get(`${V}/jobs`, handle((r, a) => { const q = z.object({ active: z.literal("1").optional(), compositionId: z.uuid().optional(), videoId: z.uuid().optional() }).parse(r.query ?? {}); return s.listJobs(a, { active: q.active === "1", compositionId: q.compositionId, videoId: q.videoId }); }));
  app.post(`${V}/jobs/:id/cancel`, handle((r, a) => s.cancelJob(a, id(r))));
  app.post(`${V}/jobs/:id/retry`, handle((r, a) => s.retryJob(a, id(r))));
  // Composições
  app.get(`${V}/compositions`, handle((r, a) => s.listCompositions(a, z.object({ projectId: z.uuid().optional() }).parse(r.query ?? {}))));
  app.post(`${V}/compositions`, handle((r, a) => s.createComposition(a, CompositionInput.parse(body(r)))));
  app.get(`${V}/compositions/:id`, handle((r, a) => s.getComposition(a, id(r))));
  app.put(`${V}/compositions/:id`, handle((r, a) => s.saveComposition(a, id(r), SaveCompositionInput.parse(body(r)))));
  app.post(`${V}/compositions/:id/restore`, handle((r, a) => s.restoreComposition(a, id(r), z.object({ revision: z.number().int().positive() }).parse(body(r)).revision)));
  app.post(`${V}/compositions/:id/duplicate`, handle((r, a) => s.duplicateComposition(a, id(r))));
  app.post(`${V}/compositions/:id/archive`, handle((r, a) => s.archiveComposition(a, id(r))));
  app.post(`${V}/compositions/:id/render`, handle((r, a) => s.render(a, id(r), { kind: "render", ...RenderInput.parse(body(r)) })));
  app.post(`${V}/compositions/:id/parallax`, handle((r, a) => s.render(a, id(r), { kind: "parallax" })));
  // Agentes
  app.get(`${V}/plans`, handle((_r, a) => s.listReports(a, "scene_plan")));
  app.post(`${V}/plans`, handle((r, a) => s.planScenes(a, ScenePlanInput.parse(body(r)))));
  app.get(`${V}/reports/:id`, handle((r, a) => s.report(a, id(r))));
  app.put(`${V}/plans/:id/order`, handle((r, a) => s.reorderScenes(a, id(r), ReorderScenesInput.parse(body(r)).order)));
  app.post(`${V}/plans/:id/scenes/:n/generate`, handle((r, a) => { const n = z.coerce.number().int().min(0).parse((r.params as { n: string }).n); return s.generateFromPlan(a, id(r), n, z.object({ what: z.enum(["scene", "elements", "both"]).default("both"), engine: z.enum(["image", "vector"]) }).parse(body(r))); }));
  app.post(`${V}/plans/:id/scenes/:n/compose`, handle((r, a) => s.composeFromPlan(a, id(r), z.coerce.number().int().min(0).parse((r.params as { n: string }).n))));
  app.get(`${V}/directions`, handle((_r, a) => s.listReports(a, "direction")));
  app.post(`${V}/directions`, handle((r, a) => s.direction(a, DirectionInput.parse(body(r)))));
  // Vídeos (Fase 2)
  app.get(`${V}/videos`, handle((_r, a) => s.listVideos(a)));
  app.post(`${V}/videos`, handle((r, a) => s.createVideo(a, VideoInput.parse(body(r)))));
  app.get(`${V}/videos/:id`, handle((r, a) => s.getVideo(a, id(r))));
  app.put(`${V}/videos/:id`, handle((r, a) => s.saveVideo(a, id(r), SaveVideoInput.parse(body(r)))));
  app.post(`${V}/videos/:id/restore`, handle((r, a) => s.restoreVideo(a, id(r), z.object({ revision: z.number().int().positive() }).parse(body(r)).revision)));
  app.post(`${V}/videos/:id/duplicate`, handle((r, a) => s.duplicateVideo(a, id(r))));
  app.post(`${V}/videos/:id/archive`, handle((r, a) => s.archiveVideo(a, id(r))));
  app.post(`${V}/videos/:id/export`, handle((r, a) => s.exportVideo(a, id(r))));
  app.post(`${V}/videos/:id/audio`, handle(async (r, a) => {
    const q = z.object({ kind: z.enum(AUDIO_KINDS).default("narration") }).parse(r.query ?? {});
    const part = await r.file({ limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
    if (!part) throw new VisualError("validation_error", "Nenhum arquivo enviado.");
    return s.uploadAudio(a, id(r), { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated }, q.kind);
  }));
  app.post(`${V}/plans/:id/video`, handle((r, a) => s.videoFromPlan(a, id(r))));
  app.post(`${V}/files/:id/project`, handle((r, a) => s.fileToProject(a, id(r), z.object({ projectId: z.uuid() }).parse(body(r)).projectId)));
}
