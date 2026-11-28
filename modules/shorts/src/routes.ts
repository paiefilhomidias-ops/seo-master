import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CaptionStyleInput,
  CaptionsFromInput,
  CorrectionInput,
  CreateShortInput,
  ResearchInput,
  ReviewInput,
  RightsInput,
  SaveShortInput,
  SHORTS_LIMITS,
  ScriptRequest,
  ShortDoc,
} from "@seo-master/contracts";
import { toSrt } from "./media";
import { SHORTS_MIME, ShortsError, type Actor, type ShortsService } from "./service";

const STATUS: Record<ShortsError["code"], number> = { not_found: 404, conflict: 409, validation_error: 400, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402, agent_required: 409, unsupported: 501 };
const Id = z.object({ id: z.uuid() });
const VersionParams = z.object({ id: z.uuid(), n: z.coerce.number().int().min(1) });

export function registerShortsRoutes(app: FastifyInstance, deps: { service: ShortsService; getActor: (req: FastifyRequest) => Actor }) {
  const { service, getActor } = deps;
  const fail = (e: unknown, reply: FastifyReply) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof ShortsError) return reply.code(STATUS[e.code]).send({ error: { code: e.code, message: e.message, details: e.details } });
    const sig = e as { code?: string; message?: string };
    // Erros do Sigma (projeto vinculado) seguem o mesmo formato.
    if (sig?.code === "not_found") return reply.code(404).send({ error: { code: "not_found", message: sig.message } });
    throw e;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, actor: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined ? reply.code(204).send() : r;
      } catch (e) {
        return fail(e, reply);
      }
    };
  const id = (req: FastifyRequest) => Id.parse(req.params).id;

  app.get("/shorts", handle((_r, a) => service.list(a)));
  app.post("/shorts", handle((r, a) => service.create(a, CreateShortInput.parse(r.body ?? {}))));
  app.get("/shorts/research", handle((_r, a) => service.researchHistory(a)));
  app.post("/shorts/research", handle((r, a) => service.research(a, ResearchInput.parse(r.body ?? {}))));
  app.get("/shorts/caption-styles", handle((_r, a) => service.captionStyles(a)));
  app.post("/shorts/caption-styles", handle((r, a) => service.createCaptionStyle(a, CaptionStyleInput.parse(r.body ?? {}))));
  app.delete("/shorts/caption-styles/:id", handle((r, a) => service.deleteCaptionStyle(a, id(r))));
  app.get("/shorts/:id", handle((r, a) => service.get(a, id(r))));
  app.put("/shorts/:id", handle((r, a) => service.save(a, id(r), SaveShortInput.parse(r.body ?? {}))));
  app.delete("/shorts/:id", handle((r, a) => service.remove(a, id(r))));
  app.post("/shorts/:id/versions", handle((r, a) => service.saveVersion(a, id(r), z.object({ label: z.string().trim().max(120).default("") }).parse(r.body ?? {}).label)));
  app.get("/shorts/:id/versions/:n", handle((r, a) => { const p = VersionParams.parse(r.params); return service.version(a, p.id, p.n); }));
  app.post("/shorts/:id/versions/:n/restore", handle((r, a) => { const p = VersionParams.parse(r.params); return service.restore(a, p.id, p.n); }));
  app.post("/shorts/:id/script", handle((r, a) => service.generateScript(a, id(r), ScriptRequest.parse(r.body ?? {}))));
  app.post("/shorts/:id/seo", handle((r, a) => service.generateSeo(a, id(r), z.object({ instructions: z.string().max(2_000).default("") }).parse(r.body ?? {}).instructions)));
  app.post("/shorts/seo/check", handle(async (r) => service.checkSeo(ShortDoc.parse((r.body as { doc?: unknown })?.doc ?? {}))));
  app.post("/shorts/:id/correction", handle((r, a) => service.requestCorrection(a, id(r), CorrectionInput.parse(r.body ?? {}))));
  app.post("/shorts/:id/captions", handle((r, a) => service.captionsFrom(a, id(r), CaptionsFromInput.parse(r.body ?? {}).source)));
  app.post("/shorts/:id/render", handle((r, a) => service.render(a, id(r))));
  app.post("/shorts/:id/submit", handle((r, a) => service.submitForReview(a, id(r))));
  app.post("/shorts/:id/review", handle((r, a) => service.review(a, id(r), ReviewInput.parse(r.body ?? {}))));
  app.get("/shorts/:id/project-files", handle((r, a) => service.projectFiles(a, id(r))));
  app.post("/shorts/:id/project-files", handle((r, a) => service.addProjectFile(a, id(r), z.object({ fileId: z.uuid(), role: z.string(), rights: RightsInput }).parse(r.body ?? {}))));
  app.post("/shorts/media/:id/transcript", handle((r, a) => service.attachTranscript(a, id(r), z.object({ name: z.string().trim().min(1).max(200), text: z.string().min(1) }).parse(r.body ?? {}))));
  app.post("/shorts/media/:id/analyze", handle((r, a) => service.analyze(a, id(r))));
  app.delete("/shorts/media/:id", handle((r, a) => service.removeMedia(a, id(r))));
  app.post("/shorts/jobs/:id/cancel", handle((r, a) => service.cancelJob(a, id(r))));
  app.post("/shorts/jobs/:id/retry", handle((r, a) => service.retryJob(a, id(r))));

  /* Exportação para publicação manual */
  app.get("/shorts/:id/export/metadata", handle(async (r, a) => service.metadata(a, id(r))));
  app.get("/shorts/:id/export/metadata.txt", async (req, reply) => {
    try {
      const m = await service.metadata(getActor(req), id(req));
      return reply.header("content-type", "text/plain; charset=utf-8").header("content-disposition", 'attachment; filename="metadados-short.txt"').send(m.text);
    } catch (e) {
      return fail(e, reply);
    }
  });
  app.get("/shorts/:id/export/captions.srt", async (req, reply) => {
    try {
      const d = await service.get(getActor(req), id(req));
      if (!d.doc.captions.segments.length) throw new ShortsError("conflict", "Não há legendas.");
      return reply.header("content-type", "application/x-subrip; charset=utf-8").header("content-disposition", 'attachment; filename="legendas-short.srt"').send(toSrt(d.doc.captions.segments));
    } catch (e) {
      return fail(e, reply);
    }
  });

  /* Upload em streaming (vídeos grandes não passam pela memória). Campos role/rights antes do arquivo. */
  app.post("/shorts/:id/media", async (req, reply) => {
    try {
      const shortId = id(req);
      const part = await req.file({ limits: { fileSize: SHORTS_LIMITS.maxVideoMB * 1024 * 1024, files: 1 } });
      if (!part) throw new ShortsError("validation_error", "Nenhum arquivo enviado.");
      const field = (k: string) => {
        const f = part.fields[k] as { value?: unknown } | undefined;
        return typeof f?.value === "string" ? f.value : "";
      };
      const rights = RightsInput.safeParse(field("rights"));
      if (!rights.success) {
        part.file.resume();
        throw new ShortsError("validation_error", "Confirme que você tem os direitos ou a autorização para usar este material.");
      }
      const name = part.filename.replace(/[\\/\0]/g, "_").slice(0, 200) || "arquivo";
      const mimeType = part.mimetype === "audio/x-m4a" ? "audio/mp4" : part.mimetype;
      if (!SHORTS_MIME.includes(mimeType)) {
        part.file.resume();
        throw new ShortsError("validation_error", "Formato não suportado. Use MP4/MOV/WebM, MP3/WAV/M4A ou PNG/JPEG/WebP.");
      }
      return await service.upload(getActor(req), shortId, { stream: part.file, name, mimeType, role: field("role"), rights: rights.data, maxBytes: SHORTS_LIMITS.maxVideoMB * 1024 * 1024, truncated: () => part.file.truncated });
    } catch (e) {
      return fail(e, reply);
    }
  });

  /* Reprodução com Range (prévia no editor) e download. */
  app.get("/shorts/media/:id/content", async (req, reply) => {
    try {
      const f = await service.mediaFile(getActor(req), id(req));
      const download = (req.query as { download?: string }).download === "1";
      reply.header("content-type", f.mimeType).header("accept-ranges", "bytes").header("x-content-type-options", "nosniff").header("cache-control", "private, max-age=3600");
      if (download) reply.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
      const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1;
        if (start >= f.size || start > end) return reply.code(416).header("content-range", `bytes */${f.size}`).send();
        return reply.code(206).header("content-range", `bytes ${start}-${end}/${f.size}`).header("content-length", end - start + 1).send(createReadStream(f.path, { start, end }));
      }
      return reply.header("content-length", f.size).send(createReadStream(f.path));
    } catch (e) {
      return fail(e, reply);
    }
  });
}
