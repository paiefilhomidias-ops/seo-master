import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AssociateFileInput, CreateFileLinkInput, CreateFolderInput, CreateGrantInput, FILE_LIMITS, FileListQuery, StartUploadInput, UpdateFileInput, UpdateFolderInput,
} from "@seo-master/contracts";
import type { Actor } from "@seo-master/files";
import { FILES_HTTP, FilesError, type FileService } from "./service";

const Id = z.object({ id: z.uuid() });
/** Exibidos no navegador (com sandbox); os demais formatos só são baixados. */
const INLINE = new Set(["pdf", "png", "jpg", "jpeg", "webp", "gif", "svg", "mp3", "wav", "m4a", "aac", "ogg", "mp4", "mov", "webm", "txt", "md", "csv", "json"]);
const TEXTLIKE = new Set(["txt", "md", "csv", "json"]);

/** Cabeçalhos de quem serve conteúdo enviado por usuários: nunca executa nada no domínio do app. */
function safeHeaders(reply: FastifyReply) {
  return reply
    .header("x-content-type-options", "nosniff")
    .header("content-security-policy", "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox")
    .header("cross-origin-resource-policy", "same-origin")
    .header("cache-control", "private, no-store");
}

/** Envia um arquivo com suporte a Range (players de áudio/vídeo podem avançar). */
function sendFile(req: FastifyRequest, reply: FastifyReply, f: { path: string; name: string; mimeType: string; size: number | null; ext: string }, download: boolean) {
  const inline = !download && INLINE.has(f.ext);
  const type = inline && TEXTLIKE.has(f.ext) ? "text/plain; charset=utf-8" : inline ? f.mimeType : "application/octet-stream";
  safeHeaders(reply)
    .header("content-type", type)
    .header("content-disposition", `${inline ? "inline" : "attachment"}; filename="${f.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(f.name)}`)
    .header("accept-ranges", "bytes");
  const range = typeof req.headers.range === "string" ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range) : null;
  if (range && f.size) {
    const start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1;
    if (start > end || start >= f.size) return reply.code(416).header("content-range", `bytes */${f.size}`).send();
    return reply.code(206).header("content-range", `bytes ${start}-${end}/${f.size}`).header("content-length", end - start + 1).send(createReadStream(f.path, { start, end }));
  }
  if (f.size) reply.header("content-length", f.size);
  return reply.send(createReadStream(f.path));
}

/** API do gerenciador de arquivos (/api/files/*) e acesso público por link (/api/shared/*). */
export function registerFilesRoutes(
  app: FastifyInstance,
  deps: { service: FileService; getActor: (req: FastifyRequest) => Actor; quota: (a: Actor) => Promise<{ limitBytes: number | null; exempt: boolean; planName: string }>; publicLimiter?: (req: FastifyRequest) => Promise<boolean> },
) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
    if (e instanceof FilesError) return reply.code(FILES_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
    throw e;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const r = await fn(req, getActor(req));
        return r === undefined || r === null ? reply.code(204).send() : r;
      } catch (e) {
        return fail(reply, e);
      }
    };
  const id = (r: FastifyRequest) => Id.parse(r.params).id;
  const body = (r: FastifyRequest) => r.body ?? {};
  const upload = async (r: FastifyRequest) => {
    const part = await r.file({ limits: { fileSize: FILE_LIMITS.directMB * 1024 * 1024, files: 1 } });
    if (!part) throw new FilesError("validation_error", "Nenhum arquivo enviado.");
    return { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated, limitMB: FILE_LIMITS.directMB };
  };
  const F = "/files";


  app.get(`${F}/list`, handle((r, a) => s.list(a, FileListQuery.parse(r.query ?? {}))));
  app.get(`${F}/usage`, handle(async (_r, a) => s.usage(a, await deps.quota(a))));
  app.get(`${F}/targets`, handle((_r, a) => s.targets(a)));
  app.get(`${F}/folders`, handle((_r, a) => s.folders(a)));
  app.post(`${F}/folders`, handle((r, a) => s.createFolder(a, CreateFolderInput.parse(body(r)))));
  app.patch(`${F}/folders/:id`, handle((r, a) => s.updateFolder(a, id(r), UpdateFolderInput.parse(body(r)))));
  app.post(`${F}/folders/:id/trash`, handle(async (r, a) => { await s.trashFolder(a, id(r)); }));
  app.post(`${F}/folders/:id/restore`, handle(async (r, a) => { await s.restoreFolder(a, id(r)); }));
  app.post(`${F}/folders/:id/grants`, handle(async (r, a) => { await s.grant(a, id(r), { ...CreateGrantInput.parse(body(r)), target: "folder" }); }));

  // Envio
  app.post(`${F}/upload`, handle(async (r, a) => {
    const q = z.object({ folderId: z.uuid().optional(), projectId: z.uuid().optional() }).parse(r.query ?? {});
    return s.upload(a, await upload(r), { folderId: q.folderId ?? null, projectId: q.projectId ?? null });
  }));
  app.post(`${F}/uploads`, handle((r, a) => s.startUpload(a, StartUploadInput.parse(body(r)))));
  app.get(`${F}/uploads/:id`, handle((r, a) => s.uploadStatus(a, id(r))));
  // Partes chegam como octet-stream, em streaming (sem carregar na memória); parser só neste escopo.
  app.register(async (scope) => {
    scope.addContentTypeParser("application/octet-stream", { bodyLimit: FILE_LIMITS.partMB * 1024 * 1024 + 1024 }, (_req, payload, done) => done(null, payload));
    scope.put(`${F}/uploads/:id/parts/:n`, handle((r, a) => {
      const p = z.object({ id: z.uuid(), n: z.coerce.number().int().min(0).max(100_000) }).parse(r.params);
      if (!r.body || typeof (r.body as { pipe?: unknown }).pipe !== "function") throw new FilesError("validation_error", "Envie a parte como application/octet-stream.");
      return s.putPart(a, p.id, p.n, r.body as never);
    }));
  });
  app.post(`${F}/uploads/:id/complete`, handle((r, a) => s.completeUpload(a, id(r))));
  app.delete(`${F}/uploads/:id`, handle(async (r, a) => { await s.cancelUpload(a, id(r)); }));

  // Arquivo
  app.get(`${F}/item/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${F}/item/:id`, handle((r, a) => s.update(a, id(r), UpdateFileInput.parse(body(r)))));
  app.post(`${F}/item/:id/versions`, handle(async (r, a) => s.newVersion(a, id(r), await upload(r))));
  app.post(`${F}/item/:id/versions/:vid/restore`, handle((r, a) => { const p = z.object({ id: z.uuid(), vid: z.uuid() }).parse(r.params); return s.restoreVersion(a, p.id, p.vid); }));
  app.get(`${F}/item/:id/diff`, handle((r, a) => { const q = z.object({ from: z.uuid(), to: z.uuid() }).parse(r.query ?? {}); return s.diff(a, id(r), q.from, q.to); }));
  app.post(`${F}/item/:id/trash`, handle(async (r, a) => { await s.trash(a, id(r)); }));
  app.post(`${F}/item/:id/restore`, handle((r, a) => s.restore(a, id(r))));
  // Irreversível: protegida pela aprovação de operações sensíveis (file.purge).
  app.post(`${F}/item/:id/purge`, handle(async (r, a) => { await s.purge(a, id(r)); }));
  app.post(`${F}/trash/empty`, handle(async (_r, a) => ({ purged: await s.emptyTrash(a) })));
  app.post(`${F}/item/:id/associate`, handle((r, a) => s.associate(a, id(r), AssociateFileInput.parse(body(r)))));
  app.post(`${F}/item/:id/grants`, handle((r, a) => s.grant(a, id(r), { ...CreateGrantInput.parse(body(r)), target: "file" })));
  app.delete(`${F}/grants/:id`, handle(async (r, a) => { await s.revokeGrant(a, id(r)); }));
  app.post(`${F}/item/:id/links`, handle((r, a) => s.createLink(a, id(r), CreateFileLinkInput.parse(body(r)))));
  app.delete(`${F}/links/:id`, handle(async (r, a) => { await s.revokeLink(a, id(r)); }));

  // Conteúdo e pré-visualização (sempre pela API; a localização física não é exposta).
  app.get(`${F}/item/:id/content`, async (req, reply) => {
    try {
      const download = z.object({ download: z.literal("1").optional() }).parse(req.query ?? {}).download === "1";
      return sendFile(req, reply, await s.content(getActor(req), id(req), download ? "download" : "view"), download);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get(`${F}/item/:id/text`, async (req, reply) => {
    try {
      const text = await s.previewText(getActor(req), id(req));
      return safeHeaders(reply).header("content-type", "text/plain; charset=utf-8").send(text);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get(`${F}/item/:id/preview/:what`, async (req, reply) => {
    try {
      const p = z.object({ id: z.uuid(), what: z.string().regex(/^(thumb|data|page-\d{1,3})$/) }).parse(req.params);
      const what = p.what === "thumb" ? { kind: "thumb" as const } : p.what === "data" ? { kind: "data" as const } : { kind: "page" as const, n: Number(p.what.slice(5)) };
      const d = await s.derived(getActor(req), p.id, what);
      return safeHeaders(reply).header("content-type", d.mimeType).send(createReadStream(d.path));
    } catch (e) {
      return fail(reply, e);
    }
  });
}

/** Rotas públicas do link compartilhado (sem sessão; limitadas por IP). */
export function registerSharedLinkRoutes(app: FastifyInstance, deps: { service: FileService; limiter?: (req: FastifyRequest) => Promise<boolean> }) {
  const { service: s } = deps;
  const T = z.object({ token: z.string().min(20).max(100) });
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    if (deps.limiter && !(await deps.limiter(req))) {
      reply.code(429).send({ error: { code: "rate_limited", message: "Muitos acessos. Tente de novo em alguns minutos." } });
      return false;
    }
    return true;
  };
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(404).send({ error: { code: "not_found", message: "Link inválido ou expirado." } });
    if (e instanceof FilesError) return reply.code(FILES_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
    throw e;
  };
  app.get("/shared/:token", async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    try {
      return await s.linkView(T.parse(req.params).token);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get("/shared/:token/content", async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    try {
      const download = z.object({ download: z.literal("1").optional() }).parse(req.query ?? {}).download === "1";
      return sendFile(req, reply, await s.linkContent(T.parse(req.params).token, { kind: "file", download }), download);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get("/shared/:token/text", async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    try {
      const text = await s.linkText(T.parse(req.params).token);
      return safeHeaders(reply).header("content-type", "text/plain; charset=utf-8").send(text);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get("/shared/:token/preview/:what", async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    try {
      const p = z.object({ token: z.string().min(20).max(100), what: z.string().regex(/^(thumb|data|page-\d{1,3})$/) }).parse(req.params);
      const what = p.what === "thumb" ? { kind: "thumb" as const } : p.what === "data" ? { kind: "data" as const } : { kind: "page" as const, n: Number(p.what.slice(5)) };
      const d = await s.linkContent(p.token, what);
      return safeHeaders(reply).header("content-type", d.mimeType).send(createReadStream(d.path));
    } catch (e) {
      return fail(reply, e);
    }
  });
}
