import type {
  ActivityDTO,
  AgentInfoDTO,
  CanvasAgentDTO,
  CanvasAgentDetailDTO,
  CanvasAgentState,
  CanvasLayout,
  CanvasStateDTO,
  CanvasTaskDTO,
  CanvasTaskDetailDTO,
  ExecutionPlan,
  ExecutionRunDTO,
  NextAction,
  SigmaProjectDetailDTO,
  TaskDTO,
  TaskStatus,
  UsageSummary,
} from "@seo-master/contracts";

/*
 * Projeções puras do estado real do Sigma para o Agent Canvas. Nenhuma
 * informação é inventada: cada estado, etapa e problema vem de tarefas,
 * resultados, revisões, memória, atividade ou consumo registrados.
 */

export const EMPTY_USAGE: UsageSummary = { credits: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
export const EMPTY_LAYOUT: CanvasLayout = { positions: {}, groups: [] };

export type UsageRow = { agentSlug: string | null; taskKey: string | null; credits: number; inputTokens: number; outputTokens: number; createdAt?: Date | string };
export type HireInfo = { hireId: string; slug: string; status: "active" | "inactive" };

export function sumUsage(rows: UsageRow[]): UsageSummary {
  return rows.reduce((a, r) => ({ credits: a.credits + r.credits, inputTokens: a.inputTokens + r.inputTokens, outputTokens: a.outputTokens + r.outputTokens, calls: a.calls + 1 }), { ...EMPTY_USAGE });
}

export const TASK_LABEL: Record<TaskStatus, string> = {
  pending: "Aguardando dependências",
  awaiting_approval: "Aguardando sua autorização",
  queued: "Na fila",
  running: "Executando",
  reviewing: "Em revisão pelo Sigma",
  needs_user: "Aguardando sua decisão",
  done: "Concluída",
  failed: "Falhou",
  blocked: "Bloqueada",
  cancelled: "Cancelada",
  skipped: "Pulada",
};

const ISSUE: TaskStatus[] = ["failed", "needs_user", "blocked"];
const isActive = (s: TaskStatus) => s === "running" || s === "reviewing";
const accepted = (t: TaskDTO) => [...t.results].reverse().find((r) => r.status === "accepted" || r.status === "accepted_by_user");

/** Estado real de um agente a partir das suas tarefas no plano aprovado. */
export function agentState(tasks: TaskDTO[], projectStatus: SigmaProjectDetailDTO["status"]): { state: CanvasAgentState; detail: string; current: TaskDTO | null } {
  const mine = tasks.filter((t) => t.status !== "cancelled");
  if (!mine.length) return { state: "available", detail: "Sem tarefas no plano atual", current: null };
  const find = (...s: TaskStatus[]) => mine.find((t) => s.includes(t.status)) ?? null;
  const failed = find("failed", "blocked");
  if (failed) return { state: "error", detail: `${failed.key} ${failed.status === "failed" ? "falhou" : "bloqueada"}${failed.lastError ? `: ${failed.lastError}` : ""}`, current: failed };
  const running = find("running", "reviewing");
  if (running) return { state: "running", detail: running.status === "running" ? `Executando ${running.key}` : `Entrega de ${running.key} em revisão pelo Sigma`, current: running };
  const approval = find("awaiting_approval", "needs_user");
  if (approval) return { state: "awaiting_approval", detail: approval.status === "awaiting_approval" ? `${approval.key} aguarda sua autorização` : `${approval.key} aguarda sua decisão`, current: approval };
  const waiting = find("queued", "pending");
  if (waiting) {
    if (projectStatus === "paused") return { state: "paused", detail: "Execução pausada", current: waiting };
    return { state: "waiting", detail: waiting.status === "queued" ? `${waiting.key} na fila` : `${waiting.key} aguarda dependências`, current: waiting };
  }
  return { state: "done", detail: `${mine.filter((t) => t.status === "done").length} tarefa(s) concluída(s)`, current: null };
}

/** Estado real do Sigma a partir do status do projeto. */
export function sigmaState(d: Pick<SigmaProjectDetailDTO, "status" | "tasks">): { state: CanvasAgentState; detail: string } {
  const reviewing = d.tasks.find((t) => t.status === "reviewing");
  const running = d.tasks.filter((t) => t.status === "running").length;
  switch (d.status) {
    case "awaiting_sigma":
    case "planning":
      return { state: "planning", detail: "Elaborando o plano de execução" };
    case "consolidating":
      return { state: "planning", detail: "Consolidando a entrega final" };
    case "running":
      return { state: "running", detail: reviewing ? `Revisando a entrega de ${reviewing.key}` : running ? `Coordenando ${running} tarefa(s) em execução` : "Distribuindo tarefas" };
    case "awaiting_plan_approval":
      return { state: "awaiting_approval", detail: "Plano aguardando sua aprovação" };
    case "awaiting_delivery_approval":
      return { state: "awaiting_approval", detail: "Entrega final aguardando sua aprovação" };
    case "needs_attention":
      return d.tasks.some((t) => t.status === "failed")
        ? { state: "error", detail: "Há tarefa com falha — sua decisão é necessária" }
        : { state: "awaiting_approval", detail: "Aguardando sua decisão" };
    case "paused":
      return { state: "paused", detail: "Execução pausada" };
    case "delivered":
      return { state: "done", detail: "Entrega aceita" };
    case "cancelled":
      return { state: "available", detail: "Projeto cancelado" };
    default:
      return { state: "available", detail: "Aguardando instruções" };
  }
}

export function canvasTask(t: TaskDTO): CanvasTaskDTO {
  return {
    key: t.key,
    title: t.title,
    stageKey: t.stageKey,
    agentSlug: t.agentSlug,
    status: t.status,
    priority: t.priority,
    dependsOn: t.dependsOn,
    condition: t.condition,
    conditionResult: t.conditionResult,
    dueDate: t.dueDate,
    attempts: t.attempts,
    issue: ISSUE.includes(t.status) ? t.lastError : null,
    startedAt: t.startedAt,
    finishedAt: t.finishedAt,
  };
}

export type StateInput = {
  detail: SigmaProjectDetailDTO;
  agentsInfo: AgentInfoDTO[];
  hires: HireInfo[];
  usage: UsageRow[];
  layout: { version: number; data: CanvasLayout };
  engineActive: boolean;
  approvedVersion: number | null;
  teams?: CanvasStateDTO["teams"];
};

export function buildCanvasState({ detail: d, agentsInfo, hires, usage, layout, engineActive, approvedVersion, teams = [] }: StateInput): CanvasStateDTO {
  const info = new Map(agentsInfo.map((a) => [a.slug, a]));
  const authorized = new Set(d.authorizedAgents.map((a) => a.slug));
  const plan = d.plan?.data;
  const team = new Set(plan?.team.map((m) => m.agentSlug) ?? []);
  // Agentes relevantes: autorizados, da equipe do plano ou com tarefas.
  const slugs = [...new Set([...d.authorizedAgents.map((a) => a.slug), ...team, ...d.tasks.map((t) => t.agentSlug)])];
  const agents: CanvasAgentDTO[] = slugs.map((slug) => {
    const a = info.get(slug);
    const tasks = d.tasks.filter((t) => t.agentSlug === slug);
    const st = agentState(tasks, d.status);
    const hire = hires.find((h) => h.slug === slug);
    return {
      slug,
      name: a?.name ?? slug,
      role: a?.role ?? "Agente",
      specialty: a?.specialty ?? a?.role ?? "",
      icon: a?.icon ?? "Bot",
      origin: a?.origin ?? (slug.startsWith("custom-") ? "custom" : "marketplace"),
      hireId: hire?.hireId ?? null,
      authorized: authorized.has(slug),
      inTeam: team.has(slug) || tasks.length > 0,
      state: authorized.has(slug) || tasks.length ? st.state : "available",
      stateDetail: !authorized.has(slug) && !tasks.length ? "Não autorizado neste projeto" : !authorized.has(slug) ? `${st.detail} · não autorizado no projeto` : st.detail,
      currentTask: st.current ? { key: st.current.key, title: st.current.title, status: st.current.status } : null,
      progress: { done: tasks.filter((t) => t.status === "done").length, total: tasks.filter((t) => t.status !== "cancelled" && t.status !== "skipped").length },
      usage: sumUsage(usage.filter((u) => u.agentSlug === slug)),
    };
  });
  const s = sigmaState(d);
  return {
    project: { id: d.id, name: d.name, status: d.status, progress: d.progress, updatedAt: d.updatedAt, autonomy: d.settings.autonomyLevel },
    plan: d.plan ? { version: d.plan.version, status: d.plan.status, data: d.plan.data } : null,
    approvedVersion,
    sigma: { state: s.state, stateDetail: s.detail, usage: sumUsage(usage.filter((u) => !u.agentSlug)) },
    agents,
    stages: plan?.stages ?? [],
    tasks: d.tasks.map(canvasTask),
    pending: d.pending,
    issues: d.tasks.filter((t) => t.lastError && ISSUE.includes(t.status)).map((t) => `${t.key}: ${t.lastError}`),
    engineActive,
    usage: sumUsage(usage),
    layout,
    recentActivity: d.activity.slice(0, 30),
    teams,
  };
}

/* ---------------- Detalhe da tarefa ---------------- */

const RESULT_LABEL = { submitted: "Enviada para revisão", accepted: "Aceita pelo Sigma", rejected: "Correções pedidas", accepted_by_user: "Aceita por você" } as const;

export function taskNextActions(t: TaskDTO, projectStatus: SigmaProjectDetailDTO["status"]): NextAction[] {
  switch (t.status) {
    case "awaiting_approval":
      return [{ label: "Autorizar a execução", action: "approve_task" }, { label: "Cancelar a tarefa", action: "cancel_task" }];
    case "needs_user":
      return [
        ...(t.results.length ? [{ label: "Aceitar o último resultado", action: "accept_result" as const }] : []),
        { label: "Refazer (com orientação ou outro agente)", action: "rerun_task" },
        { label: "Cancelar a tarefa", action: "cancel_task" },
      ];
    case "failed":
      return [{ label: "Tentar de novo", action: "rerun_task" }, { label: "Cancelar a tarefa", action: "cancel_task" }];
    case "blocked":
      return [{ label: "Resolva a dependência que falhou ou foi cancelada", action: null }];
    case "pending":
    case "queued":
      return projectStatus === "paused" ? [{ label: "Retomar a execução", action: "resume" }] : [{ label: t.status === "queued" ? "Aguardar a vez na fila" : "Aguardar as dependências", action: null }, { label: "Cancelar a tarefa", action: "cancel_task" }];
    case "running":
      return [{ label: "Aguardar a entrega do agente", action: null }, { label: "Cancelar a tarefa", action: "cancel_task" }];
    case "reviewing":
      return [{ label: "Aguardar a revisão do Sigma", action: null }];
    case "done":
      return [{ label: "Refazer com novas orientações", action: "rerun_task" }];
    default:
      return [];
  }
}

export function taskDetail(d: SigmaProjectDetailDTO, key: string, agentsInfo: AgentInfoDTO[], hires: HireInfo[], usage: UsageRow[]): CanvasTaskDetailDTO | null {
  const t = d.tasks.find((x) => x.key === key);
  if (!t) return null;
  const a = agentsInfo.find((x) => x.slug === t.agentSlug);
  const byKey = new Map(d.tasks.map((x) => [x.key, x]));
  const deps = t.dependsOn.map((k) => byKey.get(k)).filter((x): x is TaskDTO => Boolean(x));
  const name = a?.name ?? t.agentSlug;
  const last = t.results.at(-1);
  const lastReview = [...t.results].reverse().find((r) => r.review)?.review ?? null;
  const ok = accepted(t);

  const completed: string[] = [];
  const pending: string[] = [];
  for (const dep of deps) {
    if (dep.status === "done") completed.push(`Dependência ${dep.key} — ${dep.title} concluída`);
    else if (dep.status === "skipped") completed.push(`Dependência ${dep.key} — ${dep.title} pulada (caminho não escolhido)`);
    else pending.push(`Dependência ${dep.key} — ${dep.title}: ${TASK_LABEL[dep.status].toLowerCase()}`);
  }
  if (t.conditionResult) completed.push(`Condição avaliada pelo Sigma: ${t.conditionResult.decision === "yes" ? "sim" : "não"}`);
  for (const r of t.results) {
    completed.push(`Tentativa ${r.attempt}: entrega de ${r.agentSlug === t.agentSlug ? name : r.agentSlug}`);
    if (r.review) completed.push(`Revisão do Sigma da tentativa ${r.attempt}: ${r.review.verdict === "accept" ? "aprovada" : "correções pedidas"}`);
  }
  if (ok) completed.push(ok.status === "accepted_by_user" ? "Resultado aceito por você" : "Resultado aceito pelo Sigma");
  if (t.status === "awaiting_approval") pending.push("Sua autorização para executar");
  if (["pending", "queued", "awaiting_approval"].includes(t.status)) pending.push(`Execução por ${name}`, "Revisão do Sigma");
  if (t.status === "running") pending.push(`Entrega de ${name}`, "Revisão do Sigma");
  if (t.status === "reviewing") pending.push("Revisão do Sigma");
  if (t.status === "needs_user") pending.push("Sua decisão (aceitar, refazer ou cancelar)");

  const decisions: string[] = [];
  if (t.conditionResult) decisions.push(`Condição “${t.condition?.question ?? ""}”: ${t.conditionResult.decision === "yes" ? "sim" : "não"} — ${t.conditionResult.reason}`);
  for (const r of t.results) {
    if (r.review) decisions.push(`Tentativa ${r.attempt} ${r.review.verdict === "accept" ? "aprovada" : "devolvida"}: ${r.review.feedback}`);
    if (r.status === "accepted_by_user") decisions.push(`Você aceitou a tentativa ${r.attempt}.`);
    for (const s of r.output.assumptions) decisions.push(`Suposição do agente: ${s}`);
  }

  const problems: string[] = [];
  if (t.lastError && (ISSUE.includes(t.status) || t.status === "pending")) problems.push(t.lastError);
  if (lastReview && !ok) {
    for (const c of lastReview.checks.filter((c) => !c.met)) problems.push(`Critério não atendido — ${c.criterion}: ${c.note}`);
    for (const c of lastReview.contradictions) problems.push(`Contradição: ${c}`);
  }
  for (const q of last?.output.openQuestions ?? []) problems.push(`Dúvida em aberto: ${q}`);

  const instructions = [
    t.description,
    ...t.qualityCriteria.map((c) => `Critério de qualidade: ${c}`),
    ...(t.condition ? [`Só executa se a resposta a “${t.condition.question}” for ${t.condition.when === "yes" ? "sim" : "não"}`] : []),
    ...(t.dueDate ? [`Prazo: ${t.dueDate}`] : []),
    `Prioridade: ${{ high: "alta", medium: "média", low: "baixa" }[t.priority]}`,
  ];
  const hire = hires.find((h) => h.slug === t.agentSlug);
  return {
    task: t,
    agent: { slug: t.agentSlug, name, icon: a?.icon ?? "Bot", hireId: hire?.hireId ?? null },
    objective: t.expectedOutput,
    instructions,
    completedSteps: completed,
    pendingSteps: pending,
    results: t.results.map((r) => ({ title: `Tentativa ${r.attempt}`, status: RESULT_LABEL[r.status], summary: r.output.summary, deliverable: r.output.deliverable })),
    decisions,
    problems,
    nextActions: taskNextActions(t, d.status),
    activity: d.activity.filter((x) => x.taskKey === key),
    usage: sumUsage(usage.filter((u) => u.taskKey === key)),
  };
}

/* ---------------- Detalhe do agente ---------------- */

export function agentDetail(state: CanvasStateDTO, d: SigmaProjectDetailDTO, slug: string, info: AgentInfoDTO | undefined): CanvasAgentDetailDTO | null {
  const agent = state.agents.find((a) => a.slug === slug);
  if (!agent) return null;
  const tasks = d.tasks.filter((t) => t.agentSlug === slug && t.status !== "cancelled");
  const justification = d.plan?.data.team.find((m) => m.agentSlug === slug)?.justification;
  const lessons = d.memory.filter((m) => m.scope === "agent" && m.agentSlug === slug).map((m) => `Lição registrada: ${m.content}`);
  const actions: NextAction[] = [];
  for (const t of tasks) for (const a of taskNextActions(t, d.status)) if (a.action && a.action !== "rerun_task" && a.action !== "cancel_task") actions.push({ label: `${t.key}: ${a.label}`, action: null });
  if (!agent.authorized) actions.push({ label: "Autorize o agente no projeto (aba Ajustes do Sigma)", action: null });
  if (agent.hireId) actions.push({ label: "Abrir a conversa individual", action: "open_chat" });
  return {
    agent,
    description: info?.description ?? "",
    capabilities: info?.capabilities ?? [],
    limitations: info?.limitations ?? [],
    tools: info?.tools ?? [],
    tasks: tasks.map((t) => ({ key: t.key, title: t.title, status: t.status })),
    objective: justification ?? (tasks.length ? `Executar ${tasks.length} tarefa(s) do plano.` : "Sem tarefas no plano atual."),
    instructions: tasks.map((t) => `${t.key} — ${t.title}: ${t.description}`),
    completedSteps: tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => `${t.key} — ${t.title} (${TASK_LABEL[t.status].toLowerCase()})`),
    pendingSteps: tasks.filter((t) => t.status !== "done" && t.status !== "skipped").map((t) => `${t.key} — ${t.title}: ${TASK_LABEL[t.status].toLowerCase()}`),
    results: tasks.flatMap((t) => {
      const r = accepted(t);
      return r ? [{ title: `${t.key} — ${t.title}`, status: RESULT_LABEL[r.status], summary: r.output.summary, deliverable: null }] : [];
    }),
    decisions: lessons,
    problems: tasks.filter((t) => ISSUE.includes(t.status) && t.lastError).map((t) => `${t.key}: ${t.lastError}`),
    nextActions: actions,
    activity: d.activity.filter((x) => x.actor === slug || tasks.some((t) => t.key === x.taskKey)).slice(0, 50),
  };
}

/* ---------------- Histórico de execuções ---------------- */

export type RunInput = {
  projectStatus: SigmaProjectDetailDTO["status"];
  plans: { version: number; status: "draft" | "approved" | "superseded"; approvedAt: Date | null }[];
  tasks: { planVersion: number; key: string; agentSlug: string; status: TaskStatus; lastError: string | null; finishedAt: Date | null }[];
  deliveries: { planVersion: number; status: "awaiting_approval" | "accepted" | "superseded"; data: { summary: string }; createdAt: Date; acceptedAt: Date | null }[];
  activity: (ActivityDTO & { at: Date })[];
  usage: (UsageRow & { createdAt: Date })[];
  agentName: (slug: string) => string;
  now?: Date;
};

const PROBLEM_TYPES = new Set(["task_failed", "task_retry", "task_blocked", "task_needs_user", "agent_unavailable", "agent_limit", "credits_exhausted", "budget_exceeded", "plan_invalid", "revision_requested"]);

export function buildRuns(i: RunInput): ExecutionRunDTO[] {
  const now = i.now ?? new Date();
  const runs = i.plans.filter((p) => p.approvedAt).sort((a, b) => a.version - b.version);
  return runs
    .map((p, idx) => {
      const start = p.approvedAt!;
      const next = runs[idx + 1]?.approvedAt ?? null;
      const end = next ?? now;
      const tasks = i.tasks.filter((t) => t.planVersion === p.version);
      const delivery = [...i.deliveries].filter((d) => d.planVersion === p.version && d.status !== "superseded").sort((a, b) => +b.createdAt - +a.createdAt)[0];
      const isCurrent = !next;
      const allTerminal = tasks.length > 0 && tasks.every((t) => ["done", "skipped", "cancelled", "failed", "blocked"].includes(t.status));
      let status: ExecutionRunDTO["status"];
      if (delivery?.status === "accepted") status = "delivered";
      else if (delivery?.status === "awaiting_approval") status = "awaiting_delivery";
      else if (!isCurrent) status = "replaced";
      else if (i.projectStatus === "cancelled") status = "cancelled";
      else if (i.projectStatus === "paused") status = "paused";
      else if (i.projectStatus === "needs_attention") status = "needs_attention";
      else status = "in_progress";
      const lastFinish = tasks.reduce<Date | null>((m, t) => (t.finishedAt && (!m || t.finishedAt > m) ? t.finishedAt : m), null);
      const finishedAt = delivery?.acceptedAt ?? (next ? next : allTerminal && status !== "in_progress" ? lastFinish : null);
      const inWindow = (at: Date) => at >= start && at < end;
      const timeline = i.activity.filter((a) => inWindow(a.at)).sort((a, b) => +a.at - +b.at);
      const count = (s: TaskStatus) => tasks.filter((t) => t.status === s).length;
      const agentCounts = new Map<string, number>();
      for (const t of tasks) agentCounts.set(t.agentSlug, (agentCounts.get(t.agentSlug) ?? 0) + 1);
      const problems = [
        ...tasks.filter((t) => t.lastError && ["failed", "blocked", "needs_user"].includes(t.status)).map((t) => `${t.key}: ${t.lastError}`),
        ...timeline.filter((a) => PROBLEM_TYPES.has(a.type)).map((a) => a.summary),
      ];
      return {
        planVersion: p.version,
        status,
        startedAt: start.toISOString(),
        finishedAt: finishedAt ? finishedAt.toISOString() : null,
        durationMs: finishedAt ? Math.max(0, +finishedAt - +start) : null,
        tasks: { total: tasks.length, done: count("done"), failed: count("failed"), skipped: count("skipped"), cancelled: count("cancelled"), blocked: count("blocked") },
        agents: [...agentCounts].map(([slug, n]) => ({ slug, name: i.agentName(slug), tasks: n })),
        problems: [...new Set(problems)].slice(0, 30),
        result: delivery ? delivery.data.summary : null,
        usage: sumUsage(i.usage.filter((u) => inWindow(u.createdAt))),
        timeline: timeline.map(({ at: _at, ...a }) => a),
      } satisfies ExecutionRunDTO;
    })
    .reverse();
}

/* ---------------- Modelos de fluxo ---------------- */

/** Aplica substituições de agentes e monta um plano para o projeto. */
export function planFromTemplate(t: { summary: string; team: ExecutionPlan["team"]; stages: ExecutionPlan["stages"]; tasks: ExecutionPlan["tasks"]; qualityCriteria: string[]; risks: string[] }, objective: string, replacements: Record<string, string>): ExecutionPlan {
  const r = (s: string) => replacements[s] ?? s;
  const team = new Map<string, ExecutionPlan["team"][number]>();
  for (const m of t.team) team.set(r(m.agentSlug), { agentSlug: r(m.agentSlug), justification: m.justification });
  for (const task of t.tasks) if (!team.has(r(task.agentSlug))) team.set(r(task.agentSlug), { agentSlug: r(task.agentSlug), justification: "Responsável por tarefas do modelo de fluxo." });
  return {
    objective,
    summary: t.summary,
    team: [...team.values()].filter((m) => t.tasks.some((x) => r(x.agentSlug) === m.agentSlug)),
    stages: t.stages,
    tasks: t.tasks.map((x) => ({ ...x, agentSlug: r(x.agentSlug), dueDate: null })),
    qualityCriteria: t.qualityCriteria,
    risks: t.risks,
    recommendedAgents: [],
  };
}
