import type {} from "@fastify/multipart";
import { createReadStream } from "node:fs";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AddParticipantInput, AttachFilesInput, CalendarQuery, ChannelInput, ConversationListQuery, ConversationMessageInput, ConvertConversationInput,
  LinkConversationInput, MessagesPageQuery, NewConversationInput, ProjectInput, ProjectListQuery, SearchQuery, UpdateConversationInput,
  UpdateProjectFileInput, UpdateProjectInput, UpdateWorkTaskInput, WorkTaskInput, WorkTaskQuery,
} from "@seo-master/contracts";
import type { Actor } from "./deps";
import { WORKSPACE_HTTP, WorkspaceError, toWorkspaceError } from "./errors";
import { MAX_PROJECT_FILE_MB } from "./files";
import type { WorkspaceService } from "./service";

const Id = z.object({ id: z.uuid() });
const Sub = z.object({ id: z.uuid(), sub: z.uuid() });
const Slug = z.object({ id: z.uuid(), slug: z.string().min(1).max(80) });
const Page = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).optional() });

/** API do Projects & AI Workspace (/api/workspace/*). Permissões checadas no servidor; isolamento por RLS. */
export function registerWorkspaceRoutes(app: FastifyInstance, deps: { service: WorkspaceService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    const err = toWorkspaceError(e);
    if (err instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: err.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(err) } });
    if (err instanceof WorkspaceError) return reply.code(WORKSPACE_HTTP[err.code]).send({ error: { code: err.code, message: err.message, details: err.details } });
    throw err;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, actor: Actor) => Promise<T>) =>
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
  const W = "/workspace";

  app.get(`${W}/home`, handle((_r, a) => s.home(a)));
  app.get(`${W}/search`, handle((r, a) => s.search.search(a, SearchQuery.parse(r.query ?? {}))));
  app.get(`${W}/activity`, handle((r, a) => s.projects.history(a, null, Page.parse(r.query ?? {}))));
  app.get(`${W}/agents`, handle((r, a) => s.conversations.agentOptions(a, z.object({ projectId: z.uuid().optional() }).parse(r.query ?? {}).projectId ?? null)));

  /* Projetos */
  app.get(`${W}/projects`, handle((r, a) => s.projects.list(a, ProjectListQuery.parse(r.query ?? {}))));
  app.post(`${W}/projects`, handle(async (r, a) => s.projects.get(a, await s.projects.create(a, ProjectInput.parse(body(r))))));
  app.get(`${W}/projects/:id`, handle((r, a) => s.projects.get(a, id(r), { open: z.object({ open: z.literal("1").optional() }).parse(r.query ?? {}).open === "1" })));
  app.patch(`${W}/projects/:id`, handle((r, a) => s.projects.update(a, id(r), UpdateProjectInput.parse(body(r)))));
  app.post(`${W}/projects/:id/duplicate`, handle((r, a) => s.projects.duplicate(a, id(r))));
  app.post(`${W}/projects/:id/archive`, handle((r, a) => s.projects.setArchived(a, id(r), z.object({ archived: z.boolean() }).parse(body(r)).archived)));
  app.post(`${W}/projects/:id/delete`, handle((r, a) => s.projects.remove(a, id(r), z.object({ confirmName: z.string().max(200) }).parse(body(r)).confirmName)));
  app.get(`${W}/projects/:id/history`, handle((r, a) => s.projects.history(a, id(r), Page.parse(r.query ?? {}))));
  app.post(`${W}/projects/:id/agents`, handle((r, a) => s.projects.authorizeAgent(a, id(r), z.object({ hireId: z.uuid() }).parse(body(r)).hireId)));
  app.delete(`${W}/projects/:id/agents/:sub`, handle((r, a) => s.projects.removeAgent(a, sub(r).id, sub(r).sub)));
  app.post(`${W}/projects/:id/teams`, handle((r, a) => s.projects.attachTeam(a, id(r), z.object({ teamId: z.uuid() }).parse(body(r)).teamId)));
  app.delete(`${W}/projects/:id/teams/:sub`, handle((r, a) => s.projects.detachTeam(a, sub(r).id, sub(r).sub)));
  app.get(`${W}/projects/:id/analysis`, handle((r, a) => s.projects.lastAnalysis(a, id(r))));
  app.post(`${W}/projects/:id/analysis`, handle((r, a) => s.projects.analyze(a, id(r))));

  /* Arquivos */
  const FileQuery = z.object({ q: z.string().max(200).optional(), category: z.string().max(60).optional() });
  const UploadQuery = z.object({ category: z.string().trim().max(60).optional(), shared: z.enum(["0", "1"]).optional() });
  const upload = async (r: FastifyRequest) => {
    const part = await r.file({ limits: { fileSize: MAX_PROJECT_FILE_MB * 1024 * 1024, files: 1 } });
    if (!part) throw new WorkspaceError("validation_error", "Nenhum arquivo enviado.");
    return { stream: part.file, name: part.filename, mimeType: part.mimetype, truncated: () => part.file.truncated };
  };
  app.get(`${W}/projects/:id/files`, handle((r, a) => s.files.list(a, id(r), FileQuery.parse(r.query ?? {}))));
  app.post(`${W}/projects/:id/files`, handle(async (r, a) => {
    const q = UploadQuery.parse(r.query ?? {});
    return s.files.upload(a, id(r), await upload(r), { category: q.category, shared: q.shared === undefined ? undefined : q.shared === "1" });
  }));
  app.post(`${W}/projects/:id/files/attach`, handle((r, a) => { const b = AttachFilesInput.parse(body(r)); return s.files.attach(a, id(r), b.fileIds, b.category); }));
  app.patch(`${W}/projects/:id/files/:sub`, handle((r, a) => s.files.update(a, sub(r).id, sub(r).sub, UpdateProjectFileInput.parse(body(r)))));
  app.delete(`${W}/projects/:id/files/:sub`, handle((r, a) => s.files.remove(a, sub(r).id, sub(r).sub)));
  app.get(`${W}/projects/:id/files/:sub/versions`, handle((r, a) => s.files.versions(a, sub(r).id, sub(r).sub)));
  app.post(`${W}/projects/:id/files/:sub/versions`, handle(async (r, a) => s.files.newVersion(a, sub(r).id, sub(r).sub, await upload(r))));

  /** Visualização (inline, com Range para vídeo/áudio) ou download. */
  app.get(`${W}/files/:id/content`, async (req, reply) => {
    try {
      const f = await s.files.content(getActor(req), id(req));
      const download = (req.query as { download?: string })?.download === "1" || f.preview === "none";
      const name = encodeURIComponent(f.name);
      reply
        .header("content-type", f.preview === "text" ? "text/plain; charset=utf-8" : f.mimeType)
        .header("x-content-type-options", "nosniff")
        .header("accept-ranges", "bytes")
        .header("cache-control", "private, max-age=600")
        .header("content-disposition", `${download ? "attachment" : "inline"}; filename*=UTF-8''${name}`);
      // PDF precisa do visualizador do navegador; os demais ficam em sandbox.
      reply.header("content-security-policy", f.preview === "pdf" && !download ? "default-src 'none'; object-src 'self'" : "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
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

  /* Canais */
  app.get(`${W}/channels`, handle((_r, a) => s.projects.channels(a)));
  app.post(`${W}/channels`, handle((r, a) => s.projects.createChannel(a, ChannelInput.parse(body(r)))));
  app.put(`${W}/channels/:id`, handle((r, a) => s.projects.updateChannel(a, id(r), ChannelInput.parse(body(r)))));
  app.delete(`${W}/channels/:id`, handle((r, a) => s.projects.removeChannel(a, id(r))));

  /* Conversas */
  app.get(`${W}/conversations`, handle((r, a) => s.conversations.list(a, ConversationListQuery.parse(r.query ?? {}))));
  app.post(`${W}/conversations`, handle((r, a) => s.conversations.create(a, NewConversationInput.parse(body(r)))));
  app.get(`${W}/conversations/:id`, handle((r, a) => s.conversations.get(a, id(r), MessagesPageQuery.parse(r.query ?? {}))));
  app.patch(`${W}/conversations/:id`, handle((r, a) => s.conversations.update(a, id(r), UpdateConversationInput.parse(body(r)))));
  app.post(`${W}/conversations/:id/messages`, handle((r, a) => s.conversations.send(a, id(r), ConversationMessageInput.parse(body(r)))));
  app.post(`${W}/conversations/:id/stop`, handle((r, a) => s.conversations.stop(a, id(r))));
  app.post(`${W}/conversations/:id/continue`, handle((r, a) => s.conversations.continueReply(a, id(r))));
  app.post(`${W}/conversations/:id/messages/:sub/retry`, handle((r, a) => s.conversations.retry(a, sub(r).id, sub(r).sub)));
  app.post(`${W}/conversations/:id/participants`, handle((r, a) => s.conversations.addParticipant(a, id(r), AddParticipantInput.parse(body(r)))));
  app.delete(`${W}/conversations/:id/participants/:slug`, handle((r, a) => { const p = Slug.parse(r.params); return s.conversations.removeParticipant(a, p.id, p.slug); }));
  app.post(`${W}/conversations/:id/link`, handle((r, a) => s.conversations.link(a, id(r), LinkConversationInput.parse(body(r)))));
  app.post(`${W}/conversations/:id/unlink`, handle((r, a) => s.conversations.unlink(a, id(r))));
  app.post(`${W}/conversations/:id/draft-project`, handle((r, a) => s.conversations.draftProject(a, id(r))));
  app.post(`${W}/conversations/:id/convert`, handle((r, a) => s.conversations.convert(a, id(r), ConvertConversationInput.parse(body(r)), s.projects.create)));

  /* Tarefas e agenda */
  app.get(`${W}/tasks`, handle((r, a) => s.tasks.list(a, WorkTaskQuery.parse(r.query ?? {}))));
  app.post(`${W}/tasks`, handle((r, a) => s.tasks.create(a, WorkTaskInput.parse(body(r)))));
  app.get(`${W}/tasks/:id`, handle((r, a) => s.tasks.get(a, id(r))));
  app.patch(`${W}/tasks/:id`, handle((r, a) => s.tasks.update(a, id(r), UpdateWorkTaskInput.parse(body(r)))));
  app.delete(`${W}/tasks/:id`, handle((r, a) => s.tasks.remove(a, id(r))));
  app.post(`${W}/tasks/:id/delegate`, handle((r, a) => s.tasks.delegate(a, id(r))));
  app.get(`${W}/calendar`, handle((r, a) => s.tasks.calendar(a, CalendarQuery.parse(r.query ?? {}))));

  /* Notificações */
  app.get(`${W}/notifications`, handle((r, a) => s.notifications.list(a, { unread: z.object({ unread: z.literal("1").optional() }).parse(r.query ?? {}).unread === "1" })));
  app.get(`${W}/notifications/count`, handle(async (_r, a) => ({ unread: await s.notifications.unreadCount(a) })));
  app.post(`${W}/notifications/read`, handle(async (r, a) => {
    const b = z.object({ ids: z.array(z.uuid()).max(200).optional(), all: z.boolean().optional() }).parse(body(r));
    await s.notifications.markRead(a, b.all ? "all" : (b.ids ?? []));
  }));
}
