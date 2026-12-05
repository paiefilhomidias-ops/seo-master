import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AddCampaignResult, CreateMktAnalysis, CreateMktCampaign, CreateMktCompetitor, CreateMktCost, CreateMktReport, DecideAction, DecideRecommendation, UpdateAdminAccessInput, MktPeriodInput, ReviseCampaign, SaveCampaignVersion,
  SendMktMessage, UpdateMktCampaign, UpdateMktCompetitor, UpdateMktSettings, type MktPermission,
} from "@seo-master/contracts";
import type { PlatformAdmins, VerifiedAdmin } from "./admins";
import { MKT_HTTP, MktError } from "./errors";
import type { MarketingService } from "./service";

const Id = z.object({ id: z.string().uuid() });

/**
 * Rotas do Marketing AI e do Admin Panel. TODA rota verifica no backend que a sessão é de um
 * administrador da plataforma (e a permissão específica, quando houver) antes de qualquer leitura.
 */
export function registerMarketingRoutes(app: FastifyInstance, deps: { service: MarketingService; admins: PlatformAdmins; getUserId: (req: FastifyRequest) => string }) {
  const { service: s, admins } = deps;
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ error: { code: "validation_error", message: e.issues[0]?.message ?? "Dados inválidos." } });
    if (e instanceof MktError) return reply.code(MKT_HTTP[e.code]).send({ error: { code: e.code, message: e.message } });
    throw e;
  };
  const handle =
    <T>(fn: (req: FastifyRequest, a: VerifiedAdmin, reply: FastifyReply) => Promise<T>, perm?: MktPermission) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const a = await admins.require(deps.getUserId(req), perm);
        const res = await fn(req, a, reply);
        return res === undefined ? reply.code(204).send() : res;
      } catch (e) {
        return fail(reply, e);
      }
    };
  const id = (req: FastifyRequest) => Id.parse(req.params).id;
  const body = (req: FastifyRequest) => req.body ?? {};
  const period = (req: FastifyRequest) => MktPeriodInput.parse(req.query ?? {});
  const M = "/marketing";

  /* Admin Panel */
  app.get("/admin/summary", handle((_r, a) => s.summary(a)));
  app.get("/admin/decisions", handle(() => s.decisions(100)));
  app.get("/admin/audit", handle(async (req) => s.auditLog(z.object({ before: z.string().datetime().optional() }).parse(req.query ?? {}).before)));
  app.get("/admin/admins", handle(() => admins.list()));
  // Promover conta comum a administrador NÃO existe na API: só pela linha de comando do servidor.
  app.put("/admin/admins/:userId", handle(async (req, a) => {
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.params);
    const i = UpdateAdminAccessInput.parse(body(req));
    return admins.updateAccess(a, userId, i.role, i.permissions as Partial<Record<MktPermission, boolean>>, i.reason);
  }));
  app.delete("/admin/admins/:userId", handle(async (req, a) => void (await admins.revoke(a, z.object({ userId: z.string().uuid() }).parse(req.params).userId))));

  /* Indicadores */
  app.get(`${M}/overview`, handle(async (req) => s.metrics.overview(period(req), await s.settings())));
  app.get(`${M}/behavior`, handle(async (req, a) => {
    const r = await s.metrics.behavior(period(req));
    await s.audit(a, "behavior.view", `Comportamento agregado consultado (${r.period.from} a ${r.period.to})`);
    return r;
  }));
  app.get(`${M}/financial`, handle(async (req, a) => {
    const r = await s.metrics.financial(period(req), await s.settings());
    await s.audit(a, "financial.view", `Dados financeiros consultados (${r.period.from} a ${r.period.to})`);
    return r;
  }, "financial"));

  /* Configurações, custos e memória */
  app.get(`${M}/settings`, handle(() => s.settings()));
  app.patch(`${M}/settings`, handle((req, a) => s.updateSettings(a, UpdateMktSettings.parse(body(req)))));
  app.get(`${M}/costs`, handle(() => s.costs(), "financial"));
  app.post(`${M}/costs`, handle(async (req, a) => ({ id: await s.addCost(a, CreateMktCost.parse(body(req))) }), "financial"));
  app.delete(`${M}/costs/:id`, handle(async (req, a) => void (await s.removeCost(a, id(req))), "financial"));
  app.get(`${M}/memory`, handle((_r, a) => s.memory(a)));
  app.delete(`${M}/memory/:id`, handle(async (req, a) => void (await s.forget(a, id(req)))));

  /* Chat */
  app.get(`${M}/conversations`, handle((_r, a) => s.conversations(a)));
  app.post(`${M}/conversations`, handle(async (_r, a) => ({ id: await s.createConversation(a) })));
  app.patch(`${M}/conversations/:id`, handle(async (req, a) => void (await s.renameConversation(a, id(req), z.object({ title: z.string().trim().min(1).max(120) }).parse(body(req)).title))));
  app.delete(`${M}/conversations/:id`, handle(async (req, a) => void (await s.archiveConversation(a, id(req)))));
  app.get(`${M}/conversations/:id/messages`, handle((req, a) => s.messages(a, id(req))));
  app.post(`${M}/conversations/:id/messages`, handle(async (req, a) => ({ id: await s.send(a, id(req), SendMktMessage.parse(body(req)).content) })));

  /* Análises, recomendações e ações */
  app.get(`${M}/analyses`, handle(() => s.analyses()));
  app.post(`${M}/analyses`, handle(async (req, a) => ({ id: await s.createAnalysis(a, CreateMktAnalysis.parse(body(req))) })));
  app.get(`${M}/analyses/:id`, handle((req) => s.analysis(id(req))));
  app.get(`${M}/recommendations`, handle((req) => s.recommendations(z.object({ status: z.enum(["open", "accepted", "dismissed", "done"]).optional() }).parse(req.query ?? {}))));
  app.post(`${M}/recommendations/:id/decision`, handle(async (req, a) => {
    const d = DecideRecommendation.parse(body(req));
    await s.decideRecommendation(a, id(req), d.status, d.note);
  }, "decisions"));
  app.get(`${M}/actions`, handle((req) => s.actions(z.object({ status: z.enum(["pending", "approved", "rejected", "cancelled"]).optional() }).parse(req.query ?? {}))));
  app.post(`${M}/actions/:id/decision`, handle(async (req, a) => {
    const d = DecideAction.parse(body(req));
    await s.decideAction(a, id(req), d.decision, d.note);
  }, "decisions"));
  app.post(`${M}/actions/:id/cancel`, handle(async (req, a) => void (await s.cancelAction(a, id(req))), "decisions"));

  /* Campanhas */
  app.get(`${M}/campaigns`, handle(() => s.campaigns()));
  app.post(`${M}/campaigns`, handle(async (req, a) => ({ id: await s.createCampaign(a, CreateMktCampaign.parse(body(req))) }), "campaigns"));
  app.get(`${M}/campaigns/:id`, handle((req) => s.campaign(id(req))));
  app.patch(`${M}/campaigns/:id`, handle(async (req, a) => void (await s.updateCampaign(a, id(req), UpdateMktCampaign.parse(body(req)))), "campaigns"));
  app.post(`${M}/campaigns/:id/versions`, handle(async (req, a) => {
    const v = SaveCampaignVersion.parse(body(req));
    return { version: await s.saveVersion(a, id(req), v.content, v.note) };
  }, "campaigns"));
  app.post(`${M}/campaigns/:id/restore`, handle(async (req, a) => ({ version: await s.restoreVersion(a, id(req), z.object({ version: z.number().int().min(1) }).parse(body(req)).version) }), "campaigns"));
  app.post(`${M}/campaigns/:id/revise`, handle(async (req, a) => void (await s.reviseCampaign(a, id(req), ReviseCampaign.parse(body(req)).instructions)), "campaigns"));
  app.post(`${M}/campaigns/:id/results`, handle(async (req, a) => void (await s.addResult(a, id(req), AddCampaignResult.parse(body(req)))), "campaigns"));
  app.delete(`${M}/campaigns/:id/results/:resultId`, handle(async (req, a) => {
    const p = z.object({ id: z.string().uuid(), resultId: z.string().uuid() }).parse(req.params);
    await s.removeResult(a, p.id, p.resultId);
  }, "campaigns"));
  app.post(`${M}/campaigns/:id/launch`, handle(async (req, a) => {
    const i = z.object({ kind: z.enum(["send_campaign", "publish_content"]), details: z.string().trim().min(3).max(2000) }).parse(body(req));
    return { actionId: await s.requestLaunch(a, id(req), i.kind, i.details) };
  }, "campaigns"));

  /* Concorrentes */
  app.get(`${M}/competitors`, handle(() => s.competitors()));
  app.post(`${M}/competitors`, handle(async (req, a) => ({ id: await s.addCompetitor(a, CreateMktCompetitor.parse(body(req))) }), "competitors"));
  app.patch(`${M}/competitors/:id`, handle(async (req, a) => void (await s.updateCompetitor(a, id(req), UpdateMktCompetitor.parse(body(req)))), "competitors"));
  app.delete(`${M}/competitors/:id`, handle(async (req, a) => void (await s.removeCompetitor(a, id(req))), "competitors"));
  app.post(`${M}/competitors/:id/research`, handle(async (req, a) => ({ id: await s.researchCompetitor(a, id(req)) }), "competitors"));
  app.get(`${M}/competitors/:id/history`, handle((req) => s.competitorHistory(id(req))));

  /* Relatórios */
  app.get(`${M}/reports`, handle(() => s.reports()));
  app.post(`${M}/reports`, handle(async (req, a) => {
    const i = CreateMktReport.parse(body(req));
    return { id: await s.createReport(a, i.kind, i.from, i.to) };
  }));
  app.get(`${M}/reports/:id`, handle(async (req, a) => {
    const r = await s.report(id(req));
    await s.audit(a, "report.view", r.title, { type: "report", id: r.id });
    return r;
  }));
  app.get(`${M}/reports/:id/export`, handle(async (req, a, reply) => {
    const { format } = z.object({ format: z.enum(["md", "csv"]).default("md") }).parse(req.query ?? {});
    const r = await s.report(id(req));
    const text = format === "md" ? s.reportMarkdown(r) : s.reportCsv(r);
    await s.audit(a, "report.export", `${r.title} (${format.toUpperCase()})`, { type: "report", id: r.id });
    const name = `marketing-ai-${r.kind}-${r.period.from}_${r.period.to}.${format}`;
    return reply.header("content-type", format === "md" ? "text/markdown; charset=utf-8" : "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}"`).send(text);
  }));
}
