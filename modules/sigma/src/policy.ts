import type { AutonomyLevel } from "@seo-master/contracts";

/** Ações que podem exigir autorização do usuário. */
export type GuardedAction = "plan" | "task_run" | "final_delivery" | "external_action";

/**
 * Matriz de autonomia (Bloco 5, item 11). Ações externas importantes SEMPRE
 * exigem autorização, em qualquer nível.
 */
const MATRIX: Record<AutonomyLevel, Record<GuardedAction, boolean>> = {
  assisted: { plan: true, task_run: true, final_delivery: true, external_action: true },
  semi: { plan: true, task_run: false, final_delivery: true, external_action: true },
  autonomous: { plan: false, task_run: false, final_delivery: false, external_action: true },
};

export function requiresApproval(level: AutonomyLevel, action: GuardedAction) {
  return MATRIX[level][action];
}

export const executionModeOf = (level: AutonomyLevel) => (level === "autonomous" ? "automatic" : "approval");

/** Limites operacionais do motor de execução. */
export const LIMITS = {
  /** Revisões que o Sigma pode pedir a um agente antes de envolver o usuário. */
  maxRevisions: 2,
  /** Novas tentativas automáticas por falha técnica (IA indisponível, formato inválido). */
  maxTechnicalRetries: 2,
  /** Tarefas independentes executadas em paralelo por projeto. */
  maxParallelTasks: 3,
  /** Rodadas de correção do plano quando ele não passa na validação. */
  maxPlanRepairs: 1,
};
