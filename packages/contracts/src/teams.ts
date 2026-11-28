import { z } from "zod";
import { ProjectStatus, TaskStatus } from "./sigma";
import { CanvasAgentState, UsageSummary } from "./canvas";

/*
 * AI Teams (Bloco 9): equipes de agentes coordenadas pelo Sigma. A equipe
 * define participantes, líder, responsabilidades e modo de coordenação; a
 * execução (fila, dependências, revisões, falhas e custos) é a do Sigma.
 */

export const TeamScope = z.enum(["shared", "exclusive"]);
export const TeamStatus = z.enum(["active", "paused", "archived"]);
export type TeamStatus = z.infer<typeof TeamStatus>;
/** automatic = autônomo; approve_plan = semiautônomo; approve_each = assistido (aprova cada tarefa). */
export const TeamCoordination = z.enum(["automatic", "approve_plan", "approve_each"]);
export type TeamCoordination = z.infer<typeof TeamCoordination>;
export const TeamColor = z.enum(["neutral", "red", "green", "amber"]);
export const TEAM_ICONS = ["Users", "Clapperboard", "FileText", "TrendingUp", "Search", "Palette", "Sparkles", "Target"] as const;
export const TeamIcon = z.enum(TEAM_ICONS);

export const COORDINATION_AUTONOMY = { automatic: "autonomous", approve_plan: "semi", approve_each: "assisted" } as const;

const slug = z.string().trim().min(1).max(80);

export const TeamMemberInput = z.object({
  agentSlug: slug,
  responsibility: z.string().trim().max(500).default(""),
});

export const TeamInput = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(1_000).default(""),
  objective: z.string().trim().max(2_000).default(""),
  norms: z.string().trim().max(2_000).default(""),
  color: TeamColor.default("neutral"),
  icon: TeamIcon.default("Users"),
  scope: TeamScope.default("shared"),
  /** Obrigatório para equipes exclusivas: o projeto ao qual a equipe pertence. */
  projectId: z.uuid().nullable().default(null),
  leaderSlug: slug.nullable().default(null),
  coordination: TeamCoordination.default("approve_plan"),
  members: z.array(TeamMemberInput).max(20).default([]),
});
export type TeamInput = z.infer<typeof TeamInput>;

export const UpdateTeamInput = TeamInput.omit({ members: true }).extend({ baseVersion: z.number().int() });
export const SetMembersInput = z.object({
  members: z.array(TeamMemberInput).max(20),
  /** Substituições (agente que sai → agente que entra): tarefas pendentes são redistribuídas. */
  replacements: z.record(z.string(), z.string()).default({}),
  baseVersion: z.number().int(),
});
export const AttachInput = z.object({ projectId: z.uuid() });
export const SuggestInput = z.object({ objective: z.string().trim().min(5).max(2_000), name: z.string().trim().max(80).optional() });

/** Resposta do Sigma ao montar uma equipe para um objetivo. */
export const TeamSuggestionOutput = z.object({
  members: z.array(z.object({ agentSlug: z.string(), responsibility: z.string().describe("Responsabilidade do agente nesta equipe (1 frase)") })),
  leaderSlug: z.string().nullable().describe("Agente líder/integrador, ou null se não houver um adequado"),
  recommendedHires: z.array(z.object({ agentSlug: z.string(), reason: z.string() })).describe("Agentes do catálogo AINDA NÃO contratados que ajudariam; [] se nenhum"),
  rationale: z.string().describe("Por que esta composição atende ao objetivo (2–3 frases)"),
});
export type TeamSuggestionOutput = z.infer<typeof TeamSuggestionOutput>;

export const TeamSuggestionDTO = TeamSuggestionOutput.extend({
  members: z.array(z.object({ agentSlug: z.string(), name: z.string(), responsibility: z.string() })),
  recommendedHires: z.array(z.object({ agentSlug: z.string(), name: z.string(), reason: z.string() })),
});
export type TeamSuggestionDTO = z.infer<typeof TeamSuggestionDTO>;

/* ---------------- Leitura ---------------- */

export const TeamMemberDTO = z.object({
  agentSlug: z.string(),
  name: z.string(),
  role: z.string(),
  specialty: z.string(),
  icon: z.string(),
  origin: z.enum(["marketplace", "custom"]),
  responsibility: z.string(),
  isLeader: z.boolean(),
  hireId: z.string().nullable(),
  /** ready | not_hired | inactive | unavailable (modelo não configurado) | unknown (agente excluído) */
  availability: z.enum(["ready", "not_hired", "inactive", "unavailable", "unknown"]),
  state: CanvasAgentState,
  stateDetail: z.string(),
  progress: z.object({ done: z.number(), total: z.number() }),
  usage: UsageSummary,
});
export type TeamMemberDTO = z.infer<typeof TeamMemberDTO>;

export const TeamProjectDTO = z.object({
  projectId: z.string(),
  name: z.string(),
  status: ProjectStatus,
  progress: z.object({ done: z.number(), total: z.number() }),
  attachedAt: z.string(),
  pausedByTeam: z.boolean(),
});

export const TeamSummaryDTO = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  objective: z.string(),
  color: TeamColor,
  icon: TeamIcon,
  scope: TeamScope,
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  status: TeamStatus,
  coordination: TeamCoordination,
  leaderSlug: z.string().nullable(),
  members: z.array(z.object({ agentSlug: z.string(), name: z.string(), icon: z.string() })),
  projects: z.number(),
  progress: z.object({ done: z.number(), total: z.number() }),
  attention: z.number(),
  updatedAt: z.string(),
});
export type TeamSummaryDTO = z.infer<typeof TeamSummaryDTO>;

export const TeamTaskDTO = z.object({
  projectId: z.string(),
  projectName: z.string(),
  key: z.string(),
  title: z.string(),
  agentSlug: z.string(),
  agentName: z.string(),
  status: TaskStatus,
  dependsOn: z.array(z.object({ key: z.string(), title: z.string(), status: TaskStatus })),
  issue: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type TeamTaskDTO = z.infer<typeof TeamTaskDTO>;

export const TeamDetailDTO = TeamSummaryDTO.extend({
  norms: z.string(),
  version: z.number(),
  createdAt: z.string(),
  members: z.array(TeamMemberDTO),
  linkedProjects: z.array(TeamProjectDTO),
  tasks: z.array(TeamTaskDTO),
  /** O que precisa da atenção do usuário (dados reais). */
  attentionItems: z.array(z.object({ label: z.string(), projectId: z.string().nullable(), taskKey: z.string().nullable() })),
  contributions: z.array(z.object({ agentSlug: z.string(), agentName: z.string(), projectId: z.string(), projectName: z.string(), taskKey: z.string(), title: z.string(), summary: z.string(), acceptedAt: z.string() })),
  events: z.array(z.object({ id: z.string(), type: z.string(), summary: z.string(), projectId: z.string().nullable(), createdAt: z.string() })),
  usage: UsageSummary,
});
export type TeamDetailDTO = z.infer<typeof TeamDetailDTO>;

/** Contexto da equipe repassado ao Sigma (planejamento) e aos agentes (execução). */
export type ProjectTeamContext = {
  id: string;
  name: string;
  objective: string;
  norms: string;
  status: TeamStatus;
  leaderSlug: string | null;
  members: { agentSlug: string; responsibility: string }[];
};
