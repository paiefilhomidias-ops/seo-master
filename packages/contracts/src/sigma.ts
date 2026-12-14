import { z } from "zod";
import { patchOf } from "./patch";
import { AttachmentDTO, Briefing } from "./ideas";

/* =====================================================================
 * Sigma Agent — contratos de coordenação (planos, tarefas, revisões,
 * entregas, memória, políticas). Reutilizados por todos os módulos que
 * se integram ao Sigma (Agent Canvas, Shorts, SpySEO...).
 * ===================================================================== */

/* ---------------- Configurações do projeto ---------------- */

export const SelectionMode = z.enum(["auto", "manual"]);
export type SelectionMode = z.infer<typeof SelectionMode>;

/**
 * Nível de autonomia. Define o que exige aprovação do usuário:
 * - assisted: plano, CADA tarefa e entrega final.
 * - semi: plano e entrega final; tarefas rodam sozinhas.
 * - autonomous: executa dentro das permissões; ações externas sempre exigem aprovação.
 * "Execução com aprovação" = assisted | semi; "Execução automática" = autonomous.
 */
export const AutonomyLevel = z.enum(["assisted", "semi", "autonomous"]);
export type AutonomyLevel = z.infer<typeof AutonomyLevel>;

export const ProjectSettings = z.object({
  selectionMode: SelectionMode,
  /** Equipe escolhida pelo usuário (modo manual). */
  manualAgents: z.array(z.string()),
  autonomyLevel: AutonomyLevel,
  /** Teto de tokens do projeto (entrada + saída). Ao atingir, o Sigma pausa. */
  tokenBudget: z.number().int().positive(),
});
export type ProjectSettings = z.infer<typeof ProjectSettings>;

export const DEFAULT_SETTINGS: ProjectSettings = {
  selectionMode: "auto",
  manualAgents: [],
  autonomyLevel: "semi",
  tokenBudget: 600_000,
};

export const ProjectStatus = z.enum([
  "awaiting_sigma", // recebido do Idea Studio, ainda não processado pelo Sigma
  "draft", // conversa iniciada, sem plano
  "planning", // Sigma elaborando o plano
  "awaiting_plan_approval",
  "running",
  "paused",
  "needs_attention", // falha ou decisão pendente do usuário
  "consolidating",
  "awaiting_delivery_approval",
  "delivered",
  "cancelled",
]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

/* ---------------- Plano ---------------- */

export const Priority = z.enum(["high", "medium", "low"]);

export const PlanTask = z.object({
  key: z.string().describe("Identificador curto e único no plano, ex.: t1, t2"),
  stageKey: z.string().describe("Chave da etapa a que pertence"),
  title: z.string(),
  description: z.string().describe("Instruções completas para o agente executar a tarefa"),
  agentSlug: z.string().describe("Agente responsável (slug do catálogo)"),
  dependsOn: z.array(z.string()).describe("Chaves das tarefas que precisam terminar antes"),
  priority: Priority,
  expectedOutput: z.string().describe("O que deve ser entregue"),
  qualityCriteria: z.array(z.string()).describe("Critérios objetivos para aceitar o resultado"),
  /**
   * Caminho condicional: a tarefa só executa se a resposta à pergunta (avaliada
   * sobre os resultados das dependências) for igual a `when`. Senão, é pulada.
   */
  condition: z
    .object({ question: z.string(), when: z.enum(["yes", "no"]) })
    .nullable()
    .default(null)
    .describe("Use null, a menos que a tarefa só deva acontecer em um caminho alternativo"),
  dueDate: z.string().nullable().default(null).describe("Prazo (AAAA-MM-DD) se o usuário definiu; senão null"),
});
export type PlanTask = z.infer<typeof PlanTask>;

export const PlanStage = z.object({ key: z.string(), name: z.string(), description: z.string() });

export const TeamMember = z.object({
  agentSlug: z.string(),
  justification: z.string().describe("Por que este agente é necessário (1 frase)"),
});

export const ExecutionPlan = z.object({
  objective: z.string().describe("Objetivo geral do projeto"),
  summary: z.string().describe("Resumo da estratégia em 2–3 frases"),
  team: z.array(TeamMember),
  stages: z.array(PlanStage),
  tasks: z.array(PlanTask),
  qualityCriteria: z.array(z.string()).describe("Critérios de qualidade gerais do projeto"),
  risks: z.array(z.string()).describe("Riscos ou pontos de atenção"),
  recommendedAgents: z
    .array(z.object({ agentSlug: z.string(), reason: z.string() }))
    .default([])
    .describe("Agentes do Marketplace AINDA NÃO autorizados no projeto que melhorariam o resultado; [] se nenhum"),
});
export type ExecutionPlan = z.infer<typeof ExecutionPlan>;

export const PlanEstimate = z.object({
  tasks: z.number(),
  aiCalls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  estimatedUsd: z.number(),
});
export type PlanEstimate = z.infer<typeof PlanEstimate>;

export const PlanVersionDTO = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(["draft", "approved", "superseded"]),
  source: z.enum(["ai", "ai_revision", "user_edit"]),
  data: ExecutionPlan,
  estimate: PlanEstimate,
  createdAt: z.string(),
  approvedAt: z.string().nullable(),
});
export type PlanVersionDTO = z.infer<typeof PlanVersionDTO>;

/* ---------------- Tarefas, resultados e revisões ---------------- */

export const TaskStatus = z.enum([
  "pending", // aguardando dependências
  "awaiting_approval", // precisa de autorização do usuário para rodar
  "queued", // pronta para executar
  "running",
  "reviewing", // Sigma avaliando o resultado
  "needs_user", // revisões esgotadas: usuário decide
  "done",
  "failed",
  "blocked", // dependência falhou ou foi cancelada
  "cancelled",
  "skipped", // caminho condicional não escolhido
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** Saída padronizada de qualquer agente especialista. */
export const AgentTaskOutput = z.object({
  summary: z.string().describe("Resumo do que foi produzido (1–2 frases)"),
  deliverable: z.string().describe("Entrega completa em Markdown"),
  assumptions: z.array(z.string()).describe("Suposições feitas por falta de informação"),
  openQuestions: z.array(z.string()).describe("Dúvidas que o usuário ou o Sigma precisam resolver"),
  /**
   * Comunicação estruturada pelo Agent Core: pedidos a outros agentes da
   * equipe (informação, revisão) ou problemas a informar. Entregues no
   * contexto da próxima tarefa do destinatário; nunca disparam execuções.
   */
  requests: z
    .array(z.object({ to: z.string().describe("slug do agente destinatário ou 'sigma'"), type: z.enum(["request_info", "request_review", "report_problem"]), message: z.string() }))
    .default([])
    .describe("Pedidos a outros agentes do projeto ou ao Sigma; [] se não houver"),
});
export type AgentTaskOutput = z.infer<typeof AgentTaskOutput>;

export const ReviewVerdict = z.enum(["accept", "revise"]);

export const TaskReview = z.object({
  verdict: ReviewVerdict,
  checks: z
    .array(z.object({ criterion: z.string(), met: z.boolean(), note: z.string() }))
    .describe("Avaliação de cada critério de qualidade e requisito relevante"),
  contradictions: z.array(z.string()).describe("Contradições com outros resultados aceitos ou com o briefing"),
  feedback: z.string().describe("Se revise: instruções objetivas de correção. Se accept: observação curta."),
  memoryNote: z.string().nullable().describe("Lição útil para futuras tarefas DESTE agente neste projeto; senão null"),
});
export type TaskReview = z.infer<typeof TaskReview>;

export const TaskResultDTO = z.object({
  id: z.string(),
  attempt: z.number(),
  agentSlug: z.string(),
  status: z.enum(["submitted", "accepted", "rejected", "accepted_by_user"]),
  output: AgentTaskOutput,
  review: TaskReview.nullable(),
  createdAt: z.string(),
});
export type TaskResultDTO = z.infer<typeof TaskResultDTO>;

export const TaskDTO = z.object({
  id: z.string(),
  key: z.string(),
  stageKey: z.string(),
  title: z.string(),
  description: z.string(),
  agentSlug: z.string(),
  dependsOn: z.array(z.string()),
  priority: Priority,
  expectedOutput: z.string(),
  qualityCriteria: z.array(z.string()),
  condition: z.object({ question: z.string(), when: z.enum(["yes", "no"]) }).nullable(),
  conditionResult: z.object({ decision: z.enum(["yes", "no"]), reason: z.string() }).nullable(),
  dueDate: z.string().nullable(),
  status: TaskStatus,
  attempts: z.number(),
  lastError: z.string().nullable(),
  results: z.array(TaskResultDTO),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type TaskDTO = z.infer<typeof TaskDTO>;

/* ---------------- Entrega consolidada ---------------- */

export const Delivery = z.object({
  title: z.string(),
  summary: z.string().describe("Visão geral da entrega em 2–4 frases"),
  sections: z.array(
    z.object({
      title: z.string(),
      content: z.string().describe("Conteúdo em Markdown"),
      sourceTaskKeys: z.array(z.string()).describe("Tarefas que originaram esta seção"),
    }),
  ),
  qualityAssessment: z.array(z.object({ criterion: z.string(), met: z.boolean(), note: z.string() })),
  resolvedContradictions: z.array(z.string()),
  pendingItems: z.array(z.string()).describe("O que ainda depende do usuário ou de etapas futuras"),
});
export type Delivery = z.infer<typeof Delivery>;

export const DeliveryDTO = z.object({
  id: z.string(),
  planVersion: z.number(),
  status: z.enum(["awaiting_approval", "accepted", "superseded"]),
  data: Delivery,
  createdAt: z.string(),
});
export type DeliveryDTO = z.infer<typeof DeliveryDTO>;

/* ---------------- Memória ---------------- */

export const MemoryScope = z.enum(["project", "agent", "shared", "team"]);
export const MemoryKind = z.enum(["objective", "briefing", "decision", "preference", "constraint", "fact", "pending", "change", "lesson"]);

export const MemoryEntryDTO = z.object({
  id: z.string(),
  scope: MemoryScope,
  kind: MemoryKind,
  agentSlug: z.string().nullable(),
  content: z.string(),
  source: z.string(),
  createdAt: z.string(),
});
export type MemoryEntryDTO = z.infer<typeof MemoryEntryDTO>;

/* ---------------- Atividade (alimenta o Agent Canvas) ---------------- */

export const ActivityDTO = z.object({
  id: z.string(),
  type: z.string(),
  actor: z.string().describe("sigma | user | system | slug do agente"),
  summary: z.string(),
  taskKey: z.string().nullable(),
  createdAt: z.string(),
});
export type ActivityDTO = z.infer<typeof ActivityDTO>;

/* ---------------- Conversa com o Sigma ---------------- */

export const SigmaMessageDTO = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  kind: z.enum(["chat", "plan", "delivery", "event"]),
  content: z.string(),
  attachments: z.array(AttachmentDTO),
  ref: z.number().nullable().describe("Versão do plano/entrega referenciada"),
  createdAt: z.string(),
});
export type SigmaMessageDTO = z.infer<typeof SigmaMessageDTO>;

export const SigmaChatAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("revise_plan"), instructions: z.string() }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("resume") }),
  z.object({ type: z.literal("rerun_task"), taskKey: z.string(), feedback: z.string() }),
  z.object({ type: z.literal("cancel_task"), taskKey: z.string() }),
  z.object({ type: z.literal("create_plan") }),
  z.object({ type: z.literal("add_agent"), agentSlug: z.string() }),
  z.object({ type: z.literal("request_voice_review") }),
]);
export type SigmaChatAction = z.infer<typeof SigmaChatAction>;

export const SigmaChatOutput = z.object({
  reply: z.string().describe("Resposta ao usuário em português do Brasil"),
  actions: z.array(SigmaChatAction).describe("Ações que o usuário pediu explicitamente; [] se nenhuma"),
  memory: z
    .array(z.object({ kind: z.enum(["decision", "preference", "constraint", "fact", "pending", "change"]), content: z.string() }))
    .describe("Informações duradouras ditas pelo usuário que devem ser lembradas no projeto"),
  projectName: z.string().nullable().describe("Nome curto para o projeto se ainda não tiver um; senão null"),
});
export type SigmaChatOutput = z.infer<typeof SigmaChatOutput>;

/* ---------------- Projetos ---------------- */

export const CostDTO = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  estimatedUsd: z.number(),
  budgetTokens: z.number(),
  aiCalls: z.number(),
  /** Créditos consumidos pelo projeto. */
  credits: z.number(),
});
export type CostDTO = z.infer<typeof CostDTO>;

export const AgentInfoDTO = z.object({
  slug: z.string(),
  name: z.string(),
  role: z.string(),
  description: z.string(),
  capabilities: z.array(z.string()),
  limitations: z.array(z.string()),
  tools: z.array(z.object({ name: z.string(), description: z.string(), status: z.enum(["available", "planned"]) })),
  origin: z.enum(["marketplace", "custom"]),
  icon: z.string(),
  specialty: z.string(),
  autonomy: z.enum(["assisted", "semi", "autonomous"]),
  available: z.boolean(),
  model: z.string(),
  permissions: z.array(z.string()),
});
export type AgentInfoDTO = z.infer<typeof AgentInfoDTO>;

export const SigmaProjectSummaryDTO = z.object({
  id: z.string(),
  name: z.string(),
  status: ProjectStatus,
  progress: z.object({ done: z.number(), total: z.number() }),
  updatedAt: z.string(),
  sourceIdeaId: z.string().nullable(),
});
export type SigmaProjectSummaryDTO = z.infer<typeof SigmaProjectSummaryDTO>;

export const SigmaProjectDetailDTO = SigmaProjectSummaryDTO.extend({
  settings: ProjectSettings,
  briefing: Briefing.nullable(),
  messages: z.array(SigmaMessageDTO),
  plan: PlanVersionDTO.nullable(),
  tasks: z.array(TaskDTO),
  delivery: DeliveryDTO.nullable(),
  memory: z.array(MemoryEntryDTO),
  activity: z.array(ActivityDTO),
  cost: CostDTO,
  /** Agentes contratados e autorizados neste projeto (Marketplace). */
  authorizedAgents: z.array(z.object({ slug: z.string(), hireId: z.string(), name: z.string() })),
  /** Ações que aguardam o usuário (para destacar na interface). */
  pending: z.array(z.object({ type: z.enum(["plan", "task", "delivery", "attention"]), label: z.string(), taskKey: z.string().nullable() })),
});
export type SigmaProjectDetailDTO = z.infer<typeof SigmaProjectDetailDTO>;

/** Grafo de execução para o Agent Canvas (estado real, sem simulação). */
export const ExecutionGraphDTO = z.object({
  projectId: z.string(),
  status: ProjectStatus,
  progress: z.object({ done: z.number(), total: z.number() }),
  nodes: z.array(
    z.object({
      id: z.string(),
      key: z.string(),
      title: z.string(),
      stageKey: z.string(),
      agentSlug: z.string(),
      status: TaskStatus,
      attempts: z.number(),
      issue: z.string().nullable(),
    }),
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string() })),
  activeAgents: z.array(z.string()),
  issues: z.array(z.string()),
  deliverables: z.array(z.object({ taskKey: z.string(), summary: z.string() })),
});
export type ExecutionGraphDTO = z.infer<typeof ExecutionGraphDTO>;

/* ---------------- Requisições ---------------- */

export const SigmaSendInput = z.object({
  text: z.string().trim().max(20_000).default(""),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
});
export const UpdatePlanInput = z.object({ data: ExecutionPlan, baseVersion: z.number().int() });
export const UpdateSettingsInput = patchOf(ProjectSettings);
export const TaskActionInput = z.object({ feedback: z.string().max(5_000).optional(), agentSlug: z.string().optional() });
export const AddSharedKnowledgeInput = z.object({ content: z.string().trim().min(1).max(2_000) });
