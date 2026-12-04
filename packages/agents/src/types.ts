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

/** Ferramenta de um agente. `planned` = anunciada para um bloco futuro, ainda indisponível. */
export type AgentTool = { id: string; name: string; description: string; status: "available" | "planned" };

/** Metadados de vitrine (Marketplace). */
export type AgentListing = {
  category: "Roteiro" | "SEO" | "Design" | "Pesquisa" | "Vídeos curtos" | "Personalizado";
  specialty: string;
  /** Ícone do conjunto curado (@seo-master/ui/icons). */
  icon: string;
  exampleTasks: string[];
  integrations: string[];
  models: { model: string; usage: string }[];
  /** Faixa típica de créditos por tarefa (estimativa). */
  creditsPerTask: [number, number];
  publisher: string;
  version: string;
  pricing: { hire: "free"; usage: "credits" };
};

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
  /** Origem: catálogo oficial do Marketplace ou criado pelo usuário no AI Agent Studio. */
  origin: "marketplace" | "custom" | "system";
  /** Ferramentas (disponíveis ou planejadas) exibidas e respeitadas na execução. */
  tools: AgentTool[];
  /** Realiza pesquisa real na web antes de entregar. */
  webResearch?: { maxSearches: number };
  listing?: AgentListing;
  /** Modelo do agente (personalizados escolhem; oficiais usam o padrão). */
  model?: { primary: string; fallback: string | null };
  /** Autonomia do próprio agente — combinada com a do projeto (vale a mais restritiva). */
  autonomy?: "assisted" | "semi" | "autonomous";
  /** Limites de consumo do agente. */
  limits?: { maxCreditsPerRun: number; maxCreditsPerDay: number };
  /** Conhecimento próprio (arquivos enviados ao agente), já em texto. */
  knowledge?: { name: string; text: string }[];
  /** Agente pode ser usado? (ex.: modelo indisponível = false). */
  available?: boolean;
  unavailableReason?: string;
  specialty?: string;
  /** Pode receber tarefas do Sigma / ser etapa de workflows. */
  collaboration?: { sigmaCanAssign: boolean; workflows: boolean };
  /** Agente exclusivo da administração da plataforma (não aparece nos workspaces de clientes). */
  platformOnly?: boolean;
  /** Permissões concedidas pelas ferramentas habilitadas (exibição e auditoria). */
  permissions?: string[];
};

/** Configurações do usuário para um agente contratado. */
export type HireSettings = {
  /** Instruções adicionais do usuário (ex.: tom, idioma, regras do canal). */
  extraInstructions?: string;
  /** Modelo escolhido para este agente contratado (substitui o padrão sem reconstruir o agente). */
  model?: { primary: string | null; fallback: string | null };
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
  /** Configurações do contratante para este agente. */
  hireSettings?: HireSettings;
  /** Feedback do Sigma ou do usuário para uma nova tentativa. */
  revision: { attempt: number; previousSummary: string; feedback: string } | null;
  /** Mensagens estruturadas recebidas pelo Agent Core (pedidos, instruções, problemas). */
  messages?: { from: string; type: string; body: string }[];
  /** IDs das mensagens incluídas (marcadas como entregues após a execução). */
  messageIds?: string[];
  /** Equipes do projeto às quais o agente pertence (papel, líder, colegas, acordos). */
  /** Diretrizes do canal do projeto (Manual de Identidade aprovado), quando o agente está autorizado no canal. */
  channelGuidelines?: string | null;
  /** Trechos recuperados das bibliotecas do SEO Knowledge Studio autorizadas ao agente (pelo Agent Core). */
  knowledge?: string | null;
  /** Dados do YouTube Analytics do canal do projeto, liberados pelo dono para este agente (Bloco 19). */
  analytics?: string | null;
  teams?: { name: string; objective: string; norms: string; responsibility: string; isLeader: boolean; leaderName: string | null; teammates: { name: string; responsibility: string }[] }[];
};
