import type { Briefing } from "@seo-master/contracts";

/**
 * Escopos de contexto que um agente pode receber. O executor monta o
 * contexto SOMENTE com os escopos declarados (menor privilégio).
 */
export type ContextScope =
  | "briefing" // briefing do projeto
  | "dependency_outputs" // resultados aceitos das tarefas de que depende
  | "project_directives" // decisões, preferências e restrições do projeto
  | "agent_memory" // lições anteriores do próprio agente neste projeto
  | "shared_knowledge" // conhecimento compartilhado do workspace
  | "project_files"; // trechos de arquivos anexados ao projeto

export type AgentDefinition = {
  slug: string;
  name: string;
  /** Papel em uma linha (exibido na interface e usado pelo planejador). */
  role: string;
  description: string;
  /** O que o agente sabe fazer — usado pelo Sigma para selecionar a equipe. */
  capabilities: string[];
  /** Limites honestos (ex.: sem acesso à internet). Mostrados ao usuário e ao planejador. */
  limitations: string[];
  instructions: string;
  contextScopes: ContextScope[];
  effort: "low" | "medium" | "high";
  maxTokens: number;
  /** Ações externas (publicar, enviar, gastar). Nenhum agente atual executa ações externas. */
  externalActions: string[];
  /** Origem: catálogo da plataforma, criado pelo usuário ou contratado (blocos futuros). */
  origin: "builtin" | "custom" | "hired";
};

export type TaskContext = {
  projectName: string;
  objective: string;
  briefing: Briefing | null;
  task: {
    key: string;
    title: string;
    description: string;
    expectedOutput: string;
    qualityCriteria: string[];
  };
  dependencyOutputs: { taskKey: string; title: string; agentName: string; summary: string; deliverable: string }[];
  directives: { kind: string; content: string }[];
  agentMemory: string[];
  sharedKnowledge: string[];
  files: { name: string; excerpt: string }[];
  /** Feedback do Sigma ou do usuário para uma nova tentativa. */
  revision: { attempt: number; previousSummary: string; feedback: string } | null;
};
