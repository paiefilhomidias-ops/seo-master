import { randomUUID, createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  AgentChatOutput,
  AgentTaskOutput,
  AvatarOutput,
  CustomAgentConfig,
  ImproveInstructionsOutput,
  InterviewOutput,
  TestEvaluation,
  type AvatarRequest,
  type StudioAgentDTO,
  type StudioAgentSummaryDTO,
  type TestRunDTO,
} from "@seo-master/contracts";
import { TASK_NOTE, TOOL_CATALOG, compileInstructions, renderTaskPrompt, scopeContext, usableTools, withSources, type AgentDefinition } from "@seo-master/agents";
import { AgentCore, type AgentRef } from "@seo-master/agent-core";
import { AIError, modelSpec, modelsInfo, type AIProvider, type StructuredRequest } from "@seo-master/ai";
import { InsufficientCreditsError, type CreditService } from "@seo-master/billing";
import {
  agentHires,
  agentTestRuns,
  customAgentVersions,
  customAgents,
  files,
  memoryEntries,
  projectAgents,
  projects,
  users,
  withUser,
  type Database,
  type Tx,
} from "@seo-master/db";
import { AgentDirectory, customSlug, type CustomAgentRow } from "./directory";
import { MarketplaceError, toMarketplaceError, type Actor } from "./service";
import { sanitizeSvg, SvgRejectedError } from "./svg";

export interface AvatarStorage {
  put(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
}

const iso = (d: Date | string) => new Date(d).toISOString();
const STUDIO_MODEL = "claude-sonnet-5-5";

const INTERVIEW_SYSTEM = `Você é o assistente do AI Agent Studio do SEO Master (plataforma de IA para YouTube).
Entreviste o usuário para criar um agente de IA personalizado. Descubra, uma pergunta por vez:
função do agente; especialidade; tarefas que deve executar; personalidade/tom; ferramentas necessárias; limitações (o que não deve fazer).
Regras: português do Brasil, perguntas curtas, aproveite o que já foi dito, não repita perguntas, ofereça exemplos concretos quando ajudar.
Ferramentas que existem hoje: acesso a projetos, leitura de arquivos, conhecimento interno, pesquisa na internet, execução em workflows, colaboração com agentes. Geração de imagens/áudio e integração com APIs ainda não estão disponíveis — se pedirem, avise com honestidade.
Marque ready = true quando função, especialidade, tarefas e personalidade estiverem claras (ferramentas e limitações podem ser sugeridas por você).`;

const CONFIG_SYSTEM = `Você é especialista em engenharia de prompts e desenho de agentes de IA do SEO Master.
Gere a configuração completa de um agente a partir da conversa. Instruções principais detalhadas e acionáveis, procedimentos passo a passo, regras, restrições e critérios de qualidade verificáveis. Inclua 1–2 exemplos de entrada/saída realistas.
Ferramentas permitidas: somente ${TOOL_CATALOG.filter((t) => t.status === "available").map((t) => t.id).join(", ")}.
Modelo: escolha entre claude-opus-5-5 (tarefas complexas), claude-sonnet-5-5 (equilíbrio) e claude-haiku-5-5 (tarefas simples e de alto volume); fallback outro modelo Claude ou null.
Autonomia "semi" por padrão. Limites razoáveis de créditos (por execução 20–100; por dia 100–600). Avatar: icon "Bot", fileId null. knowledgeFileIds e knowledgeLibraryIds vazios.
Escreva tudo em português do Brasil.`;

const IMPROVE_SYSTEM = `Você revisa instruções de agentes de IA. Melhore clareza, completude e verificabilidade sem mudar a intenção do usuário:
torne procedimentos acionáveis, elimine ambiguidades e contradições, transforme critérios vagos em verificáveis e acrescente o que faltar (ex.: como lidar com falta de informação).
Mantenha o idioma português do Brasil. Não invente regras de negócio que o usuário não sugeriu.`;

const EVAL_SYSTEM = `Você é avaliador do ambiente de testes do AI Agent Studio. Avalie a resposta do agente frente à sua configuração:
cumprimento das instruções principais, regras, restrições, comportamentos proibidos e critérios de qualidade. Aponte falhas concretas e sugira ajustes de configuração.
Nota de 0 a 10. Seja rigoroso e objetivo. Português do Brasil.`;

const AVATAR_SYSTEM = `Você é ilustrador vetorial. Crie o avatar de um agente de IA como SVG completo e autocontido.
Regras técnicas obrigatórias: <svg viewBox="0 0 512 512">; somente formas vetoriais (path, circle, ellipse, rect, polygon, g, gradientes, filtros simples);
nenhum texto, nenhuma imagem externa, nenhum script, nenhum atributo de evento, nenhum style externo; centralizado; legível em tamanho pequeno.
Use gradientes e sombras para representar a iluminação pedida. Siga estilo, aparência, cores e fundo descritos.`;

/**
 * AI Agent Studio: criação (assistida, avançada, importação), versões,
 * testes controlados, avatar, conhecimento e ativação de agentes próprios.
 * Agentes ativados entram em Meus Agentes e ficam disponíveis ao Sigma.
 */
export class StudioService {
  constructor(
    private readonly deps: {
      db: Database;
      ai: AIProvider;
      credits: CreditService;
      directory: AgentDirectory;
      storage: AvatarStorage;
      anthropicConfigured: boolean;
      /** Disponibilidade real por provedor (credencial + ativação no admin). */
      providerAvailability?: () => import("@seo-master/ai").ProviderAvailability;
      agentCore?: AgentCore;
    },
  ) {
    this.core = deps.agentCore ?? new AgentCore({ db: deps.db, ai: deps.ai, credits: deps.credits });
  }
  private readonly core: AgentCore;

  private tx<T>(actor: Actor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  /* ---------------- Catálogos ---------------- */

  models() {
    return modelsInfo(this.deps.providerAvailability?.() ?? { anthropic: this.deps.anthropicConfigured });
  }

  tools() {
    return TOOL_CATALOG.map(({ scopes: _s, ...t }) => t);
  }

  private isModelAvailable = (id: string) => this.models().some((m) => m.id === id && m.available);

  /** Valida o que o usuário pode configurar: só modelos/ferramentas que realmente funcionam. */
  private validate(config: CustomAgentConfig) {
    const problems: string[] = [];
    const primary = modelSpec(config.model.primary);
    if (!primary?.implemented) problems.push(`O modelo "${config.model.primary}" não está disponível na plataforma.`);
    if (config.model.fallback) {
      if (!modelSpec(config.model.fallback)?.implemented) problems.push(`O modelo alternativo "${config.model.fallback}" não está disponível.`);
      if (config.model.fallback === config.model.primary) problems.push("O modelo alternativo deve ser diferente do principal.");
    }
    const planned = config.tools.filter((t) => !usableTools([t]).length);
    if (planned.length) problems.push(`Ferramentas ainda indisponíveis: ${planned.join(", ")}.`);
    if (config.memory.knowledgeLibraryIds.length) problems.push("Bibliotecas do SEO Knowledge Studio ainda não estão disponíveis.");
    if (config.limits.maxCreditsPerRun > config.limits.maxCreditsPerDay) problems.push("O limite por execução não pode ser maior que o limite diário.");
    if (problems.length) throw new MarketplaceError("validation_error", problems.join(" "));
  }

  private async assertFiles(tx: Tx, actor: Actor, config: CustomAgentConfig) {
    const ids = [...config.memory.knowledgeFileIds, ...(config.avatar.fileId ? [config.avatar.fileId] : [])];
    if (!ids.length) return;
    const rows = await tx.select({ id: files.id }).from(files).where(and(inArray(files.id, ids), eq(files.workspaceId, actor.workspaceId), isNull(files.deletedAt)));
    if (rows.length !== new Set(ids).size) throw new MarketplaceError("validation_error", "Arquivo de conhecimento ou avatar inválido.");
  }

  /**
   * Chamadas do Studio pelo Agent Core: o assistente do Studio (agente de
   * sistema) ou o próprio agente em teste (configuração em rascunho).
   */
  private async callAI<T>(actor: Actor, req: StructuredRequest<T>, charge: { purpose: string; refType: string; refId?: string; agentSlug?: string; hireId?: string | null }, agent: AgentRef = { kind: "system", slug: "studio-assistant" }) {
    const res = await this.core
      .execute(actor, {
        agent,
        module: "studio",
        purpose: req.purpose,
        ref: charge.refId ? { type: charge.refType, id: charge.refId } : { type: charge.refType, id: actor.workspaceId },
        system: req.system,
        messages: req.messages,
        schema: req.schema,
        effort: req.effort,
        maxTokens: req.maxTokens,
        model: agent.kind === "system" ? req.model : undefined,
        webResearch: req.webResearch ? { maxSearches: req.webResearch.maxSearches ?? 5 } : agent.kind === "system" ? undefined : false,
      })
      .catch((e) => {
        throw toMarketplaceError(e);
      });
    return { ...res, credits: res.credits };
  }

  /* ---------------- Leitura ---------------- */

  private async loadAgent(tx: Tx, actor: Actor, id: string) {
    const [row] = await tx.select().from(customAgents).where(and(eq(customAgents.id, id), eq(customAgents.workspaceId, actor.workspaceId), isNull(customAgents.deletedAt)));
    if (!row) throw new MarketplaceError("not_found", "Agente não encontrado.");
    const parsed = CustomAgentConfig.safeParse(row.config);
    if (!parsed.success) throw new MarketplaceError("conflict", "Este agente foi criado antes do Studio; recrie-o pelo editor.");
    const [hire] = await tx.select().from(agentHires).where(eq(agentHires.customAgentId, id));
    return { row, config: parsed.data, hire };
  }

  private async summaries(tx: Tx, rows: CustomAgentRow[]): Promise<StudioAgentSummaryDTO[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const hires = await tx.select().from(agentHires).where(inArray(agentHires.customAgentId, ids));
    const tests = await tx
      .select({ agentId: agentTestRuns.agentId, evaluation: agentTestRuns.evaluation, createdAt: agentTestRuns.createdAt })
      .from(agentTestRuns)
      .where(inArray(agentTestRuns.agentId, ids))
      .orderBy(desc(agentTestRuns.createdAt));
    return rows.map((r) => {
      const config = CustomAgentConfig.safeParse(r.config).data;
      const hire = hires.find((h) => h.customAgentId === r.id);
      const last = tests.find((t) => t.agentId === r.id && t.evaluation);
      return {
        id: r.id,
        slug: customSlug(r.id),
        name: r.name,
        role: r.role,
        category: r.category,
        avatar: config?.avatar ?? { icon: r.icon, fileId: null },
        status: !hire ? ("draft" as const) : hire.status,
        hireId: hire?.id ?? null,
        version: r.currentVersion,
        visibility: r.visibility,
        updatedAt: iso(r.updatedAt),
        lastTest: last ? { score: TestEvaluation.parse(last.evaluation).score, createdAt: iso(last.createdAt) } : null,
      };
    });
  }

  async list(actor: Actor): Promise<StudioAgentSummaryDTO[]> {
    return this.tx(actor, async (tx) => {
      const rows = await tx
        .select()
        .from(customAgents)
        .where(and(eq(customAgents.workspaceId, actor.workspaceId), isNull(customAgents.deletedAt), sql`${customAgents.config} is not null`))
        .orderBy(desc(customAgents.updatedAt));
      return this.summaries(tx, rows);
    });
  }

  async get(actor: Actor, id: string): Promise<StudioAgentDTO> {
    return this.tx(actor, async (tx) => {
      const { row, config, hire } = await this.loadAgent(tx, actor, id);
      const [summary] = await this.summaries(tx, [row]);
      const kFiles = config.memory.knowledgeFileIds.length ? await tx.select().from(files).where(inArray(files.id, config.memory.knowledgeFileIds)) : [];
      const memory = await tx
        .select()
        .from(memoryEntries)
        .where(and(eq(memoryEntries.workspaceId, actor.workspaceId), eq(memoryEntries.scope, "agent"), eq(memoryEntries.agentSlug, customSlug(id))))
        .orderBy(desc(memoryEntries.createdAt))
        .limit(100);
      const versions = await tx
        .select({ v: customAgentVersions, author: users.name })
        .from(customAgentVersions)
        .innerJoin(users, eq(users.id, customAgentVersions.createdBy))
        .where(eq(customAgentVersions.agentId, id))
        .orderBy(desc(customAgentVersions.version));
      const tests = await tx.select().from(agentTestRuns).where(eq(agentTestRuns.agentId, id)).orderBy(desc(agentTestRuns.createdAt)).limit(20);
      const links = hire
        ? await tx
            .select({ projectId: projectAgents.projectId, name: projects.name, settings: projectAgents.settings })
            .from(projectAgents)
            .innerJoin(projects, eq(projects.id, projectAgents.projectId))
            .where(and(eq(projectAgents.hireId, hire.id), eq(projectAgents.status, "active")))
        : [];
      return {
        ...summary!,
        config,
        compiledInstructions: compileInstructions(config),
        knowledgeFiles: kFiles.map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, readable: Boolean(f.textExcerpt) })),
        memory: memory.map((m) => ({ id: m.id, content: m.content, source: m.source, createdAt: iso(m.createdAt) })),
        versions: versions.map(({ v, author }) => ({ version: v.version, note: v.note, createdAt: iso(v.createdAt), createdBy: author })),
        tests: tests.map((t) => this.testDTO(t)),
        projectSettings: links.map((l) => ({ projectId: l.projectId, projectName: l.name, extraInstructions: ((l.settings ?? {}) as { extraInstructions?: string }).extraInstructions ?? "" })),
      };
    });
  }

  /* ---------------- Criação e versões ---------------- */

  private columns(config: CustomAgentConfig) {
    return {
      name: config.identity.name,
      role: config.identity.role,
      description: config.identity.description,
      category: config.identity.category,
      instructions: compileInstructions(config),
      capabilities: config.instructions.responsibilities,
      limitations: config.identity.forbiddenBehaviors,
      contextScopes: [] as string[],
      icon: config.avatar.icon,
      avatarFileId: config.avatar.fileId,
    };
  }

  async create(actor: Actor, config: CustomAgentConfig, note = "Criação do agente"): Promise<StudioAgentDTO> {
    this.validate(config);
    const id = await this.tx(actor, async (tx) => {
      await this.assertFiles(tx, actor, config);
      const [row] = await tx
        .insert(customAgents)
        .values({ workspaceId: actor.workspaceId, ...this.columns(config), config, currentVersion: 1, visibility: "private", createdBy: actor.userId })
        .returning();
      await tx.insert(customAgentVersions).values({ workspaceId: actor.workspaceId, agentId: row!.id, version: 1, config, note, createdBy: actor.userId });
      return row!.id;
    });
    return this.get(actor, id);
  }

  /** Salvar = nova versão imutável (com controle de concorrência). */
  async save(actor: Actor, id: string, config: CustomAgentConfig, note: string, baseVersion?: number): Promise<StudioAgentDTO> {
    this.validate(config);
    await this.tx(actor, async (tx) => {
      const { row } = await this.loadAgent(tx, actor, id);
      if (baseVersion != null && baseVersion !== row.currentVersion) {
        throw new MarketplaceError("conflict", "O agente foi alterado em outra sessão. Recarregue antes de salvar.");
      }
      await this.assertFiles(tx, actor, config);
      const version = row.currentVersion + 1;
      await tx.update(customAgents).set({ ...this.columns(config), config, currentVersion: version, updatedAt: new Date() }).where(eq(customAgents.id, id));
      await tx.insert(customAgentVersions).values({ workspaceId: actor.workspaceId, agentId: id, version, config, note: note || `Versão ${version}`, createdBy: actor.userId });
    });
    return this.get(actor, id);
  }

  async restore(actor: Actor, id: string, version: number) {
    const config = await this.tx(actor, async (tx) => {
      await this.loadAgent(tx, actor, id);
      const [v] = await tx.select().from(customAgentVersions).where(and(eq(customAgentVersions.agentId, id), eq(customAgentVersions.version, version)));
      if (!v) throw new MarketplaceError("not_found", "Versão não encontrada.");
      return CustomAgentConfig.parse(v.config);
    });
    return this.save(actor, id, config, `Restaurada a versão ${version}`);
  }

  async duplicate(actor: Actor, id: string) {
    const config = await this.tx(actor, async (tx) => (await this.loadAgent(tx, actor, id)).config);
    return this.create(actor, { ...config, identity: { ...config.identity, name: `Cópia de ${config.identity.name}`.slice(0, 60) } }, "Duplicado de outro agente");
  }

  /** Exclusão lógica: desativa a contratação; histórico, versões e tarefas são preservados. */
  async remove(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      const { hire } = await this.loadAgent(tx, actor, id);
      if (hire) await tx.update(agentHires).set({ status: "inactive", updatedAt: new Date() }).where(eq(agentHires.id, hire.id));
      await tx.update(customAgents).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(customAgents.id, id));
    });
  }

  /** Ativar: disponibiliza em Meus Agentes e para o Sigma (contratação própria, gratuita). */
  async setActive(actor: Actor, id: string, active: boolean) {
    await this.tx(actor, async (tx) => {
      const { config, hire } = await this.loadAgent(tx, actor, id);
      if (active) {
        if (!this.isModelAvailable(config.model.primary)) throw new MarketplaceError("conflict", "O modelo principal deste agente não está disponível. Escolha outro modelo antes de ativar.");
        const plan = await this.deps.credits.planOf(tx, actor.workspaceId);
        const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(agentHires).where(and(eq(agentHires.workspaceId, actor.workspaceId), eq(agentHires.status, "active")));
        if (hire?.status !== "active" && (n?.n ?? 0) >= plan.maxActiveAgents) {
          throw new MarketplaceError("plan_limit", `O plano ${plan.name} permite até ${plan.maxActiveAgents} agentes ativos.`);
        }
      }
      if (hire) await tx.update(agentHires).set({ status: active ? "active" : "inactive", updatedAt: new Date() }).where(eq(agentHires.id, hire.id));
      else if (active) await tx.insert(agentHires).values({ workspaceId: actor.workspaceId, customAgentId: id, hiredBy: actor.userId });
    });
    return this.get(actor, id);
  }

  exportConfig(agent: StudioAgentDTO) {
    // Arquivos não são exportados (pertencem ao workspace); a configuração é portátil.
    const config: CustomAgentConfig = { ...agent.config, memory: { ...agent.config.memory, knowledgeFileIds: [] }, avatar: { ...agent.config.avatar, fileId: null } };
    return { format: "seo-master.agent", schemaVersion: 1, exportedAt: new Date().toISOString(), config };
  }

  async importConfig(actor: Actor, payload: unknown) {
    const parsed = CustomAgentConfig.safeParse((payload as { config?: unknown })?.config);
    if (!parsed.success || (payload as { format?: string })?.format !== "seo-master.agent") throw new MarketplaceError("validation_error", "Arquivo de agente inválido.");
    const config = { ...parsed.data, memory: { ...parsed.data.memory, knowledgeFileIds: [] }, avatar: { ...parsed.data.avatar, fileId: null } };
    return this.create(actor, config, "Importado de arquivo");
  }

  async submitForReview(actor: Actor, id: string) {
    await this.tx(actor, async (tx) => {
      await this.loadAgent(tx, actor, id);
      await tx.update(customAgents).set({ visibility: "submitted", updatedAt: new Date() }).where(eq(customAgents.id, id));
    });
    return this.get(actor, id);
  }

  /* ---------------- Criador simplificado ---------------- */

  async interview(actor: Actor, transcript: { role: "user" | "assistant"; content: string }[]) {
    const res = await this.callAI(
      actor,
      { purpose: "studio.interview", system: INTERVIEW_SYSTEM, messages: this.alternate(transcript), schema: InterviewOutput, effort: "low", maxTokens: 2_000, model: STUDIO_MODEL },
      { purpose: "studio.interview", refType: "studio" },
    );
    return res.data;
  }

  async generateConfig(actor: Actor, transcript: { role: "user" | "assistant"; content: string }[]): Promise<CustomAgentConfig> {
    const res = await this.callAI(
      actor,
      {
        purpose: "studio.generate_config",
        system: CONFIG_SYSTEM,
        messages: [{ role: "user", content: `<entrevista>\n${transcript.map((t) => `${t.role === "user" ? "Usuário" : "Assistente"}: ${t.content}`).join("\n")}\n</entrevista>\n\nGere a configuração completa do agente.` }],
        schema: CustomAgentConfig,
        effort: "medium",
        maxTokens: 12_000,
        model: STUDIO_MODEL,
      },
      { purpose: "studio.generate_config", refType: "studio" },
    );
    // O código garante o que o modelo não pode decidir sozinho.
    const c = res.data;
    const fallback = c.model.fallback && modelSpec(c.model.fallback)?.implemented && c.model.fallback !== c.model.primary ? c.model.fallback : null;
    return {
      ...c,
      model: { ...c.model, primary: modelSpec(c.model.primary)?.implemented ? c.model.primary : "claude-sonnet-5-5", fallback },
      tools: usableTools(c.tools),
      memory: { ...c.memory, knowledgeFileIds: [], knowledgeLibraryIds: [] },
      avatar: { icon: "Bot", fileId: null },
      limits: { maxCreditsPerRun: Math.min(c.limits.maxCreditsPerRun, c.limits.maxCreditsPerDay), maxCreditsPerDay: c.limits.maxCreditsPerDay },
    };
  }

  private alternate(transcript: { role: "user" | "assistant"; content: string }[]) {
    const out: { role: "user" | "assistant"; content: string }[] = [];
    for (const t of transcript) {
      const last = out.at(-1);
      if (last && last.role === t.role) last.content += `\n\n${t.content}`;
      else out.push({ ...t });
    }
    if (out[0]?.role === "assistant") out.unshift({ role: "user", content: "Quero criar um agente." });
    if (out.at(-1)?.role === "assistant") out.push({ role: "user", content: "(continue)" });
    return out;
  }

  /* ---------------- Instruções ---------------- */

  async improveInstructions(actor: Actor, id: string, draft: CustomAgentConfig) {
    await this.tx(actor, (tx) => this.loadAgent(tx, actor, id));
    const res = await this.callAI(
      actor,
      {
        purpose: "studio.improve_instructions",
        system: IMPROVE_SYSTEM,
        messages: [{ role: "user", content: `<identidade>\n${JSON.stringify(draft.identity, null, 2)}\n</identidade>\n\n<instrucoes_atuais>\n${JSON.stringify(draft.instructions, null, 2)}\n</instrucoes_atuais>\n\nDevolva as instruções melhoradas e a lista do que mudou.` }],
        schema: ImproveInstructionsOutput,
        effort: "medium",
        maxTokens: 12_000,
        model: STUDIO_MODEL,
      },
      { purpose: "studio.improve_instructions", refType: "custom_agent", refId: id },
    );
    return res.data;
  }

  /* ---------------- Ambiente de testes ---------------- */

  private testDTO(t: typeof agentTestRuns.$inferSelect): TestRunDTO {
    return {
      id: t.id,
      version: t.version,
      mode: t.mode,
      input: t.input,
      output: t.output,
      sources: t.sources as TestRunDTO["sources"],
      evaluation: t.evaluation ? TestEvaluation.parse(t.evaluation) : null,
      credits: t.credits,
      model: t.model,
      status: t.status,
      error: t.error,
      createdAt: iso(t.createdAt),
    };
  }

  /**
   * Executa o agente (configuração atual ou rascunho não salvo) num ambiente
   * controlado: sem projeto real, sem ações externas; consome créditos e é
   * avaliado automaticamente quanto ao cumprimento das instruções.
   */
  async test(actor: Actor, id: string, input: { mode: "chat" | "task"; input: string; sampleContext: string; allowTools: boolean }, draft?: CustomAgentConfig): Promise<TestRunDTO> {
    const { row, def, version } = await this.tx(actor, async (tx) => {
      const loaded = await this.loadAgent(tx, actor, id);
      const config = draft ?? loaded.config;
      this.validate(config);
      await this.assertFiles(tx, actor, config);
      const def = await this.deps.directory.customDefinition(tx, { ...loaded.row, config });
      return { row: loaded.row, def, version: loaded.row.currentVersion };
    });
    if (!def.available && !this.isModelAvailable(def.model?.primary ?? "")) throw new MarketplaceError("conflict", "O modelo deste agente não está disponível.");
    const sandboxDef: AgentDefinition = input.allowTools ? def : { ...def, webResearch: undefined };
    const model = def.model?.primary ?? STUDIO_MODEL;

    let output = "";
    let sources: { url: string; title: string }[] = [];
    let credits = 0;
    try {
      if (input.mode === "chat") {
        const res = await this.callAI(
          actor,
          {
            purpose: "studio.test.chat",
            system: "Ambiente de testes: responda normalmente ao usuário.",
            messages: [{ role: "user", content: input.sampleContext ? `<contexto>\n${input.sampleContext}\n</contexto>\n\n${input.input}` : input.input }],
            schema: AgentChatOutput,
            webResearch: sandboxDef.webResearch,
          },
          { purpose: "studio.test.chat", refType: "custom_agent", refId: id, agentSlug: def.slug },
          { kind: "sandbox", def: sandboxDef },
        );
        output = sandboxDef.webResearch ? withSources({ summary: "", deliverable: res.data.reply, assumptions: [], openQuestions: [] }, res.sources ?? []).deliverable : res.data.reply;
        sources = res.sources ?? [];
        credits += res.credits;
      } else {
        const res = await this.callAI(
          actor,
          {
            purpose: "studio.test.task",
            system: TASK_NOTE,
            messages: [
              {
                role: "user",
                content: renderTaskPrompt(
                  scopeContext(sandboxDef, {
                    projectName: "Projeto de teste",
                    objective: "Teste controlado do agente",
                    briefing: null,
                    task: { key: "teste", title: "Tarefa de teste", description: input.input, expectedOutput: "Entrega completa conforme a tarefa", qualityCriteria: [] },
                    dependencyOutputs: [],
                    directives: input.sampleContext ? [{ kind: "contexto de teste", content: input.sampleContext }] : [],
                    agentMemory: [],
                    sharedKnowledge: [],
                    files: [],
                    revision: null,
                  }),
                ),
              },
            ],
            schema: AgentTaskOutput,
            webResearch: sandboxDef.webResearch,
          },
          { purpose: "studio.test.task", refType: "custom_agent", refId: id, agentSlug: def.slug },
          { kind: "sandbox", def: sandboxDef },
        );
        credits += res.credits;
        const out = AgentTaskOutput.parse(res.data);
        output = `${out.summary}\n\n${out.deliverable}${out.openQuestions.length ? `\n\nDúvidas: ${out.openQuestions.join("; ")}` : ""}`;
        sources = res.sources ?? [];
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Falha no teste";
      const [failed] = await this.tx(actor, (tx) =>
        tx
          .insert(agentTestRuns)
          .values({ workspaceId: actor.workspaceId, agentId: id, version, mode: input.mode, input: input.input, output: "", model, status: "error", error: message, credits, createdBy: actor.userId })
          .returning(),
      );
      if (e instanceof MarketplaceError && (e.code === "ai_unavailable" || e.code === "insufficient_credits")) throw e;
      return this.testDTO(failed!);
    }

    // Avaliação automática do cumprimento das instruções.
    const evaluation = await this.callAI(
      actor,
      {
        purpose: "studio.test.evaluate",
        system: EVAL_SYSTEM,
        messages: [{ role: "user", content: `<configuracao_do_agente>\n${def.instructions}\n</configuracao_do_agente>\n\n<entrada_de_teste>\n${input.input}\n</entrada_de_teste>\n\n<resposta_do_agente>\n${output}\n</resposta_do_agente>` }],
        schema: TestEvaluation,
        effort: "low",
        maxTokens: 4_000,
        model: STUDIO_MODEL,
      },
      { purpose: "studio.test.evaluate", refType: "custom_agent", refId: id },
    ).catch(() => null);
    if (evaluation) credits += evaluation.credits;

    const [run] = await this.tx(actor, (tx) =>
      tx
        .insert(agentTestRuns)
        .values({ workspaceId: actor.workspaceId, agentId: row.id, version, mode: input.mode, input: input.input, output, sources, evaluation: evaluation?.data ?? null, credits, model, status: "ok", createdBy: actor.userId })
        .returning(),
    );
    return this.testDTO(run!);
  }

  /* ---------------- AI Profile Creator ---------------- */

  /** Gera (ou edita) um avatar vetorial com IA. Retorna o arquivo para pré-visualização; só vira avatar ao salvar o agente. */
  async generateAvatar(actor: Actor, id: string, req: AvatarRequest) {
    let base = "";
    await this.tx(actor, async (tx) => {
      await this.loadAgent(tx, actor, id);
      if (req.baseFileId) {
        const [f] = await tx.select().from(files).where(and(eq(files.id, req.baseFileId), eq(files.workspaceId, actor.workspaceId)));
        if (!f || f.mimeType !== "image/svg+xml") throw new MarketplaceError("validation_error", "Só é possível editar avatares gerados no Studio.");
        base = (await this.deps.storage.read(f.storageKey)).toString("utf8");
      }
    });
    const brief = `Estilo artístico: ${req.style}\nAparência e características: ${req.appearance}\nIluminação: ${req.lighting || "suave, frontal"}\nCores: ${req.colors || "à escolha, harmoniosas"}\nFundo: ${req.background || "simples, sem distrações"}`;
    const content = base
      ? `<avatar_atual>\n${base}\n</avatar_atual>\n\nEdite o avatar atual aplicando: ${req.editInstructions || "ajustes conforme a descrição"}\n\n${brief}`
      : brief;
    const res = await this.callAI(
      actor,
      { purpose: "studio.avatar", system: AVATAR_SYSTEM, messages: [{ role: "user", content }], schema: AvatarOutput, effort: "medium", maxTokens: 16_000, model: STUDIO_MODEL },
      { purpose: "studio.avatar", refType: "custom_agent", refId: id },
    );
    let svg: string;
    try {
      svg = sanitizeSvg(res.data.svg);
    } catch (e) {
      if (e instanceof SvgRejectedError) throw new MarketplaceError("validation_error", `O avatar gerado não passou na verificação de segurança (${e.message}). Gere novamente.`);
      throw e;
    }
    const buf = Buffer.from(svg, "utf8");
    const fileId = randomUUID();
    const storageKey = `${actor.workspaceId}/${fileId}`;
    await this.deps.storage.put(storageKey, buf);
    await this.tx(actor, (tx) =>
      tx.insert(files).values({
        id: fileId,
        workspaceId: actor.workspaceId,
        uploadedBy: actor.userId,
        name: `avatar-${id.slice(0, 8)}.svg`,
        mimeType: "image/svg+xml",
        size: buf.length,
        storageKey,
        sha256: createHash("sha256").update(buf).digest("hex"),
      }),
    );
    return { fileId, description: res.data.description, credits: res.credits };
  }

  /* ---------------- Memória e projetos ---------------- */

  async deleteMemory(actor: Actor, id: string, memoryId: string) {
    await this.tx(actor, async (tx) => {
      await this.loadAgent(tx, actor, id);
      await tx.delete(memoryEntries).where(and(eq(memoryEntries.id, memoryId), eq(memoryEntries.scope, "agent"), eq(memoryEntries.agentSlug, customSlug(id))));
    });
    return this.get(actor, id);
  }

  /** Configuração específica do agente num projeto (somada às globais). */
  async setProjectSettings(actor: Actor, id: string, projectId: string, extraInstructions: string) {
    await this.tx(actor, async (tx) => {
      const { hire } = await this.loadAgent(tx, actor, id);
      if (!hire) throw new MarketplaceError("conflict", "Ative o agente antes de configurá-lo em projetos.");
      const updated = await tx
        .update(projectAgents)
        .set({ settings: { extraInstructions: extraInstructions.trim() || undefined } })
        .where(and(eq(projectAgents.hireId, hire.id), eq(projectAgents.projectId, projectId), eq(projectAgents.status, "active")))
        .returning();
      if (!updated.length) throw new MarketplaceError("not_found", "O agente não está autorizado neste projeto.");
    });
    return this.get(actor, id);
  }
}
