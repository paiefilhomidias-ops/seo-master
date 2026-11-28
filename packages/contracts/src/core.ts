import { z } from "zod";

/*
 * Agent Core (Bloco 27): infraestrutura única de identidade, execução,
 * contexto, memória, comunicação, permissões e monitoramento dos agentes.
 */

/* ---------------- Provedores ---------------- */

export const ProviderCapability = z.enum(["text", "reasoning", "vision", "web_research", "image_generation", "voice_generation", "knowledge_sources", "seo_research"]);
export const ProviderStatusDTO = z.object({
  id: z.string(),
  name: z.string(),
  capabilities: z.array(ProviderCapability),
  /** Adaptador implementado e testado na plataforma. */
  integrated: z.boolean(),
  /** Credenciais presentes no servidor. */
  configured: z.boolean(),
  available: z.boolean(),
  /** Situação explicada (por que está indisponível, o que falta). */
  note: z.string(),
  health: z.object({ state: z.enum(["ok", "degraded", "down", "unknown"]), consecutiveFailures: z.number(), lastError: z.string().nullable(), lastErrorAt: z.string().nullable(), retryAt: z.string().nullable() }),
  models: z.array(z.object({ id: z.string(), label: z.string(), available: z.boolean() })),
});
export type ProviderStatusDTO = z.infer<typeof ProviderStatusDTO>;

/* ---------------- Identidade ---------------- */

export const AutonomyLevel3 = z.enum(["assisted", "semi", "autonomous"]);
/** Rótulos do Agent Core: assisted = Manual, semi = Assistido, autonomous = Automático. */
export const AUTONOMY_LABEL = { assisted: "Manual", semi: "Assistido", autonomous: "Automático" } as const;

export const AgentIdentityDTO = z.object({
  slug: z.string(),
  kind: z.enum(["marketplace", "custom", "system"]),
  name: z.string(),
  role: z.string(),
  description: z.string(),
  icon: z.string(),
  avatarFileId: z.string().nullable(),
  specialty: z.string(),
  responsibilities: z.array(z.string()),
  personality: z.string().nullable(),
  model: z.object({ primary: z.string(), fallback: z.string().nullable(), source: z.enum(["user", "agent", "hire", "platform"]) }),
  tools: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.boolean(), status: z.enum(["available", "planned"]) })),
  contextScopes: z.array(z.string()),
  knowledgeFiles: z.number(),
  autonomy: AutonomyLevel3,
  externalActions: z.array(z.string()),
  limits: z.object({ maxCreditsPerRun: z.number(), maxCreditsPerDay: z.number() }).nullable(),
  hireId: z.string().nullable(),
  status: z.enum(["active", "inactive", "not_hired", "system"]),
  available: z.boolean(),
  unavailableReason: z.string().nullable(),
  usageToday: z.object({ runs: z.number(), credits: z.number() }),
  /** Onde a configuração é gerenciada. */
  managedIn: z.enum(["studio", "marketplace", "platform"]),
});
export type AgentIdentityDTO = z.infer<typeof AgentIdentityDTO>;

export const HireModelInput = z.object({ primary: z.string().nullable(), fallback: z.string().nullable() });

/* ---------------- Execuções ---------------- */

export const RunStatus = z.enum(["running", "succeeded", "failed", "cancelled"]);
export const AgentRunDTO = z.object({
  id: z.string(),
  agentSlug: z.string(),
  agentName: z.string(),
  agentKind: z.enum(["marketplace", "custom", "system"]),
  module: z.string(),
  purpose: z.string(),
  refType: z.string().nullable(),
  refId: z.string().nullable(),
  taskKey: z.string().nullable(),
  status: RunStatus,
  provider: z.string().nullable(),
  requestedModel: z.string().nullable(),
  model: z.string().nullable(),
  fallbackUsed: z.boolean(),
  tools: z.array(z.string()),
  inputTokens: z.number(),
  outputTokens: z.number(),
  credits: z.number(),
  costUsd: z.number(),
  attempts: z.number(),
  durationMs: z.number().nullable(),
  errorCode: z.string().nullable(),
  error: z.string().nullable(),
  outputSummary: z.string().nullable(),
  reused: z.boolean(),
  createdAt: z.string(),
});
export type AgentRunDTO = z.infer<typeof AgentRunDTO>;

const Agg = z.object({ runs: z.number(), succeeded: z.number(), failed: z.number(), inputTokens: z.number(), outputTokens: z.number(), credits: z.number(), costUsd: z.number(), avgDurationMs: z.number() });
export const CoreStatsDTO = z.object({
  days: z.number(),
  totals: Agg,
  byModule: z.array(Agg.extend({ module: z.string() })),
  byAgent: z.array(Agg.extend({ agentSlug: z.string(), agentName: z.string() })),
  byModel: z.array(Agg.extend({ model: z.string() })),
  byDay: z.array(Agg.extend({ day: z.string() })),
  recentErrors: z.array(z.object({ id: z.string(), agentName: z.string(), module: z.string(), errorCode: z.string().nullable(), error: z.string().nullable(), createdAt: z.string() })),
});
export type CoreStatsDTO = z.infer<typeof CoreStatsDTO>;

/* ---------------- Memória ---------------- */

export const MemoryScopeCore = z.enum(["project", "agent", "shared", "team"]);
export const CoreMemoryDTO = z.object({
  id: z.string(),
  scope: MemoryScopeCore,
  kind: z.string(),
  agentSlug: z.string().nullable(),
  agentName: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  teamId: z.string().nullable(),
  content: z.string(),
  source: z.string(),
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
  /** Quem recebe esta memória no contexto. */
  visibleTo: z.string(),
});
export type CoreMemoryDTO = z.infer<typeof CoreMemoryDTO>;
export const CreateMemoryInput = z.object({
  scope: MemoryScopeCore,
  kind: z.enum(["decision", "preference", "constraint", "fact", "lesson"]).default("fact"),
  content: z.string().trim().min(1).max(2_000),
  agentSlug: z.string().max(80).nullable().default(null),
  projectId: z.uuid().nullable().default(null),
  teamId: z.uuid().nullable().default(null),
});
export const UpdateMemoryInput = z.object({ content: z.string().trim().min(1).max(2_000) });

/* ---------------- Comunicação ---------------- */

export const CommType = z.enum(["share_result", "request_info", "forward_deliverable", "request_review", "report_problem", "instruction"]);
export const AgentCommDTO = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  coreTaskId: z.string().nullable(),
  taskKey: z.string().nullable(),
  fromKind: z.enum(["user", "sigma", "agent", "system"]),
  fromSlug: z.string().nullable(),
  fromName: z.string(),
  toSlug: z.string().nullable(),
  toName: z.string(),
  type: CommType,
  subject: z.string(),
  body: z.string(),
  status: z.enum(["open", "delivered", "resolved"]),
  hops: z.number(),
  createdAt: z.string(),
  deliveredAt: z.string().nullable(),
});
export type AgentCommDTO = z.infer<typeof AgentCommDTO>;
export const SendInstructionInput = z.object({ toSlug: z.string().min(1).max(80), body: z.string().trim().min(1).max(4_000), projectId: z.uuid().nullable().default(null) });

/* ---------------- Tarefas individuais ---------------- */

export const CoreTaskStatus = z.enum(["waiting", "queued", "running", "awaiting_approval", "paused", "done", "failed", "cancelled"]);
export type CoreTaskStatus = z.infer<typeof CoreTaskStatus>;
export const CoreTaskDTO = z.object({
  id: z.string(),
  agentSlug: z.string(),
  agentName: z.string(),
  hireId: z.string().nullable(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  title: z.string(),
  objective: z.string(),
  instructions: z.string(),
  expectedOutput: z.string(),
  priority: z.enum(["high", "medium", "low"]),
  status: CoreTaskStatus,
  approvalStage: z.enum(["start", "result"]).nullable(),
  autonomy: AutonomyLevel3,
  dependsOn: z.array(z.object({ id: z.string(), title: z.string(), status: CoreTaskStatus })),
  files: z.array(z.object({ id: z.string(), name: z.string() })),
  fallbackAgents: z.array(z.string()),
  dueDate: z.string().nullable(),
  attempts: z.number(),
  result: z.object({ summary: z.string(), deliverable: z.string(), assumptions: z.array(z.string()), openQuestions: z.array(z.string()), agentSlug: z.string() }).nullable(),
  lastError: z.string().nullable(),
  history: z.array(z.object({ at: z.string(), event: z.string(), detail: z.string() })),
  usage: z.object({ runs: z.number(), credits: z.number(), inputTokens: z.number(), outputTokens: z.number() }),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CoreTaskDTO = z.infer<typeof CoreTaskDTO>;
export const CreateCoreTaskInput = z.object({
  agentSlug: z.string().min(1).max(80),
  title: z.string().trim().min(2).max(200),
  objective: z.string().trim().min(2).max(2_000),
  instructions: z.string().trim().max(10_000).default(""),
  expectedOutput: z.string().trim().max(2_000).default(""),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  dependsOn: z.array(z.uuid()).max(10).default([]),
  fileIds: z.array(z.uuid()).max(10).default([]),
  projectId: z.uuid().nullable().default(null),
  fallbackAgents: z.array(z.string().max(80)).max(3).default([]),
});
export const TaskDecisionInput = z.object({ feedback: z.string().trim().max(4_000).default("") });
