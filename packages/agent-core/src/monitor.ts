import { and, desc, eq, gte, sql } from "drizzle-orm";
import { MODEL_CATALOG, PROVIDERS, type ProviderHealth } from "@seo-master/ai";
import { SYSTEM_AGENTS, TOOL_CATALOG, type AgentDefinition, type HireSettings } from "@seo-master/agents";
import { agentRuns, type Tx } from "@seo-master/db";
import type { AgentIdentityDTO, AgentRunDTO, CoreStatsDTO, ProviderStatusDTO } from "@seo-master/contracts";
import { pickModels } from "./execute";

const iso = (d: Date | string) => new Date(d).toISOString();
type RunRow = typeof agentRuns.$inferSelect;

export function runDTO(r: RunRow, name: (slug: string) => string): AgentRunDTO {
  return {
    id: r.id,
    agentSlug: r.agentSlug,
    agentName: name(r.agentSlug),
    agentKind: r.agentKind,
    module: r.module,
    purpose: r.purpose,
    refType: r.refType,
    refId: r.refId,
    taskKey: r.taskKey,
    status: r.status,
    provider: r.provider,
    requestedModel: r.requestedModel,
    model: r.model,
    fallbackUsed: r.fallbackUsed,
    tools: r.tools,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    credits: r.credits,
    costUsd: r.costMicroUsd / 1e6,
    attempts: r.attempts,
    durationMs: r.durationMs,
    errorCode: r.errorCode,
    error: r.error,
    outputSummary: r.outputSummary,
    reused: false,
    createdAt: iso(r.createdAt),
  };
}

const agg = {
  runs: sql<number>`count(*)::int`,
  succeeded: sql<number>`count(*) filter (where ${agentRuns.status} = 'succeeded')::int`,
  failed: sql<number>`count(*) filter (where ${agentRuns.status} = 'failed')::int`,
  inputTokens: sql<number>`coalesce(sum(${agentRuns.inputTokens}),0)::int`,
  outputTokens: sql<number>`coalesce(sum(${agentRuns.outputTokens}),0)::int`,
  credits: sql<number>`coalesce(sum(${agentRuns.credits}),0)::int`,
  cost: sql<number>`coalesce(sum(${agentRuns.costMicroUsd}),0)::bigint`,
  avgDuration: sql<number>`coalesce(avg(${agentRuns.durationMs}) filter (where ${agentRuns.status} = 'succeeded'),0)::int`,
};
const toAgg = (r: { runs: number; succeeded: number; failed: number; inputTokens: number; outputTokens: number; credits: number; cost: number | string; avgDuration: number }) => ({
  runs: r.runs,
  succeeded: r.succeeded,
  failed: r.failed,
  inputTokens: r.inputTokens,
  outputTokens: r.outputTokens,
  credits: r.credits,
  costUsd: Number(r.cost) / 1e6,
  avgDurationMs: r.avgDuration,
});

/** Consultas de monitoramento (base para o painel administrativo e o controle de créditos). */
export async function coreStats(tx: Tx, workspaceId: string, days: number, name: (slug: string) => string): Promise<CoreStatsDTO> {
  const since = new Date(Date.now() - days * 86_400_000);
  const where = and(eq(agentRuns.workspaceId, workspaceId), gte(agentRuns.createdAt, since));
  const [totals] = await tx.select(agg).from(agentRuns).where(where);
  const byModule = await tx.select({ module: agentRuns.module, ...agg }).from(agentRuns).where(where).groupBy(agentRuns.module);
  const byAgent = await tx.select({ agentSlug: agentRuns.agentSlug, ...agg }).from(agentRuns).where(where).groupBy(agentRuns.agentSlug);
  const byModel = await tx.select({ model: sql<string>`coalesce(${agentRuns.model}, ${agentRuns.requestedModel}, 'desconhecido')`, ...agg }).from(agentRuns).where(where).groupBy(sql`1`);
  const byDay = await tx.select({ day: sql<string>`to_char(${agentRuns.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, ...agg }).from(agentRuns).where(where).groupBy(sql`1`).orderBy(sql`1`);
  const errors = await tx.select().from(agentRuns).where(and(where, eq(agentRuns.status, "failed"))).orderBy(desc(agentRuns.createdAt)).limit(20);
  return {
    days,
    totals: toAgg(totals!),
    byModule: byModule.map((r) => ({ module: r.module, ...toAgg(r) })).sort((a, b) => b.runs - a.runs),
    byAgent: byAgent.map((r) => ({ agentSlug: r.agentSlug, agentName: name(r.agentSlug), ...toAgg(r) })).sort((a, b) => b.runs - a.runs),
    byModel: byModel.map((r) => ({ model: r.model, ...toAgg(r) })).sort((a, b) => b.runs - a.runs),
    byDay: byDay.map((r) => ({ day: r.day, ...toAgg(r) })),
    recentErrors: errors.map((e) => ({ id: e.id, agentName: name(e.agentSlug), module: e.module, errorCode: e.errorCode, error: e.error, createdAt: iso(e.createdAt) })),
  };
}

/** Situação real de cada provedor: integrado, configurado, saúde em execução. */
export function providerStatus(health: ProviderHealth, configured: Record<string, boolean>): ProviderStatusDTO[] {
  return PROVIDERS.map((p) => {
    const isConfigured = Boolean(configured[p.id]);
    const h = health.status(p.id);
    const available = p.integrated && isConfigured && h.state !== "down";
    const note = !p.integrated ? p.note : !isConfigured ? `${p.note} Credencial ausente: defina ${p.envKey} no servidor.` : h.state === "down" ? `Indisponível após falhas seguidas: ${h.lastError ?? ""}` : p.note;
    return {
      id: p.id,
      name: p.name,
      capabilities: p.capabilities,
      integrated: p.integrated,
      configured: isConfigured,
      available,
      note,
      health: h,
      models: MODEL_CATALOG.filter((m) => m.provider === p.catalogName).map((m) => ({ id: m.id, label: m.label, available: available && m.implemented })),
    };
  });
}

/** Identidade completa de um agente como o Agent Core a usa na execução. */
export function identityDTO(
  a: { def: AgentDefinition & { icon?: string }; hireId: string | null; status: "active" | "inactive" | "not_hired" | "system"; settings: HireSettings; avatarFileId: string | null; knowledgeFiles: number },
  usageToday: { runs: number; credits: number },
): AgentIdentityDTO {
  const d = a.def;
  const kind = d.origin === "system" ? "system" : d.origin === "custom" ? "custom" : "marketplace";
  const m = kind === "system" ? { primary: "claude-opus-5-5", fallback: null, source: "platform" as const } : pickModels(a.hireId ? { kind: "hired", def: d, hireId: a.hireId, settings: a.settings } : { kind: "sandbox", def: d });
  const toolIds = new Set(d.tools.map((t) => t.id));
  const tools = kind === "custom" ? TOOL_CATALOG.map((t) => ({ id: t.id, name: t.name, enabled: toolIds.has(t.id), status: t.status })) : d.tools.map((t) => ({ id: t.id, name: t.name, enabled: t.status === "available", status: t.status }));
  return {
    slug: d.slug,
    kind,
    name: d.name,
    role: d.role,
    description: d.description,
    icon: d.icon ?? d.listing?.icon ?? "Bot",
    avatarFileId: a.avatarFileId,
    specialty: d.specialty ?? d.listing?.specialty ?? d.role,
    responsibilities: d.capabilities,
    personality: (d as { personality?: string }).personality ?? null,
    model: m,
    tools,
    contextScopes: d.contextScopes,
    knowledgeFiles: a.knowledgeFiles,
    autonomy: d.autonomy ?? (kind === "marketplace" ? "semi" : "autonomous"),
    externalActions: d.externalActions,
    limits: d.limits ?? null,
    hireId: a.hireId,
    status: a.status,
    available: d.available !== false && (a.status === "active" || a.status === "system"),
    unavailableReason: d.available === false ? (d.unavailableReason ?? "Indisponível.") : a.status === "inactive" ? "Desativado em Meus Agentes." : a.status === "not_hired" ? "Não contratado." : null,
    usageToday,
    managedIn: kind === "custom" ? "studio" : kind === "system" ? "platform" : "marketplace",
  };
}

export const SYSTEM_IDENTITIES = SYSTEM_AGENTS;
export type { RunRow };
