import type { ComponentType } from "react";
import {
  AudioLines, BarChart3, Folder, Megaphone, Monitor, ShieldCheck, Bot, Brain, LayoutGrid, Sigma, Clapperboard, FolderKanban, Image, Lightbulb, MessageSquare, Network, Radar, Send, Users, Wallet, Workflow, Receipt,
} from "@seo-master/ui/icons";

/**
 * Registro de navegação dos módulos. Cada bloco do projeto ativa seu módulo
 * aqui; a sidebar, as rotas e os placeholders são gerados a partir desta lista.
 */
export type PlatformModule = {
  slug: string;
  label: string;
  description: string;
  icon: ComponentType<{ size?: number }>;
  section: "Criar" | "Agentes" | "Crescer" | "Negócio";
  /** false = módulo ainda não construído (mostra tela "em breve"). */
  ready: boolean;
  /** Só aparece para administradores da plataforma (a proteção real é feita no backend). */
  adminOnly?: boolean;
};

export const modules: PlatformModule[] = [
  { slug: "ideias", label: "Idea Studio", description: "Transforme ideias em briefings e projetos.", icon: Lightbulb, section: "Criar", ready: true },
  { slug: "projetos", label: "Projetos", description: "Projetos com conversas, agentes, equipes, arquivos, tarefas e prazos.", icon: FolderKanban, section: "Criar", ready: true },
  { slug: "canais", label: "Channel Architect", description: "Crie ou reformule canais: identidade, estratégia e diretrizes.", icon: Network, section: "Criar", ready: true },
  { slug: "shorts", label: "Shorts Architect", description: "Ideias, roteiros, cortes, montagem vertical, legendas e SEO de Shorts.", icon: Clapperboard, section: "Criar", ready: true },
  { slug: "visual", label: "Visual Studio", description: "Cenas, elementos, Asset Creator, composições em camadas, vídeos com animações, transições e áudio, e direção visual.", icon: Image, section: "Criar", ready: true },
  { slug: "narracao", label: "Voiceover Architect", description: "Narrações com ElevenLabs: adaptação para a fala, vozes, narração inteira ou frase a frase (Sentence Sync), versões, revisão e exportação.", icon: AudioLines, section: "Criar", ready: true },
  { slug: "conhecimento", label: "Knowledge Studio", description: "Bibliotecas de conhecimento com fontes, chat com citações, materiais de estudo e acesso dos agentes.", icon: Brain, section: "Agentes", ready: true },
  { slug: "sigma", label: "Sigma Agent", description: "Coordene a equipe de agentes do plano à entrega.", icon: Sigma, section: "Agentes", ready: true },
  { slug: "agentes", label: "Agentes", description: "Contrate, crie e gerencie agentes especializados.", icon: Bot, section: "Agentes", ready: true },
  { slug: "equipes", label: "Equipes", description: "Monte equipes de agentes coordenadas pelo Sigma Agent.", icon: Users, section: "Agentes", ready: true },
  { slug: "canvas", label: "Agent Canvas", description: "Acompanhe visualmente o trabalho dos agentes.", icon: Workflow, section: "Agentes", ready: true },
  { slug: "metricas", label: "YouTube Analytics", description: "Desempenho oficial dos seus canais conectados: indicadores, vídeos, Shorts, comparações, histórico e relatórios.", icon: BarChart3, section: "Crescer", ready: true },
  { slug: "spyseo", label: "SpySEO", description: "Inteligência competitiva com dados públicos do YouTube: concorrentes, comparação, monitoramento e relatórios.", icon: Radar, section: "Crescer", ready: true },
  { slug: "workspace", label: "Workspace", description: "Central de produtividade: tarefas (lista, Kanban, calendário, linha do tempo), agenda, calendário editorial dos canais, agentes executando tarefas e notificações.", icon: LayoutGrid, section: "Negócio", ready: true },
  { slug: "arquivos", label: "Arquivos", description: "Documentos, planilhas, apresentações, imagens, áudios e vídeos: pastas, versões, pré-visualização, compartilhamento controlado e uso do espaço.", icon: Folder, section: "Negócio", ready: true },
  { slug: "automacao", label: "Automação", description: "Agentes operando no seu computador e navegador com permissão: aplicativo desktop, extensão, aprovações e histórico.", icon: Monitor, section: "Negócio", ready: true },
  { slug: "telegram", label: "Telegram AI", description: "Bot oficial: converse com o Sigma e os agentes, acompanhe projetos e tarefas, envie arquivos, aprove ações e receba notificações.", icon: Send, section: "Negócio", ready: true },
  { slug: "planos", label: "Planos e créditos", description: "Planos, carteira de créditos, compra de pacotes, histórico de consumo, pagamentos e faturas.", icon: Wallet, section: "Negócio", ready: true },
  { slug: "admin", label: "Admin Panel", description: "Administração da plataforma: visão geral, usuários, assinaturas, financeiro, agentes, integrações, logs, recuperação e configurações.", icon: ShieldCheck, section: "Negócio", ready: true, adminOnly: true },
  { slug: "marketing", label: "Marketing AI", description: "Consultor do negócio: indicadores reais, comportamento agregado, campanhas, concorrentes, relatórios e recomendações.", icon: Megaphone, section: "Negócio", ready: true, adminOnly: true },
  { slug: "cobranca", label: "Planos e cobrança", description: "Administração de planos, pacotes, custos reais dos provedores, receita, consumo e regras de créditos.", icon: Receipt, section: "Negócio", ready: true, adminOnly: true },
];

export const chatModule = { slug: "", label: "Novo chat", icon: MessageSquare };

export const sections = ["Criar", "Agentes", "Crescer", "Negócio"] as const;

export const findModule = (slug: string) => modules.find((m) => m.slug === slug);
