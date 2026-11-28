import type { AgentRegistry } from "@seo-master/agents";
import type { ExecutionPlan, PlanEstimate, ProjectSettings } from "@seo-master/contracts";

export class PlanValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Plano inválido: ${problems.join("; ")}`);
  }
}

/** Ordem topológica; lança se houver ciclo. */
export function topologicalOrder(tasks: { key: string; dependsOn: string[] }[]): string[] {
  const deps = new Map(tasks.map((t) => [t.key, t.dependsOn]));
  const out: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (k: string, path: string[]) => {
    if (state.get(k) === "done") return;
    if (state.get(k) === "visiting") throw new PlanValidationError([`dependência circular: ${[...path, k].join(" → ")}`]);
    state.set(k, "visiting");
    for (const d of deps.get(k) ?? []) visit(d, [...path, k]);
    state.set(k, "done");
    out.push(k);
  };
  tasks.forEach((t) => visit(t.key, []));
  return out;
}

/**
 * Validação determinística do plano (o modelo propõe; o código garante):
 * chaves únicas, etapas e dependências existentes, sem ciclos, agentes
 * existentes e, no modo manual, somente agentes escolhidos pelo usuário.
 */
export function validatePlan(plan: ExecutionPlan, registry: AgentRegistry, settings: ProjectSettings): string[] {
  const problems: string[] = [];
  if (!plan.tasks.length) problems.push("o plano não tem tarefas");
  const keys = new Set<string>();
  for (const t of plan.tasks) {
    if (keys.has(t.key)) problems.push(`chave de tarefa repetida: ${t.key}`);
    keys.add(t.key);
  }
  const stages = new Set(plan.stages.map((s) => s.key));
  const allowed = settings.selectionMode === "manual" ? new Set(settings.manualAgents) : null;
  for (const t of plan.tasks) {
    if (!stages.has(t.stageKey)) problems.push(`tarefa ${t.key} usa etapa inexistente "${t.stageKey}"`);
    if (!registry.get(t.agentSlug)) problems.push(`tarefa ${t.key} usa "${t.agentSlug}", que não está contratado/autorizado neste projeto`);
    else if (allowed && !allowed.has(t.agentSlug)) problems.push(`tarefa ${t.key} usa "${t.agentSlug}", fora da equipe escolhida pelo usuário`);
    for (const d of t.dependsOn) {
      if (!keys.has(d)) problems.push(`tarefa ${t.key} depende de "${d}", que não existe`);
      if (d === t.key) problems.push(`tarefa ${t.key} depende de si mesma`);
    }
    if (!t.qualityCriteria.length) problems.push(`tarefa ${t.key} não tem critérios de qualidade`);
    if (t.condition && !t.dependsOn.length) problems.push(`tarefa ${t.key} tem condição mas nenhuma dependência para avaliar`);
    if (t.condition && !t.condition.question.trim()) problems.push(`tarefa ${t.key} tem condição sem pergunta`);
  }
  if (allowed && allowed.size === 0) problems.push("modo manual sem agentes selecionados");
  if (!problems.length) {
    try {
      topologicalOrder(plan.tasks);
    } catch (e) {
      problems.push(...(e as PlanValidationError).problems);
    }
  }
  return problems;
}

/** Ajusta a equipe declarada aos agentes realmente usados nas tarefas. */
export function normalizeTeam(plan: ExecutionPlan, registry: AgentRegistry): ExecutionPlan {
  const used = [...new Set(plan.tasks.map((t) => t.agentSlug))];
  const justification = new Map(plan.team.map((m) => [m.agentSlug, m.justification]));
  return {
    ...plan,
    team: used.map((slug) => ({
      agentSlug: slug,
      justification: justification.get(slug) ?? `Responsável por ${plan.tasks.filter((t) => t.agentSlug === slug).length} tarefa(s): ${registry.get(slug)?.role ?? ""}`,
    })),
  };
}

/** Preço por milhão de tokens (USD) do modelo padrão — referência para estimativas. */
export const PRICING = { inputPerM: 4, outputPerM: 20 };

/**
 * Estimativa de consumo: por tarefa, uma execução do agente + uma revisão do
 * Sigma, com margem para 1 revisão em 30% das tarefas; mais a consolidação.
 */
export function estimatePlan(plan: ExecutionPlan, registry: AgentRegistry): PlanEstimate {
  let input = 0;
  let output = 0;
  let calls = 0;
  for (const t of plan.tasks) {
    const def = registry.get(t.agentSlug);
    const deps = t.dependsOn.length;
    const taskIn = 3_000 + deps * 2_500;
    const taskOut = Math.min(def?.maxTokens ?? 8_000, 4_000);
    const reviewIn = taskIn + taskOut + 1_500;
    const reviewOut = 1_200;
    input += (taskIn + reviewIn) * 1.3;
    output += (taskOut + reviewOut) * 1.3;
    calls += 2 * 1.3;
  }
  input += 4_000 + plan.tasks.length * 3_000; // consolidação
  output += 6_000;
  calls += 1;
  const r = (n: number) => Math.round(n);
  return {
    tasks: plan.tasks.length,
    aiCalls: Math.ceil(calls),
    inputTokens: r(input),
    outputTokens: r(output),
    estimatedUsd: Math.round(((input / 1e6) * PRICING.inputPerM + (output / 1e6) * PRICING.outputPerM) * 100) / 100,
  };
}

export const costUsd = (inputTokens: number, outputTokens: number) =>
  Math.round(((inputTokens / 1e6) * PRICING.inputPerM + (outputTokens / 1e6) * PRICING.outputPerM) * 100) / 100;
