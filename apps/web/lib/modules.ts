import type { ComponentType } from "react";
import {
  AudioLines, AudioWaveform, BarChart3, Bot, Brain, Clapperboard, Folder, FolderKanban, Image, LayoutDashboard, LayoutGrid, Lightbulb, ListChecks, Megaphone, MessageSquare, Monitor, Network, Radar, Receipt, ScrollText, Send, ShieldCheck, Sigma, Store, Users, Wallet, Wand2, Workflow,
} from "@seo-master/ui/icons";

/**
 * Registro de navegação da plataforma (Bloco 31). A barra lateral, o cabeçalho
 * (título e trilha), a paleta de pesquisa, os favoritos e os recentes são
 * gerados a partir desta lista — nenhum módulo é declarado em dois lugares.
 */
export const navGroups = [
  { id: "inicio", label: "Início" },
  { id: "criar", label: "Criação" },
  { id: "agentes", label: "Agentes e IA" },
  { id: "crescer", label: "Crescimento" },
  { id: "operacao", label: "Operação" },
  { id: "admin", label: "Administração" },
] as const;
export type NavGroupId = (typeof navGroups)[number]["id"];

export type PlatformModule = {
  /** Identificador estável (favoritos, recentes). */
  slug: string;
  /** Rota do módulo. */
  href: string;
  label: string;
  description: string;
  icon: ComponentType<{ size?: number }>;
  group: NavGroupId;
  /** false = módulo ainda não construído (mostra tela "em breve"). */
  ready: boolean;
  /** Só aparece para administradores da plataforma (a proteção real é feita no backend). */
  adminOnly?: boolean;
  /** Palavras extras para a paleta de pesquisa. */
  keywords?: string;
};

export const modules: PlatformModule[] = [
  { slug: "comecar", href: "/comecar", label: "Primeiros passos", description: "Checklist de início: canal, projeto, agentes, conversa e integrações, conforme os dados reais da sua conta.", icon: ListChecks, group: "inicio", ready: true, keywords: "comecar onboarding primeiros passos guia inicio" },
  { slug: "painel", href: "/painel", label: "Dashboard", description: "Visão geral: projetos recentes, prazos, conversas, atividades em andamento e créditos.", icon: LayoutDashboard, group: "inicio", ready: true, keywords: "inicio painel visao geral" },
  { slug: "projetos", href: "/projetos", label: "Projects & AI Workspace", description: "Projetos com conversas, agentes, equipes, arquivos, tarefas, histórico e configurações.", icon: FolderKanban, group: "inicio", ready: true, keywords: "projetos conversas chats" },
  { slug: "workspace", href: "/workspace", label: "SEO Master Workspace", description: "Tarefas (lista, Kanban, calendário, linha do tempo), agenda, calendário editorial e notificações.", icon: LayoutGrid, group: "inicio", ready: true, keywords: "tarefas kanban agenda calendario editorial" },

  { slug: "ideias", href: "/ideias", label: "Idea Studio", description: "Transforme ideias em briefings e projetos.", icon: Lightbulb, group: "criar", ready: true, keywords: "ideias briefing" },
  { slug: "canais", href: "/canais", label: "Channel Architect", description: "Crie ou reformule canais: identidade, estratégia e diretrizes.", icon: Network, group: "criar", ready: true, keywords: "canal identidade estrategia" },
  { slug: "visual", href: "/visual", label: "Visual Production Studio", description: "Cenas, elementos, composições em camadas, vídeos com animações, transições e áudio, e direção visual.", icon: Image, group: "criar", ready: true, keywords: "imagens cenas composicao video" },
  { slug: "voicescript", href: "/voicescript", label: "VoiceScript Architect", description: "Prepara roteiros para narração: ritmo, clareza, pausas, ênfases e pronúncia, com aceite por alteração, versões e envio ao Voiceover.", icon: ScrollText, group: "criar", ready: true, keywords: "roteiro narracao voz adaptar pausas voicescript" },
  { slug: "narracao", href: "/narracao", label: "Voiceover Studio", description: "Narrações com ElevenLabs: adaptação para a fala, vozes, Sentence Sync, versões e exportação.", icon: AudioLines, group: "criar", ready: true, keywords: "narracao voz audio elevenlabs" },
  { slug: "revisao-narracao", href: "/revisao-narracao", label: "Voiceover Review", description: "Revisão real de narrações: medições do áudio, transcrição, trechos com tempo, recomendações e correção frase a frase.", icon: AudioWaveform, group: "criar", ready: true, keywords: "revisao narracao audio pronuncia pausas qualidade voz review" },
  { slug: "shorts", href: "/shorts", label: "Shorts Architect", description: "Ideias, roteiros, cortes, montagem vertical, legendas e SEO de Shorts.", icon: Clapperboard, group: "criar", ready: true, keywords: "shorts cortes vertical legendas" },

  { slug: "sigma", href: "/sigma", label: "Sigma Agent", description: "Coordene a equipe de agentes do plano à entrega.", icon: Sigma, group: "agentes", ready: true, keywords: "coordenador plano entrega" },
  { slug: "agentes", href: "/agentes", label: "Meus agentes", description: "Agentes contratados e criados, execuções e memória.", icon: Bot, group: "agentes", ready: true, keywords: "agentes contratados core" },
  { slug: "agentes-marketplace", href: "/agentes/marketplace", label: "Agent Marketplace", description: "Contrate agentes especializados.", icon: Store, group: "agentes", ready: true, keywords: "contratar loja catalogo" },
  { slug: "agentes-studio", href: "/agentes/studio", label: "AI Agent Studio", description: "Crie, teste e publique agentes próprios e fluxos.", icon: Wand2, group: "agentes", ready: true, keywords: "criar agente workflows fluxos" },
  { slug: "canvas", href: "/canvas", label: "Agent Canvas", description: "Acompanhe visualmente o trabalho dos agentes.", icon: Workflow, group: "agentes", ready: true, keywords: "fluxo visual" },
  { slug: "equipes", href: "/equipes", label: "Teams", description: "Equipes de agentes coordenadas pelo Sigma Agent.", icon: Users, group: "agentes", ready: true, keywords: "equipes times" },
  { slug: "conhecimento", href: "/conhecimento", label: "SEO Knowledge Studio", description: "Bibliotecas de conhecimento com fontes, chat com citações e acesso dos agentes.", icon: Brain, group: "agentes", ready: true, keywords: "conhecimento biblioteca fontes rag" },

  { slug: "metricas", href: "/metricas", label: "YouTube Analytics", description: "Desempenho oficial dos seus canais conectados: indicadores, vídeos, Shorts, comparações e relatórios.", icon: BarChart3, group: "crescer", ready: true, keywords: "metricas youtube desempenho" },
  { slug: "spyseo", href: "/spyseo", label: "SpySEO", description: "Inteligência competitiva com dados públicos do YouTube.", icon: Radar, group: "crescer", ready: true, keywords: "concorrentes monitoramento" },

  { slug: "arquivos", href: "/arquivos", label: "File Manager", description: "Documentos, planilhas, imagens, áudios e vídeos: pastas, versões, pré-visualização e compartilhamento.", icon: Folder, group: "operacao", ready: true, keywords: "arquivos documentos pastas" },
  { slug: "automacao", href: "/automacao", label: "Automação", description: "Agentes operando no seu computador e navegador com permissão.", icon: Monitor, group: "operacao", ready: true, keywords: "desktop extensao navegador" },
  { slug: "telegram", href: "/telegram", label: "Telegram AI", description: "Converse com o Sigma e os agentes pelo Telegram e receba avisos.", icon: Send, group: "operacao", ready: true, keywords: "bot telegram" },
  { slug: "planos", href: "/planos", label: "Planos e créditos", description: "Plano, carteira de créditos, pacotes, consumo e faturas.", icon: Wallet, group: "operacao", ready: true, keywords: "creditos plano pagamento" },

  { slug: "admin", href: "/admin", label: "Admin Panel", description: "Administração da plataforma: usuários, assinaturas, financeiro, integrações, logs e configurações.", icon: ShieldCheck, group: "admin", ready: true, adminOnly: true, keywords: "administracao" },
  { slug: "marketing", href: "/marketing", label: "Marketing AI", description: "Indicadores do negócio, campanhas, concorrentes e recomendações.", icon: Megaphone, group: "admin", ready: true, adminOnly: true, keywords: "marketing negocio" },
  { slug: "cobranca", href: "/cobranca", label: "Planos e cobrança", description: "Planos, pacotes, custos dos provedores, receita e regras de créditos.", icon: Receipt, group: "admin", ready: true, adminOnly: true, keywords: "cobranca receita custos" },
];

export const chatModule = { slug: "", href: "/", label: "Novo chat", icon: MessageSquare };

export const findModule = (slug: string) => modules.find((m) => m.slug === slug);
/** Chave usada pelo Admin Panel para desligar módulos (primeiro segmento da rota). */
export const routeKey = (m: PlatformModule) => m.href.split("/")[1] ?? "";

/** Módulo da rota atual (o prefixo mais longo vence: /agentes/studio → AI Agent Studio). */
export function moduleForPath(pathname: string): PlatformModule | null {
  let best: PlatformModule | null = null;
  for (const m of modules) if ((pathname === m.href || pathname.startsWith(`${m.href}/`)) && (!best || m.href.length > best.href.length)) best = m;
  return best;
}

/** Módulos visíveis para a sessão: administração só para administradores; desligados somem para usuários comuns. */
export function visibleModules(isAdmin: boolean, disabled: string[]) {
  const off = new Set(isAdmin ? [] : disabled);
  return modules.filter((m) => (!m.adminOnly || isAdmin) && !off.has(routeKey(m)));
}
