import { CoreError } from "@seo-master/agent-core";
import { MarketplaceError } from "@seo-master/module-agents";
import { SigmaError } from "@seo-master/module-sigma";

export type WorkspaceErrorCode = "not_found" | "conflict" | "validation_error" | "forbidden" | "ai_unavailable" | "ai_refused" | "insufficient_credits" | "agent_unavailable" | "agent_limit";

export class WorkspaceError extends Error {
  constructor(readonly code: WorkspaceErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = "WorkspaceError";
  }
}

export const WORKSPACE_HTTP: Record<WorkspaceErrorCode, number> = {
  not_found: 404, conflict: 409, validation_error: 400, forbidden: 403, ai_unavailable: 503, ai_refused: 422, insufficient_credits: 402, agent_unavailable: 409, agent_limit: 429,
};

/** Traduz erros do Agent Core e dos módulos integrados para o vocabulário do Workspace. */
export function toWorkspaceError(e: unknown): unknown {
  if (e instanceof WorkspaceError) return e;
  if (e instanceof CoreError) {
    const map: Partial<Record<CoreError["code"], WorkspaceErrorCode>> = {
      insufficient_credits: "insufficient_credits", ai_refused: "ai_refused", agent_unavailable: "agent_unavailable", agent_limit: "agent_limit",
      permission_denied: "forbidden", not_found: "not_found", conflict: "conflict", validation_error: "validation_error",
    };
    return new WorkspaceError(map[e.code] ?? "ai_unavailable", e.message);
  }
  if (e instanceof SigmaError || e instanceof MarketplaceError) return new WorkspaceError(e.code === "plan_limit" ? "agent_limit" : e.code, e.message);
  return e;
}
