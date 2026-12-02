import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AddChannelInput, OwnerMetricsInput, ReportInput, SPY_LIMITS, SuggestCompetitorsInput, UpdateChannelInput } from "@seo-master/contracts";
import { SPY_HTTP, SpyError, type Actor, type SpyService } from "./service";

const Id = z.object({ id: z.uuid() });

/** API do SpySEO (/api/spyseo/*). */
export function registerSpyRoutes(app: FastifyInstance, deps: { service: SpyService; getActor: (req: FastifyRequest) => Actor }) {
  const { service: s, getActor } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof SpyError) return reply.code(SPY_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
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
  const P = "/spyseo";
  const Ids = z.object({ channelIds: z.array(z.uuid()).min(1).max(SPY_LIMITS.channelsPerReport) });

  app.get(`${P}/quota`, handle((_r, a) => s.quota(a)));
  app.get(`${P}/channels`, handle((r, a) => { const q = z.object({ archived: z.literal("1").optional(), category: z.string().max(80).optional() }).parse(r.query ?? {}); return s.list(a, { archived: q.archived === "1", category: q.category }); }));
  app.get(`${P}/categories`, handle((_r, a) => s.categories(a)));
  app.post(`${P}/channels`, handle((r, a) => s.add(a, AddChannelInput.parse(body(r)))));
  app.get(`${P}/channels/:id`, handle((r, a) => s.get(a, id(r))));
  app.patch(`${P}/channels/:id`, handle((r, a) => s.update(a, id(r), UpdateChannelInput.parse(body(r)))));
  app.delete(`${P}/channels/:id`, handle(async (r, a) => { await s.remove(a, id(r)); }));
  app.post(`${P}/channels/:id/sync`, handle((r, a) => s.sync(a, id(r))));
  app.post(`${P}/channels/:id/top-videos`, handle((r, a) => s.fetchTopVideos(a, id(r))));
  app.post(`${P}/channels/:id/owner-metrics/import`, handle((r, a) => s.importOwnerMetrics(a, id(r))));
  app.post(`${P}/channels/:id/owner-metrics`, handle((r, a) => s.addOwnerMetrics(a, id(r), OwnerMetricsInput.parse(body(r)))));
  app.get(`${P}/channels/:id/videos`, handle((r, a) => s.videos(a, id(r), z.object({ sort: z.enum(["recent", "views", "perDay"]).default("recent") }).parse(r.query ?? {}).sort)));
  app.get(`${P}/channels/:id/snapshots`, handle((r, a) => s.snapshots(a, id(r))));
  app.get(`${P}/channels/:id/events`, handle((r, a) => s.events(a, id(r))));
  app.get(`${P}/channels/:id/periods`, handle((r, a) => s.periods(a, id(r), z.object({ days: z.coerce.number().int().refine((d) => [1, 7, 30, 90].includes(d)).default(30) }).parse(r.query ?? {}).days)));
  app.get(`${P}/videos/:id/history`, handle((r, a) => s.videoHistory(a, id(r))));
  app.get(`${P}/events`, handle((_r, a) => s.events(a)));
  app.get(`${P}/jobs`, handle((_r, a) => s.jobs(a)));
  app.post(`${P}/suggest`, handle((r, a) => s.suggest(a, SuggestCompetitorsInput.parse(body(r)))));
  app.get(`${P}/criteria/:id`, handle((r, a) => s.criteriaFromChannel(a, id(r))));
  app.post(`${P}/compare`, handle((r, a) => s.compare(a, Ids.parse(body(r)).channelIds)));
  app.get(`${P}/reports`, handle((r, a) => s.reports(a, z.object({ kind: z.string().max(20).optional(), channelId: z.uuid().optional() }).parse(r.query ?? {}))));
  app.post(`${P}/reports`, handle((r, a) => s.createReport(a, ReportInput.parse(body(r)))));
  app.get(`${P}/reports/:id`, handle((r, a) => s.report(a, id(r))));
  app.delete(`${P}/reports/:id`, handle(async (r, a) => { await s.deleteReport(a, id(r)); }));
  app.get(`${P}/reports/:id/markdown`, async (req, reply) => {
    try {
      const md = await s.reportMarkdown(getActor(req), id(req));
      return reply.header("content-type", "text/markdown; charset=utf-8").header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(md.name)}`).send(md.body);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post(`${P}/reports/:id/project`, handle((r, a) => s.reportToProject(a, id(r), z.object({ projectId: z.uuid() }).parse(body(r)).projectId)));
  app.post(`${P}/reports/:id/knowledge`, handle(async (r, a) => { await s.reportToKnowledge(a, id(r), z.object({ libraryId: z.uuid() }).parse(body(r)).libraryId); return { ok: true }; }));
  app.post(`${P}/sigma`, handle((r, a) => { const b = Ids.extend({ request: z.string().trim().min(3).max(1_000) }).parse(body(r)); return s.askSigma(a, b); }));
}
