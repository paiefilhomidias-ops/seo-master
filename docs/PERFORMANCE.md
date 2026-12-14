# Desempenho e escalabilidade (Bloco 32)

Este documento registra **o que foi medido**, o que mudou e o que continua lento. Todos os números vêm do
benchmark reproduzível `apps/api/test/perf/bench.ts`; os resultados brutos estão em `docs/perf/baseline-before.json`
(antes) e `docs/perf/baseline-after.json` (depois).

> **Nenhuma capacidade em número de usuários é afirmada.** O benchmark roda num único processo, com banco
> embarcado (PGlite), num contêiner de desenvolvimento. Ele compara versões do código entre si; não é um teste
> de carga de produção.

## Metodologia

```bash
cd apps/api && npx tsx test/perf/bench.ts ../../docs/perf/baseline-after.json
```

- Sobe a API real (`buildApp`) com PGlite em diretório temporário e o provedor de IA de teste.
- Popula um workspace: 200 projetos, 3.000 tarefas, 300 conversas, **um chat com 5.000 mensagens** e 2.000 notificações.
- Mede 12 rotas usadas na navegação (16 requisições simultâneas, 200 rodadas por rota): p50/p95/p99, requisições por segundo, erros.
- Cria 24 conversas ao mesmo tempo e mede até todas terminarem (geração assíncrona real pelo Agent Core).
- Audita chaves estrangeiras sem índice (consulta ao catálogo do Postgres).
- Confere o painel `/admin/performance`: 403 para usuário comum e 200 para administrador.

## Resultados (antes → depois, ms)

| Rota | p50 antes | p50 depois | p95 antes | p95 depois | req/s antes → depois |
|---|---:|---:|---:|---:|---|
| session | 101,5 | 62,3 | 253,9 | 167,6 | 147 → 227 |
| nav.dashboard | 3.781 | 853 | 4.177 | 909 | 4 → 18 |
| nav.search | 4.491 | 1.464 | 4.759 | 1.560 | 4 → 11 |
| workspace.hub | 2.072 | 343 | 2.819 | 364 | 8 → 46 |
| projects.list | 796 | 276 | 866 | 291 | 20 → 57 |
| conversations.list | 209 | 123 | 248 | 129 | 76 → 130 |
| chat (última página, 5.000 msgs) | 1.491 | 166 | 1.715 | 195 | 10 → 96 |
| chat (página anterior) | 1.442 | 157 | 1.575 | 163 | 11 → 102 |
| tasks (página) | 1.391 | 407 | 1.788 | 438 | 11 → 39 |
| files.list | 65 | 55 | 84 | 63 | 238 → 289 |
| notifications.count | 449 | 76 | 474 | 84 | 36 → 206 |
| notifications.list | 130 | 125 | 134 | 135 | 123 → 128 |

- 24 conversas simultâneas: todas concluídas; p50 até concluir 1.284 → 1.195 ms.
- Chaves estrangeiras sem índice: 272 → 98 (as 98 restantes são colunas de autoria — `created_by`, `actor_id`… — nunca usadas em filtro; ficaram de fora de propósito para não pesar as escritas).
- Memória do processo durante o teste: ~820–880 MB (RSS, com o PGlite no mesmo processo).

## O que mudou

1. **RLS em conjunto, não por linha** (`0060_rls_set_based.sql`). As políticas chamavam `app.is_member(workspace_id)`
   para cada linha. Agora usam `workspace_id IN (SELECT app.member_workspaces())`, que o planejador avalia uma vez por
   consulta. A regra de acesso é a mesma (mesma função `SECURITY DEFINER`, mesmos papéis); `workspace_members` ficou
   fora da reescrita para evitar recursão. Contar 5.000 linhas: 51 ms → ~3 ms.
2. **Índices** (`0059_perf_indexes.sql`): 174 chaves estrangeiras usadas em filtros e junções, e índices parciais para
   notificações não lidas, mensagens com anexos, respostas em geração e tarefas por workspace/atualização.
3. **Consultas**: painel de tarefas agregado no SQL (antes, todas as tarefas eram lidas para contar); contagem de
   projetos sem carregar a lista; anexos da conversa por `unnest` em vez de ler todas as mensagens; contagem de não lidas com `count(*)`.
4. **Cache de permissão de administrador** (10 s, por usuário, invalidado em toda alteração de acesso). Guarda só o
   nível do próprio usuário; nenhum dado de um usuário é servido a outro.
5. **Chat com streaming real**: quando o provedor é o Claude, a resposta chega por streaming oficial
   (`messages.stream`) e o texto parcial é salvo na mensagem no máximo a cada 400 ms, sem gravações sobrepostas e só
   enquanto ela está "gerando". A interface mostra esse texto junto com o indicador real (agente + tempo decorrido).
   Parar, erro e a resposta final continuam prevalecendo.
6. **Retentativas sem multiplicação**: o SDK da Anthropic fazia 2 retentativas próprias, somadas às do Agent Core.
   Agora faz 1, com tempo limite explícito.
7. **Monitoramento** (Admin › Desempenho, permissão "recuperação"): tempo por rota (p50/p95/p99), erros 5xx,
   volume por minuto, memória, CPU, atraso do event loop, consultas lentas (só o texto parametrizado, nunca valores),
   pool de conexões, filas com estados reais (aguardando, na fila, em processamento, concluídas, falharam, canceladas),
   itens lentos, eventos não publicados, disco, tamanho do banco, arquivos e lixeira, custos externos registrados por
   provedor (com o uso isento do proprietário separado), falhas de execução e disponibilidade das integrações.
   Zerar as estatísticas de consultas fica na auditoria.

## Proprietário

A isenção continua só no servidor (`PLATFORM_OWNER_USER_ID` + registro de dono ativo): sem plano, créditos ou limites
de uso internos. O custo real do provedor continua registrado (`usage_events.exempt = true`) e aparece em
"Do proprietário" no painel. Limites técnicos (anti-abuso por minuto, cotas e limites dos provedores externos) valem para todos.

## Configuração

| Variável | Padrão | Uso |
|---|---|---|
| `SLOW_QUERY_MS` | 200 | Consulta considerada lenta |
| `SLOW_REQUEST_MS` | 1000 | Requisição considerada lenta |
| `DB_POOL_MAX` | 10 | Conexões do pool Postgres |
| `ABUSE_REQUESTS_PER_MINUTE` | 600 | Requisições por usuário/minuto |
| `ABUSE_WRITES_PER_MINUTE` | 150 | Escritas por usuário/minuto |

## Gargalos que permanecem

- **PGlite bloqueia o event loop**: o banco embarcado roda no mesmo processo; sob carga o p99 do event loop passa de 1 s.
  Em produção, use Postgres (`DATABASE_URL`) — o pool e o monitor já funcionam com ele.
- **Busca no conteúdo das mensagens** é linear (`ilike`). Um índice trigram não ajuda sob RLS (o operador não é
  *leakproof*). Caminho: busca de texto completo (`tsvector`) com coluna própria.
- **Dashboard e busca global** ainda fazem várias consultas por requisição (853 ms e 1,46 s p50 com 16 simultâneas).
- **Página de tarefas** devolve 200 tarefas completas (~170 KB).
- Filas, eventos em tempo real e o disjuntor de provedores estão em processo: com vários servidores, precisam de
  fila distribuída e armazenamento compartilhado.
