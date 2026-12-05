import type { CreditGate } from "@seo-master/billing";
import type { AgentCoreService, AgentResolverPort } from "@seo-master/agent-core";
import { withUser, type Database, type Tx } from "@seo-master/db";
import type { WorkspaceService } from "@seo-master/module-workspace";

export type Actor = { userId: string; workspaceId: string };

export type AutomationDeps = {
  db: Database;
  core: AgentCoreService;
  directory: AgentResolverPort;
  workspace: WorkspaceService;
  log?: { error: (obj: unknown, msg?: string) => void; info?: (obj: unknown, msg?: string) => void; warn?: (obj: unknown, msg?: string) => void };
  /** Tempo de posse de uma etapa pelo dispositivo antes de a execução ser pausada por falta de resposta. */
  leaseSeconds?: number;
  /** Plans & Credits: limite de automações do plano e créditos da tabela (verificados antes; registrados ao concluir). */
  credits?: CreditGate;
  /** Admin Panel: dispositivos de contas suspensas são recusados. */
  isSuspended?: (userId: string) => boolean;
};

export class AutomationError extends Error {
  constructor(
    readonly code: "not_found" | "validation_error" | "conflict" | "forbidden" | "unauthorized" | "rate_limited" | "ai_unavailable",
    message: string,
  ) {
    super(message);
  }
}

export const tx = <T>(d: AutomationDeps, actor: Actor, fn: (tx: Tx) => Promise<T>) => withUser(d.db, actor.userId, fn);
export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
