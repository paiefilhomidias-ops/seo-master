import type { ToolId, ToolInfoDTO } from "@seo-master/contracts";
import type { ContextScope } from "./types";

/**
 * Catálogo de ferramentas. Cada ferramenta concede permissões explícitas e
 * mapeia para o que o executor realmente libera ao agente (escopos de contexto,
 * pesquisa na web). Ferramentas "planned" não podem ser habilitadas.
 */
export const TOOL_CATALOG: (ToolInfoDTO & { scopes: ContextScope[] })[] = [
  {
    id: "project_context",
    name: "Acesso a projetos",
    description: "Lê o briefing e os resultados aprovados das tarefas anteriores nos projetos em que o agente estiver autorizado.",
    status: "available",
    permissions: ["Ler briefing do projeto", "Ler resultados aprovados das tarefas de que depende"],
    external: false,
    extraCredits: null,
    scopes: ["briefing", "dependency_outputs"],
  },
  {
    id: "file_reading",
    name: "Leitura e análise de arquivos",
    description: "Lê documentos de texto anexados ao projeto e os arquivos de conhecimento do próprio agente.",
    status: "available",
    permissions: ["Ler arquivos anexados aos projetos autorizados", "Ler arquivos de conhecimento do agente"],
    external: false,
    extraCredits: "Proporcional ao tamanho dos arquivos",
    scopes: ["project_files"],
  },
  {
    id: "knowledge_base",
    name: "Conhecimento interno",
    description: "Consulta o conhecimento compartilhado do workspace e as diretivas do projeto.",
    status: "available",
    permissions: ["Ler conhecimento compartilhado do workspace", "Ler decisões, preferências e restrições do projeto"],
    external: false,
    extraCredits: null,
    scopes: ["shared_knowledge", "project_directives"],
  },
  {
    id: "web_research",
    name: "Pesquisa na internet",
    description: "Busca e lê páginas públicas na web em tempo real, com fontes verificadas.",
    status: "available",
    permissions: ["Acessar a internet pública (somente leitura)"],
    external: false,
    extraCredits: "Cada pesquisa consome mais créditos",
    scopes: [],
  },
  {
    id: "workflow_execution",
    name: "Execução em workflows",
    description: "Permite que o agente seja uma etapa de workflows do AI Agent Studio.",
    status: "available",
    permissions: ["Receber entradas e resultados de etapas anteriores do workflow"],
    external: false,
    extraCredits: null,
    scopes: [],
  },
  {
    id: "agent_collaboration",
    name: "Comunicação com outros agentes",
    description: "Recebe e entrega trabalho para outros agentes via Sigma e workflows (resultados aprovados).",
    status: "available",
    permissions: ["Receber resultados de outros agentes no mesmo projeto ou workflow"],
    external: false,
    extraCredits: null,
    scopes: ["dependency_outputs"],
  },
  {
    id: "image_generation",
    name: "Geração de imagens",
    description: "Gerar imagens por um provedor de imagens.",
    status: "planned",
    permissions: ["Gerar imagens com provedor externo"],
    external: true,
    extraCredits: "Por imagem",
    scopes: [],
  },
  {
    id: "audio_generation",
    name: "Geração de áudio",
    description: "Gerar narrações por um provedor de voz.",
    status: "planned",
    permissions: ["Gerar áudio com provedor externo"],
    external: true,
    extraCredits: "Por minuto de áudio",
    scopes: [],
  },
  {
    id: "api_integration",
    name: "Integração com APIs",
    description: "Chamar APIs externas com credenciais protegidas no servidor.",
    status: "planned",
    permissions: ["Enviar dados a serviços externos autorizados"],
    external: true,
    extraCredits: null,
    scopes: [],
  },
];

export const toolInfo = (id: ToolId) => TOOL_CATALOG.find((t) => t.id === id);

/** Ferramentas utilizáveis: só as disponíveis (planejadas nunca são liberadas). */
export function usableTools(ids: ToolId[]) {
  return ids.filter((id) => toolInfo(id)?.status === "available");
}
