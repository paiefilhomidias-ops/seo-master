import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { analyticsContextFor, channelGuidelinesFor, knowledgeCatalogFor } from "@seo-master/agent-core";
import {
  AgentTaskOutput,
  Briefing,
  DEFAULT_SETTINGS,
  ExecutionPlan,
  ProjectSettings,
  SigmaChatOutput,
  type ExecutionGraphDTO,
  type SigmaChatAction,
  type SigmaHandoffV1,
  type SigmaProjectDetailDTO,
  type SigmaProjectSummaryDTO,
} from "@seo-master/contracts";
import {
  executionPlans,
  files,
  projectDeliveries,
  projectTasks,
  projects,
  sigmaMessages,
  taskResults,
  type Tx,
} from "@seo-master/db";
import { SigmaCore, SigmaError, type Actor, type SigmaDeps } from "./core";
import { SigmaEngine } from "./engine";
import { estimatePlan, normalizeTeam, validatePlan } from "./planner";
import { LIMITS, requiresApproval } from "./policy";
import { CHAT_SYSTEM, PLANNER_SYSTEM, plannerPrompt } from "./prompts";
import { SigmaRunner } from "./runner";

const defaultName = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t ? (t.length > 60 ? `${t.slice(0, 57)}…` : t) : "Novo projeto";
};

/**
 * SigmaService — operações do usuário sobre projetos coordenados pelo Sigma.
 * Infraestrutura central: outros módulos integram-se registrando agentes no
 * AgentRegistry e criando projetos/handoffs, sem reconstruir a coordenação.
 */
export class SigmaService {
  readonly core: SigmaCore;
  readonly engine: SigmaEngine;
  readonly runner: SigmaRunner;

  constructor(deps: SigmaDeps, log?: ConstructorParameters<typeof SigmaRunner>[2]) {
    this.core = new SigmaCore(deps);
    this.engine = new SigmaEngine(this.core);
    this.runner = new SigmaRunner(this.core, this.engine, log);
  }

  /** Voiceover Review (injetado pela API): revisa a narração mais recente do projeto. */
  private voiceReview: { request: (a: Actor, projectId: string) => Promise<{ id: string; name: string }> } | null = null;
  setVoiceReview(port: { request: (a: Actor, projectId: string) => Promise<{ id: string; name: string }> }) {
    this.voiceReview = port;
  }

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.core.tx(actor, fn);
  }

  /** Agentes conhecidos pelo workspace (catálogo do Marketplace + próprios), para exibição. */
  agents(actor: Actor) {
    return this.tx(actor, (tx) => this.core.deps.directory.infoForWorkspace(tx, actor.workspaceId));
  }

  /* ---------------- Consultas ---------------- */

  async list(actor: Actor): Promise<SigmaProjectSummaryDTO[]> {
    return this.tx(actor, async (tx) => {
      const rows = await tx.select().from(projects).where(and(eq(projects.workspaceId, actor.workspaceId), isNull(projects.archivedAt))).orderBy(desc(projects.updatedAt));
      const plans = rows.length
        ? await tx
            .select({ projectId: executionPlans.projectId, version: sql<number>`max(${executionPlans.version}) filter (where ${executionPlans.status} = 'approved')` })
            .from(executionPlans)
            .where(inArray(executionPlans.projectId, rows.map((r) => r.id)))
            .groupBy(executionPlans.projectId)
        : [];
      const versions = new Map(plans.map((p) => [p.projectId, p.version]));
      const counts = rows.length
        ? await tx
            .select({ projectId: projectTasks.projectId, planVersion: projectTasks.planVersion, status: projectTasks.status, n: sql<number>`count(*)::int` })
            .from(projectTasks)
            .where(inArray(projectTasks.projectId, rows.map((r) => r.id)))
            .groupBy(projectTasks.projectId, projectTasks.planVersion, projectTasks.status)
        : [];
      return rows.map((p) => {
        const mine = counts.filter((c) => c.projectId === p.id && c.planVersion === versions.get(p.id));
        return {
          id: p.id,
          name: p.name,
          status: p.status,
          progress: {
            done: mine.filter((c) => c.status === "done").reduce((a, c) => a + c.n, 0),
            total: mine.filter((c) => c.status !== "cancelled").reduce((a, c) => a + c.n, 0),
          },
          updatedAt: new Date(p.updatedAt).toISOString(),
          sourceIdeaId: p.sourceIdeaId,
        };
      });
    });
  }

  get(actor: Actor, projectId: string): Promise<SigmaProjectDetailDTO> {
    return this.tx(actor, (tx) => this.core.detail(tx, actor, projectId));
  }

  /** Estado real da execução para o Agent Canvas. */
  async executionGraph(actor: Actor, projectId: string): Promise<ExecutionGraphDTO> {
    const d = await this.get(actor, projectId);
    return {
      projectId,
      status: d.status,
      progress: d.progress,
      nodes: d.tasks.map((t) => ({ id: t.id, key: t.key, title: t.title, stageKey: t.stageKey, agentSlug: t.agentSlug, status: t.status, attempts: t.attempts, issue: ["failed", "needs_user", "blocked"].includes(t.status) ? t.lastError : null })),
      edges: d.tasks.flatMap((t) => t.dependsOn.map((dep) => ({ from: dep, to: t.key }))),
      activeAgents: [...new Set(d.tasks.filter((t) => t.status === "running" || t.status === "reviewing").map((t) => t.agentSlug))],
      issues: d.tasks.filter((t) => t.lastError && ["failed", "needs_user", "blocked"].includes(t.status)).map((t) => `${t.key}: ${t.lastError}`),
      deliverables: d.tasks.flatMap((t) => {
        const r = [...t.results].reverse().find((x) => x.status === "accepted" || x.status === "accepted_by_user");
        return r ? [{ taskKey: t.key, summary: r.output.summary }] : [];
      }),
    };
  }

  /* ---------------- Entrada: Idea Studio ---------------- */

  /**
   * Recebe o pacote do Idea Studio (evento sigma.project_handoff.created):
   * registra memória do projeto, cumprimenta o usuário e elabora o plano.
   * Idempotente: só processa projetos em "awaiting_sigma".
   */
  async intake(actor: Actor, projectId: string, handoff: SigmaHandoffV1) {
    const claimed = await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      if (p.status !== "awaiting_sigma") return false;
      await tx.update(projects).set({ status: "planning", settings: p.settings ?? DEFAULT_SETTINGS, updatedAt: new Date() }).where(eq(projects.id, projectId));
      await this.core.deps.directory.authorizeDefaults(tx, actor, projectId);
      const b = handoff.briefing;
      const mem = (kind: string, content: string) => this.core.addMemory(tx, actor, { projectId, scope: "project", kind, content, source: "briefing do Idea Studio" });
      await mem("objective", `${b.objective} — ${b.coreIdea}`);
      await mem("briefing", `Público: ${b.targetAudience}. Formato: ${b.format}. Duração: ${b.estimatedDuration}. Estilo visual: ${b.visualStyle}. Estilo narrativo: ${b.narrativeStyle}.`);
      for (const r of handoff.userDirectives.requirements) await mem("decision", `Requisito: ${r}`);
      for (const c of handoff.userDirectives.constraints) await mem("constraint", c);
      for (const pref of handoff.userDirectives.preferences) await mem("preference", pref);
      await this.core.addMessage(tx, actor, projectId, {
        role: "assistant",
        content: `Recebi o briefing “${b.projectName}” do Idea Studio, com a entrevista completa${handoff.attachments.length ? ` e ${handoff.attachments.length} anexo(s)` : ""}. Vou elaborar o plano de execução.`,
      });
      await this.core.addActivity(tx, actor, projectId, { type: "briefing_received", actor: "sigma", summary: `Briefing v${handoff.source.briefingVersion} recebido do Idea Studio.` });
      return true;
    });
    if (!claimed) return;
    try {
      await this.generatePlan(actor, projectId);
    } catch (e) {
      await this.tx(actor, async (tx) => {
        await this.core.setStatus(tx, projectId, "draft");
        await this.core.addMessage(tx, actor, projectId, {
          role: "assistant",
          content: `Não consegui elaborar o plano agora (${(e as Error).message}). Me peça para “criar o plano” quando quiser tentar de novo.`,
        });
      });
    }
  }

  /** Projeto criado no Projects & AI Workspace: mesmas configurações e autorizações padrão do Sigma. */
  async createProject(actor: Actor, input: { name: string; description: string; objectives: string[]; category: string | null; tags: string[]; channelId: string | null; dueDate: string | null; origin: string }) {
    return this.tx(actor, async (tx) => {
      const [p] = await tx
        .insert(projects)
        .values({ workspaceId: actor.workspaceId, name: input.name, description: input.description, objectives: input.objectives, category: input.category, tags: input.tags, channelId: input.channelId, dueDate: input.dueDate, status: "draft", settings: DEFAULT_SETTINGS, createdBy: actor.userId })
        .returning();
      const n = await this.core.deps.directory.authorizeDefaults(tx, actor, p!.id);
      await this.core.addActivity(tx, actor, p!.id, { type: "project_created", actor: "user", summary: `Projeto criado ${input.origin}. ${n} agente(s) contratado(s) autorizado(s).` });
      return p!.id;
    });
  }

  /* ---------------- Conversa ---------------- */

  /** Inicia um projeto conversando diretamente com o Sigma. */
  async create(actor: Actor, input: { text?: string; attachmentIds?: string[] }) {
    const id = await this.tx(actor, async (tx) => {
      const [p] = await tx
        .insert(projects)
        .values({ workspaceId: actor.workspaceId, name: defaultName(input.text ?? ""), status: "draft", settings: DEFAULT_SETTINGS, createdBy: actor.userId })
        .returning();
      const n = await this.core.deps.directory.authorizeDefaults(tx, actor, p!.id);
      await this.core.addActivity(tx, actor, p!.id, { type: "project_created", actor: "user", summary: `Projeto criado na conversa com o Sigma. ${n} agente(s) contratado(s) autorizado(s).` });
      return p!.id;
    });
    if (input.text || input.attachmentIds?.length) return this.send(actor, id, { text: input.text ?? "", attachmentIds: input.attachmentIds ?? [] });
    return this.get(actor, id);
  }

  async send(actor: Actor, projectId: string, input: { text: string; attachmentIds: string[] }) {
    if (!input.text.trim() && !input.attachmentIds.length) throw new SigmaError("validation_error", "Mensagem vazia.");
    await this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      if (input.attachmentIds.length) {
        const found = await tx.select({ id: files.id }).from(files).where(and(inArray(files.id, input.attachmentIds), isNull(files.deletedAt)));
        if (found.length !== new Set(input.attachmentIds).size) throw new SigmaError("validation_error", "Anexo inválido.");
      }
      await this.core.addMessage(tx, actor, projectId, { role: "user", content: input.text.trim(), attachmentIds: input.attachmentIds, byUser: true });
    });
    return this.respond(actor, projectId);
  }

  /** Resposta do Sigma à última mensagem (também usada para tentar de novo). */
  async respond(actor: Actor, projectId: string) {
    const state = await this.tx(actor, async (tx) => {
      const detail = await this.core.detail(tx, actor, projectId);
      const last = [...detail.messages].reverse().find((m) => m.kind === "chat");
      if (!last || last.role !== "user") throw new SigmaError("conflict", "Não há mensagem aguardando resposta.");
      const fileRows = await this.core.projectFiles(tx, projectId);
      return { detail, fileRows };
    });
    const d = state.detail;
    const snapshot = {
      projeto: d.name,
      status: d.status,
      configuracoes: d.settings,
      briefing: d.briefing,
      plano: d.plan ? { versao: d.plan.version, status: d.plan.status, ...d.plan.data } : null,
      tarefas: d.tasks.map((t) => ({
        chave: t.key,
        titulo: t.title,
        agente: t.agentSlug,
        status: t.status,
        tentativas: t.attempts,
        problema: t.lastError,
        resultado: t.results.at(-1) ? { status: t.results.at(-1)!.status, resumo: t.results.at(-1)!.output.summary, avaliacao: t.results.at(-1)!.review?.feedback ?? null } : null,
      })),
      entrega: d.delivery ? { status: d.delivery.status, resumo: d.delivery.data.summary, pendencias: d.delivery.data.pendingItems } : null,
      memoria: d.memory.map((m) => `[${m.scope}/${m.kind}${m.agentSlug ? `/${m.agentSlug}` : ""}] ${m.content}`),
      registro_recente: d.activity.slice(0, 40).map((a) => `${a.createdAt} ${a.actor}: ${a.summary}`),
      custo: d.cost,
      agentes_autorizados_no_projeto: d.authorizedAgents.map((a) => `${a.slug}: ${a.name}`),
      agentes_do_marketplace: this.core.deps.directory.catalog().map((a) => `${a.slug}: ${a.name} — ${a.role}`),
      pendencias_do_usuario: d.pending.map((p) => p.label),
    };
    const fileMap = new Map(state.fileRows.map((f) => [f.id, f]));
    const messages = d.messages
      .filter((m) => m.kind === "chat" || m.kind === "plan" || m.kind === "delivery")
      .slice(-40)
      .map((m) => {
        const attached = m.attachments
          .map((a) => fileMap.get(a.id))
          .filter(Boolean)
          .map((f) => `<anexo nome="${f!.name}">\n${f!.textExcerpt?.slice(0, 15_000) ?? "(conteúdo não legível; considere apenas o nome)"}\n</anexo>`)
          .join("\n");
        return { role: m.role === "user" ? ("user" as const) : ("assistant" as const), content: [attached, m.content].filter(Boolean).join("\n\n") || "(anexo)" };
      });
    // Conversas começam pelo usuário e alternam papéis.
    const merged: { role: "user" | "assistant"; content: string }[] = [];
    for (const m of messages) {
      const prev = merged.at(-1);
      if (prev && prev.role === m.role) prev.content += `\n\n${m.content}`;
      else merged.push({ ...m });
    }
    if (merged[0]?.role === "assistant") merged.unshift({ role: "user", content: "(início da conversa)" });
    merged[merged.length - 1]!.content += `\n\n<estado_atual_do_projeto>\n${JSON.stringify(snapshot, null, 2)}\n</estado_atual_do_projeto>`;

    const res = await this.core.callAI(actor, { purpose: "sigma.chat", system: CHAT_SYSTEM, messages: merged, schema: SigmaChatOutput, effort: "medium", maxTokens: 8_000 }, { projectId });
    await this.tx(actor, async (tx) => {
      await this.core.addMessage(tx, actor, projectId, { role: "assistant", content: res.data.reply });
      for (const m of res.data.memory) await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: m.kind, content: m.content, source: "conversa com o usuário" });
      // Renomeia apenas nomes automáticos (nunca um nome dado pelo usuário ou pelo briefing).
      const autoNamed = d.name === defaultName("") || d.name === defaultName(d.messages.find((x) => x.role === "user")?.content ?? "");
      if (res.data.projectName && autoNamed && !d.sourceIdeaId) {
        await tx.update(projects).set({ name: res.data.projectName }).where(eq(projects.id, projectId));
      }
    });

    for (const action of res.data.actions) await this.applyAction(actor, projectId, action);
    return this.get(actor, projectId);
  }

  private async applyAction(actor: Actor, projectId: string, action: SigmaChatAction) {
    try {
      switch (action.type) {
        case "create_plan":
          return void (await this.generatePlan(actor, projectId));
        case "revise_plan":
          return void (await this.generatePlan(actor, projectId, action.instructions));
        case "pause":
          return void (await this.pause(actor, projectId));
        case "resume":
          return void (await this.resume(actor, projectId));
        case "rerun_task":
          return void (await this.rerunTask(actor, projectId, action.taskKey, { feedback: action.feedback }));
        case "cancel_task":
          return void (await this.cancelTask(actor, projectId, action.taskKey));
        case "add_agent": {
          const r = await this.tx(actor, (tx) => this.core.deps.directory.authorize(tx, actor, projectId, action.agentSlug));
          const name = this.core.agentName(action.agentSlug);
          const text =
            r === "authorized"
              ? `${name} foi autorizado neste projeto.`
              : r === "inactive"
                ? `${name} está desativado. Ative-o em Meus Agentes para adicioná-lo.`
                : `${name} ainda não foi contratado. Contrate-o no Marketplace (gratuito) para adicioná-lo.`;
          await this.tx(actor, (tx) => this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: text }));
          return;
        }
        case "request_voice_review": {
          if (!this.voiceReview) throw new Error("Voiceover Review indisponível.");
          const r = await this.voiceReview.request(actor, projectId);
          await this.tx(actor, (tx) => this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: `Revisão da narração solicitada ao Voiceover Review (“${r.name}”). O resultado aparece na atividade do projeto quando a análise terminar e fica em Revisão de narração.` }));
          return;
        }
      }
    } catch (e) {
      await this.tx(actor, (tx) =>
        this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: `Não foi possível executar “${action.type}”: ${(e as Error).message}` }),
      );
    }
  }

  /* ---------------- Planejamento ---------------- */

  /** Elabora (ou revisa, com instruções) o plano. Valida e corrige automaticamente uma vez. */
  async generatePlan(actor: Actor, projectId: string, instructions?: string) {
    const input = await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      if (p.status === "running") throw new SigmaError("conflict", "Pause a execução antes de alterar o plano.");
      const settings = this.core.settingsOf(p);
      const handoff = await this.core.handoff(tx, projectId);
      const memory = await this.core.memoryOf(tx, actor, projectId);
      const msgs = await tx.select().from(sigmaMessages).where(and(eq(sigmaMessages.projectId, projectId), eq(sigmaMessages.kind, "chat"))).orderBy(asc(sigmaMessages.seq));
      const current = await this.core.latestPlan(tx, projectId);
      const { registry } = await this.core.agentsFor(tx, actor, projectId);
      if (!registry.list().length) {
        throw new SigmaError("conflict", "Nenhum agente está autorizado neste projeto. Contrate agentes no Marketplace e adicione-os ao projeto para que eu possa planejar.");
      }
      const teams = await this.core.teamsOf(tx, actor, projectId);
      const channel = await channelGuidelinesFor(tx, { workspaceId: actor.workspaceId, projectId, agentSlug: "sigma", system: true });
      const knowledge = await knowledgeCatalogFor(tx, { workspaceId: actor.workspaceId, projectId });
      const analytics = await analyticsContextFor(tx, { workspaceId: actor.workspaceId, projectId, agentSlug: "sigma" });
      await this.core.setStatus(tx, projectId, "planning");
      return { p, settings, handoff, memory, msgs, current, registry, teams, channel, knowledge, analytics };
    });
    const authorizedSlugs = new Set(input.registry.list().map((a) => a.slug));
    const notAuthorized = this.core.deps.directory.catalog().filter((a) => !authorizedSlugs.has(a.slug));

    const base = {
      projectName: input.p.name,
      briefing: input.handoff ? Briefing.parse(input.handoff.briefing) : null,
      conversation: input.msgs.slice(-30).map((m) => `${m.role === "user" ? "Usuário" : "Sigma"}: ${m.content}`).join("\n"),
      directives: [...input.memory.filter((m) => m.scope !== "agent").map((m) => `[${m.kind}] ${m.content}`), ...(input.channel ? [`[canal] Siga a identidade e as diretrizes aprovadas do canal ao planejar:\n${input.channel}`] : []), ...(input.analytics ? [`[desempenho] Dados do YouTube Analytics liberados para o Sigma — use-os para priorizar, distinguindo fatos de hipóteses:\n${input.analytics}`] : []), ...(input.knowledge ? [`[conhecimento] Bibliotecas do SEO Knowledge Studio disponíveis neste projeto (os agentes autorizados as consultam automaticamente nas tarefas; prefira-os para tarefas que dependem desse conhecimento):\n${input.knowledge}`] : [])],
      agents: input.registry.info(),
      recommendable: notAuthorized.map((a) => ({ slug: a.slug, name: a.name, role: a.role })),
      settings: input.settings,
      currentPlan: instructions && input.current ? ExecutionPlan.parse(input.current.data) : undefined,
      instructions,
      teams: input.teams
        .filter((t) => t.status === "active")
        .map((t) => ({ name: t.name, objective: t.objective, norms: t.norms, leader: t.leaderSlug, members: t.members.map((m) => ({ slug: m.agentSlug, name: this.core.agentName(m.agentSlug), responsibility: m.responsibility })) })),
    };

    let plan: ExecutionPlan | null = null;
    let problems: string[] = [];
    try {
      for (let round = 0; round <= LIMITS.maxPlanRepairs && !plan; round++) {
        const res = await this.core.callAI(actor, {
          purpose: "sigma.plan",
          system: PLANNER_SYSTEM,
          messages: [{ role: "user", content: plannerPrompt({ ...base, validationProblems: problems }) }],
          schema: ExecutionPlan,
          effort: "high",
          maxTokens: 24_000,
        }, { projectId });
        problems = validatePlan(res.data, input.registry, input.settings);
        if (!problems.length) {
          plan = normalizeTeam(res.data, input.registry);
          // Recomendações só podem citar agentes reais do Marketplace ainda não autorizados.
          plan.recommendedAgents = plan.recommendedAgents.filter((r) => notAuthorized.some((a) => a.slug === r.agentSlug));
        }
      }
    } catch (e) {
      await this.tx(actor, (tx) => this.core.setStatus(tx, projectId, input.current ? "awaiting_plan_approval" : "draft"));
      throw e;
    }
    if (!plan) {
      await this.tx(actor, async (tx) => {
        await this.core.setStatus(tx, projectId, input.current ? "awaiting_plan_approval" : "draft");
        await this.core.addActivity(tx, actor, projectId, { type: "plan_invalid", actor: "sigma", summary: `Plano descartado por inconsistências: ${problems.join("; ")}` });
      });
      throw new SigmaError("validation_error", `Não consegui montar um plano consistente: ${problems.join("; ")}`);
    }

    return this.savePlan(actor, projectId, plan, instructions ? "ai_revision" : "ai");
  }

  private async savePlan(actor: Actor, projectId: string, plan: ExecutionPlan, source: "ai" | "ai_revision" | "user_edit") {
    const autoApprove = await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      const settings = this.core.settingsOf(p);
      const prev = await this.core.latestPlan(tx, projectId);
      const { registry } = await this.core.agentsFor(tx, actor, projectId);
      if (prev?.status === "draft") await tx.update(executionPlans).set({ status: "superseded" }).where(eq(executionPlans.id, prev.id));
      const version = (prev?.version ?? 0) + 1;
      const estimate = estimatePlan(plan, registry);
      await tx.insert(executionPlans).values({ projectId, workspaceId: actor.workspaceId, version, source, data: plan, estimate, createdBy: actor.userId });
      const needs = requiresApproval(settings.autonomyLevel, "plan");
      const team = plan.team.map((m) => `${this.core.agentName(m.agentSlug)} (${m.justification})`).join("; ");
      const recs = plan.recommendedAgents.length
        ? ` Recomendo também contratar: ${plan.recommendedAgents.map((r) => `${this.core.agentName(r.agentSlug)} (${r.reason})`).join("; ")}.`
        : "";
      await this.core.addMessage(tx, actor, projectId, {
        role: "assistant",
        kind: "plan",
        ref: version,
        content: `${source === "user_edit" ? "Registrei sua edição do plano" : source === "ai_revision" ? "Revisei o plano" : "Elaborei o plano"} (v${version}): ${plan.tasks.length} tarefas em ${plan.stages.length} etapas. Equipe: ${team}. Estimativa: cerca de ${(estimate.inputTokens + estimate.outputTokens).toLocaleString("pt-BR")} tokens (≈ ${Math.ceil(estimate.estimatedUsd * 100).toLocaleString("pt-BR")} créditos).${recs}${needs ? " Revise e aprove para eu iniciar." : ""}`,
      });
      await this.core.addActivity(tx, actor, projectId, { type: "plan_created", actor: source === "user_edit" ? "user" : "sigma", summary: `Plano v${version} (${source}).` });
      await this.core.setStatus(tx, projectId, "awaiting_plan_approval");
      return !needs;
    });
    if (autoApprove) return this.approvePlan(actor, projectId, { automatic: true });
    return this.get(actor, projectId);
  }

  /** Edição manual do plano pelo usuário (com controle de versão). */
  async updatePlan(actor: Actor, projectId: string, data: ExecutionPlan, baseVersion: number) {
    const { settings, registry } = await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      if (p.status === "running") throw new SigmaError("conflict", "Pause a execução antes de editar o plano.");
      const latest = await this.core.latestPlan(tx, projectId);
      if ((latest?.version ?? 0) !== baseVersion) throw new SigmaError("conflict", "O plano foi atualizado enquanto você editava. Recarregue para continuar.");
      return { settings: this.core.settingsOf(p), registry: (await this.core.agentsFor(tx, actor, projectId)).registry };
    });
    const problems = validatePlan(data, registry, settings);
    if (problems.length) throw new SigmaError("validation_error", `Plano inválido: ${problems.join("; ")}`, problems);
    return this.savePlan(actor, projectId, normalizeTeam(data, registry), "user_edit");
  }

  /**
   * Aprova o plano mais recente e materializa as tarefas. Tarefas concluídas
   * de um plano anterior com mesma chave, agente e título são reaproveitadas
   * (evita trabalho duplicado).
   */
  async approvePlan(actor: Actor, projectId: string, opts: { automatic?: boolean } = {}) {
    await this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      const latest = await this.core.latestPlan(tx, projectId);
      if (!latest || latest.status !== "draft") throw new SigmaError("conflict", "Não há plano aguardando aprovação.");
      const previous = await this.core.approvedPlan(tx, projectId);
      const plan = ExecutionPlan.parse(latest.data);

      const reusable = new Map<string, { id: string; finishedAt: Date | null }>();
      if (previous) {
        const old = await this.core.tasksOf(tx, projectId, previous.version);
        for (const t of old) {
          const next = plan.tasks.find((n) => n.key === t.key);
          if (t.status === "done" && next && next.agentSlug === t.agentSlug && next.title === t.title && next.description === t.description) {
            reusable.set(t.key, { id: t.id, finishedAt: t.finishedAt });
          }
        }
        await tx.update(executionPlans).set({ status: "superseded" }).where(eq(executionPlans.id, previous.id));
        // Tarefas do plano anterior que ainda não terminaram são canceladas.
        await tx
          .update(projectTasks)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.planVersion, previous.version), inArray(projectTasks.status, ["pending", "awaiting_approval", "queued", "needs_user", "blocked", "failed"])));
        await tx.update(projectDeliveries).set({ status: "superseded" }).where(and(eq(projectDeliveries.projectId, projectId), eq(projectDeliveries.status, "awaiting_approval")));
      }

      await tx.update(executionPlans).set({ status: "approved", approvedAt: new Date() }).where(eq(executionPlans.id, latest.id));
      for (const [i, t] of plan.tasks.entries()) {
        const reuse = reusable.get(t.key);
        const [row] = await tx
          .insert(projectTasks)
          .values({
            projectId,
            workspaceId: actor.workspaceId,
            planVersion: latest.version,
            key: t.key,
            stageKey: t.stageKey,
            title: t.title,
            description: t.description,
            agentSlug: t.agentSlug,
            dependsOn: t.dependsOn,
            priority: t.priority,
            expectedOutput: t.expectedOutput,
            qualityCriteria: t.qualityCriteria,
            condition: t.condition,
            dueDate: t.dueDate,
            position: i,
            status: reuse ? "done" : "pending",
            finishedAt: reuse?.finishedAt ?? null,
          })
          .returning();
        if (reuse) {
          const prior = await tx.select().from(taskResults).where(eq(taskResults.taskId, reuse.id)).orderBy(desc(taskResults.createdAt));
          const accepted = prior.find((r) => r.status === "accepted" || r.status === "accepted_by_user");
          if (accepted) {
            await tx.insert(taskResults).values({ taskId: row!.id, projectId, workspaceId: actor.workspaceId, attempt: accepted.attempt, agentSlug: accepted.agentSlug, status: accepted.status, output: accepted.output, review: accepted.review });
          }
        }
      }

      await this.core.addMemory(tx, actor, {
        projectId,
        scope: "project",
        kind: "decision",
        content: `Plano v${latest.version} aprovado${opts.automatic ? " automaticamente (modo autônomo)" : " pelo usuário"}: ${plan.objective}`,
        source: "aprovação do plano",
      });
      await this.core.addActivity(tx, actor, projectId, {
        type: "plan_approved",
        actor: opts.automatic ? "sigma" : "user",
        summary: `Plano v${latest.version} aprovado${reusable.size ? `; ${reusable.size} tarefa(s) concluída(s) reaproveitada(s)` : ""}.`,
      });
      await this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: `Plano v${latest.version} aprovado. Execução iniciada.` });
      await this.core.setStatus(tx, projectId, "running");
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  /* ---------------- Configurações ---------------- */

  async updateSettings(actor: Actor, projectId: string, patch: Partial<ProjectSettings>) {
    return this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      const next = ProjectSettings.parse({ ...this.core.settingsOf(p), ...patch });
      const { registry } = await this.core.agentsFor(tx, actor, projectId);
      const unknown = next.manualAgents.filter((s) => !registry.get(s));
      if (unknown.length) throw new SigmaError("validation_error", `Agentes não autorizados neste projeto: ${unknown.join(", ")}`);
      await tx.update(projects).set({ settings: next, updatedAt: new Date() }).where(eq(projects.id, projectId));
      const labels = {
        selectionMode: { auto: "automática", manual: "manual" },
        autonomyLevel: { assisted: "assistido", semi: "semiautônomo", autonomous: "autônomo" },
      };
      const changes = [
        patch.selectionMode && `seleção de agentes ${labels.selectionMode[patch.selectionMode]}`,
        patch.manualAgents && `equipe: ${patch.manualAgents.map((s) => this.core.agentName(s)).join(", ") || "nenhum agente"}`,
        patch.autonomyLevel && `autonomia ${labels.autonomyLevel[patch.autonomyLevel]}`,
        patch.tokenBudget && `orçamento de ${patch.tokenBudget.toLocaleString("pt-BR")} tokens`,
      ].filter(Boolean);
      if (changes.length) {
        await this.core.addActivity(tx, actor, projectId, { type: "settings_changed", actor: "user", summary: `Configurações: ${changes.join("; ")}.` });
        await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: "change", content: `Configurações alteradas: ${changes.join("; ")}.`, source: "ajustes do projeto" });
      }
      return this.core.detail(tx, actor, projectId);
    });
  }

  /* ---------------- Controle da execução ---------------- */

  async pause(actor: Actor, projectId: string) {
    await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      if (p.status !== "running") throw new SigmaError("conflict", "O projeto não está em execução.");
      await this.core.setStatus(tx, projectId, "paused");
      await this.core.addActivity(tx, actor, projectId, { type: "paused", actor: "user", summary: "Execução pausada. Tarefas em andamento terminam e nada novo é iniciado." });
      await this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: "Execução pausada." });
    });
    return this.get(actor, projectId);
  }

  async resume(actor: Actor, projectId: string) {
    await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      if (!["paused", "needs_attention", "consolidating"].includes(p.status)) throw new SigmaError("conflict", "Não há execução para retomar.");
      if (!(await this.core.approvedPlan(tx, projectId))) throw new SigmaError("conflict", "Aprove um plano antes de retomar.");
      const paused = (await this.core.teamsOf(tx, actor, projectId)).filter((t) => t.status === "paused");
      if (paused.length) throw new SigmaError("conflict", `A equipe ${paused.map((t) => `“${t.name}”`).join(", ")} está pausada. Reative a equipe para retomar.`);
      if (this.runner.isActive(projectId) && p.status === "consolidating") throw new SigmaError("conflict", "A consolidação já está em andamento.");
      await this.engine.recoverInterrupted(tx, projectId);
      await this.core.setStatus(tx, projectId, "running");
      await this.core.addActivity(tx, actor, projectId, { type: "resumed", actor: "user", summary: "Execução retomada." });
      await this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: "Execução retomada." });
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  private async findTask(tx: Tx, actor: Actor, projectId: string, key: string) {
    await this.core.loadProject(tx, actor, projectId);
    const plan = await this.core.approvedPlan(tx, projectId);
    if (!plan) throw new SigmaError("conflict", "Não há plano aprovado.");
    const [t] = await tx.select().from(projectTasks).where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.planVersion, plan.version), eq(projectTasks.key, key)));
    if (!t) throw new SigmaError("not_found", `Tarefa ${key} não encontrada.`);
    return t;
  }

  /** Volta o projeto para "running" e invalida a entrega pendente (algo mudou). */
  private async reopen(tx: Tx, actor: Actor, projectId: string) {
    const p = await this.core.loadProject(tx, actor, projectId);
    await tx.update(projectDeliveries).set({ status: "superseded" }).where(and(eq(projectDeliveries.projectId, projectId), eq(projectDeliveries.status, "awaiting_approval")));
    if (p.status !== "paused") await this.core.setStatus(tx, projectId, "running");
  }

  /** Autoriza uma tarefa (modo assistido). */
  async approveTask(actor: Actor, projectId: string, key: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.findTask(tx, actor, projectId, key);
      if (t.status !== "awaiting_approval") throw new SigmaError("conflict", `A tarefa ${key} não aguarda autorização.`);
      await tx.update(projectTasks).set({ status: "queued", updatedAt: new Date() }).where(eq(projectTasks.id, t.id));
      await this.core.addActivity(tx, actor, projectId, { type: "task_approved", actor: "user", summary: `Tarefa ${key} autorizada.`, taskKey: key });
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  /** Refaz uma tarefa com feedback e, opcionalmente, outro agente. */
  async rerunTask(actor: Actor, projectId: string, key: string, input: { feedback?: string; agentSlug?: string }) {
    await this.tx(actor, async (tx) => {
      const p = await this.core.loadProject(tx, actor, projectId);
      const t = await this.findTask(tx, actor, projectId, key);
      if (t.status === "running" || t.status === "reviewing") throw new SigmaError("conflict", `A tarefa ${key} está em execução.`);
      if (input.agentSlug) {
        const settings = this.core.settingsOf(p);
        if (!(await this.core.agentsFor(tx, actor, projectId)).registry.get(input.agentSlug)) {
          throw new SigmaError("validation_error", "Este agente não está ativo ou autorizado neste projeto.");
        }
        if (settings.selectionMode === "manual" && !settings.manualAgents.includes(input.agentSlug)) {
          throw new SigmaError("validation_error", "Este agente não faz parte da equipe escolhida.");
        }
      }
      const needsApproval = requiresApproval(this.core.settingsOf(p).autonomyLevel, "task_run");
      await tx
        .update(projectTasks)
        .set({
          status: needsApproval ? "awaiting_approval" : "queued",
          agentSlug: input.agentSlug ?? t.agentSlug,
          pendingFeedback: input.feedback?.trim() || t.pendingFeedback || "Refaça a tarefa buscando melhor qualidade.",
          revisions: 0,
          failures: 0,
          lastError: null,
          finishedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(projectTasks.id, t.id));
      // Tarefas que dependiam desta voltam a aguardar o novo resultado.
      const plan = await this.core.approvedPlan(tx, projectId);
      const all = await this.core.tasksOf(tx, projectId, plan!.version);
      const downstream = new Set<string>();
      const walk = (k: string) => all.filter((x) => x.dependsOn.includes(k)).forEach((x) => { if (!downstream.has(x.key)) { downstream.add(x.key); walk(x.key); } });
      walk(key);
      if (downstream.size) {
        await tx
          .update(projectTasks)
          .set({ status: "pending", lastError: null, updatedAt: new Date() })
          .where(and(eq(projectTasks.projectId, projectId), eq(projectTasks.planVersion, plan!.version), inArray(projectTasks.key, [...downstream]), inArray(projectTasks.status, ["done", "blocked", "needs_user", "failed", "awaiting_approval", "queued"])));
      }
      await this.core.addActivity(tx, actor, projectId, {
        type: "task_rerun",
        actor: "user",
        summary: `Refazer ${key}${input.agentSlug ? ` com ${input.agentSlug}` : ""}${input.feedback ? `: ${input.feedback}` : ""}${downstream.size ? `. Dependentes reabertas: ${[...downstream].join(", ")}` : ""}.`,
        taskKey: key,
      });
      if (input.feedback) await this.core.addMemory(tx, actor, { projectId, scope: "agent", agentSlug: input.agentSlug ?? t.agentSlug, kind: "lesson", content: input.feedback, source: `pedido do usuário em ${key}` });
      await this.reopen(tx, actor, projectId);
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  /** Aceita o último resultado de uma tarefa como está (decisão do usuário). */
  async acceptTaskResult(actor: Actor, projectId: string, key: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.findTask(tx, actor, projectId, key);
      if (t.status !== "needs_user") throw new SigmaError("conflict", `A tarefa ${key} não aguarda decisão.`);
      const [r] = await tx.select().from(taskResults).where(eq(taskResults.taskId, t.id)).orderBy(desc(taskResults.createdAt)).limit(1);
      if (!r) throw new SigmaError("conflict", "Não há resultado para aceitar.");
      AgentTaskOutput.parse(r.output);
      await tx.update(taskResults).set({ status: "accepted_by_user" }).where(eq(taskResults.id, r.id));
      await tx.update(projectTasks).set({ status: "done", lastError: null, finishedAt: new Date(), updatedAt: new Date() }).where(eq(projectTasks.id, t.id));
      await this.core.addActivity(tx, actor, projectId, { type: "result_accepted_by_user", actor: "user", summary: `Resultado de ${key} aceito pelo usuário.`, taskKey: key });
      await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: "decision", content: `Usuário aceitou o resultado de ${key} (${t.title}) apesar das ressalvas do Sigma.`, source: "decisão do usuário" });
      await this.reopen(tx, actor, projectId);
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  async cancelTask(actor: Actor, projectId: string, key: string) {
    await this.tx(actor, async (tx) => {
      const t = await this.findTask(tx, actor, projectId, key);
      if (t.status === "done" || t.status === "cancelled") throw new SigmaError("conflict", `A tarefa ${key} já foi finalizada.`);
      await tx.update(projectTasks).set({ status: "cancelled", updatedAt: new Date() }).where(eq(projectTasks.id, t.id));
      await this.core.addActivity(tx, actor, projectId, { type: "task_cancelled", actor: "user", summary: `Tarefa ${key} cancelada.`, taskKey: key });
      await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: "decision", content: `Tarefa ${key} (${t.title}) cancelada pelo usuário.`, source: "decisão do usuário" });
      await this.reopen(tx, actor, projectId);
    });
    this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  async acceptDelivery(actor: Actor, projectId: string) {
    return this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      const [d] = await tx.select().from(projectDeliveries).where(and(eq(projectDeliveries.projectId, projectId), eq(projectDeliveries.status, "awaiting_approval"))).limit(1);
      if (!d) throw new SigmaError("conflict", "Não há entrega aguardando aprovação.");
      await tx.update(projectDeliveries).set({ status: "accepted", acceptedAt: new Date() }).where(eq(projectDeliveries.id, d.id));
      await this.core.setStatus(tx, projectId, "delivered");
      await this.core.addActivity(tx, actor, projectId, { type: "delivery_accepted", actor: "user", summary: "Entrega final aprovada." });
      await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: "decision", content: "Entrega final aprovada pelo usuário.", source: "aprovação da entrega" });
      await this.core.addMessage(tx, actor, projectId, { role: "system", kind: "event", content: "Entrega final aprovada." });
      return this.core.detail(tx, actor, projectId);
    });
  }

  /* ---------------- Equipes (módulo AI Teams) ---------------- */

  /** Registra no projeto um acontecimento de outro módulo (ex.: equipe associada). */
  async note(actor: Actor, projectId: string, a: { type: string; summary: string; memory?: string }) {
    await this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      await this.core.addActivity(tx, actor, projectId, { type: a.type, actor: "user", summary: a.summary });
      if (a.memory) await this.core.addMemory(tx, actor, { projectId, scope: "project", kind: "decision", content: a.memory, source: "equipes" });
    });
  }

  /**
   * Redistribui as tarefas ainda não executadas de um agente para outro
   * (substituição na equipe). Tarefas em execução terminam com o agente atual;
   * tarefas com falha ou aguardando decisão são refeitas com o novo agente.
   */
  async reassignAgent(actor: Actor, projectId: string, fromSlug: string, toSlug: string) {
    const toRerun = await this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      const plan = await this.core.approvedPlan(tx, projectId);
      if (!plan) return [];
      if (!(await this.core.agentsFor(tx, actor, projectId)).registry.get(toSlug)) {
        throw new SigmaError("validation_error", `O agente ${this.core.agentName(toSlug)} não está ativo ou autorizado neste projeto.`);
      }
      const tasks = (await this.core.tasksOf(tx, projectId, plan.version)).filter((t) => t.agentSlug === fromSlug);
      const moved = tasks.filter((t) => ["pending", "queued", "awaiting_approval"].includes(t.status));
      if (moved.length) {
        await tx.update(projectTasks).set({ agentSlug: toSlug, updatedAt: new Date() }).where(inArray(projectTasks.id, moved.map((t) => t.id)));
      }
      const rerun = tasks.filter((t) => t.status === "failed" || t.status === "needs_user").map((t) => t.key);
      if (moved.length || rerun.length) {
        await this.core.addActivity(tx, actor, projectId, {
          type: "tasks_reassigned",
          actor: "user",
          summary: `Tarefas redistribuídas de ${this.core.agentName(fromSlug)} para ${this.core.agentName(toSlug)}: ${[...moved.map((t) => t.key), ...rerun].join(", ")}.`,
        });
      }
      return rerun;
    });
    for (const key of toRerun) await this.rerunTask(actor, projectId, key, { agentSlug: toSlug, feedback: "Tarefa redistribuída para você após substituição na equipe." });
    if (!toRerun.length) this.runner.kick(actor, projectId);
    return this.get(actor, projectId);
  }

  /* ---------------- Memória compartilhada ---------------- */

  async addSharedKnowledge(actor: Actor, projectId: string, content: string) {
    return this.tx(actor, async (tx) => {
      await this.core.loadProject(tx, actor, projectId);
      await this.core.addMemory(tx, actor, { projectId: null, scope: "shared", kind: "fact", content, source: "adicionado pelo usuário" });
      return this.core.detail(tx, actor, projectId);
    });
  }
}
