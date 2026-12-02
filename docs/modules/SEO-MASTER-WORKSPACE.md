# SEO Master Workspace (Bloco 21)

Central de produtividade (tarefas, agenda, calendário editorial e notificações) integrada a projetos, canais e agentes.
Rota `/workspace` (item "Workspace" na seção Negócio da barra lateral). **Estende** o módulo `modules/workspace`
(Bloco 20): as mesmas tabelas `work_tasks` e `notifications` ganharam campos; nada foi duplicado.

## Visões (mesmos dados)

| Aba | Conteúdo |
|---|---|
| Painel | Contagem por status (pendentes, em andamento, concluídas, atrasadas), próximos prazos, projetos ativos com progresso calculado das tarefas, vídeos em produção, publicações confirmadas pela API, atividade recente dos agentes (Agent Core e SpySEO), eventos dos próximos 7 dias e notificações não lidas. |
| Tarefas | Lista (paginada, ordenável), Kanban (colunas = status personalizados; arrastar ou seletor acessível "Mover para"), Calendário (agenda), Linha do tempo (início → prazo), Por projeto e Por canal (com progresso). Filtros: status, prioridade, projeto, canal, responsável, agente, equipe, tipo de atividade, prazo (atrasadas/hoje/semana/sem prazo) e período. |
| Agenda | Mês, semana e dia; eventos, reuniões, sessões de produção, lembretes, prazos de tarefas (automáticos), tarefas recorrentes (previsões), tarefas de agentes/Sigma, entregas de projetos, conteúdos planejados e publicações confirmadas. Arrastar move tarefas, eventos e conteúdos (mês/semana). |
| Calendário editorial | Por canal ou todos; quadro por etapa (ideia, roteiro, produção, edição, revisão, pronto), calendário e "publicados"; formatos vídeo/Short/live. |
| Notificações | Histórico completo paginado, filtro por tipo, marcar como lida/todas. |
| Ajustes | Status personalizados (criar, renomear, cor, categoria, ordem, arquivar movendo as tarefas) e fuso horário do workspace. |

Pesquisa (barra do hub) encontra tarefas, eventos e conteúdos planejados. A página de cada projeto usa o mesmo componente
de tarefas (filtrado pelo projeto) com barra de progresso "X de Y concluídas" e a agenda do projeto.

## Tarefas

Campos: título, descrição, projeto, canal, responsável (membro), agente, equipe, tipo de atividade, criação, início, prazo
(data + hora opcional), prioridade, status, subtarefas (um nível), anexos (arquivos do projeto), comentários (editar/excluir
só o autor), histórico de alterações, recorrência e lembrete. Ações: criar, editar inline, duplicar (copia subtarefas),
excluir com confirmação (cancela a execução do agente), concluir, reabrir, atribuir.

**Status personalizáveis:** cada status tem uma *categoria* (não iniciado, planejamento, em andamento, revisão, aprovação,
concluído, cancelado) que mantém a compatibilidade com o status interno (`todo`/`in_progress`/`done`/`cancelled`) usado
pelo Bloco 20, Canvas e notificações. Padrões: Não iniciado, Planejamento, Em andamento, Em revisão, Aguardando aprovação,
Concluído, Cancelado. Mudanças valem para todas as visões (a fonte é uma só). Arquivar um status exige escolher para onde
mover as tarefas; sempre resta ao menos um status "a fazer" e um "concluído".

**Progresso:** concluída = 100%; com subtarefas = proporção concluída; sem subtarefas = valor manual opcional; tarefa
executada por agente = **não mensurável** (o Agent Core não informa porcentagem — exibimos estado, tentativas, resultado,
arquivos, erros e histórico).

## Recorrência, fuso horário e lembretes

- Diária, semanal (dias da semana), mensal (dia do mês, ajustado em meses curtos), com intervalo e data final.
- Datas guardadas como dia local (`AAAA-MM-DD`) no fuso do workspace (padrão `America/Sao_Paulo`); horários convertidos
  com `Intl` (horário de verão considerado).
- A próxima ocorrência só é criada quando a atual é concluída ou cancelada. Índice único `(series_id, due_date)` +
  `ON CONFLICT DO NOTHING` impede duplicatas (inclusive em cliques simultâneos). Ocorrências futuras aparecem na agenda
  como **previsão** (não existem no banco até chegar a vez).
- Eventos recorrentes são expandidos na consulta; mover/excluir "só esta ocorrência" grava uma exceção; "toda a série"
  altera a regra.
- Lembretes no app (minutos antes do prazo/evento) pelo agendador em processo (a cada minuto) e também ao abrir as
  notificações; chave de deduplicação por tarefa/evento/horário.
- **Telegram e e-mail:** não configurados — Ajustes mostra "não configurado" com o motivo; nenhuma mensagem externa é enviada.

## Agentes

Sigma, Script, SEO, Thumbnail, Research e Shorts (agentes contratados e ativos no Marketplace) e SpySEO.
- **Atribuição manual** e "Enviar para <agente>": cria uma tarefa do Agent Core (`core.tasks.create`) com aprovação de
  início/resultado; a tarefa do Workspace acompanha o estado real (aprovar, pedir alterações, cancelar no painel).
- **Pedir ao Sigma para distribuir:** o agente de sistema Sigma (`workspace.distribute`, Agent Core) propõe agente por
  tarefa com justificativa; slugs inválidos são descartados; o usuário revisa e aplica (opcionalmente já delegando).
- **SpySEO:** executa um relatório estratégico real do SpySEO (canais sincronizados); sem canal sincronizado, o SpySEO
  não aparece como disponível. Resultado vira status "Em revisão"; falha volta para "Não iniciado" com o erro.

## Calendário editorial × publicação real

O planejamento (etapas e data planejada) **nunca** é tratado como publicação. "Publicado" ou "agendado no YouTube" só
aparece quando o vídeo informado (ID) é encontrado nos vídeos sincronizados pela conexão **YouTube Analytics do mesmo
canal**: público com data no passado = publicado; privado com `publishAt` futuro = agendado. Sem conexão: "não
verificável"; vídeo não encontrado: "não encontrado". Verificação automática a cada hora ao listar e botão "Verificar no
YouTube".

## Agent Canvas

Painel "Tarefas do Workspace" no Canvas do projeto: agente, estado real (Core ou SpySEO), aguardando aprovação,
dependências, resultado, erros e link para a tarefa (`GET /api/canvas/projects/:id/work-tasks`).

## API (`/api/workspace/...`)

`tasks`, `tasks-page`, `tasks/:id` (GET/PATCH/DELETE), `tasks/:id/{duplicate,comments,delegate}`, `task-comments/:id`,
`statuses` (+ `order`, `:id/remove`), `settings`, `hub`, `hub/search`, `members`, `assignable`,
`distribution/{propose,apply}`, `calendar`, `events` (CRUD; `DELETE ?occurrence=`), `editorial` (CRUD, `:id/verify`),
`notifications` (`kind`, `limit`, `offset`).

## Banco

Migrações `0036_seo_master_workspace.sql` e `0037_seo_master_workspace_rls.sql`: novas colunas em `work_tasks`
(statusId, channelId, assigneeId, teamId, parentId, contentId, kind, startDate, recurrence, seriesId, reminderMinutes,
position, execution), tabelas `work_settings`, `work_statuses`, `work_task_comments`, `work_task_history`, `work_events`,
`editorial_items` e `yta_videos.publish_at`. RLS por workspace e chaves estrangeiras compostas `(id, workspace_id)` para
impedir referências entre workspaces.

## Correções de bugs existentes

- Zod 4: `.partial()` mantinha valores `.default()` e um PATCH parcial apagava campos (ex.: prazo perdido ao mover no
  Kanban; também afetava `UpdateProjectInput`). Novo helper `patchOf` em `packages/contracts/src/patch.ts`.
- Diálogos aninhados compartilhavam o mesmo `id` de título (nome acessível errado); agora `useId`.
- Painel de tarefas do Canvas travava a conexão única do PGlite (transação aninhada); consulta de agentes movida para fora.

## Testes

- `modules/workspace/test/hub.test.ts` (7): status, tarefa completa, recorrência + lembretes + fuso, regressão do PATCH,
  eventos, editorial com confirmação pelo YouTube Analytics, agentes/Sigma/SpySEO/painel.
- `modules/canvas/test/canvas.test.ts`: tarefas do Workspace no Canvas.
- E2E `e2e/workspace-hub.cjs` (12 etapas) e `e2e/workspace.cjs` atualizado.
