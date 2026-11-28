import { z } from "zod";
import { AttachmentDTO } from "./ideas";
import { AgentInfoDTO } from "./sigma";

/* =====================================================================
 * Agent Marketplace — contratação, gerenciamento e uso de agentes.
 * Contratar (gratuito) ≠ Utilizar (cada uso consome créditos de IA).
 * ===================================================================== */

export const AgentListingDTO = AgentInfoDTO.extend({
  category: z.string(),
  specialty: z.string(),
  exampleTasks: z.array(z.string()),
  integrations: z.array(z.string()),
  models: z.array(z.object({ model: z.string(), usage: z.string() })),
  creditsPerTask: z.tuple([z.number(), z.number()]),
  publisher: z.string(),
  version: z.string(),
  terms: z.array(z.string()),
  /** Pré-visualização: o que o agente recebe e como trabalha (transparência antes de contratar). */
  preview: z.object({ instructions: z.string(), contextAccess: z.array(z.string()), outputFormat: z.array(z.string()), webResearch: z.boolean() }),
  hire: z.object({ id: z.string(), status: z.enum(["active", "inactive"]) }).nullable(),
});
export type AgentListingDTO = z.infer<typeof AgentListingDTO>;

export const CreditsDTO = z.object({
  balance: z.number(),
  monthUsed: z.number(),
  plan: z.object({ id: z.string(), name: z.string(), monthlyCredits: z.number(), maxActiveAgents: z.number() }),
});
export type CreditsDTO = z.infer<typeof CreditsDTO>;

export const MarketplaceOverviewDTO = z.object({
  hiredCount: z.number(),
  activeCount: z.number(),
  customCount: z.number(),
  /** Primeira experiência: ainda não contratou nem criou agentes. */
  firstVisit: z.boolean(),
  credits: CreditsDTO,
});
export type MarketplaceOverviewDTO = z.infer<typeof MarketplaceOverviewDTO>;

export const HireStatsDTO = z.object({
  creditsTotal: z.number(),
  creditsMonth: z.number(),
  aiCalls: z.number(),
  tasksDone: z.number(),
  lastUsedAt: z.string().nullable(),
});

export const HireSettingsDTO = z.object({
  extraInstructions: z.string().max(4_000).optional(),
  /** Modelo deste agente contratado (Agent Core); null = padrão do agente. */
  model: z.object({ primary: z.string().max(80).nullable(), fallback: z.string().max(80).nullable() }).nullable().optional(),
});
export type HireSettingsDTO = z.infer<typeof HireSettingsDTO>;

export const HireSummaryDTO = z.object({
  hireId: z.string(),
  agent: AgentInfoDTO,
  status: z.enum(["active", "inactive"]),
  hiredAt: z.string(),
  settings: HireSettingsDTO,
  stats: HireStatsDTO,
  projects: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type HireSummaryDTO = z.infer<typeof HireSummaryDTO>;

export const UsageEntryDTO = z.object({
  id: z.string(),
  purpose: z.string(),
  credits: z.number(),
  tokens: z.number(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  createdAt: z.string(),
});

export const HireDetailDTO = HireSummaryDTO.extend({
  usage: z.array(UsageEntryDTO),
  tasks: z.array(z.object({ projectId: z.string(), projectName: z.string(), key: z.string(), title: z.string(), status: z.string(), updatedAt: z.string() })),
  conversations: z.array(z.object({ id: z.string(), title: z.string(), updatedAt: z.string() })),
  /** Projetos do workspace e se este agente está autorizado em cada um. */
  availableProjects: z.array(z.object({ id: z.string(), name: z.string(), authorized: z.boolean() })),
});
export type HireDetailDTO = z.infer<typeof HireDetailDTO>;

export const AgentMessageDTO = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  attachments: z.array(AttachmentDTO),
  createdAt: z.string(),
});
export const AgentConversationDTO = z.object({
  id: z.string(),
  hireId: z.string(),
  title: z.string(),
  messages: z.array(AgentMessageDTO),
});
export type AgentConversationDTO = z.infer<typeof AgentConversationDTO>;

export const AgentChatOutput = z.object({ reply: z.string().describe("Resposta ao usuário em Markdown, em português do Brasil") });

export const CreateCustomAgentInput = z.object({
  name: z.string().trim().min(2).max(60),
  role: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(1_000),
  instructions: z.string().trim().min(40).max(12_000),
  capabilities: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
  limitations: z.array(z.string().trim().max(160)).max(10).default([]),
  contextScopes: z.array(z.enum(["briefing", "dependency_outputs", "project_directives", "agent_memory", "shared_knowledge", "project_files"])).min(1),
});
export type CreateCustomAgentInput = z.infer<typeof CreateCustomAgentInput>;
