import { z } from "zod";

/* =====================================================================
 * AI Agent Studio — configuração completa e persistente de agentes
 * personalizados, versões, testes e workflows executáveis.
 * ===================================================================== */

export const AgentAutonomy = z.enum(["assisted", "semi", "autonomous"]);
export type AgentAutonomy = z.infer<typeof AgentAutonomy>;

/** Ferramentas que um agente pode receber (o catálogo diz quais já funcionam). */
export const ToolId = z.enum([
  "project_context",
  "file_reading",
  "knowledge_base",
  "web_research",
  "workflow_execution",
  "agent_collaboration",
  "image_generation",
  "audio_generation",
  "api_integration",
]);
export type ToolId = z.infer<typeof ToolId>;

const lines = (max = 20) => z.array(z.string().trim().min(1).max(600)).max(max);

export const AgentIdentity = z.object({
  name: z.string().trim().min(2).max(60),
  role: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(1_200),
  specialty: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(40),
  personality: z.string().trim().max(600),
  tone: z.string().trim().max(300),
  writingStyle: z.string().trim().max(300),
  reasoningStyle: z.string().trim().max(400).describe("Como raciocina e organiza as respostas"),
  desiredBehaviors: lines(),
  forbiddenBehaviors: lines(),
});
export type AgentIdentity = z.infer<typeof AgentIdentity>;

export const AgentInstructions = z.object({
  main: z.string().trim().min(20).max(12_000).describe("Instruções principais"),
  objectives: lines(),
  responsibilities: lines(),
  procedures: lines(30),
  rules: lines(30),
  restrictions: lines(30),
  qualityCriteria: lines(),
  examples: z.array(z.object({ input: z.string().trim().min(1).max(3_000), output: z.string().trim().min(1).max(6_000) })).max(8),
  taskGuidelines: lines(),
});
export type AgentInstructions = z.infer<typeof AgentInstructions>;

export const AgentModelConfig = z.object({
  primary: z.string(),
  fallback: z.string().nullable(),
  effort: z.enum(["low", "medium", "high"]),
});
export type AgentModelConfig = z.infer<typeof AgentModelConfig>;

export const AgentMemoryConfig = z.object({
  agentMemory: z.boolean().describe("Lições próprias aprendidas nos projetos"),
  sharedKnowledge: z.boolean().describe("Conhecimento compartilhado do workspace"),
  projectKnowledge: z.boolean().describe("Briefing, decisões e restrições do projeto"),
  projectFiles: z.boolean().describe("Arquivos anexados aos projetos"),
  conversationHistory: z.boolean().describe("Usar o histórico da conversa atual"),
  /** Arquivos de conhecimento do próprio agente (enviados pelo usuário). */
  knowledgeFileIds: z.array(z.uuid()).max(20),
  /** Bibliotecas do SEO Knowledge Studio (bloco futuro). */
  knowledgeLibraryIds: z.array(z.string()).max(20),
});
export type AgentMemoryConfig = z.infer<typeof AgentMemoryConfig>;

export const AgentLimits = z.object({
  /** Créditos máximos por execução (tarefa, mensagem ou etapa de workflow). */
  maxCreditsPerRun: z.number().int().min(1).max(5_000),
  /** Créditos máximos por dia para este agente. */
  maxCreditsPerDay: z.number().int().min(1).max(100_000),
});

export const AgentCollaboration = z.object({
  /** Pode receber tarefas do Sigma Agent nos projetos autorizados. */
  sigmaCanAssign: z.boolean(),
  /** Pode ser usado como etapa em workflows. */
  workflows: z.boolean(),
});

export const AgentAvatar = z.object({ icon: z.string(), fileId: z.uuid().nullable() });

export const CustomAgentConfig = z.object({
  identity: AgentIdentity,
  instructions: AgentInstructions,
  model: AgentModelConfig,
  tools: z.array(ToolId),
  memory: AgentMemoryConfig,
  autonomy: AgentAutonomy,
  limits: AgentLimits,
  collaboration: AgentCollaboration,
  avatar: AgentAvatar,
});
export type CustomAgentConfig = z.infer<typeof CustomAgentConfig>;

/* ---------------- Catálogos (modelos e ferramentas) ---------------- */

export const ModelInfoDTO = z.object({
  id: z.string(),
  label: z.string(),
  provider: z.string(),
  available: z.boolean(),
  /** Motivo quando indisponível (ex.: provedor não integrado, chave ausente). */
  unavailableReason: z.string().nullable(),
  inputPerM: z.number(),
  outputPerM: z.number(),
  strengths: z.string(),
  limitations: z.string(),
  /** Capacidades documentadas do modelo (texto, raciocínio, imagens, PDF, pesquisa na web, saída estruturada). */
  capabilities: z.array(z.string()).default([]),
  /** Execução assíncrona longa (minutos). */
  longRunning: z.boolean().default(false),
});
export type ModelInfoDTO = z.infer<typeof ModelInfoDTO>;

export const ToolInfoDTO = z.object({
  id: ToolId,
  name: z.string(),
  description: z.string(),
  status: z.enum(["available", "planned"]),
  /** Permissões concedidas ao habilitar a ferramenta. */
  permissions: z.array(z.string()),
  /** Ferramenta com impacto externo — sempre pede aprovação. */
  external: z.boolean(),
  extraCredits: z.string().nullable(),
});
export type ToolInfoDTO = z.infer<typeof ToolInfoDTO>;

/* ---------------- Agentes do Studio ---------------- */

export const StudioAgentSummaryDTO = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  role: z.string(),
  category: z.string(),
  avatar: AgentAvatar,
  status: z.enum(["draft", "active", "inactive"]),
  hireId: z.string().nullable(),
  version: z.number(),
  visibility: z.enum(["private", "submitted", "published", "rejected"]),
  updatedAt: z.string(),
  lastTest: z.object({ score: z.number(), createdAt: z.string() }).nullable(),
});
export type StudioAgentSummaryDTO = z.infer<typeof StudioAgentSummaryDTO>;

export const StudioAgentDTO = StudioAgentSummaryDTO.extend({
  config: CustomAgentConfig,
  /** Prompt final compilado — o que o modelo realmente recebe. */
  compiledInstructions: z.string(),
  knowledgeFiles: z.array(z.object({ id: z.string(), name: z.string(), mimeType: z.string(), size: z.number(), readable: z.boolean() })),
  memory: z.array(z.object({ id: z.string(), content: z.string(), source: z.string(), createdAt: z.string() })),
  versions: z.array(z.object({ version: z.number(), note: z.string(), createdAt: z.string(), createdBy: z.string() })),
  tests: z.array(z.lazy(() => TestRunDTO)),
  projectSettings: z.array(z.object({ projectId: z.string(), projectName: z.string(), extraInstructions: z.string() })),
});
export type StudioAgentDTO = z.infer<typeof StudioAgentDTO>;

export const SaveAgentInput = z.object({ config: CustomAgentConfig, note: z.string().trim().max(200).default(""), baseVersion: z.number().int().optional() });

/* ---------------- Criador simplificado ---------------- */

export const StudioChatTurn = z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8_000) });
export const InterviewInput = z.object({ transcript: z.array(StudioChatTurn).min(1).max(40) });
export const InterviewOutput = z.object({
  reply: z.string().describe("Próxima mensagem ao usuário (uma pergunta por vez) em português do Brasil"),
  ready: z.boolean().describe("true quando há informação suficiente para gerar a configuração"),
  covered: z.array(z.enum(["function", "specialty", "tasks", "personality", "tools", "limitations"])).describe("Tópicos já respondidos"),
});
export type InterviewOutput = z.infer<typeof InterviewOutput>;

/* ---------------- Melhoria de instruções ---------------- */

export const ImproveInstructionsOutput = z.object({
  instructions: AgentInstructions,
  changes: z.array(z.string()).describe("O que foi melhorado e por quê (itens curtos)"),
});
export type ImproveInstructionsOutput = z.infer<typeof ImproveInstructionsOutput>;

/* ---------------- Testes ---------------- */

export const TestRunInput = z.object({
  mode: z.enum(["chat", "task"]),
  input: z.string().trim().min(1).max(8_000),
  /** Para tarefas: briefing/contexto de exemplo para simular um projeto. */
  sampleContext: z.string().trim().max(8_000).default(""),
  /** Pode desligar ferramentas no teste (ex.: testar sem web). */
  allowTools: z.boolean().default(true),
});

export const TestEvaluation = z.object({
  score: z.number().min(0).max(10),
  instructionCompliance: z.array(z.object({ item: z.string(), ok: z.boolean(), note: z.string() })),
  issues: z.array(z.string()),
  suggestions: z.array(z.string()).describe("Ajustes de configuração sugeridos"),
});
export type TestEvaluation = z.infer<typeof TestEvaluation>;

export const TestRunDTO = z.object({
  id: z.string(),
  version: z.number(),
  mode: z.enum(["chat", "task"]),
  input: z.string(),
  output: z.string(),
  sources: z.array(z.object({ url: z.string(), title: z.string() })),
  evaluation: TestEvaluation.nullable(),
  credits: z.number(),
  model: z.string(),
  status: z.enum(["ok", "error"]),
  error: z.string().nullable(),
  createdAt: z.string(),
});
export type TestRunDTO = z.infer<typeof TestRunDTO>;

/* ---------------- AI Profile Creator ---------------- */

export const AvatarRequest = z.object({
  style: z.string().trim().min(2).max(200),
  appearance: z.string().trim().min(2).max(600),
  lighting: z.string().trim().max(200).default(""),
  colors: z.string().trim().max(200).default(""),
  background: z.string().trim().max(200).default(""),
  /** Editar um avatar existente (arquivo SVG gerado antes). */
  baseFileId: z.uuid().optional(),
  editInstructions: z.string().trim().max(600).optional(),
});
export type AvatarRequest = z.infer<typeof AvatarRequest>;
export const AvatarOutput = z.object({ svg: z.string().describe("SVG completo, 512x512, autocontido"), description: z.string() });

/* ---------------- Workflows ---------------- */

export const WorkflowNode = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("input"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({ label: z.string(), fields: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), label: z.string() })).min(1).max(10) }),
  }),
  z.object({
    id: z.string(),
    type: z.literal("agent"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({
      label: z.string(),
      agentSlug: z.string(),
      /** Instrução da etapa; pode usar {{entrada.campo}}. */
      task: z.string().min(5).max(6_000),
      expectedOutput: z.string().max(1_000),
      qualityCriteria: z.array(z.string()).max(10),
      requiresApproval: z.boolean(),
    }),
  }),
  z.object({
    id: z.string(),
    type: z.literal("condition"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({ label: z.string(), question: z.string().min(5).max(600).describe("Pergunta sim/não avaliada sobre o resultado anterior") }),
  }),
  z.object({
    id: z.string(),
    type: z.literal("output"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({ label: z.string(), completionCriteria: z.array(z.string()).max(10) }),
  }),
]);
export type WorkflowNode = z.infer<typeof WorkflowNode>;

export const WorkflowEdge = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  /** Saída de uma condição: "yes" | "no". */
  branch: z.enum(["yes", "no"]).nullable(),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdge>;

export const WorkflowGraph = z.object({ nodes: z.array(WorkflowNode).max(40), edges: z.array(WorkflowEdge).max(80) });
export type WorkflowGraph = z.infer<typeof WorkflowGraph>;

export const WorkflowDTO = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  graph: WorkflowGraph,
  version: z.number(),
  problems: z.array(z.string()),
  updatedAt: z.string(),
});
export type WorkflowDTO = z.infer<typeof WorkflowDTO>;

export const NodeRunState = z.object({
  status: z.enum(["pending", "running", "awaiting_approval", "done", "skipped", "failed"]),
  output: z.string().nullable(),
  decision: z.enum(["yes", "no"]).nullable(),
  note: z.string().nullable(),
  credits: z.number(),
});
export type NodeRunState = z.infer<typeof NodeRunState>;

export const WorkflowRunDTO = z.object({
  id: z.string(),
  workflowId: z.string(),
  version: z.number(),
  status: z.enum(["running", "awaiting_approval", "completed", "failed", "cancelled"]),
  input: z.record(z.string(), z.string()),
  nodes: z.record(z.string(), NodeRunState),
  result: z.object({ passed: z.boolean(), checks: z.array(z.object({ criterion: z.string(), met: z.boolean(), note: z.string() })), output: z.string() }).nullable(),
  credits: z.number(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type WorkflowRunDTO = z.infer<typeof WorkflowRunDTO>;
