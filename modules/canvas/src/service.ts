import { and, asc, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import {
  CanvasLayout,
  Delivery,
  ExecutionPlan,
  FlowTemplateData,
  type AgentInfoDTO,
  type CanvasAgentDetailDTO,
  type CanvasStateDTO,
  type CanvasTaskDetailDTO,
  type ExecutionRunDTO,
  type FlowTemplateDTO,
  type SigmaProjectDetailDTO,
  type TemplateCheckDTO,
} from "@seo-master/contracts";
import {
  agentHires,
  agentTasks,
  workTasks,
  agentTeamMembers,
  agentTeams,
  canvasLayouts,
  projectTeams,
  executionPlans,
  flowTemplates,
  projectActivity,
  projectDeliveries,
  projectTasks,
  usageEvents,
  withUser,
  type Database,
  type Tx,
} from "@seo-master/db";
import { SigmaError, type Actor, type SigmaService } from "@seo-master/module-sigma";
import { EMPTY_LAYOUT, agentDetail, buildCanvasState, buildRuns, planFromTemplate, taskDetail, type HireInfo, type UsageRow } from "./derive";

export type CanvasDeps = { db: Database; sigma: SigmaService };

const iso = (d: Date | string) => new Date(d).toISOString();

/**
 * Agent Canvas: projeção visual do estado real do Sigma + organização
 * (layouts e grupos) e modelos de fluxo. Toda alteração de execução passa
 * pelo SigmaService (validação do plano, aprovações, ações de tarefa).
 */
export class CanvasService {
  constructor(private readonly deps: CanvasDeps) {}

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  private async context(actor: Actor, projectId: string) {
    const detail = await this.deps.sigma.get(actor, projectId);
    const agentsInfo = await this.deps.sigma.agents(actor);
    const data = await this.tx(actor, async (tx) => {
      const hires: HireInfo[] = (await tx.select().from(agentHires).where(eq(agentHires.workspaceId, actor.workspaceId))).map((h) => ({
        hireId: h.id,
        slug: h.agentSlug ?? `custom-${h.customAgentId}`,
        status: h.status,
      }));
      const usage = await this.usageOf(tx, projectId);
      const [layoutRow] = await tx.select().from(canvasLayouts).where(eq(canvasLayouts.projectId, projectId));
      const [approved] = await tx
        .select({ version: executionPlans.version })
        .from(executionPlans)
        .where(and(eq(executionPlans.projectId, projectId), eq(executionPlans.status, "approved")))
        .orderBy(desc(executionPlans.version))
        .limit(1);
      // Equipes (AI Teams) associadas: leitura direta das tabelas, sem depender do módulo.
      const teamRows = await tx
        .select({ team: agentTeams })
        .from(projectTeams)
        .innerJoin(agentTeams, eq(agentTeams.id, projectTeams.teamId))
        .where(and(eq(projectTeams.projectId, projectId), eq(projectTeams.status, "active"), ne(agentTeams.status, "archived")));
      const teamMembers = teamRows.length ? await tx.select().from(agentTeamMembers).where(inArray(agentTeamMembers.teamId, teamRows.map((r) => r.team.id))) : [];
      const teams = teamRows.map(({ team }) => ({
        id: team.id,
        name: team.name,
        color: (["neutral", "red", "green", "amber"].includes(team.color) ? team.color : "neutral") as "neutral",
        status: team.status,
        leaderSlug: team.leaderSlug,
        members: teamMembers.filter((m) => m.teamId === team.id).map((m) => m.agentSlug),
      }));
      return { hires, usage, layoutRow, approvedVersion: approved?.version ?? null, teams };
    });
    return { detail, agentsInfo, ...data };
  }

  private async usageOf(tx: Tx, projectId: string): Promise<(UsageRow & { createdAt: Date })[]> {
    return tx
      .select({ agentSlug: usageEvents.agentSlug, taskKey: usageEvents.taskKey, credits: usageEvents.credits, inputTokens: usageEvents.inputTokens, outputTokens: usageEvents.outputTokens, createdAt: usageEvents.createdAt })
      .from(usageEvents)
      .where(and(eq(usageEvents.refType, "project"), eq(usageEvents.refId, projectId)));
  }

  /** Garante acesso (RLS + workspace) antes de abrir o fluxo em tempo real. */
  async assertAccess(actor: Actor, projectId: string) {
    await this.deps.sigma.get(actor, projectId);
  }

  async state(actor: Actor, projectId: string): Promise<CanvasStateDTO> {
    const c = await this.context(actor, projectId);
    return this.toState(c);
  }

  private toState(c: Awaited<ReturnType<CanvasService["context"]>>) {
    const layout = c.layoutRow ? { version: c.layoutRow.version, data: CanvasLayout.parse(c.layoutRow.data) } : { version: 0, data: EMPTY_LAYOUT };
    return buildCanvasState({
      detail: c.detail,
      agentsInfo: c.agentsInfo,
      hires: c.hires,
      usage: c.usage,
      layout,
      engineActive: this.deps.sigma.runner.isActive(c.detail.id),
      approvedVersion: c.approvedVersion,
      teams: c.teams,
    });
  }

  async taskDetail(actor: Actor, projectId: string, key: string): Promise<CanvasTaskDetailDTO> {
    const c = await this.context(actor, projectId);
    const d = taskDetail(c.detail, key, c.agentsInfo, c.hires, c.usage);
    if (!d) throw new SigmaError("not_found", "Tarefa não encontrada no plano em execução.");
    return d;
  }

  async agentDetail(actor: Actor, projectId: string, slug: string): Promise<CanvasAgentDetailDTO> {
    const c = await this.context(actor, projectId);
    const d = agentDetail(this.toState(c), c.detail, slug, c.agentsInfo.find((a) => a.slug === slug));
    if (!d) throw new SigmaError("not_found", "Agente não encontrado neste projeto.");
    return d;
  }

  /**
   * Tarefas do SEO Master Workspace atribuídas a agentes neste projeto (Bloco 21):
   * o Workspace organiza; aqui aparece a execução — responsável, situação,
   * dependências, resultado, aprovações pendentes e falhas.
   */
  async workTasks(actor: Actor, projectId: string) {
    await this.assertAccess(actor, projectId);
    // Fora da transação: sigma.agents abre a sua própria (PGlite tem uma só conexão).
    const agents = await this.deps.sigma.agents(actor);
    return this.tx(actor, async (tx) => {
      const rows = await tx.select().from(workTasks).where(and(eq(workTasks.projectId, projectId), isNotNull(workTasks.agentSlug))).orderBy(asc(workTasks.createdAt));
      const coreIds = rows.map((r) => r.coreTaskId).filter((x): x is string => Boolean(x));
      const cores = coreIds.length ? await tx.select().from(agentTasks).where(inArray(agentTasks.id, coreIds)) : [];
      const depIds = [...new Set(cores.flatMap((c) => c.dependsOn))];
      const deps = depIds.length ? await tx.select({ id: agentTasks.id, title: agentTasks.title, status: agentTasks.status }).from(agentTasks).where(inArray(agentTasks.id, depIds)) : [];
      const name = (slug: string) => (slug === "spyseo" ? "SpySEO" : agents.find((a) => a.slug === slug)?.name ?? slug);
      return rows.map((t) => {
        const c = cores.find((x) => x.id === t.coreTaskId);
        const x = t.execution as { status: string; summary: string | null; error: string | null } | null;
        const state = c ? c.status : x ? (x.status === "running" ? "running" : x.status) : "not_started";
        return {
          id: t.id, title: t.title, agentSlug: t.agentSlug!, agentName: name(t.agentSlug!), state,
          awaitingApproval: c?.status === "awaiting_approval" ? c.approvalStage : null,
          dependsOn: (c?.dependsOn ?? []).map((d) => deps.find((y) => y.id === d)).filter(Boolean).map((d) => ({ title: d!.title, status: d!.status })),
          result: (c?.result as { summary?: string } | null)?.summary ?? x?.summary ?? null,
          error: c?.lastError ?? x?.error ?? null,
          dueDate: t.dueDate, href: `/workspace?tarefa=${t.id}`,
        };
      });
    });
  }

  /** Salva posições e grupos. Não altera tarefas nem execução. */
  async saveLayout(actor: Actor, projectId: string, data: CanvasLayout, baseVersion: number) {
    await this.assertAccess(actor, projectId);
    return this.tx(actor, async (tx) => {
      const [row] = await tx.select().from(canvasLayouts).where(eq(canvasLayouts.projectId, projectId));
      if ((row?.version ?? 0) !== baseVersion) throw new SigmaError("conflict", "O layout foi alterado em outra janela. Recarregue para continuar.");
      if (!row) {
        await tx.insert(canvasLayouts).values({ projectId, workspaceId: actor.workspaceId, data, version: 1, updatedBy: actor.userId });
        return { version: 1, data };
      }
      const [up] = await tx
        .update(canvasLayouts)
        .set({ data, version: row.version + 1, updatedBy: actor.userId, updatedAt: new Date() })
        .where(and(eq(canvasLayouts.id, row.id), eq(canvasLayouts.version, baseVersion)))
        .returning();
      if (!up) throw new SigmaError("conflict", "O layout foi alterado em outra janela. Recarregue para continuar.");
      return { version: up.version, data };
    });
  }

  async resetLayout(actor: Actor, projectId: string) {
    await this.assertAccess(actor, projectId);
    await this.tx(actor, (tx) => tx.delete(canvasLayouts).where(eq(canvasLayouts.projectId, projectId)));
  }

  /** Histórico visual: uma execução por versão aprovada do plano. */
  async history(actor: Actor, projectId: string): Promise<ExecutionRunDTO[]> {
    const detail = await this.deps.sigma.get(actor, projectId);
    const agents = await this.deps.sigma.agents(actor);
    const names = new Map(agents.map((a) => [a.slug, a.name]));
    return this.tx(actor, async (tx) => {
      const plans = await tx.select({ version: executionPlans.version, status: executionPlans.status, approvedAt: executionPlans.approvedAt }).from(executionPlans).where(eq(executionPlans.projectId, projectId));
      const tasks = await tx
        .select({ planVersion: projectTasks.planVersion, key: projectTasks.key, agentSlug: projectTasks.agentSlug, status: projectTasks.status, lastError: projectTasks.lastError, finishedAt: projectTasks.finishedAt })
        .from(projectTasks)
        .where(eq(projectTasks.projectId, projectId));
      const deliveries = (await tx.select().from(projectDeliveries).where(eq(projectDeliveries.projectId, projectId))).map((d) => ({
        planVersion: d.planVersion,
        status: d.status,
        data: { summary: Delivery.safeParse(d.data).data?.summary ?? "" },
        createdAt: d.createdAt,
        acceptedAt: d.acceptedAt,
      }));
      const activity = (await tx.select().from(projectActivity).where(eq(projectActivity.projectId, projectId)).orderBy(asc(projectActivity.seq)).limit(2_000)).map((a) => ({
        id: a.id,
        type: a.type,
        actor: a.actor,
        summary: a.summary,
        taskKey: a.taskKey,
        createdAt: iso(a.createdAt),
        at: new Date(a.createdAt),
      }));
      const usage = await this.usageOf(tx, projectId);
      return buildRuns({ projectStatus: detail.status, plans, tasks, deliveries, activity, usage, agentName: (s) => names.get(s) ?? s });
    });
  }

  /* ---------------- Edição do fluxo real ---------------- */

  /**
   * Proposta de fluxo editado no Canvas. Validada pelo Sigma (mesmas regras do
   * plano) e gravada como nova versão; a execução muda só após aprovação.
   */
  async proposeFlow(actor: Actor, projectId: string, data: ExecutionPlan, baseVersion: number): Promise<SigmaProjectDetailDTO> {
    return this.deps.sigma.updatePlan(actor, projectId, data, baseVersion);
  }

  /** Comando ao Sigma a partir do Canvas (mesma conversa do projeto). */
  async command(actor: Actor, projectId: string, text: string) {
    const d = await this.deps.sigma.send(actor, projectId, { text, attachmentIds: [] });
    const reply = [...d.messages].reverse().find((m) => m.role === "assistant");
    return { reply: reply?.content ?? null };
  }

  /* ---------------- Modelos de fluxo ---------------- */

  private templateDTO(row: typeof flowTemplates.$inferSelect, names: Map<string, string>): FlowTemplateDTO {
    const data = FlowTemplateData.parse(row.data);
    const slugs = [...new Set(data.tasks.map((t) => t.agentSlug))];
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      data,
      version: row.version,
      sourceProjectId: row.sourceProjectId,
      agents: slugs.map((s) => ({ slug: s, name: names.get(s) ?? s })),
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    };
  }

  private async names(actor: Actor) {
    return new Map((await this.deps.sigma.agents(actor)).map((a) => [a.slug, a.name]));
  }

  async listTemplates(actor: Actor): Promise<FlowTemplateDTO[]> {
    const names = await this.names(actor);
    const rows = await this.tx(actor, (tx) =>
      tx.select().from(flowTemplates).where(and(eq(flowTemplates.workspaceId, actor.workspaceId), isNull(flowTemplates.deletedAt))).orderBy(desc(flowTemplates.updatedAt)),
    );
    return rows.map((r) => this.templateDTO(r, names));
  }

  private async loadTemplate(tx: Tx, actor: Actor, id: string) {
    const [row] = await tx.select().from(flowTemplates).where(and(eq(flowTemplates.id, id), eq(flowTemplates.workspaceId, actor.workspaceId), isNull(flowTemplates.deletedAt)));
    if (!row) throw new SigmaError("not_found", "Modelo de fluxo não encontrado.");
    return row;
  }

  async getTemplate(actor: Actor, id: string) {
    const names = await this.names(actor);
    return this.templateDTO(await this.tx(actor, (tx) => this.loadTemplate(tx, actor, id)), names);
  }

  /** Cria um modelo a partir do plano de um projeto ou de dados enviados. */
  async createTemplate(actor: Actor, input: { name: string; description: string } & ({ projectId: string } | { data: FlowTemplateData })) {
    let data: FlowTemplateData;
    let sourceProjectId: string | null = null;
    if ("projectId" in input) {
      const d = await this.deps.sigma.get(actor, input.projectId);
      if (!d.plan) throw new SigmaError("conflict", "Este projeto ainda não tem plano para virar modelo.");
      const p = d.plan.data;
      data = FlowTemplateData.parse({ summary: p.summary, team: p.team, stages: p.stages, tasks: p.tasks.map((t) => ({ ...t, dueDate: null })), qualityCriteria: p.qualityCriteria, risks: p.risks });
      sourceProjectId = input.projectId;
    } else data = FlowTemplateData.parse(input.data);
    this.assertTemplateShape(data);
    const names = await this.names(actor);
    const [row] = await this.tx(actor, (tx) =>
      tx.insert(flowTemplates).values({ workspaceId: actor.workspaceId, name: input.name, description: input.description, data, sourceProjectId, createdBy: actor.userId }).returning(),
    );
    return this.templateDTO(row!, names);
  }

  /** Coerência estrutural do modelo (chaves, etapas, dependências, ciclos). */
  private assertTemplateShape(data: FlowTemplateData) {
    const problems: string[] = [];
    const keys = new Set<string>();
    const stages = new Set(data.stages.map((s) => s.key));
    for (const t of data.tasks) {
      if (keys.has(t.key)) problems.push(`Chave repetida: ${t.key}`);
      keys.add(t.key);
      if (!stages.has(t.stageKey)) problems.push(`${t.key}: etapa “${t.stageKey}” não existe`);
    }
    for (const t of data.tasks) for (const dep of t.dependsOn) if (!keys.has(dep)) problems.push(`${t.key}: depende de “${dep}”, que não existe`);
    const byKey = new Map(data.tasks.map((t) => [t.key, t]));
    const seen = new Set<string>();
    const stack = new Set<string>();
    const visit = (k: string): boolean => {
      if (stack.has(k)) return true;
      if (seen.has(k)) return false;
      seen.add(k);
      stack.add(k);
      const cyc = (byKey.get(k)?.dependsOn ?? []).some(visit);
      stack.delete(k);
      return cyc;
    };
    if (data.tasks.some((t) => visit(t.key))) problems.push("As dependências formam um ciclo");
    for (const t of data.tasks) if (t.condition && !t.dependsOn.length) problems.push(`${t.key}: tarefa condicional precisa depender de outra tarefa`);
    if (problems.length) throw new SigmaError("validation_error", `Modelo inválido: ${problems.join("; ")}`, problems);
  }

  async updateTemplate(actor: Actor, id: string, input: { name: string; description: string; data: FlowTemplateData; baseVersion: number }) {
    this.assertTemplateShape(input.data);
    const names = await this.names(actor);
    const row = await this.tx(actor, async (tx) => {
      const cur = await this.loadTemplate(tx, actor, id);
      if (cur.version !== input.baseVersion) throw new SigmaError("conflict", "O modelo foi alterado em outra janela. Recarregue para continuar.");
      const [up] = await tx
        .update(flowTemplates)
        .set({ name: input.name, description: input.description, data: input.data, version: cur.version + 1, updatedAt: new Date() })
        .where(and(eq(flowTemplates.id, id), eq(flowTemplates.version, input.baseVersion)))
        .returning();
      if (!up) throw new SigmaError("conflict", "O modelo foi alterado em outra janela. Recarregue para continuar.");
      return up;
    });
    return this.templateDTO(row, names);
  }

  async duplicateTemplate(actor: Actor, id: string) {
    const names = await this.names(actor);
    const row = await this.tx(actor, async (tx) => {
      const cur = await this.loadTemplate(tx, actor, id);
      const [copy] = await tx
        .insert(flowTemplates)
        .values({ workspaceId: actor.workspaceId, name: `${cur.name} (cópia)`.slice(0, 80), description: cur.description, data: cur.data, sourceProjectId: cur.sourceProjectId, createdBy: actor.userId })
        .returning();
      return copy!;
    });
    return this.templateDTO(row, names);
  }

  async deleteTemplate(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      await this.loadTemplate(tx, actor, id);
      await tx.update(flowTemplates).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(flowTemplates.id, id));
    });
  }

  /** Verifica se os agentes e ferramentas do modelo estão disponíveis no projeto. */
  async checkTemplate(actor: Actor, id: string, projectId: string, replacements: Record<string, string> = {}): Promise<TemplateCheckDTO> {
    const tpl = await this.getTemplate(actor, id);
    const c = await this.context(actor, projectId);
    const info = new Map<string, AgentInfoDTO>(c.agentsInfo.map((a) => [a.slug, a]));
    const authorized = new Set(c.detail.authorizedAgents.map((a) => a.slug));
    const slugs = [...new Set(tpl.data.tasks.map((t) => replacements[t.agentSlug] ?? t.agentSlug))];
    const agents = slugs.map((slug) => {
      const a = info.get(slug);
      const hire = c.hires.find((h) => h.slug === slug);
      const status: TemplateCheckDTO["agents"][number]["status"] = !a
        ? "unknown"
        : !hire
          ? "not_hired"
          : hire.status !== "active"
            ? "inactive"
            : !a.available
              ? "unavailable"
              : !authorized.has(slug)
                ? "not_authorized"
                : "ready";
      return { slug, name: a?.name ?? slug, status, plannedTools: (a?.tools ?? []).filter((t) => t.status === "planned").map((t) => t.name) };
    });
    const LABEL = { not_hired: "não contratado", inactive: "desativado", unavailable: "indisponível (modelo não configurado)", not_authorized: "não autorizado neste projeto", unknown: "não existe mais" } as const;
    const problems = agents.filter((a) => a.status !== "ready").map((a) => `${a.name}: ${LABEL[a.status as keyof typeof LABEL]}`);
    if (c.detail.status === "running") problems.push("Pause a execução antes de aplicar um modelo.");
    return { ok: problems.length === 0, agents, problems };
  }

  /** Aplica o modelo como nova versão do plano (validada pelo Sigma; requer aprovação). */
  async applyTemplate(actor: Actor, projectId: string, templateId: string, replacements: Record<string, string>) {
    const check = await this.checkTemplate(actor, templateId, projectId, replacements);
    if (!check.ok) throw new SigmaError("validation_error", `Não é possível aplicar o modelo: ${check.problems.join("; ")}`, check.problems);
    const tpl = await this.getTemplate(actor, templateId);
    const d = await this.deps.sigma.get(actor, projectId);
    const objective = d.plan?.data.objective ?? d.briefing?.objective ?? d.name;
    const plan = planFromTemplate(tpl.data, objective, replacements);
    return this.deps.sigma.updatePlan(actor, projectId, plan, d.plan?.version ?? 0);
  }
}
