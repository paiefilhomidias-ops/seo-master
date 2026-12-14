import { and, eq } from "drizzle-orm";
import { AIError, DEFAULT_MODEL, ProviderHealth, describeMissing, missingCapabilities, modelSpec, providerById, providerOfModel, requiredCapabilities, selectModel, type AIMessage, type AIProvider, type ModelCapability, type StructuredRequest, type StructuredResult } from "@seo-master/ai";
import { SECURITY_RULES, runOptions, systemAgent, systemPrompt, type AgentDefinition, type HireSettings } from "@seo-master/agents";
import { InsufficientCreditsError, costMicroUsd, currentRules, type CreditGate } from "@seo-master/billing";
import type { BillingResource } from "@seo-master/contracts";
import { agentRuns, withUser, type Database, type Tx } from "@seo-master/db";
import { CoreError } from "./errors";

export type CoreActor = { userId: string; workspaceId: string };

/** Quem executa: agente contratado, configuração em teste (Studio) ou agente de sistema. */
export type AgentRef =
  | { kind: "hired"; def: AgentDefinition; hireId: string; settings?: HireSettings }
  | { kind: "sandbox"; def: AgentDefinition }
  | { kind: "system"; slug: "sigma" | "idea-studio" | "studio-assistant" | "assistant" | "channel-architect" | "scene-architect" | "visual-director" | "asset-creator" | "voiceover-architect" | "voicescript-architect" | "voiceover-review" | "knowledge-studio" | "spyseo-analyst" | "analytics-analyst" | "marketing-ai" };

export type CoreTool = "web_research" | "vision" | "file_reading";

export type ExecuteRequest<T> = {
  agent: AgentRef;
  /** Módulo que pediu a execução (sigma, marketplace, studio, workflows, shorts, teams, ideas, core). */
  module: string;
  purpose: string;
  ref?: { type: string; id: string; taskKey?: string | null };
  /**
   * Agentes contratados/teste: instruções da tarefa, anexadas à identidade do
   * agente e às regras de segurança. Agentes de sistema: prompt completo do módulo.
   */
  system?: string;
  /** Para agentes contratados, usar só a identidade compilada (ex.: conversa individual). */
  identityOnly?: boolean;
  messages: AIMessage[];
  schema: StructuredRequest<T>["schema"];
  effort?: StructuredRequest<T>["effort"];
  maxTokens?: number;
  /** Modelo explícito (agentes de sistema; ex.: Haiku para avaliações simples). */
  model?: string;
  /** Modelo escolhido pelo usuário na conversa (AI Workspace): tem prioridade quando disponível. */
  userModel?: string | null;
  webResearch?: { maxSearches: number } | false;
  /** Ferramentas usadas nesta execução — verificadas contra as permissões do agente. */
  tools?: CoreTool[];
  /** Mesma chave = mesma execução: se já concluiu, o resultado é reaproveitado (sem nova cobrança). */
  idempotencyKey?: string;
  /** Projeto do consumo (histórico e filtros da carteira). */
  projectId?: string | null;
  /** Recurso cobrado (padrão: "research" com pesquisa na internet, senão "text"). */
  resource?: BillingResource;
  signal?: AbortSignal;
  /** Texto parcial de um campo da saída enquanto o provedor transmite (quando suportado). */
  stream?: StructuredRequest<T>["stream"];
};

export type ExecuteResult<T> = StructuredResult<T> & { runId: string | null; credits: number; model: string; fallbackUsed: boolean; durationMs: number; attempts: number; reused: boolean };

export type AgentCoreDeps = {
  db: Database;
  ai: AIProvider;
  credits: CreditGate;
  health?: ProviderHealth;
  /** Novas tentativas para falhas técnicas transitórias. */
  retry?: { attempts: number; baseDelayMs: number };
  log?: { warn?: (obj: unknown, msg?: string) => void };
  /** Política da plataforma (Admin Panel): retorna o motivo se o agente estiver desativado para este usuário. */
  policy?: (actor: CoreActor, agentSlug: string, kind: "marketplace" | "custom" | "system") => string | null;
  /** Execução de agente recusada (ferramenta não autorizada ou agente bloqueado): vira evento de segurança. */
  onDenied?: (e: { actor: CoreActor; agentSlug: string; reason: string }) => void;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function agentKind(ref: AgentRef): "marketplace" | "custom" | "system" {
  if (ref.kind === "system") return "system";
  return ref.def.origin === "custom" ? "custom" : "marketplace";
}
export const agentSlugOf = (ref: AgentRef) => (ref.kind === "system" ? ref.slug : ref.def.slug);

/** Permissão de ferramenta segundo a configuração do agente. */
export function hasTool(def: AgentDefinition, tool: CoreTool) {
  const available = (ids: string[]) => def.tools.some((t) => ids.includes(t.id) && t.status === "available");
  if (tool === "web_research") return Boolean(def.webResearch) || available(["web_research", "web_search"]);
  if (tool === "file_reading") return def.contextScopes.includes("project_files") || available(["file_reading", "project_files"]);
  return true; // visão é capacidade do modelo, não acesso a dados
}

/**
 * Escolha de modelo: conversa (usuário) > contratação > agente > padrão da plataforma.
 * O alternativo só troca de PROVEDOR quando foi configurado explicitamente no
 * agente ou na contratação; para a escolha do usuário na conversa, o
 * alternativo é do mesmo provedor (nunca uma troca silenciosa de fornecedor).
 */
export type ModelChoice = { primary: string; fallback: string | null; source: "user" | "hire" | "agent" | "platform" };
const sameProvider = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && modelSpec(a)?.providerId === modelSpec(b)?.providerId);
export function pickModels(ref: AgentRef, explicit?: string, userModel?: string | null): ModelChoice {
  const ok = (m: string | null | undefined) => (m && modelSpec(m)?.implemented ? m : null);
  if (ok(userModel)) {
    const base = pickModels(ref, explicit);
    const fb = base.primary !== userModel ? base.primary : base.fallback;
    return { primary: userModel!, fallback: sameProvider(fb, userModel) ? fb : null, source: "user" as const };
  }
  if (ref.kind === "system") return { primary: explicit ?? DEFAULT_MODEL, fallback: null as string | null, source: "platform" as const };
  const hire = ref.kind === "hired" ? ref.settings?.model : undefined;
  if (ok(hire?.primary)) return { primary: hire!.primary!, fallback: ok(hire?.fallback) ?? ok(ref.def.model?.fallback), source: "hire" as const };
  if (ok(ref.def.model?.primary)) return { primary: ref.def.model!.primary, fallback: ok(ref.def.model?.fallback), source: "agent" as const };
  return { primary: explicit ?? DEFAULT_MODEL, fallback: null as string | null, source: "platform" as const };
}

/**
 * Modelo efetivo para a tarefa, considerando capacidades exigidas e
 * disponibilidade real:
 *  - escolha manual (usuário, contratação, agente, modelo explícito do módulo)
 *    sem a capacidade exigida → erro claro (o usuário decide trocar);
 *  - escolha automática (padrão da plataforma) → o melhor modelo capaz e
 *    disponível DO MESMO PROVEDOR do padrão; nenhum → erro claro;
 *  - o alternativo é descartado se não tiver as mesmas capacidades.
 */
export function resolveModel(
  choice: ModelChoice,
  required: ModelCapability[],
  isAvailable: (m: string) => boolean,
  unavailableReason: (m: string) => string | null,
  explicit?: string,
): ModelChoice & { autoSelected: boolean } {
  let { primary, fallback } = choice;
  let autoSelected = false;
  const missing = missingCapabilities(primary, required);
  const manual = choice.source !== "platform" || Boolean(explicit);
  if (missing.length) {
    if (manual) throw new CoreError("validation_error", `${describeMissing(primary, missing)} Escolha outro modelo nas configurações.`);
    const alt = selectModel({ required, providerId: modelSpec(primary)?.providerId, isAvailable });
    if (!alt) throw new CoreError("ai_unavailable", `${describeMissing(primary, missing)} Nenhum modelo disponível do mesmo provedor atende à tarefa.`);
    primary = alt;
    autoSelected = true;
  }
  if (fallback && (missingCapabilities(fallback, required).length || !isAvailable(fallback))) fallback = null;
  if (!isAvailable(primary)) {
    if (fallback) return { ...choice, primary: fallback, fallback: null, autoSelected: true };
    throw new CoreError("ai_unavailable", unavailableReason(primary) ?? "A IA ainda não está configurada neste ambiente (chave da API ausente).");
  }
  return { ...choice, primary, fallback, autoSelected };
}

/**
 * Agent Core: único caminho de execução de agentes na plataforma.
 * Identidade → permissões → limites/créditos → escolha de modelo (saúde do
 * provedor e alternativo) → chamada com novas tentativas → cobrança →
 * registro da execução. Falhas nunca viram resultados fictícios.
 */
export class AgentCore {
  readonly health: ProviderHealth;
  constructor(readonly deps: AgentCoreDeps) {
    this.health = deps.health ?? new ProviderHealth();
  }

  private tx<T>(actor: CoreActor, fn: (tx: Tx) => Promise<T>) {
    return withUser(this.deps.db, actor.userId, fn);
  }

  /** Instruções de sistema completas para a execução. */
  systemFor(ref: AgentRef, task?: string, identityOnly = false) {
    if (ref.kind === "system") return `${task ?? systemAgent(ref.slug)?.instructions ?? ""}${SECURITY_RULES}`;
    const settings = ref.kind === "hired" ? ref.settings : undefined;
    return `${systemPrompt(ref.def, settings)}${identityOnly || !task ? "" : `\n\n${task}`}${SECURITY_RULES}`;
  }

  async execute<T>(actor: CoreActor, req: ExecuteRequest<T>): Promise<ExecuteResult<T>> {
    const slug = agentSlugOf(req.agent);
    const def = req.agent.kind === "system" ? null : req.agent.def;

    // 1. Disponibilidade e permissões do agente.
    if (def && def.available === false) throw new CoreError("agent_unavailable", def.unavailableReason ?? `O agente ${def.name} está indisponível.`);
    const deny = (code: "agent_unavailable" | "permission_denied", reason: string): never => {
      try {
        this.deps.onDenied?.({ actor, agentSlug: slug, reason });
      } catch {
        /* o aviso nunca impede a recusa */
      }
      throw new CoreError(code, reason);
    };
    const blocked = this.deps.policy?.(actor, slug, agentKind(req.agent));
    if (blocked) deny("agent_unavailable", blocked);
    if (def) for (const t of req.tools ?? []) if (!hasTool(def, t)) deny("permission_denied", `O agente ${def.name} não tem permissão para usar "${t === "web_research" ? "pesquisa na internet" : t === "file_reading" ? "leitura de arquivos" : t}". Habilite a ferramenta na configuração do agente.`);
    if (req.webResearch && def && !hasTool(def, "web_research")) deny("permission_denied", `O agente ${def.name} não tem permissão para pesquisar na internet.`);

    // Modelo para a tarefa: capacidades exigidas (imagens, PDF, pesquisa) e disponibilidade real por modelo.
    const ai = this.deps.ai;
    const isAvailable = (m: string) => (ai.isModelAvailable ? ai.isModelAvailable(m) : ai.available);
    const unavailableReason = (m: string) => ai.unavailableReason?.(m) ?? (ai.available ? null : "A IA ainda não está configurada neste ambiente (chave da API ausente).");
    const effectiveResearch = req.webResearch === false ? undefined : (req.webResearch ?? (def ? runOptions(def).webResearch : undefined));
    const models = resolveModel(pickModels(req.agent, req.model, req.userModel), requiredCapabilities({ messages: req.messages, webResearch: effectiveResearch }), isAvailable, unavailableReason, req.model);

    // 2. Execução idempotente já concluída: reaproveita sem nova chamada nem cobrança.
    if (req.idempotencyKey) {
      const [prev] = await this.tx(actor, (tx) => tx.select().from(agentRuns).where(and(eq(agentRuns.workspaceId, actor.workspaceId), eq(agentRuns.idempotencyKey, req.idempotencyKey!))).limit(5)).then((rows) => [rows.find((r) => r.status === "succeeded" && r.output) ?? rows.find((r) => r.status === "running")]);
      if (prev?.status === "succeeded") {
        const data = req.schema.parse(prev.output);
        return { data, usage: { provider: prev.provider ?? "", model: prev.model ?? "", inputTokens: 0, outputTokens: 0 }, runId: prev.id, credits: 0, model: prev.model ?? "", fallbackUsed: prev.fallbackUsed, durationMs: 0, attempts: 0, reused: true };
      }
      if (prev?.status === "running" && Date.now() - new Date(prev.createdAt).getTime() < 10 * 60_000) throw new CoreError("conflict", "Esta execução já está em andamento.");
    }

    // 3. Plano, agente, limites e créditos para o custo PREVISTO — antes de qualquer chamada.
    const resource: BillingResource = req.resource ?? (req.webResearch || (req.webResearch === undefined && def && runOptions(def).webResearch) ? "research" : "text");
    const estimate = this.estimate(req, resource, models.primary);
    const planAgent = req.agent.kind === "system" ? null : req.agent.def.slug;
    await this.tx(actor, async (tx) => {
      try {
        await this.deps.credits.assertCanSpend(tx, actor.workspaceId, { resource, estimate, agentSlug: planAgent });
      } catch (e) {
        if (e instanceof InsufficientCreditsError) throw new CoreError("insufficient_credits", e.message, e.block);
        throw e;
      }
      if (req.agent.kind === "hired" && def?.limits) {
        const today = await this.deps.credits.hireUsageToday(tx, req.agent.hireId);
        if (today >= def.limits.maxCreditsPerDay) throw new CoreError("agent_limit", `Limite diário de ${def.limits.maxCreditsPerDay} créditos do agente ${def.name} atingido.`);
      }
    });

    // Provedor cobrado em unidades próprias (ex.: créditos Manus) sem tarifa definida: só a conta
    // isenta (proprietário) pode usar — o custo externo fica registrado como "a confirmar".
    const unitPriced = modelSpec(models.primary)?.longRunning;
    if (unitPriced && !currentRules().providerRates.some((r) => r.provider === modelSpec(models.primary)!.providerId && r.unit === "credits" && r.inputPerM > 0)) {
      const exempt = await this.tx(actor, (tx) => this.deps.credits.isExempt?.(tx, actor.workspaceId) ?? Promise.resolve(false));
      if (!exempt) throw new CoreError("ai_unavailable", `${providerById(modelSpec(models.primary)!.providerId)?.name ?? "Este provedor"} ainda não tem tarifa de créditos definida pelo administrador; use outro modelo.`);
    }

    // 4. Saúde do provedor e alternativo.
    const providerId = (m: string) => providerOfModel(m)?.id ?? this.deps.ai.id;
    let model = models.primary;
    let fallbackUsed = false;
    if (!this.health.usable(providerId(model))) {
      if (models.fallback && this.health.usable(providerId(models.fallback))) {
        model = models.fallback;
        fallbackUsed = true;
      } else {
        const st = this.health.status(providerId(model));
        throw new CoreError("provider_unavailable", `${providerById(providerId(model))?.name ?? "O provedor de IA"} está indisponível no momento (${st.consecutiveFailures} falhas seguidas). Nova tentativa a partir de ${st.retryAt ? new Date(st.retryAt).toLocaleTimeString("pt-BR") : "instantes"}.`);
      }
    }
    const opts = def ? runOptions(def) : null;
    const tools = [...new Set([...(req.tools ?? []), ...(req.webResearch || (req.webResearch === undefined && opts?.webResearch) ? (["web_research"] as const) : [])])];

    // 5. Registro da execução e reserva do custo previsto (liberada se a execução falhar).
    let holdId: string | null = null;
    const runId = await this.tx(actor, async (tx) => {
      const [r] = await tx
        .insert(agentRuns)
        .values({
          workspaceId: actor.workspaceId,
          userId: actor.userId,
          agentSlug: slug,
          agentKind: agentKind(req.agent),
          hireId: req.agent.kind === "hired" ? req.agent.hireId : null,
          module: req.module,
          purpose: req.purpose,
          refType: req.ref?.type ?? null,
          refId: req.ref?.id ?? null,
          taskKey: req.ref?.taskKey ?? null,
          idempotencyKey: req.idempotencyKey ?? null,
          status: "running",
          provider: providerId(model),
          requestedModel: models.primary,
          tools,
        })
        .returning({ id: agentRuns.id });
      if (this.deps.credits.reserve) {
        try {
          holdId = await this.deps.credits.reserve(tx, actor, { resource, estimate, purpose: req.purpose, agentSlug: planAgent, projectId: req.projectId ?? null, key: `run:${r!.id}` });
        } catch (e) {
          if (e instanceof InsufficientCreditsError) throw new CoreError("insufficient_credits", e.message, e.block);
          throw e;
        }
      }
      return r!.id;
    });

    // 6. Chamada com novas tentativas para falhas transitórias (e troca para o alternativo se o provedor cair).
    const started = Date.now();
    const retry = this.deps.retry ?? { attempts: 3, baseDelayMs: 400 };
    let attempts = 0;
    let lastError: unknown;
    for (;;) {
      attempts++;
      try {
        const res = await this.deps.ai.generateStructured({
          purpose: req.purpose,
          system: this.systemFor(req.agent, req.system, req.identityOnly),
          messages: req.messages,
          schema: req.schema,
          model: req.agent.kind === "system" && !req.model && models.source !== "user" && !models.autoSelected && model === models.primary ? undefined : model,
          fallbackModel: fallbackUsed ? null : models.fallback,
          effort: req.effort ?? opts?.effort,
          maxTokens: Math.min(req.maxTokens ?? opts?.maxTokens ?? 16_000, opts?.maxTokens ?? Number.MAX_SAFE_INTEGER),
          webResearch: req.webResearch === false ? undefined : (req.webResearch ?? opts?.webResearch),
          signal: req.signal,
          stream: req.stream,
        });
        this.health.success(providerId(model));
        return await this.finish(actor, req, runId, res, { holdId, resource, started, attempts, fallbackUsed: fallbackUsed || (res.usage.model !== "fake" && Boolean(models.fallback) && res.usage.model.startsWith(models.fallback!)), requested: models.primary });
      } catch (e) {
        lastError = e;
        const ai = e instanceof AIError ? e : null;
        if (ai) this.health.failure(providerId(model), ai);
        const transient = ai && ai.retryable && ai.code !== "cancelled";
        if (!transient || attempts >= retry.attempts || req.signal?.aborted) break;
        if (!this.health.usable(providerId(model))) {
          // Provedor caiu: troca para o alternativo (se houver e estiver saudável) ou para de insistir.
          if (models.fallback && !fallbackUsed && this.health.usable(providerId(models.fallback))) {
            model = models.fallback;
            fallbackUsed = true;
          } else break;
        }
        await sleep(retry.baseDelayMs * 2 ** (attempts - 1));
      }
    }
    throw await this.fail(actor, runId, lastError, started, attempts, holdId);
  }

  /** Custo previsto: entrada (≈ 1 token a cada 3,5 caracteres) + saída reservada (limitada a maxTokens). */
  private estimate<T>(req: ExecuteRequest<T>, resource: BillingResource, chosen?: string) {
    if (!this.deps.credits.estimate) return 0;
    const chars = (this.systemFor(req.agent, req.system, req.identityOnly) ?? "").length + JSON.stringify(req.messages).length;
    const out = Math.min(req.maxTokens ?? 16_000, currentRules().reserveOutputTokens);
    const model = chosen ?? req.model ?? req.userModel ?? DEFAULT_MODEL;
    return this.deps.credits.estimate({ provider: providerOfModel(model)?.id ?? this.deps.ai.id, model, inputTokens: Math.ceil(chars / 3.5), outputTokens: out }, resource);
  }

  private async finish<T>(actor: CoreActor, req: ExecuteRequest<T>, runId: string, res: StructuredResult<T>, m: { holdId: string | null; resource: BillingResource; started: number; attempts: number; fallbackUsed: boolean; requested: string }): Promise<ExecuteResult<T>> {
    const cost = costMicroUsd(currentRules(), res.usage);
    const durationMs = Date.now() - m.started;
    const summary = summarize(res.data);
    const credits = await this.tx(actor, async (tx) => {
      const c = await this.deps.credits.charge(tx, actor, res.usage, {
        purpose: req.purpose,
        refType: req.ref?.type,
        refId: req.ref?.id && UUID.test(req.ref.id) ? req.ref.id : undefined,
        agentSlug: req.agent.kind === "system" ? null : req.agent.def.slug,
        hireId: req.agent.kind === "hired" ? req.agent.hireId : null,
        taskKey: req.ref?.taskKey ?? null,
        resource: m.resource,
        projectId: req.projectId ?? null,
        holdId: m.holdId,
        idempotencyKey: `run:${runId}`,
      });
      await tx
        .update(agentRuns)
        .set({
          status: "succeeded",
          model: res.usage.model,
          fallbackUsed: m.fallbackUsed,
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          credits: c,
          costMicroUsd: cost,
          attempts: m.attempts,
          durationMs,
          outputSummary: summary,
          output: req.idempotencyKey ? (res.data as object) : null,
          finishedAt: new Date(),
        })
        .where(eq(agentRuns.id, runId));
      return c;
    });
    return { ...res, runId, credits, model: res.usage.model, fallbackUsed: m.fallbackUsed, durationMs, attempts: m.attempts, reused: false };
  }

  private async fail(actor: CoreActor, runId: string, e: unknown, started: number, attempts: number, holdId: string | null = null) {
    const ai = e instanceof AIError ? e : null;
    const err =
      e instanceof CoreError
        ? e
        : ai?.code === "cancelled"
          ? new CoreError("cancelled", "Execução cancelada.")
          : ai?.code === "refused"
            ? new CoreError("ai_refused", ai.message)
            : ai?.code === "invalid_output"
              ? new CoreError("invalid_output", ai.message)
              : ai
                ? new CoreError("ai_unavailable", ai.message)
                : new CoreError("internal", (e as Error)?.message ?? "Falha inesperada.");
    await this.tx(actor, async (tx) => {
      // Falha ou interrupção: a reserva é liberada (nada é cobrado).
      if (holdId && this.deps.credits.release) await this.deps.credits.release(tx, holdId, `${err.code}: ${err.message}`.slice(0, 500));
      await tx
        .update(agentRuns)
        .set({ status: err.code === "cancelled" ? "cancelled" : "failed", errorCode: err.code, error: err.message.slice(0, 1_000), attempts, durationMs: Date.now() - started, finishedAt: new Date() })
        .where(eq(agentRuns.id, runId));
    }).catch((x) => this.deps.log?.warn?.({ err: x }, "falha ao registrar erro da execução"));
    return err;
  }
}

function summarize(data: unknown) {
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    for (const k of ["summary", "reply", "title", "rationale", "verdict"]) if (typeof d[k] === "string") return String(d[k]).slice(0, 300);
  }
  return JSON.stringify(data).slice(0, 300);
}
