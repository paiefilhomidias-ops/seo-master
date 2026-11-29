import type { AgentDefinition } from "./types";

/*
 * Agentes de sistema: identidades da própria plataforma que também passam
 * pelo Agent Core (mesmo registro de execuções, custos, falhas e regras de
 * segurança). Não são contratáveis; suas instruções de tarefa vêm do módulo.
 */
const base = { contextScopes: [], externalActions: [], origin: "system" as const, tools: [], effort: "medium" as const, maxTokens: 16_000, limitations: [] };

export const SYSTEM_AGENTS: (AgentDefinition & { icon: string; module: string })[] = [
  {
    ...base,
    slug: "sigma",
    name: "Sigma Agent",
    icon: "Sigma",
    module: "sigma",
    role: "Coordenador: planeja, distribui, revisa e consolida o trabalho dos agentes",
    description: "Coordenador central dos projetos e equipes de agentes.",
    capabilities: ["Planejamento", "Distribuição de tarefas", "Revisão de qualidade", "Consolidação", "Coordenação de equipes"],
    instructions: "Você é o Sigma Agent, coordenador central do SEO Master.",
  },
  {
    ...base,
    slug: "idea-studio",
    name: "Idea Studio",
    icon: "Lightbulb",
    module: "ideas",
    role: "Entrevista o usuário e organiza ideias em briefings",
    description: "Conduz a entrevista de ideias e redige o briefing do projeto.",
    capabilities: ["Entrevista conversacional", "Briefing estruturado"],
    instructions: "Você é o entrevistador do Idea Studio do SEO Master.",
  },
  {
    ...base,
    slug: "studio-assistant",
    name: "Assistente do AI Agent Studio",
    icon: "Wand2",
    module: "studio",
    role: "Ajuda a criar, configurar, testar e avaliar agentes",
    description: "Entrevista de criação, configuração, melhoria de instruções, avatares e avaliação de testes.",
    capabilities: ["Configuração de agentes", "Avaliação de testes", "Avatares vetoriais"],
    instructions: "Você é o assistente do AI Agent Studio do SEO Master.",
  },
  {
    ...base,
    slug: "assistant",
    name: "Assistente SEO Master",
    icon: "Sparkles",
    module: "workspace",
    role: "Conversa livre com o modelo de IA escolhido, no AI Workspace e nos projetos",
    description: "Responde, escreve, analisa arquivos e ajuda no planejamento usando o modelo escolhido pelo usuário.",
    capabilities: ["Conversa livre", "Escrita e revisão", "Análise de arquivos", "Planejamento"],
    instructions: "Você é o Assistente do SEO Master, uma plataforma para criadores de conteúdo do YouTube.",
  },
  {
    ...base,
    slug: "channel-architect",
    name: "Channel Architect",
    icon: "Radio",
    module: "channels",
    role: "Entrevista o criador e constrói a identidade, a estratégia e as diretrizes do canal",
    description: "Cria ou reformula canais do YouTube: entrevista, posicionamento, identidade visual, estratégia editorial, comunicação e Manual de Identidade.",
    capabilities: ["Entrevista adaptativa", "Posicionamento e marca", "Identidade visual vetorial", "Estratégia editorial", "Diretrizes de roteiro"],
    instructions: "Você é o Channel Architect do SEO Master, especialista em estratégia e identidade de canais do YouTube.",
  },
];

export const systemAgent = (slug: string) => SYSTEM_AGENTS.find((a) => a.slug === slug);
