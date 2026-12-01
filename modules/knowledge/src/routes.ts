import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AccessInput, AskInput, KB_LIMITS, LibraryInput, ReplaceSourceInput, StudioInput, TextSourceInput, UpdateLibraryInput, UpdateSourceInput, UrlSourceInput } from "@seo-master/contracts";
import { KNOWLEDGE_HTTP, KnowledgeError, type Actor, type KnowledgeService } from "./service";

const Id = z.object({ id: z.uuid() });
/** Arquivos exibidos no navegador; os demais formatos são baixados (nunca HTML/SVG inline). */
const INLINE = /^(application\/pdf|text\/plain|text\/markdown|text\/csv|image\/(png|jpeg|webp))$/;

/** API do SEO Knowledge Studio (/api/knowledge/*). */
export function registerKnowledgeRoutes(app: FastifyInstance, deps: { service: KnowledgeService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof KnowledgeError) return reply.code(KNOWLEDGE_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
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
  const K = "/knowledge";
  const upload = async (r: FastifyRequest) => {
    const part = await r.file({ limits: { fileSize: KB_LIMITS.fileMB * 1024 * 1024, files: 1 } });
    if (!part) throw new KnowledgeError("validation_error", "Nenhum arquivo enviado.");
    return { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated };
  };

  app.get(`${K}/agents`, handle((_r, a) => s.agentOptions(a)));
  app.get(`${K}/libraries`, handle((r, a) => { const q = z.object({ q: z.string().max(200).optional(), projectId: z.uuid().optional(), archived: z.literal("1").optional() }).parse(r.query ?? {}); return s.list(a, { q: q.q, projectId: q.projectId, archived: q.archived === "1" }); }));
  app.post(`${K}/libraries`, handle((r, a) => s.create(a, LibraryInput.parse(body(r)))));
  app.get(`${K}/libraries/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${K}/libraries/:id`, handle((r, a) => s.update(a, id(r), UpdateLibraryInput.parse(body(r)))));
  app.delete(`${K}/libraries/:id`, handle(async (r, a) => { await s.remove(a, id(r)); }));
  app.post(`${K}/libraries/:id/access`, handle((r, a) => s.setAccess(a, id(r), AccessInput.parse(body(r)))));
  app.delete(`${K}/libraries/:id/access/:accessId`, handle((r, a) => { const p = z.object({ id: z.uuid(), accessId: z.uuid() }).parse(r.params); return s.removeAccess(a, p.id, p.accessId); }));
  // Fontes
  app.post(`${K}/libraries/:id/sources/upload`, handle(async (r, a) => s.uploadSource(a, id(r), await upload(r), z.object({ category: z.string().max(80).default("") }).parse(r.query ?? {}).category)));
  app.post(`${K}/libraries/:id/sources/url`, handle((r, a) => s.addUrl(a, id(r), UrlSourceInput.parse(body(r)))));
  app.post(`${K}/libraries/:id/sources/text`, handle((r, a) => s.addText(a, id(r), TextSourceInput.parse(body(r)))));
  app.post(`${K}/libraries/:id/sources/file`, handle((r, a) => { const b = z.object({ fileId: z.uuid(), category: z.string().max(80).default("") }).parse(body(r)); return s.addExistingFile(a, id(r), b.fileId, b.category); }));
  app.post(`${K}/libraries/:id/sources/channel-manual`, handle((r, a) => s.addChannelManual(a, id(r), z.object({ channelId: z.uuid() }).parse(body(r)).channelId)));
  app.post(`${K}/libraries/:id/sources/transcript`, handle((r, a) => s.addShortsTranscript(a, id(r), z.object({ mediaId: z.uuid() }).parse(body(r)).mediaId)));
  app.get(`${K}/libraries/:id/project-files`, handle((r, a) => s.projectFilesAvailable(a, id(r))));
  app.get(`${K}/transcripts`, handle((_r, a) => s.transcriptsAvailable(a)));
  app.get(`${K}/libraries/:id/jobs`, handle((r, a) => s.jobs(a, id(r))));
  app.get(`${K}/sources/:id`, handle((r, a) => s.getSource(a, id(r))));
  app.patch(`${K}/sources/:id`, handle((r, a) => s.updateSource(a, id(r), UpdateSourceInput.parse(body(r)))));
  app.post(`${K}/sources/:id/replace`, handle((r, a) => s.replaceSource(a, id(r), ReplaceSourceInput.parse(body(r)))));
  app.post(`${K}/sources/:id/replace-file`, handle(async (r, a) => s.replaceSource(a, id(r), { upload: await upload(r), note: z.object({ note: z.string().max(300).default("") }).parse(r.query ?? {}).note })));
  app.post(`${K}/sources/:id/reprocess`, handle((r, a) => s.reprocess(a, id(r))));
  app.delete(`${K}/sources/:id`, handle(async (r, a) => { await s.removeSource(a, id(r)); }));
  app.get(`${K}/sources/:id/versions`, handle((r, a) => s.versions(a, id(r))));
  app.get(`${K}/sources/:id/text`, handle((r, a) => s.sourceText(a, id(r))));
  // Busca, chat e citações
  app.get(`${K}/libraries/:id/search`, handle((r, a) => s.search(a, id(r), z.object({ q: z.string().trim().min(2).max(500) }).parse(r.query ?? {}).q)));
  app.get(`${K}/chunks/:id/context`, handle((r, a) => s.chunkContext(a, id(r))));
  app.get(`${K}/libraries/:id/conversations`, handle((r, a) => s.conversations(a, id(r))));
  app.get(`${K}/conversations/:id`, handle((r, a) => s.conversation(a, id(r))));
  app.delete(`${K}/conversations/:id`, handle(async (r, a) => { await s.deleteConversation(a, id(r)); }));
  app.post(`${K}/libraries/:id/ask`, handle((r, a) => s.ask(a, id(r), AskInput.parse(body(r)))));
  // Ferramentas de estudo e histórico
  app.post(`${K}/libraries/:id/studio`, handle((r, a) => s.studio(a, id(r), StudioInput.parse(body(r)))));
  app.get(`${K}/libraries/:id/notes`, handle((r, a) => s.notes(a, id(r))));
  app.delete(`${K}/notes/:id`, handle(async (r, a) => { await s.deleteNote(a, id(r)); }));
  app.get(`${K}/libraries/:id/history`, handle((r, a) => s.history(a, id(r))));
  /** Abrir a fonte original (somente arquivos de fontes deste workspace). */
  app.get(`${K}/files/:id`, async (req, reply) => {
    try {
      const f = await s.fileContent(getActor(req), id(req));
      const inline = INLINE.test(f.mimeType) && (req.query as { download?: string })?.download !== "1";
      return reply
        .header("content-type", inline ? f.mimeType : "application/octet-stream")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "sandbox")
        .header("content-disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`)
        .header("content-length", f.size)
        .send(createReadStream(f.path));
    } catch (e) {
      return fail(reply, e);
    }
  });
}
