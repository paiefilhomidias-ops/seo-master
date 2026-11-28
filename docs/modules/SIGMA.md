# Sigma Agent (Bloco 5)

Coordenador central: recebe briefings, planeja, seleciona agentes, distribui tarefas, supervisiona a
qualidade e consolida a entrega. Infraestrutura reutilizável — novos agentes e módulos se integram sem
reconstruir a coordenação.

## Peças
| Peça | Onde | Papel |
|---|---|---|
| `AgentDirectoryPort` | `modules/sigma/src/core.ts` | Agentes vêm do Marketplace: só os contratados, ativos e autorizados no projeto (ver MARKETPLACE.md). |
| `executeAgentTask` / `scopeContext` | `packages/agents` | Executa uma tarefa entregando **somente** os escopos que o agente declara (menor privilégio). |
| `OutboxDispatcher` | `packages/events` | Entrega eventos de `domain_events` (ex.: handoff do Idea Studio) com retentativa; marca publicado só após sucesso. |
| `SigmaService` | `modules/sigma/src/service.ts` | Operações do usuário: conversa, plano, aprovações, ajustes, controle da execução, memória. |
| `SigmaEngine` | `modules/sigma/src/engine.ts` | Agenda por dependências, executa agentes (até 3 em paralelo), revisa, pede correções, consolida. |
| `SigmaRunner` | `modules/sigma/src/runner.ts` | Execução em segundo plano por projeto; `resumeAll` retoma após reinício. Trocável por fila (BullMQ). |
| Política de autonomia | `modules/sigma/src/policy.ts` | Matriz do que exige aprovação em cada nível. |
| Validação de plano | `modules/sigma/src/planner.ts` | Chaves únicas, etapas e dependências válidas, sem ciclos, agentes existentes e da equipe (modo manual); estimativa de consumo. |

## Fluxo
1. **Entrada** — evento `sigma.project_handoff.created` → `intake` (idempotente): grava objetivo, briefing,
   requisitos, restrições e preferências na memória do projeto e elabora o plano. Também é possível
   iniciar um projeto conversando direto com o Sigma.
2. **Plano** — gerado pelo modelo com saída estruturada e **validado pelo código**; se inválido, o Sigma
   recebe os problemas e corrige uma vez. Editável pelo usuário (nova versão, controle de concorrência).
   Contém objetivo, etapas, equipe com justificativas, tarefas, dependências, prioridades, entregas
   esperadas, critérios de qualidade, riscos e estimativa de tokens/custo.
3. **Aprovação** — conforme a autonomia. Ao aprovar, as tarefas são materializadas; tarefas concluídas
   de um plano anterior idênticas são reaproveitadas (sem trabalho duplicado).
4. **Execução** — tarefa liberada quando as dependências terminam. O agente recebe briefing, diretivas,
   resultados **aceitos** das dependências, suas próprias lições e conhecimento compartilhado — nada além.
5. **Revisão** — verificação objetiva (entrega não vazia) + avaliação do Sigma por critério, com
   comparação contra resultados já aceitos (contradições). `revise` → até 2 revisões com feedback;
   depois, o usuário decide (aceitar, refazer, trocar agente, cancelar). Falhas técnicas: 2 novas
   tentativas automáticas; depois "falhou" e dependentes ficam bloqueadas. **Nada é concluído sem resultado
   aceito.**
6. **Consolidação** — entrega final com seções rastreáveis às tarefas; o código remove referências
   inválidas e inclui qualquer resultado aceito que o modelo tenha omitido. Pendências viram memória.

## Modos
- **Seleção**: automática (Sigma escolhe e justifica) ou manual (equipe do usuário; o plano é recusado se
  usar outro agente). Troca de agente por tarefa na edição do plano ou ao refazer.
- **Autonomia** (`policy.ts`):

| Nível | Plano | Cada tarefa | Entrega final | Ações externas |
|---|---|---|---|---|
| Assistido | aprova | aprova | aprova | sempre aprova |
| Semiautônomo | aprova | automática | aprova | sempre aprova |
| Autônomo | automático | automática | automática | sempre aprova |

"Execução automática" = autônomo; "Execução com aprovação" = semiautônomo ou assistido.
Nenhum agente atual executa ações externas (publicar, enviar, gastar).

## Memória
- **Projeto**: objetivo, briefing, decisões (aprovações, escolhas do usuário), preferências, restrições,
  alterações e pendências.
- **Individual do agente**: lições das revisões e pedidos do usuário — só o próprio agente recebe.
- **Compartilhada**: conhecimento do workspace, válido para todos os projetos.

## Custos e registro
Toda chamada de IA gera `usage_events` (tokens por propósito). O projeto tem orçamento de tokens; ao
atingir, o Sigma pausa e pede decisão. `project_activity` registra atividades, decisões e falhas
(imutável para usuários). Estimativa de custo usa o preço de referência do modelo padrão.

## Agent Canvas
`GET /api/sigma/projects/:id/execution` retorna o **estado real**: nós (tarefas, agente, status, tentativas,
problema), arestas (dependências), agentes ativos, problemas e entregas aceitas. O Agent Canvas completo
(estados, detalhes, edição do fluxo, modelos, histórico e tempo real) está em `AGENT-CANVAS.md`; ele usa o
sinal `notify` do `SigmaCore` e o consumo por tarefa (`usage_events.task_key`).

## API (`/api/sigma`)
`GET agents` · `GET/POST projects` · `GET projects/:id` · `GET projects/:id/execution` ·
`POST projects/:id/messages|retry|plan|plan/approve|pause|resume|delivery/accept|memory/shared` ·
`PUT projects/:id/plan` · `PATCH projects/:id/settings` ·
`POST projects/:id/tasks/:key/approve|rerun|accept|cancel`

## Limites atuais
- Execução em processo (um servidor). Para várias instâncias, trocar o `SigmaRunner` e o `OutboxDispatcher`
  por fila/Realtime mantendo as interfaces.
- Agentes produzem texto; mídia, pesquisa na web e publicação chegam como novos agentes/ferramentas.
- Tela do Sigma: consulta periódica (1,5 s durante a execução). O Agent Canvas já recebe mudanças por SSE.

## Equipes (AI Teams)
`SigmaDeps.teams` (`TeamContextPort`) informa as equipes associadas ao projeto. O planejador recebe
papéis, líder e acordos; cada agente recebe `<sua_equipe>`; `resume` recusa equipe pausada;
`reassignAgent` redistribui tarefas após substituição. Detalhes em `AI-TEAMS.md`.
