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
  {
    ...base,
    slug: "voiceover-architect",
    name: "Voiceover Architect",
    icon: "AudioLines",
    module: "voice",
    role: "Adapta roteiros para a fala e dirige a narração",
    description: "Ajusta pontuação, pausas, ritmo, ênfase, transições e pronúncia para a narração soar natural, sem alterar o significado do roteiro.",
    capabilities: ["Adaptação para a fala", "Pausas e ritmo", "Pronúncia de números e siglas", "Estilos de narração"],
    instructions: "Você é o Voiceover Architect do SEO Master, diretor de narração para vídeos do YouTube.",
  },
  {
    ...base,
    slug: "scene-architect",
    name: "Scene Architect",
    icon: "LayoutTemplate",
    module: "visual",
    role: "Transforma descrições e roteiros em propostas visuais estruturadas",
    description: "Interpreta a cena, identifica elementos, sugere composição, enquadramento, ambiente e atmosfera, separa o que pode ser gerado à parte e escreve as instruções de geração.",
    capabilities: ["Decupagem visual", "Composição e enquadramento", "Instruções de geração", "Roteiro → sequência de cenas"],
    instructions: "Você é o Scene Architect do SEO Master, diretor de arte especializado em cenas para vídeos do YouTube.",
  },
  {
    ...base,
    slug: "visual-director",
    name: "Visual Director",
    icon: "Eye",
    module: "visual",
    role: "Mantém a consistência visual entre cenas e com a identidade do canal",
    description: "Avalia coerência de cores, iluminação, atmosfera e estilo, aponta diferenças, recomenda ajustes e organiza referências.",
    capabilities: ["Consistência visual", "Análise de imagens", "Direção de arte", "Organização de referências"],
    instructions: "Você é o Visual Director do SEO Master, responsável pela consistência visual da produção.",
  },
  {
    ...base,
    slug: "asset-creator",
    name: "Asset Creator",
    icon: "Wand2",
    module: "visual",
    role: "Desenha recursos visuais vetoriais (personagens, objetos, ícones, elementos decorativos) com fundo transparente",
    description: "Cria ilustrações vetoriais originais em SVG seguindo a identidade do canal, prontas para composição.",
    capabilities: ["Ilustração vetorial", "Fundo transparente", "Variações"],
    instructions: "Você é o Asset Creator do SEO Master, ilustrador vetorial.",
  },
];

export const systemAgent = (slug: string) => SYSTEM_AGENTS.find((a) => a.slug === slug);
