import { and, eq, sql } from "drizzle-orm";
import { priceOf, type AIUsage } from "@seo-master/ai";
import { asSystem, creditLedger, usageEvents, workspaces, type Database, type Tx } from "@seo-master/db";

/* =====================================================================
 * Créditos e planos.
 *  - Contratar um agente: gratuito (não envolve créditos).
 *  - Utilizar um agente: cada chamada de IA consome créditos do workspace.
 *  - Consumo de IA: medido em tokens e convertido em créditos.
 * 1 crédito = US$ 0,01 de custo de IA (preço de referência do modelo).
 * ===================================================================== */

export type PlanId = "free" | "creator" | "studio";

export const PLANS: Record<PlanId, { name: string; monthlyCredits: number; maxActiveAgents: number }> = {
  free: { name: "Gratuito", monthlyCredits: 1_000, maxActiveAgents: 10 },
  creator: { name: "Criador", monthlyCredits: 10_000, maxActiveAgents: 30 },
  studio: { name: "Estúdio", monthlyCredits: 50_000, maxActiveAgents: 100 },
};

/** Créditos de uma chamada, pelo preço do modelo efetivamente usado. */
export function creditsFor(usage: { inputTokens: number; outputTokens: number; model?: string }) {
  if (!usage.inputTokens && !usage.outputTokens) return 0;
  const price = priceOf(usage.model ?? "");
  const usd = (usage.inputTokens / 1e6) * price.inputPerM + (usage.outputTokens / 1e6) * price.outputPerM;
  return Math.max(1, Math.ceil(usd * 100));
}

/** Estimativa de créditos para uma quantidade de tokens num modelo (exibição). */
export function estimateCredits(model: string, inputTokens: number, outputTokens: number) {
  return creditsFor({ model, inputTokens, outputTokens });
}

export class InsufficientCreditsError extends Error {
  readonly code = "insufficient_credits" as const;
  constructor(readonly balance: number) {
    super("Créditos insuficientes. Aguarde a renovação mensal ou mude de plano para continuar usando os agentes.");
  }
}

export type ChargeMeta = {
  purpose: string;
  refType?: string;
  refId?: string;
  agentSlug?: string | null;
  hireId?: string | null;
  /** Tarefa do Sigma associada ao consumo. */
  taskKey?: string | null;
};

/** Interface usada pelos módulos (Idea Studio, Sigma, agentes) para medir e cobrar o uso de IA. */
export interface CreditGate {
  assertCanSpend(tx: Tx, workspaceId: string): Promise<void>;
  charge(tx: Tx, actor: { userId: string; workspaceId: string }, usage: AIUsage, meta: ChargeMeta): Promise<number>;
  /** Créditos já consumidos hoje por um agente contratado (limites do agente). */
  hireUsageToday(tx: Tx, hireId: string): Promise<number>;
}

export class CreditService implements CreditGate {
  constructor(private readonly db: Database) {}

  async balance(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
      .from(creditLedger)
      .where(eq(creditLedger.workspaceId, workspaceId));
    return row?.total ?? 0;
  }

  async planOf(tx: Tx, workspaceId: string) {
    const [ws] = await tx.select({ plan: workspaces.plan }).from(workspaces).where(eq(workspaces.id, workspaceId));
    const id = (ws?.plan ?? "free") as PlanId;
    return { id, ...(PLANS[id] ?? PLANS.free) };
  }

  /** Concessão mensal do plano (idempotente por mês). Executada pelo sistema. */
  async ensureMonthlyGrant(workspaceId: string, now = new Date()) {
    const key = `grant:${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    await asSystem(this.db, async (tx) => {
      const plan = await this.planOf(tx, workspaceId);
      await tx
        .insert(creditLedger)
        .values({ workspaceId, delta: plan.monthlyCredits, reason: "grant", description: `Créditos mensais do plano ${plan.name}`, idempotencyKey: key })
        .onConflictDoNothing();
    });
  }

  async assertCanSpend(tx: Tx, workspaceId: string) {
    const balance = await this.balance(tx, workspaceId);
    if (balance <= 0) throw new InsufficientCreditsError(balance);
  }

  /** Registra o consumo (tokens) e debita os créditos correspondentes, na mesma transação. */
  async charge(tx: Tx, actor: { userId: string; workspaceId: string }, usage: AIUsage, meta: ChargeMeta) {
    const credits = creditsFor(usage);
    const [event] = await tx
      .insert(usageEvents)
      .values({
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        provider: usage.provider,
        model: usage.model,
        purpose: meta.purpose,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        refType: meta.refType ?? null,
        refId: meta.refId ?? null,
        agentSlug: meta.agentSlug ?? null,
        hireId: meta.hireId ?? null,
        taskKey: meta.taskKey ?? null,
        credits,
      })
      .returning({ id: usageEvents.id });
    if (credits > 0) {
      await tx.insert(creditLedger).values({
        workspaceId: actor.workspaceId,
        delta: -credits,
        reason: "usage",
        description: meta.purpose,
        usageEventId: event!.id,
        createdBy: actor.userId,
      });
    }
    return credits;
  }

  /** Consumo do mês corrente (para painéis). */
  /** Créditos consumidos hoje por um agente contratado (limite diário). */
  async hireUsageToday(tx: Tx, hireId: string, now = new Date()) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const [row] = await tx
      .select({ credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
      .from(usageEvents)
      .where(and(eq(usageEvents.hireId, hireId), sql`${usageEvents.createdAt} >= ${start}`));
    return row?.credits ?? 0;
  }

  async monthUsage(tx: Tx, workspaceId: string, now = new Date()) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [row] = await tx
      .select({ credits: sql<number>`coalesce(sum(${usageEvents.credits}), 0)::int` })
      .from(usageEvents)
      .where(and(eq(usageEvents.workspaceId, workspaceId), sql`${usageEvents.createdAt} >= ${start.toISOString()}`));
    return row?.credits ?? 0;
  }
}
