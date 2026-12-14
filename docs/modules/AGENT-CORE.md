# Agent Core — Núcleo central dos agentes (Bloco 27)

O Agent Core é o **único caminho de execução de agentes** da plataforma. Marketplace, AI Agent
Studio, Workflows, Sigma, Equipes, Shorts Architect e Idea Studio chamam o mesmo núcleo, que aplica
identidade, permissões, limites, créditos, escolha de modelo, tratamento de falhas, custo e registro.
Não existem sistemas de agentes paralelos por módulo.

Rota da interface: `/agentes/core` (abas: Visão geral, Execuções, Provedores, Agentes, Memória,
Comunicação, Tarefas; aceita `?tab=`). API: `/api/core/*`.

## Peças
| Peça | Onde | Papel |
|---|---|---|
| `AgentCore.execute` | `packages/agent-core/src/execute.ts` | Pipeline único de execução (abaixo). |
| `AgentCoreService` | `packages/agent-core/src/service.ts` | Fachada: núcleo, memória, comunicação, tarefas, identidades, provedores, monitoramento, autorização de ações externas. Uma instância compartilhada em `apps/api/src/app.ts`. |
| `MemoryService` | `packages/agent-core/src/memory.ts` | Memória por escopo com regras de visibilidade e permissões de contexto. |
| `CommsBus` | `packages/agent-core/src/comms.ts` | Comunicação estruturada entre agentes, Sigma e usuário. |
| `CoreTaskService` | `packages/agent-core/src/tasks.ts` | Tarefas individuais delegadas a um agente (fila durável, autonomia, dependências, alternativos). |
| Monitor | `packages/agent-core/src/monitor.ts` | Estatísticas (módulo, agente, modelo, dia), DTOs de execução/identidade/provedor. |
| Rotas | `packages/agent-core/src/routes.ts` | `/api/core/*` (permissões checadas no servidor; RLS por workspace). |
| Registro de provedores | `packages/ai/src/registry.ts` | Provedores, capacidades, situação honesta e `ProviderHealth` (disjuntor). |
| Contexto | `packages/agents/src/context.ts` | Montagem com prioridades e orçamento, deduplicação e neutralização de conteúdo externo. |
| Agentes de sistema | `packages/agents/src/system.ts` | `sigma`, `idea-studio`, `studio-assistant`, `assistant`, `channel-architect`, `analytics-analyst`, `spyseo-analyst`, `knowledge-studio`, `voiceover-architect`, `voicescript-architect`, `voiceover-review`, `scene-architect`, `visual-director`, `asset-creator`, `marketing-ai`. |
| Interface | `modules/agents/src/ui/core/` | Painel `/agentes/core`. |

## Pipeline de execução (`AgentCore.execute`)
1. **Identidade**: agente contratado (Marketplace/Studio), configuração em teste (sandbox do Studio) ou agente de sistema. Agente indisponível → `agent_unavailable`.
2. **Permissões de ferramentas**: a chamada declara as ferramentas (`web_research`, `vision`, `file_reading`); sem a ferramenta habilitada na configuração do agente → `permission_denied`.
3. **Idempotência**: chave por tarefa/tentativa (ex.: `sigma-task:<id>:<n>`, `workflow:<run>:<nó>`, `core-task:<id>:<n>`). Execução concluída com a mesma chave é **reaproveitada** (sem nova chamada nem nova cobrança); em andamento → `conflict`.
4. **Créditos e limites**: saldo do workspace (`insufficient_credits`) e limite diário por agente contratado (`agent_limit`).
5. **Modelo**: contratante (Meus Agentes / painel do Core) > configuração do agente > padrão da plataforma. Se o provedor do principal está com o disjuntor aberto, usa o **alternativo**; sem alternativo → `provider_unavailable` com o horário da nova tentativa.
6. **Registro** em `agent_runs` (status `running`).
7. **Chamada** com novas tentativas para falhas transitórias (3 tentativas, espera exponencial); para de tentar quando o provedor cai e não há alternativo. Cancelamento por `AbortSignal` (pausa/cancelamento de tarefas).
8. **Cobrança** pelo `CreditService` (uso real de tokens → créditos e custo de tabela) e conclusão do registro (modelo efetivo, tokens, créditos, custo, duração, tentativas, resumo).
9. **Falha**: registro com código e mensagem; erro padronizado `CoreError` traduzido por cada módulo. **Nenhum resultado fictício** é gerado.

## Provedores
| Provedor | Situação |
|---|---|
| Anthropic (Claude) | **Integrado** (texto, raciocínio, imagens, pesquisa na web). Disponível quando `ANTHROPIC_API_KEY` está no servidor. |
| Google (Gemini) | Não integrado — adaptador não implementado nem testado. |
| ElevenLabs | Não integrado — planejado para narração (Blocos 13/14). |
| Manus | Não integrado — sem API oficial verificada para este uso. |
| NotebookLM | Não integrado — sem API oficial adequada; usar a base nativa (SEO Knowledge Studio). |

`ProviderHealth`: após 3 falhas seguidas o provedor fica indisponível por um intervalo crescente
(até 10 min); sucesso fecha o disjuntor. A situação aparece no painel e no alerta da visão geral.
Credenciais nunca saem do servidor — a API expõe só booleanos de configuração.

## Autonomia
| Nível | Valor | Tarefas individuais | Sigma |
|---|---|---|---|
| Manual | `assisted` | Aprovação para iniciar **e** para aceitar o resultado | Aprovação de plano e etapas |
| Assistido | `semi` | Executa; resultado aguarda aprovação | Aprovação do plano |
| Automático | `autonomous` | Executa e conclui | Sem paradas |

O usuário pode **pausar** (interrompe a execução com segurança), **retomar**, **cancelar** e **pedir
alterações**. Ações externas (publicar, enviar, excluir, gastar) exigem que o agente as declare **e**
aprovação explícita (`authorizeExternalAction`); nenhum agente atual declara ações externas.

## Memória
Escopos: **compartilhada** (todos os agentes do workspace), **do agente** (individual, global ou por
projeto), **do projeto** e **da equipe**. Cada agente só recebe as memórias do seu escopo e se a
permissão de contexto correspondente estiver habilitada (`agent_memory`, `shared_knowledge`, `briefing`…).
O usuário cria, edita e remove pelo painel; o Sigma e as Equipes registram decisões durante o trabalho.

## Comunicação entre agentes
Tipos: `share_result`, `request_info`, `forward_deliverable`, `request_review`, `report_problem`,
`instruction`. Regras anti‑ciclo: profundidade máxima 3, deduplicação de mensagens abertas, no
máximo 3 pedidos por entrega e **nenhuma mensagem dispara execução** — ela é entregue no contexto da
próxima tarefa do destinatário e marcada como entregue. O Sigma usa o barramento (aceite →
`share_result`; revisão → `request_review`; pedidos do agente → `requests` na saída).

## Tarefas individuais
Estados: Aguardando, Na fila, Em execução, Aguardando aprovação, Pausada, Concluída, Falhou, Cancelada.
Dependências entre tarefas, prioridade, arquivos, projeto opcional e **agentes alternativos** usados
quando o principal está indisponível por falha reencaminhável. Fila durável: ao reiniciar o servidor,
tarefas em execução voltam à fila **na mesma tentativa** (a chave de idempotência evita chamada
duplicada).

## Segurança
- RLS por workspace em `agent_runs`, `agent_comms`, `agent_tasks`, `memory_entries`; rotas verificam o ator e o workspace.
- Conteúdo externo (páginas, arquivos, mensagens de outros agentes, transcrições) é envolvido como **dado não confiável** e as `SECURITY_RULES` do sistema prevalecem sobre qualquer instrução encontrada nele.
- Chaves de API apenas no servidor.

## API
`GET /core/providers`, `GET /core/agents`, `GET /core/runs?agentSlug&module&status&refId&limit`,
`GET /core/stats?days`, `GET|POST /core/memory`, `PUT|DELETE /core/memory/:id`, `GET /core/comms`,
`POST /core/comms/instruction`, `POST /core/comms/:id/resolve`, `GET|POST /core/tasks`,
`GET /core/tasks/:id`, `POST /core/tasks/:id/{approve,request-changes,pause,resume,cancel}`.
Modelo por agente contratado: `PUT /agents/hires/:id/settings` com `{ model: { primary, fallback } }`.

## Testes
- `packages/agent-core/test/core.test.ts` — execução, cobrança, idempotência, disjuntor e alternativo, permissões, memória, comunicação, tarefas (autonomias, pausa, retomada após reinício).
- `modules/sigma/test/sigma.test.ts` — execuções registradas por agente e comunicação estruturada no Sigma.
- `apps/api/test/api.test.ts` — “API do Agent Core” (execuções, provedores, memória, instrução, tarefa, isolamento).
- `e2e/core.cjs` — painel completo no navegador, incluindo celular.

## Pendências
- Provedores além do Claude (Gemini, ElevenLabs etc.) — adaptadores e testes reais.
- Fila distribuída (BullMQ) para tarefas e estado do disjuntor compartilhado entre servidores (hoje em processo).
- Painel administrativo multi‑workspace (o painel atual é por workspace) e alertas de custo.
- Memória de canal e bibliotecas (dependem dos módulos Canais e SEO Knowledge Studio).
