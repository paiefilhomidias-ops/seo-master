import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { asSystem, securityApprovals, type Database } from "@seo-master/db";
import { SENSITIVE_ACTIONS, type ApprovalDTO, type SensitiveAction } from "@seo-master/contracts";
import { SecurityError } from "./errors";

/** Validade de um pedido de aprovação (depois disso, é preciso pedir de novo). */
export const APPROVAL_MINUTES = 15;

export type ApprovalTarget = { targetType: string; targetId: string; summary: string; details: string[] };
export type ApprovalRow = typeof securityApprovals.$inferSelect;

const toDTO = (r: ApprovalRow): ApprovalDTO => ({
  id: r.id, action: r.action, targetType: r.targetType, targetId: r.targetId, summary: r.summary, details: Array.isArray(r.details) ? (r.details as string[]) : [],
  status: r.status, requiresPassword: r.requiresPassword, expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null, executedAt: r.executedAt?.toISOString() ?? null, result: r.result,
});

/**
 * Aprovação de operações sensíveis: o servidor DESCREVE a ação (o que, qual alvo, consequências),
 * o titular aprova (com senha quando exigido) e só então a operação roda — uma única vez, presa
 * ao mesmo usuário, ação e alvo. Pedido, decisão e resultado ficam registrados.
 */
export class ApprovalService {
  constructor(private readonly db: Database) {}

  async create(userId: string, workspaceId: string | null, action: SensitiveAction, t: ApprovalTarget, requiresPassword: boolean) {
    const [row] = await asSystem(this.db, (tx) =>
      tx.insert(securityApprovals).values({
        userId, workspaceId, action, targetType: t.targetType, targetId: t.targetId, summary: t.summary.slice(0, 500), details: t.details.slice(0, 12).map((d) => d.slice(0, 300)),
        requiresPassword, expiresAt: new Date(Date.now() + APPROVAL_MINUTES * 60_000),
      }).returning(),
    );
    return toDTO(row!);
  }

  private async row(userId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SecurityError("not_found", "Aprovação não encontrada.");
    const [r] = await asSystem(this.db, (tx) => tx.select().from(securityApprovals).where(and(eq(securityApprovals.id, id), eq(securityApprovals.userId, userId))));
    if (!r) throw new SecurityError("not_found", "Aprovação não encontrada.");
    return r;
  }

  async get(userId: string, id: string) {
    return toDTO(await this.row(userId, id));
  }

  async list(userId: string, limit = 50) {
    await this.expire();
    const rows = await asSystem(this.db, (tx) => tx.select().from(securityApprovals).where(eq(securityApprovals.userId, userId)).orderBy(desc(securityApprovals.createdAt)).limit(limit));
    return rows.map(toDTO);
  }

  /** Aprova um pedido pendente. `checkPassword` só é chamado quando o pedido exige senha. */
  async confirm(userId: string, id: string, checkPassword: () => Promise<void>) {
    const r = await this.row(userId, id);
    if (r.status !== "pending") throw new SecurityError("conflict", "Este pedido já foi decidido.");
    if (r.expiresAt.getTime() < Date.now()) {
      await this.setStatus(id, "expired");
      throw new SecurityError("conflict", "O pedido expirou. Repita a operação.");
    }
    if (r.requiresPassword) await checkPassword();
    const [u] = await asSystem(this.db, (tx) =>
      tx.update(securityApprovals).set({ status: "approved", decidedAt: new Date() }).where(and(eq(securityApprovals.id, id), eq(securityApprovals.status, "pending"))).returning(),
    );
    if (!u) throw new SecurityError("conflict", "Este pedido já foi decidido.");
    return toDTO(u);
  }

  async reject(userId: string, id: string) {
    const r = await this.row(userId, id);
    if (r.status !== "pending") throw new SecurityError("conflict", "Este pedido já foi decidido.");
    const [u] = await asSystem(this.db, (tx) => tx.update(securityApprovals).set({ status: "rejected", decidedAt: new Date() }).where(and(eq(securityApprovals.id, id), eq(securityApprovals.status, "pending"))).returning());
    return toDTO(u ?? r);
  }

  /**
   * Reserva a execução de uma aprovação: só uma vez (marca executedAt atomicamente), só para o
   * mesmo usuário, ação e alvo, e dentro do prazo. Devolve null se não servir.
   */
  async claim(userId: string, id: string, action: SensitiveAction, targetId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [r] = await asSystem(this.db, (tx) =>
      tx.update(securityApprovals).set({ executedAt: new Date() })
        .where(and(
          eq(securityApprovals.id, id), eq(securityApprovals.userId, userId), eq(securityApprovals.action, action), eq(securityApprovals.targetId, targetId),
          eq(securityApprovals.status, "approved"), isNull(securityApprovals.executedAt), sql`${securityApprovals.expiresAt} > now()`,
        ))
        .returning(),
    );
    return r ?? null;
  }

  async finish(id: string, ok: boolean, result: string) {
    await asSystem(this.db, (tx) => tx.update(securityApprovals).set({ status: ok ? "executed" : "failed", result: result.slice(0, 500) }).where(eq(securityApprovals.id, id)));
  }

  private async setStatus(id: string, status: ApprovalRow["status"]) {
    await asSystem(this.db, (tx) => tx.update(securityApprovals).set({ status }).where(eq(securityApprovals.id, id)));
  }

  async expire() {
    await asSystem(this.db, (tx) =>
      tx.update(securityApprovals).set({ status: "expired" }).where(and(sql`${securityApprovals.status} in ('pending', 'approved')`, isNull(securityApprovals.executedAt), lt(securityApprovals.expiresAt, new Date()))),
    );
  }

  /** Retenção: o histórico de aprovações fica 1 ano. */
  async purge() {
    await asSystem(this.db, (tx) => tx.delete(securityApprovals).where(lt(securityApprovals.createdAt, sql`now() - interval '365 days'`)));
  }
}

/** Uma rota protegida: método + padrão da rota (como registrado no Fastify) e como descrever o alvo. */
export type ProtectedRoute = {
  method: "DELETE" | "POST" | "PUT" | "PATCH";
  url: string;
  action: SensitiveAction;
  /** Pede a senha na aprovação (quando o usuário tem senha). */
  password?: boolean;
  /** Só protege quando a condição vale (ex.: só a exclusão dos dados, não a pausa). */
  when?: (req: FastifyRequest) => boolean;
  /** Descreve o alvo; null = alvo inexistente ou de outro usuário (a rota responde 404 normalmente). */
  describe: (req: FastifyRequest, who: { userId: string; workspaceId: string }) => Promise<ApprovalTarget | null>;
};

export type ApprovalGuardDeps = {
  service: ApprovalService;
  routes: ProtectedRoute[];
  who: (req: FastifyRequest) => { userId: string; workspaceId: string } | null;
  hasPassword: (userId: string) => Promise<boolean>;
  record?: (userId: string, kind: "approval_requested" | "approval_executed" | "approval_failed", detail: string, req: FastifyRequest) => Promise<void> | void;
};

declare module "fastify" {
  interface FastifyRequest {
    approvalId?: string;
  }
}

/**
 * Guarda de aprovação no servidor (não depende da interface): sem `x-approval-id` válido, a
 * operação NÃO roda — responde 428 `approval_required` com a descrição. Com uma aprovação
 * aprovada para o mesmo alvo, roda uma vez e registra o resultado.
 */
export function registerApprovalGuard(api: FastifyInstance, d: ApprovalGuardDeps) {
  const key = (m: string, u: string) => `${m} ${u}`;
  const table = new Map(d.routes.map((r) => [key(r.method, r.url), r]));
  api.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    if (reply.sent) return;
    const route = table.get(key(req.method, req.routeOptions.url ?? ""));
    if (!route || (route.when && !route.when(req))) return;
    const who = d.who(req);
    if (!who) return;
    const target = await route.describe(req, who);
    if (!target) return;
    const header = req.headers["x-approval-id"];
    const id = typeof header === "string" ? header : undefined;
    if (id) {
      const claimed = await d.service.claim(who.userId, id, route.action, target.targetId);
      if (claimed) {
        req.approvalId = claimed.id;
        return;
      }
    }
    const approval = await d.service.create(who.userId, who.workspaceId, route.action, target, Boolean(route.password) && (await d.hasPassword(who.userId)));
    await d.record?.(who.userId, "approval_requested", `${SENSITIVE_ACTIONS[route.action]}: ${target.summary}`, req);
    return reply.code(428).send({
      error: {
        code: "approval_required",
        message: id ? "A aprovação informada não vale para esta operação (expirada, já usada ou de outro alvo). Confirme de novo." : "Esta operação precisa da sua aprovação.",
        details: { approval },
      },
    });
  });
  api.addHook("onResponse", async (req, reply) => {
    if (!req.approvalId) return;
    const ok = reply.statusCode < 400;
    await d.service.finish(req.approvalId, ok, ok ? `Concluída (HTTP ${reply.statusCode}).` : `Falhou (HTTP ${reply.statusCode}).`).catch(() => undefined);
    const who = d.who(req);
    if (who) await Promise.resolve(d.record?.(who.userId, ok ? "approval_executed" : "approval_failed", `HTTP ${reply.statusCode}`, req)).catch(() => undefined);
  });
}
