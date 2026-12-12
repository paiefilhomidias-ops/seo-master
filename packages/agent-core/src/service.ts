import { and, desc, eq, gte, sql } from "drizzle-orm";
import { ProviderHealth, type AIProvider } from "@seo-master/ai";
import { SYSTEM_AGENTS, type AgentDefinition } from "@seo-master/agents";
import type { CreditGate } from "@seo-master/billing";
import { agentRuns, withUser, type Database, type Tx } from "@seo-master/db";
import type { AgentIdentityDTO, AgentRunDTO } from "@seo-master/contracts";
import { CommsBus } from "./comms";
import { CoreError } from "./errors";
import { AgentCore, type AgentCoreDeps, type CoreActor } from "./execute";
import type { AgentResolverPort } from "./identity";
import { MemoryService } from "./memory";
import { coreStats, identityDTO, providerStatus, runDTO } from "./monitor";
import { CoreTaskService, type CoreTaskEvent } from "./tasks";

export type CoreServiceDeps = {
  db: Database;
  ai: AIProvider;
  credits: CreditGate;
  resolver: AgentResolverPort;
  /** Credenciais presentes por provedor (somente booleanos; segredos ficam no servidor). */
  /** Provedores configurados e ativos (função: reflete ativação/desativação no admin). */
  configured: Record<string, boolean> | (() => Record<string, boolean>);
  health?: ProviderHealth;
  retry?: { attempts: number; baseDelayMs: number };
  log?: { error: (obj: unknown, msg?: string) => void; warn?: (obj: unknown, msg?: string) => void };
  taskConcurrency?: number;
  /** Aviso de acontecimentos das tarefas (ex.: notificações do workspace). */
  onTaskEvent?: (e: CoreTaskEvent) => void;
  /** Política da plataforma (Admin Panel): agentes desativados pela administração. */
  policy?: AgentCoreDeps["policy"];
  onDenied?: AgentCoreDeps["onDenied"];
};

/**
 * Fachada do Agent Core para a plataforma: execução (`core`), memória,
 * comunicação, tarefas individuais, identidades, provedores e monitoramento.
 */
export class AgentCoreService {
  readonly core: AgentCore;
  readonly memory: MemoryService;
  readonly comms: CommsBus;
  readonly tasks: CoreTaskService;
  private readonly nameCache = new Map<string, string>();
  private readonly taskListeners: ((e: CoreTaskEvent) => void)[] = [];
  /** Registra quem recebe os acontecimentos das tarefas (notificações). */
  onTaskEvent(l: (e: CoreTaskEvent) => void) {
    this.taskListeners.push(l);
  }

  constructor(private readonly deps: CoreServiceDeps) {
    for (const a of [...deps.resolver.catalog(), ...SYSTEM_AGENTS]) this.nameCache.set(a.slug, a.name);
    this.core = new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits, health: deps.health, retry: deps.retry, log: deps.log, policy: deps.policy, onDenied: deps.onDenied });
    this.memory = new MemoryService(deps.db, this.name);
    this.comms = new CommsBus(this.name);
    this.tasks = new CoreTaskService({ db: deps.db, core: this.core, resolver: deps.resolver, memory: this.memory, names: this.name, log: deps.log, concurrency: deps.taskConcurrency, onEvent: (e) => this.taskListeners.forEach((l) => l(e)) });
    if (deps.onTaskEvent) this.taskListeners.push(deps.onTaskEvent);
  }

  /** Nome de exibição (catálogo, sistema e agentes próprios já vistos). */
  readonly name = (slug: string) => this.nameCache.get(slug) ?? slug;

  private tx<T>(actor: CoreActor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  /** Atualiza nomes de agentes próprios do workspace. */
  async warm(actor: CoreActor) {
    const all = await this.tx(actor, (tx) => this.deps.resolver.allForWorkspace(tx, actor.workspaceId));
    for (const a of all) this.nameCache.set(a.def.slug, a.def.name);
    return all;
  }

  providers() {
    return providerStatus(this.core.health, typeof this.deps.configured === "function" ? this.deps.configured() : this.deps.configured);
  }

  /** Registro de identidades: agentes do catálogo, próprios e de sistema, com o que o Core usa na execução. */
  async identities(actor: CoreActor): Promise<AgentIdentityDTO[]> {
    const all = await this.warm(actor);
    const since = new Date(new Date().toISOString().slice(0, 10));
    const usage = await this.tx(actor, (tx) =>
      tx
        .select({ slug: agentRuns.agentSlug, runs: sql<number>`count(*)::int`, credits: sql<number>`coalesce(sum(${agentRuns.credits}),0)::int` })
        .from(agentRuns)
        .where(and(eq(agentRuns.workspaceId, actor.workspaceId), gte(agentRuns.createdAt, since)))
        .groupBy(agentRuns.agentSlug),
    );
    const u = (slug: string) => {
      const r = usage.find((x) => x.slug === slug);
      return { runs: r?.runs ?? 0, credits: r?.credits ?? 0 };
    };
    return [
      ...all.map((a) => identityDTO(a, u(a.def.slug))),
      ...SYSTEM_AGENTS.filter((d) => !d.platformOnly).map((d) => identityDTO({ def: d, hireId: null, status: "system", settings: {}, avatarFileId: null, knowledgeFiles: 0 }, u(d.slug))),
    ];
  }

  async runs(actor: CoreActor, f: { agentSlug?: string; module?: string; status?: string; refId?: string; limit?: number } = {}): Promise<AgentRunDTO[]> {
    await this.warm(actor);
    const rows = await this.tx(actor, (tx) => {
      const conds = [eq(agentRuns.workspaceId, actor.workspaceId)];
      if (f.agentSlug) conds.push(eq(agentRuns.agentSlug, f.agentSlug));
      if (f.module) conds.push(eq(agentRuns.module, f.module));
      if (f.status) conds.push(eq(agentRuns.status, f.status as "failed"));
      if (f.refId) conds.push(eq(agentRuns.refId, f.refId));
      return tx.select().from(agentRuns).where(and(...conds)).orderBy(desc(agentRuns.createdAt)).limit(Math.min(f.limit ?? 100, 500));
    });
    return rows.map((r) => runDTO(r, this.name));
  }

  async stats(actor: CoreActor, days = 30) {
    await this.warm(actor);
    return this.tx(actor, (tx) => coreStats(tx, actor.workspaceId, days, this.name));
  }

  /**
   * Ações externas (publicar, enviar, excluir, gastar): só se o agente declarar
   * a ação E houver aprovação explícita do usuário. Nenhum agente atual declara.
   */
  authorizeExternalAction(def: AgentDefinition, action: string, approval: { approvedBy: string; at: string } | null) {
    if (!def.externalActions.includes(action)) throw new CoreError("permission_denied", `O agente ${def.name} não tem permissão para "${action}".`);
    if (!approval) throw new CoreError("approval_required", `A ação "${action}" exige sua aprovação explícita.`);
    return true;
  }
}
