# AI Teams — Equipes de Agentes (Bloco 9)

Equipes reúnem agentes do Marketplace e do AI Agent Studio com **líder**, **responsabilidades** e
**modo de coordenação**. Não existe um executor paralelo: a equipe é aplicada ao projeto e o
**Sigma Agent** continua sendo o único coordenador (fila, dependências, paralelismo, revisões,
falhas, custos e consolidação).

Rotas: `/equipes`, `/equipes/nova`, `/equipes/:id`.

## Peças
| Peça | Onde | Papel |
|---|---|---|
| `TeamService` | `modules/teams/src/service.ts` | CRUD, membros, associação a projetos, pausa/reativação/arquivo, duplicação, sugestão do Sigma, leitura do estado real. |
| `teamsForProject` (`teamContextPort`) | `modules/teams/src/context.ts` | Implementa `TeamContextPort` do Sigma: equipes, papéis, líder e acordos do projeto. |
| Sigma | `modules/sigma` | Planejador recebe `<equipes_do_projeto>`; agentes recebem `<sua_equipe>`; `resume` recusa equipe pausada; `reassignAgent` redistribui tarefas; `note` registra eventos. |
| Agent Core | `packages/agents` | `TaskContext.teams` → seção `<sua_equipe>` no prompt do agente (papel, líder, colegas, acordos). |
| Canvas | `modules/canvas` | `CanvasStateDTO.teams`: moldura “Equipe · nome” e selo de líder na visão de equipe. |
| Interface | `modules/teams/src/ui` | Lista, criação (com “Sugerir com o Sigma”) e detalhe com abas. |

## Tipos
- **Compartilhada**: associável a vários projetos do mesmo workspace (reutilizável).
- **Exclusiva**: vinculada a um projeto; não pode ser associada a outro. Vinculação a **canal** depende
  do módulo de Canais (ainda “em breve”).

## Associação a um projeto
1. Verifica acesso ao projeto (RLS + workspace) e o estado da equipe (só ativa).
2. **Autoriza** os membros no projeto pelo diretório do Marketplace (respeita contratação e ativação).
3. Ajusta o Sigma: seleção **manual** com os membros autorizados e **autonomia** da coordenação
   (automática = autônomo; aprovar plano = semiautônomo; aprovar cada etapa = assistido). Com várias
   equipes, vale a união dos membros e a autonomia mais restritiva.
4. Registra atividade e memória de decisão no projeto. A equipe recebe só o contexto daquele projeto.

Desassociar (com o projeto fora de execução) devolve o Sigma à seleção automática; agentes continuam
autorizados e o histórico é preservado.

## Colaboração (via Sigma)
- Divisão em tarefas, paralelismo sem dependências e entrega de resultados entre agentes: plano e motor do Sigma.
- O planejador distribui conforme as responsabilidades e, havendo líder, inclui uma tarefa final de
  **integração e revisão cruzada** do líder dependente das entregas dos colegas.
- Cada agente recebe seu papel, os colegas e os acordos da equipe; o líder recebe instruções para
  apontar inconsistências entre contribuições.
- Conflitos com resultados aceitos e pedidos de correção: revisão do Sigma (`contradictions`, até 2 revisões).
- Histórico de contribuições: resultados aceitos por membro, em todos os projetos associados.

## Membros e redistribuição
Adicionar, remover, reordenar, definir responsabilidade e líder. Quem sai com tarefas não concluídas
precisa de **substituto**: o Sigma move as tarefas pendentes para ele e refaz as que falharam ou
aguardam decisão (tarefas em execução terminam com o agente atual). O líder substituído passa ao substituto.

## Estado da equipe
- **Pausar**: pausa com segurança os projetos em execução (tarefas em curso terminam). O Sigma recusa
  retomar enquanto a equipe estiver pausada.
- **Reativar**: retoma os projetos que a pausa interrompeu.
- **Arquivar**: exige projetos fora de execução; desassocia e preserva histórico. **Restaurar** volta a ativa.
- **Duplicar**: cria cópia compartilhada, sem associações.

## Sugestão do Sigma
`POST /teams/suggest` analisa o objetivo e propõe membros (somente agentes contratados e ativos),
responsabilidades, líder e contratações recomendadas (somente agentes reais do catálogo). Consome
créditos (`teams.suggest`). O código descarta agentes inventados ou repetidos.

## O que a interface mostra (dados reais)
Agentes e responsabilidades, líder, disponibilidade (contratado, ativo, modelo), estado agregado
(Disponível, Aguardando tarefa, Executando, Aguardando aprovação, Concluído, Com erro, Pausado),
progresso, consumo por agente, tarefas agrupadas (precisam de você, em execução, aguardando,
concluídas) com dependências, projetos associados, pendências, contribuições e histórico da equipe.
Atualização em tempo real pelo mesmo SSE do Agent Canvas (um por projeto associado).

## API (`/api/teams`)
`GET /` · `POST /` · `POST /suggest` · `GET /:id` · `PUT /:id` · `PUT /:id/members` ·
`POST /:id/projects` · `DELETE /:id/projects/:projectId` · `POST /:id/pause|activate|archive|duplicate`

## Banco
`agent_teams`, `agent_team_members`, `project_teams`, `agent_team_events` (migrações `0012_teams.sql`,
`0013_teams_rls.sql`): RLS por workspace, FKs compostas equipe/projeto ↔ workspace, eventos imutáveis.

## Testes
- `modules/teams/test/teams.test.ts`: validações, associação e ajustes do Sigma, prompts do planejador e
  dos agentes com papéis e líder, estado e consumo, isolamento, pausa segura e retomada, substituição
  com redistribuição, exclusiva, arquivamento, duplicação e sugestão filtrada.
- `apps/api/test/api.test.ts`: rotas, validação, isolamento e integração com o Canvas.
- `e2e/teams.cjs`: navegador — criação com sugestão, associação, execução acompanhada, Canvas, pausa,
  coordenação, duplicação, arquivo, membros e celular.

## Limites atuais
- Canais do YouTube, Projects & AI Workspace, SEO Master Workspace, YouTube Analytics e SEO Knowledge
  Studio ainda não existem: a integração com eles fica para os respectivos blocos.
- Memória própria da equipe (além de acordos e memória dos projetos) fica para o Agent Core (Bloco 27).
- Alterar a seleção de agentes no Sigma manualmente com uma equipe associada é sobrescrito na próxima
  sincronização da equipe.
