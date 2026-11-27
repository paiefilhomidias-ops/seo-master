import type { AgentOption, ChatHistoryItem, ModelOption } from "@seo-master/ui";

/**
 * DADOS DE DEMONSTRAÇÃO — apenas para visualizar o Design System.
 * Serão substituídos pelos registros reais de agentes, modelos e conversas
 * quando os módulos correspondentes forem implementados.
 */
export const demoAgents: AgentOption[] = [
  { id: "sigma", name: "Sigma Agent", role: "Coordena a equipe e distribui tarefas", kind: "sigma" },
  { id: "seo", name: "Estrategista de SEO", role: "Títulos, tags, descrições e palavras-chave" },
  { id: "roteiro", name: "Roteirista", role: "Roteiros para vídeos e Shorts" },
  { id: "metricas", name: "Analista de Métricas", role: "Leitura de desempenho dos canais" },
];

export const demoModels: ModelOption[] = [
  { id: "auto", name: "Automático", provider: "SEO Master", description: "O Sigma escolhe o melhor modelo para cada tarefa" },
  { id: "claude-opus", name: "Claude Opus", provider: "Anthropic", description: "Raciocínio profundo", cost: "Alto" },
  { id: "claude-sonnet", name: "Claude Sonnet", provider: "Anthropic", description: "Equilíbrio entre qualidade e velocidade", cost: "Médio" },
  { id: "claude-haiku", name: "Claude Haiku", provider: "Anthropic", description: "Respostas rápidas", cost: "Baixo" },
  { id: "outros", name: "Outros provedores", provider: "Em breve", disabled: true },
];

const h = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000);

export const demoHistory: ChatHistoryItem[] = [
  { id: "c1", title: "Plano de conteúdo de dezembro", subtitle: "Sigma Agent", updatedAt: h(1), pinned: true },
  { id: "c2", title: "Títulos para o vídeo de finanças", subtitle: "Estrategista de SEO", updatedAt: h(3) },
  { id: "c3", title: "Roteiro: 5 erros de iniciantes", subtitle: "Roteirista", updatedAt: h(26) },
  { id: "c4", title: "Queda de retenção na semana", subtitle: "Analista de Métricas", updatedAt: h(80) },
  { id: "c5", title: "Ideias de Shorts sobre produtividade", subtitle: "Sigma Agent", updatedAt: h(300) },
];

export const suggestions = [
  { title: "Gerar ideias de vídeos", description: "Com base no nicho e no histórico do canal" },
  { title: "Analisar um concorrente", description: "Temas, frequência e títulos que performam" },
  { title: "Escrever roteiro de Short", description: "Gancho, desenvolvimento e chamada final" },
  { title: "Planejar a semana", description: "Tarefas e publicações distribuídas pela equipe" },
];
