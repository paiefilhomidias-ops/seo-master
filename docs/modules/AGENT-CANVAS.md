# Agent Canvas (Bloco 8)

Central visual de operações: mostra o Sigma e os agentes trabalhando em cada projeto, com estados
**reais** (vindos de tarefas, resultados, revisões, atividade e consumo registrados), e permite
organizar o espaço, editar o fluxo com validação do Sigma, reutilizar fluxos e consultar o histórico.

Rotas: `/canvas` (projetos), `/canvas/:id` (Canvas do projeto), `/canvas/modelos`, `/canvas/modelos/:id`.

## Peças
| Peça | Onde | Papel |
|---|---|---|
| Derivações puras | `modules/canvas/src/derive.ts` | Estado dos agentes e do Sigma, detalhes de tarefa/agente, histórico de execuções, plano a partir de modelo. Testáveis sem banco. |
| `CanvasService` | `modules/canvas/src/service.ts` | Lê o estado via `SigmaService` + consumo (`usage_events`), layouts e modelos. Toda mudança de execução passa pelo `SigmaService`. |
| Rotas + SSE | `modules/canvas/src/routes.ts` | API `/api/canvas/...` e o fluxo em tempo real `GET /canvas/projects/:id/events`. |
| `ChangeHub` | `packages/events` | Sinal de mudança por projeto. O `SigmaCore.touch` (já chamado em toda atividade, mensagem e mudança de status) publica nele. |
| Interface | `modules/canvas/src/ui` | `CanvasBoard` (React Flow), painéis de detalhe, editor de fluxo, histórico, modelos. |

## Estados (nada é animação fictícia)
| Estado | Agente | Sigma |
|---|---|---|
| Disponível | autorizado, sem tarefas no plano atual | projeto em conversa |
| Aguardando tarefa | tarefas pendentes/na fila | — |
| Planejando | — | elaborando plano ou consolidando a entrega |
| Executando | tarefa `running` ou entrega em revisão pelo Sigma | coordenando/revisando |
| Aguardando aprovação | tarefa aguarda autorização ou decisão do usuário | plano/entrega aguardando aprovação |
| Concluído | todas as suas tarefas concluídas | entrega aceita |
| Com erro | tarefa falhou ou ficou bloqueada | tarefa com falha |
| Pausado | execução do projeto pausada | idem |

A animação de pulso e as arestas animadas só aparecem com trabalho realmente em andamento
(e respeitam “reduzir movimento”).

## Visões
- **Fluxo de tarefas**: cartões por profundidade de dependência, com agente, estado, prioridade,
  condição sim/não (e o resultado avaliado), prazo, execuções e problema. Sem plano aprovado, mostra
  a prévia do rascunho (“nada é executado antes da aprovação”).
- **Equipe**: Sigma + agentes (avatar, especialidade, estado, tarefa atual, progresso). Arestas
  tracejadas entre agentes vêm das dependências entre as tarefas deles (ex.: `t1→t2`).

- **Equipes reais** (Bloco 9): na visão de equipe, cada equipe associada aparece como moldura
  “Equipe · nome” (não arrastável) e o líder recebe o selo “Líder”.

## Painel de detalhes
Tarefa e agente mostram: objetivo, instruções recebidas, etapas concluídas e pendentes, resultados,
decisões, problemas e próximas ações — todos derivados de dados reais. Ações executáveis chamam as
rotas do Sigma (autorizar, aceitar resultado, refazer com orientação/outro agente, cancelar, retomar).
Consumo por tarefa vem da coluna `usage_events.task_key` (entregas dos agentes, revisões e condições).
Tarefas concluídas do Shorts Architect ou do Script Agent têm “Produzir no Shorts Architect” (cria o Short com a entrega aceita).
Cada agente tem “Abrir conversa individual” (`/agentes/meus/:hireId`, chat universal).
O painel do Sigma lista pendências (aprovar plano/entrega), pausa/retoma e envia **comandos ao Sigma**
(mesma conversa do projeto, com os mesmos comandos seguros, ex.: `add_agent`).

## Organização (não altera a execução)
Arrastar nós, criar **grupos** (Ctrl/⌘ + clique ou Shift + arrastar → “Agrupar”; nome e cor; arrastar o
grupo move os membros), salvar layout (`canvas_layouts`, controle de versão contra sobrescrita) e
“Organizar automaticamente” (descarta o layout salvo). Grupos são visuais; equipes reais chegam no Bloco 9.

## Edição do fluxo real
“Editar fluxo” copia o plano mais recente. É possível conectar tarefas (cria dependência), remover
conexões (Delete), criar tarefas e etapas, redistribuir agentes, editar instruções/critérios/prioridade,
definir condição sim/não e prazo, remover tarefas. “Revisar e enviar” mostra as mudanças e envia ao
Sigma (`PUT /canvas/projects/:id/flow` → `SigmaService.updatePlan`): o plano é validado pelas mesmas
regras (agentes autorizados, sem ciclos, critérios, condições) e vira nova versão, que **só muda a
execução após aprovação**. Tarefas concluídas idênticas são reaproveitadas. Com a execução em
andamento, é preciso pausar antes.

## Modelos de fluxo
`flow_templates`: etapas, tarefas, dependências, condições, equipe, critérios e riscos (sem objetivo e
prazos do projeto). Salvar a partir de um projeto, duplicar, editar no mesmo editor visual (validação
de chaves, etapas, dependências, ciclos e condições), excluir (lógico). **Aplicar** verifica cada agente
(contratado, ativo, modelo disponível, autorizado no projeto) e lista ferramentas ainda “em breve”;
agentes indisponíveis podem ser substituídos por autorizados. O resultado é uma nova versão do plano.

## Histórico de execuções
Uma execução por versão aprovada do plano: estado (em andamento, entregue, aguardando entrega,
substituída…), início, duração, composição das tarefas, agentes, problemas (falhas, revisões pedidas,
limites), resultado (resumo da entrega), consumo na janela e linha do tempo das atividades.

## Tempo real
SSE em `/api/canvas/projects/:id/events` (verifica acesso antes; `ready` ao conectar, `change` a cada
mudança agrupada em 120 ms, `ping` a cada 20 s). O cliente busca o estado ao receber `change`.
O indicador **“Ao vivo”** só aparece com a conexão aberta; sem ela, mostra “Atualização periódica” e
consulta a cada 3 s enquanto o Sigma trabalha. Em processo (um servidor); com várias instâncias,
trocar o `ChangeHub` por Supabase Realtime/Redis mantendo `publish/subscribe`.

## API (`/api/canvas`)
`GET projects/:id` · `GET projects/:id/tasks/:key` · `GET projects/:id/agents/:slug` ·
`GET projects/:id/history` · `PUT|DELETE projects/:id/layout` · `PUT projects/:id/flow` ·
`POST projects/:id/command` · `POST projects/:id/apply-template` · `GET projects/:id/events` (SSE) ·
`GET|POST templates` · `GET|PUT|DELETE templates/:id` · `POST templates/:id/duplicate` ·
`GET templates/:id/check?projectId=`

## Segurança
`canvas_layouts` e `flow_templates` com RLS por workspace (migração `0011_canvas_rls.sql`); layout
amarrado ao projeto do mesmo workspace por FK composta. Rotas reaproveitam o isolamento do Sigma
(projeto de outro workspace → 404, inclusive no SSE).

## Testes
- `modules/canvas/test/canvas.test.ts`: estados reais, detalhes, consumo por tarefa, sinal de mudança,
  layout (versão e isolamento), edição do fluxo validada, histórico, modelos (verificação, substituição,
  aplicação, isolamento) e derivação de estados.
- `apps/api/test/api.test.ts`: rotas, validação, isolamento e SSE com conexão real.
- `e2e/canvas.cjs`: navegador — tempo real, painéis, equipe, arrastar/agrupar/salvar, edição do fluxo
  com conexão por arrasto, modelos, histórico, comando ao Sigma e celular.

## Limites atuais
- Tempo real em processo (um servidor).
- Grupos são visuais; Bloco 9 traz equipes reais (permissões, líderes, memória de equipe).
- Sem IA real neste ambiente: verificado com o provedor de teste.
