import { and, eq, inArray, isNull } from "drizzle-orm";
import { MARKETPLACE_AGENTS, agentInfo, compileInstructions, toolInfo, usableTools, type AgentDefinition, type ContextScope, type HireSettings } from "@seo-master/agents";
import { agentHires, customAgents, files, projectAgents, type Tx } from "@seo-master/db";
import { CustomAgentConfig, type AgentInfoDTO } from "@seo-master/contracts";

export type HireRow = typeof agentHires.$inferSelect;
export type CustomAgentRow = typeof customAgents.$inferSelect;

/** Agente pronto para uso: definição + contratação + configurações do contratante. */
export type ResolvedAgent = { def: AgentDefinition; hireId: string; settings: HireSettings };

export const customSlug = (id: string) => `custom-${id}`;

/** Converte um agente criado no AI Agent Studio em definição executável. */
export function customToDefinition(row: CustomAgentRow, opts: { knowledge?: { name: string; text: string }[]; isModelAvailable?: (id: string) => boolean } = {}): AgentDefinition {
  const parsed = row.config ? CustomAgentConfig.safeParse(row.config) : null;
  if (!parsed?.success) {
    // Agente legado (criado antes do Studio): instruções em texto simples.
    return {
      slug: customSlug(row.id),
      name: row.name,
      role: row.role,
      description: row.description,
      capabilities: row.capabilities as string[],
      limitations: [...(row.limitations as string[]), "Agente personalizado criado no seu workspace"],
      instructions: row.instructions,
      contextScopes: row.contextScopes as ContextScope[],
      effort: "medium",
      maxTokens: 12_000,
      externalActions: [],
      origin: "custom",
      tools: [{ id: "project_context", name: "Acesso a projetos", description: "Contexto autorizado do projeto.", status: "available" }],
    };
  }
  const c = parsed.data;
  const tools = usableTools(c.tools);
  const scopes = new Set<ContextScope>();
  for (const t of tools) toolInfo(t)!.scopes.forEach((x) => scopes.add(x));
  // A memória configurada restringe ainda mais o que o agente recebe.
  if (!c.memory.projectKnowledge) { scopes.delete("briefing"); scopes.delete("project_directives"); }
  if (!c.memory.sharedKnowledge) scopes.delete("shared_knowledge");
  if (!c.memory.projectFiles) scopes.delete("project_files");
  if (c.memory.agentMemory) scopes.add("agent_memory");
  const modelOk = opts.isModelAvailable ? opts.isModelAvailable(c.model.primary) : true;
  const limitations = [
    "Agente personalizado criado no AI Agent Studio",
    ...(tools.includes("web_research") ? [] : ["Não acessa a internet"]),
    "Não publica nem envia nada para fora da plataforma",
    ...c.identity.forbiddenBehaviors.map((f) => `Não deve: ${f}`),
  ];
  return {
    slug: customSlug(row.id),
    name: c.identity.name,
    role: c.identity.role,
    description: c.identity.description,
    specialty: c.identity.specialty,
    capabilities: [...c.instructions.responsibilities, ...c.instructions.objectives].slice(0, 12).concat(c.instructions.responsibilities.length ? [] : [c.identity.specialty]),
    limitations,
    instructions: compileInstructions(c),
    contextScopes: [...scopes],
    effort: c.model.effort,
    maxTokens: 16_000,
    externalActions: [],
    origin: "custom",
    tools: tools.map((t) => ({ id: t, name: toolInfo(t)!.name, description: toolInfo(t)!.description, status: "available" as const })),
    webResearch: tools.includes("web_research") ? { maxSearches: 5 } : undefined,
    model: { primary: c.model.primary, fallback: c.model.fallback },
    autonomy: c.autonomy,
    limits: c.limits,
    knowledge: tools.includes("file_reading") ? opts.knowledge : [],
    available: modelOk,
    unavailableReason: modelOk ? undefined : "O modelo escolhido para este agente não está disponível.",
    collaboration: c.collaboration,
    permissions: tools.flatMap((t) => toolInfo(t)!.permissions),
    listing: undefined,
    memoryConversation: c.memory.conversationHistory,
  } as AgentDefinition;
}

/**
 * Estrutura central de agentes: catálogo oficial + agentes próprios, filtrados
 * pelo que o workspace contratou, mantém ativo e autorizou em cada projeto.
 * O Sigma só enxerga agentes por meio deste diretório.
 */
export class AgentDirectory {
  private readonly bySlug = new Map(MARKETPLACE_AGENTS.map((a) => [a.slug, a]));

  constructor(private readonly opts: { isModelAvailable?: (id: string) => boolean } = {}) {}

  /** Carrega o texto dos arquivos de conhecimento de um agente personalizado. */
  private async knowledgeOf(tx: Tx, row: CustomAgentRow) {
    const ids = (CustomAgentConfig.safeParse(row.config).data?.memory.knowledgeFileIds ?? []) as string[];
    if (!ids.length) return [];
    const rows = await tx.select().from(files).where(and(inArray(files.id, ids), eq(files.workspaceId, row.workspaceId), isNull(files.deletedAt)));
    return rows.filter((f) => f.textExcerpt).map((f) => ({ name: f.name, text: f.textExcerpt!.slice(0, 40_000) }));
  }

  async customDefinition(tx: Tx, row: CustomAgentRow) {
    return customToDefinition(row, { knowledge: await this.knowledgeOf(tx, row), isModelAvailable: this.opts.isModelAvailable });
  }

  catalog() {
    return MARKETPLACE_AGENTS;
  }

  listing(slug: string) {
    return this.bySlug.get(slug);
  }

  async resolveHires(tx: Tx, hires: HireRow[]): Promise<ResolvedAgent[]> {
    const customIds = hires.map((h) => h.customAgentId).filter((x): x is string => Boolean(x));
    const customs = customIds.length ? await tx.select().from(customAgents).where(and(inArray(customAgents.id, customIds), isNull(customAgents.deletedAt))) : [];
    const customDefs = new Map<string, AgentDefinition>();
    for (const c of customs) customDefs.set(c.id, await this.customDefinition(tx, c));
    return hires.flatMap((h) => {
      const def = h.agentSlug ? this.bySlug.get(h.agentSlug) : h.customAgentId ? customDefs.get(h.customAgentId) : undefined;
      return def ? [{ def, hireId: h.id, settings: (h.settings ?? {}) as HireSettings }] : [];
    });
  }

  /** Agentes contratados e ativos do workspace. */
  async activeForWorkspace(tx: Tx, workspaceId: string) {
    const hires = await tx.select().from(agentHires).where(and(eq(agentHires.workspaceId, workspaceId), eq(agentHires.status, "active")));
    return this.resolveHires(tx, hires);
  }

  /**
   * Agentes autorizados em um projeto: contratados, ativos, adicionados ao
   * projeto, disponíveis (modelo utilizável) e que aceitam tarefas do Sigma.
   * Configurações do projeto somam-se às do agente.
   */
  async forProject(tx: Tx, workspaceId: string, projectId: string): Promise<ResolvedAgent[]> {
    const rows = await tx
      .select({ hire: agentHires, link: projectAgents })
      .from(projectAgents)
      .innerJoin(agentHires, eq(agentHires.id, projectAgents.hireId))
      .where(and(eq(projectAgents.projectId, projectId), eq(projectAgents.workspaceId, workspaceId), eq(projectAgents.status, "active"), eq(agentHires.status, "active")));
    const resolved = await this.resolveHires(tx, rows.map((r) => r.hire));
    return resolved
      .filter((r) => r.def.available !== false && r.def.collaboration?.sigmaCanAssign !== false)
      .map((r) => {
        const project = (rows.find((x) => x.hire.id === r.hireId)?.link.settings ?? {}) as HireSettings;
        const extra = [r.settings.extraInstructions, project.extraInstructions && `Neste projeto: ${project.extraInstructions}`].filter(Boolean).join("\n");
        return { ...r, settings: { ...r.settings, extraInstructions: extra || undefined } };
      });
  }

  /** Ao criar um projeto, autoriza todos os agentes ativos do workspace (o usuário pode remover depois). */
  async authorizeDefaults(tx: Tx, actor: { userId: string; workspaceId: string }, projectId: string) {
    const hires = await tx.select().from(agentHires).where(and(eq(agentHires.workspaceId, actor.workspaceId), eq(agentHires.status, "active")));
    for (const h of hires) {
      await tx.insert(projectAgents).values({ workspaceId: actor.workspaceId, projectId, hireId: h.id, addedBy: actor.userId }).onConflictDoNothing();
    }
    return hires.length;
  }

  /** Autoriza no projeto um agente já contratado e ativo (por slug). */
  async authorize(tx: Tx, actor: { userId: string; workspaceId: string }, projectId: string, agentSlug: string): Promise<"authorized" | "not_hired" | "inactive"> {
    const hires = await tx.select().from(agentHires).where(eq(agentHires.workspaceId, actor.workspaceId));
    const customId = agentSlug.startsWith("custom-") ? agentSlug.slice(7) : null;
    const hire = hires.find((h) => (customId ? h.customAgentId === customId : h.agentSlug === agentSlug));
    if (!hire) return "not_hired";
    if (hire.status !== "active") return "inactive";
    await tx
      .insert(projectAgents)
      .values({ workspaceId: actor.workspaceId, projectId, hireId: hire.id, addedBy: actor.userId })
      .onConflictDoUpdate({ target: [projectAgents.projectId, projectAgents.hireId], set: { status: "active", removedAt: null } });
    return "authorized";
  }

  /** Agent Core: todos os agentes do workspace (catálogo + próprios) com a contratação, se houver. */
  async allForWorkspace(tx: Tx, workspaceId: string) {
    const hires = await tx.select().from(agentHires).where(eq(agentHires.workspaceId, workspaceId));
    const resolved = await this.resolveHires(tx, hires);
    const customs = await tx.select().from(customAgents).where(and(eq(customAgents.workspaceId, workspaceId), isNull(customAgents.deletedAt)));
    const out = resolved.map((r) => {
      const h = hires.find((x) => x.id === r.hireId)!;
      const c = h.customAgentId ? CustomAgentConfig.safeParse(customs.find((x) => x.id === h.customAgentId)?.config).data : undefined;
      return { def: r.def, hireId: r.hireId, status: h.status, settings: r.settings, avatarFileId: c?.avatar.fileId ?? null, knowledgeFiles: c?.memory.knowledgeFileIds.length ?? 0 };
    });
    for (const d of MARKETPLACE_AGENTS) if (!out.some((o) => o.def.slug === d.slug)) out.push({ def: d, hireId: null as unknown as string, status: "not_hired" as never, settings: {}, avatarFileId: null, knowledgeFiles: 0 });
    return out as { def: AgentDefinition; hireId: string | null; status: "active" | "inactive" | "not_hired"; settings: HireSettings; avatarFileId: string | null; knowledgeFiles: number }[];
  }

  /** Informações de todos os agentes conhecidos pelo workspace (catálogo + próprios), para exibição. */
  async infoForWorkspace(tx: Tx, workspaceId: string): Promise<AgentInfoDTO[]> {
    const customs = await tx.select().from(customAgents).where(and(eq(customAgents.workspaceId, workspaceId), isNull(customAgents.deletedAt)));
    const defs = [];
    for (const c of customs) defs.push(await this.customDefinition(tx, c));
    return [...MARKETPLACE_AGENTS, ...defs].map(agentInfo);
  }
}
