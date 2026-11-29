# Projects & AI Workspace (Bloco 20)

Espaço central do usuário: **projetos** (dados, conversas, agentes, equipes, arquivos, tarefas, prazos,
histórico e configurações) e o **AI Workspace** (conversas com modelos e agentes, independentes ou dentro
de projetos). Tudo reaproveita o que já existia — nada foi duplicado:

| Já existia | Como foi reaproveitado |
|---|---|
| `projects` (Sigma) | É o registro do projeto. Ganhou descrição, objetivos, categoria, etiquetas, canal, prazo, preferências, arquivamento e “aberto por último”. Criação passa por `SigmaService.createProject` (mesmas configurações e autorizações do Sigma). |
| `agent_conversations` / `agent_messages` (Marketplace) | Armazenamento único de conversas. Ganharam projeto, agente responsável, modelo, colaboradores, arquivamento, origem, autor por mensagem e estado da geração. As conversas do Marketplace aparecem no AI Workspace. |
| `files` + armazenamento | Arquivos do projeto são **referências** (`project_files`) ao arquivo do workspace; versões encadeadas por `previous_version_id`. |
| Agent Core | Toda resposta, resumo, rascunho e análise passa por `AgentCore.execute` (custos, limites, permissões, falhas, registro). Tarefas delegadas são tarefas do Core. |
| `project_agents`, AI Teams, memória, `project_activity` | Autorização de agentes, equipes, memória do projeto e histórico. |
| Componentes de chat do Design System | `ConversationView` usa `AIChatLayout`, `ChatComposer`, `ChatMessage`, `MessageActions`, `ModelSelector`, `AgentSelector`. |

O antigo chat de demonstração da página inicial (respostas simuladas) foi **removido**; `/` é o AI Workspace real.

## Rotas
| Rota | Conteúdo |
|---|---|
| `/` | Novo chat (AI Workspace). |
| `/chat/:id` | Conversa independente. |
| `/projetos` | Projetos (busca, filtros por canal/categoria/agente/arquivados, ordenação), chats em andamento, próximos prazos; `?view=tarefas|agenda|atividade`. |
| `/projetos/:id?tab=` | `visao`, `chats` (`&c=` conversa), `agentes`, `equipes`, `arquivos`, `tarefas`, `calendario`, `historico`, `configuracoes`. |
| `/busca` | Pesquisa global (projetos, conversas e arquivos; filtros por canal, data, agente e categoria). |

Sidebar: **Novo chat**, **Pesquisar**, **Notificações** (não lidas) e **Chats recentes**.

API: `/api/workspace/*` (`modules/workspace/src/routes.ts`).

## Conversas
- **Geração assíncrona real**: a mensagem do usuário e uma resposta “gerando” são gravadas; a execução roda no
  servidor pelo Agent Core; a interface acompanha o estado (indicador com tempo decorrido).
- **Interromper**: cancela a chamada em andamento (`AbortSignal`); a resposta fica “interrompida” e pode ser repetida.
- **Continuar**: pede ao mesmo agente para continuar a última resposta de onde parou.
- **Modelo**: escolhido por conversa (ou padrão do projeto); tem prioridade sobre o modelo configurado do agente, com o do agente como alternativo.
- **Agentes**: Assistente SEO Master (agente de sistema para conversa livre), Sigma, agentes do Marketplace e próprios; **colaboradores** (ou todos os membros de uma equipe) respondem quando escolhidos no seletor e veem as falas dos outros identificadas.
- **Anexos**: texto como documento; imagens (até 5 MB) e PDFs (até 20 MB) enviados ao modelo nas mensagens recentes.
- Renomear, arquivar/desarquivar, buscar no histórico (título e conteúdo), paginação de mensagens antigas.
- Reinício do servidor durante uma geração: a resposta fica marcada como interrompida para nova tentativa.

## Transferência de contexto
**Vincular** (ou **mover**) uma conversa a um projeto altera o projeto da **mesma** conversa — não há cópia:
histórico completo, mensagens, anexos, modelo, agente responsável, colaboradores e resultados continuam.
Além disso:
1. Os anexos passam a constar nos arquivos do projeto (origem “de uma conversa”).
2. Opcional: os agentes contratados da conversa são autorizados no projeto para continuarem com o contexto.
3. Opcional: um **resumo** (decisões, resultados, pendências) gerado pela IA é gravado na memória do projeto, para o Sigma e os agentes.
4. Um registro aparece na conversa e no histórico do projeto.

**Transformar em projeto** cria o projeto (dados preenchidos pelo usuário ou sugeridos pela IA a partir da conversa) e faz o vínculo acima.
Desvincular devolve a conversa ao AI Workspace; os arquivos continuam no projeto. Excluir um projeto devolve as conversas ao AI Workspace.

## Permissões de contexto
- Agentes contratados só recebem o contexto do projeto se **autorizados no projeto** (aba Agentes) e conforme seus escopos (briefing/diretivas, memória própria, conhecimento compartilhado, arquivos).
- Assistente e Sigma: preferência do projeto (Configurações → IA neste projeto).
- Arquivos só entram no contexto quando marcados como **compartilhados com agentes**.
- Conteúdo de arquivos é dado não confiável (seções neutralizadas + regras de segurança do Core).

## Arquivos
Envio em streaming (até 500 MB) direto para o armazenamento, conferência da assinatura do conteúdo, hash e trecho de
texto para busca/contexto; visualização no navegador (imagens, PDF, vídeo e áudio com Range, texto); download; categorias;
busca por nome e conteúdo; renomear; compartilhar com agentes; **novas versões** com histórico; exclusão (o conteúdo só é
apagado se o arquivo não estiver em outro projeto).

## Tarefas, agenda e notificações (SEO Master Workspace)
- `work_tasks` é o registro único de tarefas: prazo/horário, prioridade, progresso, responsável (você ou um agente), conversa e arquivos vinculados.
- **Delegar** cria a tarefa do Agent Core vinculada (`core_task_id`); a situação e o progresso exibidos vêm dela — sem duplicar registros.
- **Agenda**: tarefas, tarefas de agentes, tarefas do plano do Sigma e prazos de projetos (por projeto e geral).
- **Notificações**: resultado aguardando aprovação, tarefa concluída ou com falha (Agent Core), plano/entrega aguardando aprovação e projeto que precisa de atenção (Sigma), prazos de hoje/amanhã e atrasados.

## Análise do Sigma
O Sigma lê dados, tarefas, arquivos, agentes e equipes do projeto e devolve resumo, tarefas sugeridas, agentes e equipes
recomendados e riscos. O código descarta agentes/equipes inexistentes; o usuário cria a tarefa, autoriza o agente ou associa a equipe com um clique.

## Canais
Cadastro de canais (nome e @/endereço) para organizar e filtrar projetos. Métricas, publicação e dados do YouTube dependem do módulo Canais (YouTube Data API), ainda não construído — nada é exibido como conectado.

## Testes
- `modules/workspace/test/workspace.test.ts` — conversa (modelo, assíncrona, interromper, continuar, colaboradores, isolamento, reinício) e projeto (arquivos/versões, contexto autorizado, transferência, conversão, tarefas com agente, notificações, agenda, análise do Sigma, busca, duplicar, arquivar, excluir).
- `apps/api/test/api.test.ts` — “API do Projects & AI Workspace” (upload em streaming, Range, isolamento, conversa, agenda, busca, exclusão).
- `e2e/workspace.cjs` — fluxo completo no navegador, inclusive celular.

## Pendências
- Respostas em streaming token a token (hoje: geração assíncrona com indicador real e interrupção).
- Canais conectados ao YouTube (Bloco 16), agenda completa/Telegram para lembretes (módulos Agenda/Telegram).
- Leitura de conteúdo de DOCX/XLSX para o contexto (hoje: só armazenados e baixados) e transcrição de áudio/vídeo.
- Papéis por usuário dentro do workspace (hoje: membros do workspace compartilham projetos e conversas; escrita só para owner/admin/editor via RLS).
- Armazenamento em nuvem (Supabase Storage/S3) e fila distribuída para gerações em vários servidores.
