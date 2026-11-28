export type CoreErrorCode =
  | "ai_unavailable"
  | "provider_unavailable"
  | "ai_refused"
  | "invalid_output"
  | "insufficient_credits"
  | "agent_limit"
  | "agent_unavailable"
  | "permission_denied"
  | "approval_required"
  | "cancelled"
  | "conflict"
  | "not_found"
  | "validation_error"
  | "internal";

/** Erro padronizado do Agent Core (os módulos traduzem para os seus códigos). */
export class CoreError extends Error {
  constructor(readonly code: CoreErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = "CoreError";
  }
  /** Falhas em que tentar com outro agente/modelo pode resolver. */
  get reroutable() {
    return this.code === "provider_unavailable" || this.code === "ai_unavailable" || this.code === "agent_unavailable" || this.code === "agent_limit";
  }
}

export const CORE_HTTP: Record<CoreErrorCode, number> = {
  ai_unavailable: 503,
  provider_unavailable: 503,
  ai_refused: 422,
  invalid_output: 502,
  insufficient_credits: 402,
  agent_limit: 429,
  agent_unavailable: 409,
  permission_denied: 403,
  approval_required: 409,
  cancelled: 409,
  conflict: 409,
  not_found: 404,
  validation_error: 400,
  internal: 500,
};
