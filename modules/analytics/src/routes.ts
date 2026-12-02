import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AnalyticsReportInput, CONTENT_FILTERS, ConnectionSettingsInput, DashboardQuery, PERIOD_PRESETS, PeriodInput } from "@seo-master/contracts";
import type { AnalyticsQueries } from "./queries";
import type { AnalyticsReports } from "./reports";
import { ANALYTICS_HTTP, AnalyticsError, type Actor, type AnalyticsService } from "./service";

const Id = z.object({ id: z.uuid() });
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Range = z.object({ from: Day, to: Day }).refine((r) => r.from <= r.to, { message: "Período inválido." });
const download = (reply: FastifyReply, name: string, type: string, body: string | Buffer) =>
  reply.header("content-type", type).header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).header("cache-control", "no-store").send(body);

/** API do YouTube Analytics (/api/analytics/*). Tokens e credenciais nunca saem do servidor. */
export function registerAnalyticsRoutes(app: FastifyInstance, deps: { service: AnalyticsService; queries: AnalyticsQueries; reports: AnalyticsReports; getActor: (req: FastifyRequest) => Actor; appPath?: string }) {
  const { service: s, queries: q, reports: r, getActor } = deps;
  const home = deps.appPath ?? "/metricas";
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos.", details: z.treeifyError(e) } });
    if (e instanceof AnalyticsError) return reply.code(ANALYTICS_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
    throw e;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, a: Actor) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const res = await fn(req, getActor(req));
        return res === undefined ? reply.code(204).send() : res;
      } catch (e) {
        return fail(reply, e);
      }
    };
  const id = (req: FastifyRequest) => Id.parse(req.params).id;
  const body = (req: FastifyRequest) => req.body ?? {};
  const P = "/analytics";
  const C = `${P}/connections/:id`;

  app.get(`${P}/status`, handle(async () => s.status()));
  // OAuth 2.0: o navegador é redirecionado ao Google e volta para o callback (mesma sessão).
  app.get(`${P}/oauth/start`, async (req, reply) => {
    try {
      const { revenue } = z.object({ revenue: z.enum(["0", "1"]).default("0") }).parse(req.query ?? {});
      return reply.redirect(await s.startAuthorization(getActor(req), { includeRevenue: revenue === "1" }));
    } catch (e) {
      return reply.redirect(`${home}?erro=${encodeURIComponent(e instanceof AnalyticsError ? e.message : "Não foi possível iniciar a conexão.")}`);
    }
  });
  app.get(`${P}/oauth/callback`, async (req, reply) => {
    const qs = z.object({ code: z.string().max(2_000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() }).parse(req.query ?? {});
    try {
      const res = await s.completeAuthorization(getActor(req), qs);
      return reply.redirect(`${home}?conectado=${res.id}${res.reconnected ? "&reconectado=1" : ""}`);
    } catch (e) {
      if (!(e instanceof AnalyticsError)) req.log.error({ err: e }, "falha no retorno da autorização do Google");
      return reply.redirect(`${home}?erro=${encodeURIComponent(e instanceof AnalyticsError ? e.message : "Falha inesperada ao conectar o canal.")}`);
    }
  });

  app.get(`${P}/connections`, handle((_req, a) => s.list(a)));
  app.get(C, handle((req, a) => s.get(a, id(req))));
  app.patch(C, handle((req, a) => s.updateSettings(a, id(req), ConnectionSettingsInput.parse(body(req)))));
  app.post(`${C}/sync`, handle((req, a) => s.sync(a, id(req))));
  app.post(`${C}/disconnect`, handle(async (req, a) => { await s.disconnect(a, id(req), z.object({ deleteData: z.boolean().default(false) }).parse(body(req))); }));
  app.get(`${C}/events`, handle((req, a) => s.events(a, id(req))));
  app.get(`${C}/jobs`, handle((req, a) => s.jobs(a, id(req))));

  app.post(`${C}/dashboard`, handle((req, a) => q.dashboard(a, id(req), DashboardQuery.parse(body(req)))));
  app.post(`${C}/videos`, handle((req, a) => q.videos(a, id(req), z.object({ period: PeriodInput, content: z.enum(CONTENT_FILTERS).default("all"), publishedFrom: Day.optional(), publishedTo: Day.optional(), search: z.string().max(200).optional() }).parse(body(req)))));
  app.post(`${C}/video`, handle((req, a) => { const b = z.object({ videoId: z.string().min(5).max(30), period: PeriodInput }).parse(body(req)); return q.video(a, id(req), b.videoId, b.period); }));
  app.post(`${C}/shorts`, handle((req, a) => q.shorts(a, id(req), z.object({ period: PeriodInput }).parse(body(req)).period)));
  app.post(`${C}/compare/periods`, handle((req, a) => q.comparePeriods(a, id(req), z.object({ content: z.enum(CONTENT_FILTERS).default("all"), a: Range, b: Range }).parse(body(req)))));
  app.post(`${C}/compare/videos`, handle((req, a) => q.compareVideos(a, id(req), z.object({ videoIds: z.array(z.string().min(5).max(30)).min(2).max(6), window: z.enum(["first7", "first28", "period"]).default("first28"), period: PeriodInput }).parse(body(req)))));
  app.post(`${P}/compare/channels`, handle((req, a) => q.compareChannels(a, z.object({ connectionIds: z.array(z.uuid()).min(2).max(6), period: PeriodInput, content: z.enum(CONTENT_FILTERS).default("all") }).parse(body(req)))));
  app.get(`${C}/history`, handle((req, a) => q.history(a, id(req))));
  app.get(`${C}/export.csv`, async (req, reply) => {
    try {
      const qs = z.object({ preset: z.enum(PERIOD_PRESETS).default("28"), from: Day.optional(), to: Day.optional(), content: z.enum(CONTENT_FILTERS).default("all") }).parse(req.query ?? {});
      const out = await r.dashboardCsv(getActor(req), id(req), { period: PeriodInput.parse({ preset: qs.preset, from: qs.from, to: qs.to }), content: qs.content });
      return download(reply, out.name, "text/csv; charset=utf-8", out.body);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get(`${P}/reports`, handle((req, a) => r.list(a, z.object({ connectionId: z.uuid().optional() }).parse(req.query ?? {}).connectionId)));
  app.post(`${P}/reports`, handle((req, a) => r.create(a, AnalyticsReportInput.parse(body(req)))));
  app.get(`${P}/reports/:id`, handle((req, a) => r.get(a, id(req))));
  app.delete(`${P}/reports/:id`, handle(async (req, a) => { await r.remove(a, id(req)); }));
  app.get(`${P}/reports/:id/csv`, async (req, reply) => {
    try {
      const out = await r.csv(getActor(req), id(req));
      return download(reply, out.name, "text/csv; charset=utf-8", out.body);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get(`${P}/reports/:id/pdf`, async (req, reply) => {
    try {
      const out = await r.pdf(getActor(req), id(req));
      return download(reply, out.name, "application/pdf", out.body);
    } catch (e) {
      return fail(reply, e);
    }
  });
}
