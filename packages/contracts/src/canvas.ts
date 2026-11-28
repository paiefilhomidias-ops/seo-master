import { z } from "zod";
import { ActivityDTO, ExecutionPlan, PlanStage, PlanTask, Priority, ProjectStatus, TaskDTO, TaskStatus, TeamMember } from "./sigma";

/*
 * Agent Canvas (Bloco 8): central visual de operações. Tudo aqui é derivado do
 * estado real do Sigma (tarefas, resultados, revisões, atividade e consumo) —
 * nenhum estado é animado ou simulado no cliente.
 */

/** Estados exibidos para agentes e para o Sigma. */
export const CanvasAgentState = z.enum([
  "available", // autorizado no projeto, sem tarefas no plano atual
  "waiting", // tem tarefas aguardando dependências ou fila
  "planning", // Sigma elaborando plano ou consolidando
  "running", // executando (ou entrega em revisão pelo Sigma)
  "awaiting_approval", // aguarda decisão/aprovação do usuário
  "done", // todas as suas tarefas concluídas
  "error", // tarefa falhou ou ficou bloqueada
  "paused", // execução do projeto pausada
]);
export type CanvasAgentState = z.infer<typeof CanvasAgentState>;

export const UsageSummary = z.object({ credits: z.number(), inputTokens: z.number(), outputTokens: z.number(), calls: z.number() });
export type UsageSummary = z.infer<typeof UsageSummary>;

/* ---------------- Layout (só organização visual) ---------------- */

export const CanvasGroupColor = z.enum(["neutral", "red", "green", "amber"]);
export const CanvasGroup = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  color: CanvasGroupColor,
  /** IDs de nós: "sigma", "agent:<slug>", "task:<key>". */
  members: z.array(z.string().max(80)).max(200),
});
export type CanvasGroup = z.infer<typeof CanvasGroup>;

export const CanvasLayout = z.object({
  positions: z.record(z.string().max(80), z.object({ x: z.number().finite(), y: z.number().finite() })),
  groups: z.array(CanvasGroup).max(50),
});
export type CanvasLayout = z.infer<typeof CanvasLayout>;

export const SaveLayoutInput = z.object({ data: CanvasLayout, baseVersion: z.number().int().min(0) });

/* ---------------- Estado do Canvas ---------------- */

export const CanvasAgentDTO = z.object({
  slug: z.string(),
  name: z.string(),
  role: z.string(),
  specialty: z.string(),
  icon: z.string(),
  origin: z.enum(["marketplace", "custom"]),
  /** Contratação (para abrir a conversa individual); null se o agente não estiver mais contratado. */
  hireId: z.string().nullable(),
  authorized: z.boolean(),
  inTeam: z.boolean(),
  state: CanvasAgentState,
  /** Explica o estado com dados reais (ex.: "Revisão do Sigma em t2"). */
  stateDetail: z.string(),
  currentTask: z.object({ key: z.string(), title: z.string(), status: TaskStatus }).nullable(),
  progress: z.object({ done: z.number(), total: z.number() }),
  usage: UsageSummary,
});
export type CanvasAgentDTO = z.infer<typeof CanvasAgentDTO>;

export const CanvasTaskDTO = z.object({
  key: z.string(),
  title: z.string(),
  stageKey: z.string(),
  agentSlug: z.string(),
  status: TaskStatus,
  priority: Priority,
  dependsOn: z.array(z.string()),
  condition: z.object({ question: z.string(), when: z.enum(["yes", "no"]) }).nullable(),
  conditionResult: z.object({ decision: z.enum(["yes", "no"]), reason: z.string() }).nullable(),
  dueDate: z.string().nullable(),
  attempts: z.number(),
  issue: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type CanvasTaskDTO = z.infer<typeof CanvasTaskDTO>;

export const CanvasStateDTO = z.object({
  project: z.object({
    id: z.string(),
    name: z.string(),
    status: ProjectStatus,
    progress: z.object({ done: z.number(), total: z.number() }),
    updatedAt: z.string(),
    autonomy: z.enum(["assisted", "semi", "autonomous"]),
  }),
  /** Plano mais recente (rascunho ou aprovado) — base para edição do fluxo. */
  plan: z.object({ version: z.number(), status: z.enum(["draft", "approved", "superseded"]), data: ExecutionPlan }).nullable(),
  /** Versão aprovada que gerou as tarefas exibidas. */
  approvedVersion: z.number().nullable(),
  sigma: z.object({ state: CanvasAgentState, stateDetail: z.string(), usage: UsageSummary }),
  agents: z.array(CanvasAgentDTO),
  stages: z.array(PlanStage),
  tasks: z.array(CanvasTaskDTO),
  pending: z.array(z.object({ type: z.enum(["plan", "task", "delivery", "attention"]), label: z.string(), taskKey: z.string().nullable() })),
  issues: z.array(z.string()),
  /** O motor está processando este projeto neste servidor agora. */
  engineActive: z.boolean(),
  usage: UsageSummary,
  layout: z.object({ version: z.number(), data: CanvasLayout }),
  recentActivity: z.array(ActivityDTO),
  /** Equipes (AI Teams) associadas ao projeto. */
  teams: z.array(z.object({ id: z.string(), name: z.string(), color: CanvasGroupColor, status: z.enum(["active", "paused", "archived"]), leaderSlug: z.string().nullable(), members: z.array(z.string()) })),
});
export type CanvasStateDTO = z.infer<typeof CanvasStateDTO>;

/* ---------------- Painel de detalhes ---------------- */

export const NextAction = z.object({
  label: z.string(),
  /** Ação executável no Canvas; null = orientação. */
  action: z.enum(["approve_task", "accept_result", "rerun_task", "cancel_task", "approve_plan", "accept_delivery", "resume", "open_chat"]).nullable(),
});
export type NextAction = z.infer<typeof NextAction>;

export const DetailSections = z.object({
  objective: z.string(),
  instructions: z.array(z.string()),
  completedSteps: z.array(z.string()),
  pendingSteps: z.array(z.string()),
  results: z.array(z.object({ title: z.string(), status: z.string(), summary: z.string(), deliverable: z.string().nullable() })),
  decisions: z.array(z.string()),
  problems: z.array(z.string()),
  nextActions: z.array(NextAction),
});
export type DetailSections = z.infer<typeof DetailSections>;

export const CanvasTaskDetailDTO = DetailSections.extend({
  task: TaskDTO,
  agent: z.object({ slug: z.string(), name: z.string(), icon: z.string(), hireId: z.string().nullable() }),
  activity: z.array(ActivityDTO),
  usage: UsageSummary,
});
export type CanvasTaskDetailDTO = z.infer<typeof CanvasTaskDetailDTO>;

export const CanvasAgentDetailDTO = DetailSections.extend({
  agent: CanvasAgentDTO,
  description: z.string(),
  capabilities: z.array(z.string()),
  limitations: z.array(z.string()),
  tools: z.array(z.object({ name: z.string(), description: z.string(), status: z.enum(["available", "planned"]) })),
  tasks: z.array(z.object({ key: z.string(), title: z.string(), status: TaskStatus })),
  activity: z.array(ActivityDTO),
});
export type CanvasAgentDetailDTO = z.infer<typeof CanvasAgentDetailDTO>;

/* ---------------- Histórico de execuções ---------------- */

export const ExecutionRunDTO = z.object({
  planVersion: z.number(),
  status: z.enum(["in_progress", "delivered", "awaiting_delivery", "replaced", "cancelled", "needs_attention", "paused"]),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  tasks: z.object({ total: z.number(), done: z.number(), failed: z.number(), skipped: z.number(), cancelled: z.number(), blocked: z.number() }),
  agents: z.array(z.object({ slug: z.string(), name: z.string(), tasks: z.number() })),
  problems: z.array(z.string()),
  result: z.string().nullable(),
  usage: UsageSummary,
  timeline: z.array(ActivityDTO),
});
export type ExecutionRunDTO = z.infer<typeof ExecutionRunDTO>;

/* ---------------- Modelos de fluxo ---------------- */

/** Fluxo reutilizável: o plano sem o objetivo específico do projeto. */
export const FlowTemplateData = z.object({
  summary: z.string().max(2_000),
  team: z.array(TeamMember).max(30),
  stages: z.array(PlanStage).min(1).max(30),
  tasks: z.array(PlanTask).min(1).max(60),
  qualityCriteria: z.array(z.string()).max(30),
  risks: z.array(z.string()).max(30),
});
export type FlowTemplateData = z.infer<typeof FlowTemplateData>;

export const FlowTemplateDTO = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  data: FlowTemplateData,
  version: z.number(),
  sourceProjectId: z.string().nullable(),
  agents: z.array(z.object({ slug: z.string(), name: z.string() })),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type FlowTemplateDTO = z.infer<typeof FlowTemplateDTO>;

export const CreateTemplateInput = z.union([
  z.object({ name: z.string().trim().min(2).max(80), description: z.string().max(500).default(""), projectId: z.uuid() }),
  z.object({ name: z.string().trim().min(2).max(80), description: z.string().max(500).default(""), data: FlowTemplateData }),
]);
export const UpdateTemplateInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().max(500),
  data: FlowTemplateData,
  baseVersion: z.number().int(),
});

/** Verificação antes de aplicar um modelo em um projeto. */
export const TemplateCheckDTO = z.object({
  ok: z.boolean(),
  agents: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      status: z.enum(["ready", "not_hired", "inactive", "not_authorized", "unavailable", "unknown"]),
      plannedTools: z.array(z.string()),
    }),
  ),
  problems: z.array(z.string()),
});
export type TemplateCheckDTO = z.infer<typeof TemplateCheckDTO>;

export const ApplyTemplateInput = z.object({
  templateId: z.uuid(),
  /** Substituições de agentes (slug do modelo → slug autorizado no projeto). */
  replacements: z.record(z.string(), z.string()).default({}),
});
export const CanvasCommandInput = z.object({ text: z.string().trim().min(1).max(5_000) });
