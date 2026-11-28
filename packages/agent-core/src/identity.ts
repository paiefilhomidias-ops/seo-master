import type { Tx } from "@seo-master/db";
import type { AgentDefinition, HireSettings } from "@seo-master/agents";

/** Agente contratado e ativo, pronto para executar. */
export type ResolvedAgent = { def: AgentDefinition; hireId: string; settings: HireSettings };

/**
 * Porta para o diretório de agentes (implementada pelo módulo de agentes:
 * Marketplace + AI Agent Studio). O Agent Core não conhece tabelas de
 * contratação; só identidades resolvidas.
 */
export interface AgentResolverPort {
  catalog(): AgentDefinition[];
  /** Agentes contratados e ativos do workspace. */
  activeForWorkspace(tx: Tx, workspaceId: string): Promise<ResolvedAgent[]>;
  /** Agentes autorizados em um projeto. */
  forProject(tx: Tx, workspaceId: string, projectId: string): Promise<ResolvedAgent[]>;
  /** Todos os agentes conhecidos do workspace (catálogo + próprios), com a contratação, se houver. */
  allForWorkspace(tx: Tx, workspaceId: string): Promise<{ def: AgentDefinition; hireId: string | null; status: "active" | "inactive" | "not_hired"; settings: HireSettings; avatarFileId: string | null; knowledgeFiles: number }[]>;
}
