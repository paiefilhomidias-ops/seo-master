import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { agentComms, type Tx } from "@seo-master/db";
import type { AgentCommDTO } from "@seo-master/contracts";
import type { CoreActor } from "./execute";

export type CommType = "share_result" | "request_info" | "forward_deliverable" | "request_review" | "report_problem" | "instruction";
export type CommInput = {
  projectId?: string | null;
  coreTaskId?: string | null;
  taskKey?: string | null;
  fromKind: "user" | "sigma" | "agent" | "system";
  fromSlug?: string | null;
  toSlug: string | null;
  type: CommType;
  subject: string;
  body: string;
  parentId?: string | null;
};

/** Limites anti-ciclo: profundidade de encadeamento e pedidos por entrega. */
export const COMMS_LIMITS = { maxHops: 3, maxRequestsPerOutput: 3, maxBody: 4_000 } as const;

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * Comunicação estruturada entre agentes, Sigma e usuário. Mensagens nunca
 * disparam execuções sozinhas: são entregues no contexto da próxima tarefa do
 * destinatário (que o Sigma ou o usuário agenda). Isso, mais o limite de
 * encadeamento e a deduplicação, impede conversas infinitas entre agentes.
 */
export class CommsBus {
  constructor(private readonly names: (slug: string) => string = (s) => s) {}

  async send(tx: Tx, actor: CoreActor, m: CommInput) {
    let hops = 0;
    if (m.parentId) {
      const [p] = await tx.select({ hops: agentComms.hops }).from(agentComms).where(and(eq(agentComms.id, m.parentId), eq(agentComms.workspaceId, actor.workspaceId)));
      hops = (p?.hops ?? 0) + 1;
    }
    if (hops > COMMS_LIMITS.maxHops) return null;
    const body = m.body.trim().slice(0, COMMS_LIMITS.maxBody);
    if (!body) return null;
    // Mesma mensagem ainda aberta: não duplica.
    const dup = await tx
      .select({ id: agentComms.id })
      .from(agentComms)
      .where(
        and(
          eq(agentComms.workspaceId, actor.workspaceId),
          m.projectId ? eq(agentComms.projectId, m.projectId) : isNull(agentComms.projectId),
          m.toSlug ? eq(agentComms.toSlug, m.toSlug) : isNull(agentComms.toSlug),
          eq(agentComms.type, m.type),
          eq(agentComms.body, body),
          inArray(agentComms.status, ["open", "delivered"]),
        ),
      )
      .limit(1);
    if (dup.length) return dup[0]!.id;
    const [r] = await tx
      .insert(agentComms)
      .values({
        workspaceId: actor.workspaceId,
        projectId: m.projectId ?? null,
        coreTaskId: m.coreTaskId ?? null,
        taskKey: m.taskKey ?? null,
        fromKind: m.fromKind,
        fromSlug: m.fromSlug ?? null,
        toSlug: m.toSlug,
        type: m.type,
        subject: m.subject.slice(0, 200),
        body,
        hops,
        parentId: m.parentId ?? null,
        createdBy: m.fromKind === "user" ? actor.userId : null,
      })
      .returning({ id: agentComms.id });
    return r!.id;
  }

  /**
   * Pedidos que um agente fez na entrega (campo `requests`). Destinatários
   * válidos: Sigma ou agentes autorizados no mesmo contexto; outros são
   * recusados e registrados como problema para o Sigma.
   */
  async fromAgentOutput(tx: Tx, actor: CoreActor, input: { fromSlug: string; projectId: string | null; taskKey?: string | null; coreTaskId?: string | null; requests: { to: string; type: "request_info" | "request_review" | "report_problem"; message: string }[]; allowed: Set<string>; parentId?: string | null }) {
    const ids: string[] = [];
    for (const r of input.requests.slice(0, COMMS_LIMITS.maxRequestsPerOutput)) {
      const toSigma = r.to === "sigma" || r.type === "report_problem";
      const valid = toSigma || (input.allowed.has(r.to) && r.to !== input.fromSlug);
      const id = await this.send(tx, actor, {
        projectId: input.projectId,
        taskKey: input.taskKey,
        coreTaskId: input.coreTaskId,
        fromKind: "agent",
        fromSlug: input.fromSlug,
        toSlug: valid && !toSigma ? r.to : null,
        type: valid ? r.type : "report_problem",
        subject: valid ? (r.type === "request_review" ? "Pedido de revisão" : r.type === "request_info" ? "Pedido de informação" : "Problema informado") : "Pedido a destinatário não autorizado",
        body: valid ? r.message : `Pedido a "${r.to}" recusado (fora da equipe autorizada): ${r.message}`,
        parentId: input.parentId,
      });
      if (id) ids.push(id);
    }
    return ids;
  }

  /** Mensagens abertas para um agente (no projeto, se houver). */
  async inbox(tx: Tx, workspaceId: string, toSlug: string, projectId: string | null) {
    return tx
      .select()
      .from(agentComms)
      .where(and(eq(agentComms.workspaceId, workspaceId), eq(agentComms.toSlug, toSlug), projectId ? eq(agentComms.projectId, projectId) : isNull(agentComms.projectId), eq(agentComms.status, "open")))
      .orderBy(agentComms.createdAt)
      .limit(20);
  }

  async markDelivered(tx: Tx, ids: string[]) {
    if (ids.length) await tx.update(agentComms).set({ status: "delivered", deliveredAt: new Date() }).where(inArray(agentComms.id, ids));
  }

  async resolve(tx: Tx, workspaceId: string, id: string) {
    const [r] = await tx.update(agentComms).set({ status: "resolved" }).where(and(eq(agentComms.id, id), eq(agentComms.workspaceId, workspaceId))).returning({ id: agentComms.id });
    return Boolean(r);
  }

  async list(tx: Tx, workspaceId: string, f: { projectId?: string; agentSlug?: string; limit?: number } = {}): Promise<AgentCommDTO[]> {
    const conds = [eq(agentComms.workspaceId, workspaceId)];
    if (f.projectId) conds.push(eq(agentComms.projectId, f.projectId));
    const rows = await tx.select().from(agentComms).where(and(...conds)).orderBy(desc(agentComms.createdAt)).limit(f.limit ?? 200);
    return rows
      .filter((r) => !f.agentSlug || r.fromSlug === f.agentSlug || r.toSlug === f.agentSlug)
      .map((r) => ({
        id: r.id,
        projectId: r.projectId,
        coreTaskId: r.coreTaskId,
        taskKey: r.taskKey,
        fromKind: r.fromKind,
        fromSlug: r.fromSlug,
        fromName: r.fromKind === "user" ? "Você" : r.fromKind === "sigma" ? "Sigma Agent" : r.fromKind === "system" ? "Sistema" : this.names(r.fromSlug ?? ""),
        toSlug: r.toSlug,
        toName: r.toSlug ? this.names(r.toSlug) : "Sigma / você",
        type: r.type,
        subject: r.subject,
        body: r.body,
        status: r.status,
        hops: r.hops,
        createdAt: iso(r.createdAt)!,
        deliveredAt: iso(r.deliveredAt),
      }));
  }
}
