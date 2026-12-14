import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CreateReviewInput, IssueStatusInput, REVIEW_AUDIO_MIME, REVIEW_LIMITS, UploadReviewOptions } from "@seo-master/contracts";
import { VOICE_HTTP, VoiceError, type Actor } from "./service";
import type { VoiceReviewService } from "./review";

const Id = z.object({ id: z.uuid() });
const IssueParams = z.object({ id: z.uuid(), issueId: z.string().regex(/^i\d{1,4}$/) });

/** API do Voiceover Review (/api/voice-review/*). Arquivos servidos só para quem tem acesso à revisão. */
export function registerVoiceReviewRoutes(app: FastifyInstance, deps: { service: VoiceReviewService; getActor: (req: FastifyRequest) => Actor }) {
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
  const R = "/voice-review";

  app.get(`${R}/reviews`, handle((r, a) => s.list(a, z.object({ projectId: z.uuid().optional(), voiceProjectId: z.uuid().optional(), fileId: z.uuid().optional() }).parse(r.query ?? {}))));
  app.post(`${R}/reviews`, handle((r, a) => s.create(a, CreateReviewInput.parse(body(r)))));
  app.get(`${R}/sources`, handle((r, a) => s.audioSources(a, z.object({ projectId: z.uuid().optional() }).parse(r.query ?? {}))));
  /** Envio em streaming: o campo "options" (JSON) vem antes do arquivo. */
  app.post(`${R}/upload`, async (req, reply) => {
    try {
      const a = getActor(req);
      const part = await req.file({ limits: { fileSize: REVIEW_LIMITS.maxBytes, files: 1 } });
      if (!part) throw new VoiceError("validation_error", "Nenhum arquivo enviado.");
      const raw = (part.fields.options as { value?: unknown } | undefined)?.value;
      let parsed: unknown = {};
      try {
        parsed = typeof raw === "string" ? JSON.parse(raw) : {};
      } catch {
        part.file.resume();
        throw new VoiceError("validation_error", "Opções inválidas.");
      }
      const opts = UploadReviewOptions.safeParse(parsed);
      if (!opts.success) {
        part.file.resume();
        throw opts.error;
      }
      const mimeType = part.mimetype === "audio/x-m4a" || part.mimetype === "audio/m4a" ? "audio/mp4" : part.mimetype === "audio/mp3" ? "audio/mpeg" : part.mimetype;
      if (!REVIEW_AUDIO_MIME.test(mimeType)) {
        part.file.resume();
        throw new VoiceError("validation_error", "Formato não suportado. Envie MP3, WAV, M4A/AAC, OGG/Opus, WebM ou FLAC.");
      }
      const name = part.filename.replace(/[\\/\0]/g, "_").slice(0, 200) || "narracao";
      return await s.upload(a, { stream: part.file, name, mimeType, truncated: () => part.file.truncated }, opts.data);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get(`${R}/reviews/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${R}/reviews/:id`, handle((r, a) => s.updateMeta(a, id(r), z.object({ name: z.string().trim().min(1).max(160).optional(), projectId: z.uuid().nullable().optional() }).parse(body(r)))));
  app.delete(`${R}/reviews/:id`, handle(async (r, a) => { await s.remove(a, id(r)); }));
  app.post(`${R}/reviews/:id/reanalyze`, handle((r, a) => s.reanalyze(a, id(r))));
  app.patch(`${R}/reviews/:id/issues/:issueId`, handle((r, a) => { const p = IssueParams.parse(r.params); return s.setIssueStatus(a, p.id, p.issueId, IssueStatusInput.parse(body(r)).status); }));
  app.post(`${R}/reviews/:id/issues/:issueId/regenerate`, handle((r, a) => { const p = IssueParams.parse(r.params); return s.regenerate(a, p.id, p.issueId); }));
  app.post(`${R}/reviews/:id/issues/:issueId/apply-text`, handle((r, a) => { const p = IssueParams.parse(r.params); return s.applyAlternative(a, p.id, p.issueId, z.object({ text: z.string().trim().min(1).max(2_500).optional() }).parse(body(r)).text); }));
  app.get(`${R}/reviews/:id/sync`, handle((r, a) => s.sync(a, id(r))));
  app.post(`${R}/reviews/:id/takes`, handle((r, a) => s.decideTake(a, id(r), z.object({ takeId: z.uuid(), decision: z.enum(["approve", "discard"]), full: z.boolean().default(false) }).parse(body(r)))));
  app.post(`${R}/reviews/:id/to-script`, handle((r, a) => s.toScript(a, id(r), z.object({ issueIds: z.array(z.string().regex(/^i\d{1,4}$/)).min(1).max(60) }).parse(body(r)).issueIds)));
  app.post(`${R}/reviews/:id/report/save`, handle((r, a) => s.saveReport(a, id(r))));
  app.get(`${R}/reviews/:id/report.md`, async (req, reply) => {
    try {
      const md = await s.reportMarkdown(getActor(req), id(req));
      return reply.header("content-type", "text/markdown; charset=utf-8").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(md.name)}`).send(md.text);
    } catch (e) {
      return fail(reply, e);
    }
  });
  /** Áudio da revisão (cópia de reprodução ou original), com Range para tocar trechos. */
  app.get(`${R}/reviews/:id/audio`, async (req, reply) => {
    try {
      const which = z.object({ original: z.enum(["0", "1"]).optional() }).parse(req.query ?? {}).original === "1" ? "original" : "play";
      const f = await s.fileContent(getActor(req), id(req), which);
      if (which === "play" && !f.playable) throw new VoiceError("conflict", "A cópia para reprodução ainda está sendo preparada.");
      reply.header("content-type", f.mimeType).header("x-content-type-options", "nosniff").header("accept-ranges", "bytes").header("cache-control", "private, max-age=3600").header("content-disposition", `${which === "original" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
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
