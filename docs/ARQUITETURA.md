# SEO Master — Arquitetura e Fundação Técnica

> Status: proposta para aprovação (Bloco 2). Nenhum módulo de produto implementado ainda.
> Claude Code = ambiente de desenvolvimento. Claude (API Anthropic) = **um** dos provedores de IA da plataforma, plugado pela camada `ai`, nunca acoplado diretamente aos módulos.

---

## 0. Princípios de arquitetura

1. **Um ecossistema, não ferramentas soltas.** Todo módulo fala com os outros por três canais únicos: *contratos tipados* (`packages/contracts`), *eventos de domínio* (`packages/events`) e *contexto compartilhado* com permissão (`packages/core/context`).
2. **Monólito modular primeiro, serviços depois.** Um repositório, módulos com fronteiras rígidas. Um módulo só vira serviço separado quando a carga justificar — sem reescrever, porque já fala por contratos e eventos.
3. **Tudo que é externo atrás de um adaptador.** Provedores de IA, voz, imagem, vídeo, storage, fila, pagamento e YouTube têm interface própria; trocar provedor = novo adaptador.
4. **Multi-tenant desde o primeiro dia.** Toda linha de dados de negócio carrega `workspace_id` (e `channel_id` quando aplicável), com isolamento no banco (RLS) e na aplicação.
5. **Trabalho pesado é assíncrono.** A API aceita, enfileira e responde; workers executam; o progresso volta em tempo real.
6. **O usuário manda.** Autonomia de agente, permissões de contexto, gasto de créditos e ações irreversíveis (publicar, apagar, gastar) passam por política e, quando configurado, por aprovação humana.

---

## 1. Tecnologias recomendadas (com avaliação de compatibilidade)

| Camada | Escolha | Por quê / compatibilidade com o SEO Master | Alternativa considerada |
|---|---|---|---|
| Linguagem | **TypeScript** em todo o stack | Um só idioma para web, API, workers, desktop e extensão → contratos compartilhados, sem duplicação | Python nos workers de mídia (só se necessário, via fila) |
| Monorepo | **pnpm workspaces + Turborepo** | Pacotes reutilizáveis entre 5 apps, build com cache | Nx (mais pesado) |
| Frontend | **Next.js (App Router) + React** | SSR para páginas públicas/landing, app autenticado, fácil de empacotar | Vite SPA (perde SSR) |
| UI | **Tailwind CSS + shadcn/ui (Radix)** em `packages/ui` | Componentes acessíveis, copiáveis, reutilizados na web, desktop e extensão | MUI |
| Agent Canvas | **React Flow (@xyflow/react)** | Grafo de nós/arestas interativo, padrão de mercado para fluxos de agentes | Canvas próprio (caro) |
| Estado / dados no cliente | **TanStack Query** (servidor) + **Zustand** (UI local) | Cache, revalidação e otimismo; estado local leve | Redux |
| Backend API | **Fastify + tRPC** (com rotas REST públicas via OpenAPI para Telegram/extensão/webhooks) | Tipagem ponta-a-ponta com o front; Fastify é rápido e estável; REST onde terceiros precisam | NestJS (mais cerimônia) |
| Validação | **Zod** | Mesmos schemas validam front, API, workers e saídas estruturadas de IA | Valibot |
| Banco de dados | **PostgreSQL (Supabase)** + **pgvector** | Relacional para o domínio, RLS para isolamento, vetores para bibliotecas de conhecimento no mesmo banco | Banco vetorial separado (mais um sistema) |
| ORM / migrações | **Drizzle ORM + drizzle-kit** | SQL explícito, tipado, migrações versionadas no git | Prisma |
| Autenticação | **Supabase Auth** (e-mail, Google; MFA) | Integra com RLS via JWT; sem reinventar auth | Auth.js, Clerk |
| OAuth do YouTube | **Google OAuth 2.0 separado do login**, tokens criptografados no backend | Um usuário conecta vários canais/contas Google; tokens nunca vão ao cliente | — |
| Armazenamento | **Supabase Storage** (S3-compatível) atrás da interface `StorageProvider` | Upload assinado, políticas por workspace; trocar para Cloudflare R2/S3 quando o volume de vídeo crescer | R2 desde o início |
| Filas / jobs | **BullMQ + Redis** atrás da interface `JobQueue` | Prioridade, retry com backoff, agendamento, jobs com dependências (flows) — cobre geração de vídeo/áudio/imagem e passos de agentes | Temporal (migração futura se workflows ficarem muito longos/complexos) |
| Estado durável de execuções | Tabelas `runs` / `run_steps` no Postgres | Fila executa; o banco é a fonte da verdade (retomar, auditar, aprovar) | — |
| Tempo real | **Supabase Realtime** (mudanças de linha + broadcast) e **SSE** da API para streaming de tokens | Canvas, progresso de jobs e chat ao vivo sem servidor de websocket próprio | Socket.IO |
| Camada de IA | **Vercel AI SDK** como base + registro próprio de provedores/modelos | Interface única para texto, tool calling, saída estruturada e streaming entre Anthropic, OpenAI, Google etc. | SDKs diretos de cada provedor |
| Sistema de agentes | **Runtime próprio** em `packages/agents` (sobre a camada de IA) | Precisamos de controle de permissões, créditos, aprovações, memória e eventos — nenhum framework entrega isso alinhado ao nosso domínio | LangGraph, CrewAI (Python; acoplamento) |
| Ferramentas de agentes | Registro de *tools* tipadas (Zod) + compatibilidade **MCP** | Novos agentes reutilizam ferramentas; MCP abre integrações externas | — |
| Mídia | **FFmpeg** nos workers; **Remotion** para composição programática de Shorts (avaliar licença comercial) | Montagem de cenas, legendas, cortes 9:16 | Editor próprio sobre FFmpeg |
| Voz / imagem / vídeo IA | Adaptadores (`TTSProvider`, `ImageProvider`, `VideoProvider`) | Provedores definidos no bloco correspondente, após checar API, custo e termos | — |
| Telegram | **grammY** (Bot API oficial, webhooks) | Bot API é pública e gratuita; webhook na API | Telegraf |
| Pagamentos | **Stripe** (assinaturas + compra de créditos, webhooks) | Assinaturas e cobrança por uso; ledger de créditos é nosso | Mercado Pago / Asaas (avaliar para Brasil/Pix) |
| Desktop | **Tauri 2** envolvendo o app web | Binário leve, seguro, reaproveita 100% do front; acesso a arquivos locais para mídia | Electron (mais pesado) |
| Extensão de navegador | **WXT (Manifest V3) + React** usando `packages/ui` e `packages/contracts` | Chrome/Edge/Firefox com um só código; fala com a API autenticada | Plasmo |
| Logs / observabilidade | **pino** (JSON estruturado) + **OpenTelemetry** + **Sentry** | Correlação por `request_id`/`run_id` da web ao worker | — |
| Testes | **Vitest** (unidade/integração), **Playwright** (E2E), Testcontainers/Supabase local para banco | Testes de RLS e de módulos reais | Jest |
| CI/CD | **GitHub Actions** (lint, typecheck, testes, migrações) | — | — |
| Hospedagem sugerida | Web: Vercel · API/Workers/Redis: Railway ou Fly.io · DB: Supabase Cloud | Escala independente de web, API e workers | Tudo em um VPS (início barato) |

---

## 2. Estrutura de pastas

```
seo-master/
├─ apps/
│  ├─ web/              # Next.js — central de comando, Agent Canvas, editor de Shorts
│  ├─ api/              # Fastify + tRPC/REST — entrada única de requisições e webhooks
│  ├─ worker/           # Consumidores BullMQ — agentes, mídia, sync de métricas
│  ├─ desktop/          # Tauri 2 — embala o web + recursos nativos
│  └─ extension/        # WXT — extensão (SpySEO no YouTube, captura de ideias)
│
├─ packages/
│  ├─ contracts/        # Schemas Zod + tipos: entidades, DTOs, eventos, permissões
│  ├─ db/               # Schema Drizzle, migrações, políticas RLS, seeds
│  ├─ core/             # Kernel: tenancy, permissões, contexto, créditos, auditoria, erros
│  ├─ events/           # Barramento de eventos de domínio (outbox + Realtime)
│  ├─ queue/            # Interface JobQueue + implementação BullMQ
│  ├─ ai/               # Registro de provedores/modelos, roteamento, medição de uso
│  ├─ agents/           # Runtime de agentes, Sigma (orquestrador), tools, memória
│  ├─ integrations/     # Adaptadores externos: youtube, telegram, tts, image, video, storage, billing
│  ├─ ui/               # Design system compartilhado (web, desktop, extensão)
│  ├─ logger/           # pino + OpenTelemetry
│  └─ config/           # tsconfig, eslint, env (validação Zod por ambiente)
│
├─ modules/             # Domínio do produto — um diretório por módulo
│  ├─ workspaces/       #   negócio, membros, papéis
│  ├─ channels/         #   canais do YouTube conectados
│  ├─ ideas/            #   (Bloco seguinte)
│  ├─ projects/
│  ├─ conversations/
│  ├─ agent-studio/     #   criar/contratar agentes, equipes
│  ├─ canvas/
│  ├─ shorts/
│  ├─ metrics/
│  ├─ spyseo/
│  ├─ planner/          #   tarefas e agenda
│  ├─ telegram/
│  ├─ billing/          #   assinaturas e créditos
│  └─ admin/
│
├─ docs/                # Arquitetura, ADRs (decisões), guias por módulo
├─ supabase/            # Config local do Supabase (CLI)
└─ .github/workflows/
```

### Anatomia de um módulo (contrato para todo módulo novo)

```
modules/<nome>/
├─ manifest.ts      # id, versão, dependências, permissões que declara, eventos que emite/consome
├─ schema.ts        # tabelas Drizzle do módulo (exportadas para packages/db)
├─ service.ts       # regras de negócio (única porta de escrita no domínio do módulo)
├─ router.ts        # endpoints tRPC/REST
├─ jobs.ts          # handlers de fila
├─ events.ts        # assinaturas de eventos de outros módulos
├─ tools.ts         # ferramentas que este módulo oferece aos agentes
├─ ui/              # telas/componentes do módulo (consumidos pelo apps/web)
└─ __tests__/
```

A API e o worker **carregam os manifests** e registram rotas, jobs, eventos e tools automaticamente. Adicionar um módulo = criar a pasta e registrar o manifest. Regra de dependência (verificada por lint): módulos não importam o `service` de outro módulo — usam contratos, eventos ou a API pública que o módulo exporta.

---

## 3. Arquitetura do frontend e backend

```
 ┌──────────── Clientes ────────────┐
 │ Web (Next.js) · Desktop (Tauri)  │
 │ Extensão (WXT) · Telegram (bot)  │
 └───────┬──────────────▲───────────┘
         │ tRPC/REST    │ Realtime (Supabase) + SSE
 ┌───────▼──────────────┴───────────┐
 │ API (Fastify)                    │
 │ auth → tenancy → permissões →    │
 │ validação Zod → service do módulo│
 └───────┬──────────────┬───────────┘
         │ enfileira    │ grava + outbox de eventos
 ┌───────▼────────┐  ┌──▼────────────────────────┐
 │ Redis/BullMQ   │  │ Postgres (RLS, pgvector)  │
 └───────┬────────┘  └──▲────────────────────────┘
 ┌───────▼──────────────┴───────────┐
 │ Workers                           │
 │ agent-runs · media · sync · mail  │
 └───────┬──────────────────────────┘
         │ adaptadores
   IA (Anthropic, OpenAI, …) · YouTube APIs · TTS · Storage · Stripe · Telegram
```

### Frontend
- **Shell da central de comando**: seletor de workspace e canal (define o contexto de todas as telas), navegação por módulos, paleta de comandos, notificações em tempo real.
- Páginas em `apps/web/app/(app)/[workspace]/[channel]/...`; cada módulo entrega suas telas em `modules/<x>/ui`.
- Nenhuma chamada a provedores externos no cliente: tudo passa pela API.
- Streaming de respostas de agentes via SSE; estado de execuções e Canvas via Realtime.

### Backend
- **Pipeline de requisição**: autenticação (JWT Supabase) → resolução de tenant (`workspace_id`, `channel_id`) → checagem de permissão (`core/permissions`) → validação → service → resposta.
- **Outbox de eventos**: a mesma transação que grava o dado grava o evento (`domain_events`); um publicador entrega para assinantes internos e para o Realtime. Garante que Canvas, Telegram, métricas e histórico nunca percam um acontecimento.
- **Workers por fila**: `agent-runs` (passos de agentes), `media` (vídeo/imagem/áudio, alta CPU, escala separada), `sync` (métricas do YouTube, agendado), `notifications`.
- **Créditos**: antes de um job caro, `core/credits` *reserva* o custo estimado; ao fim, *liquida* o real; em falha, *estorna*.

### Sistema de agentes (`packages/agents`)
- **Definição de agente** (dados, não código): papel, instruções, modelo/provedor preferido, tools permitidas, escopos de contexto, nível de autonomia (sugere · executa com aprovação · executa sozinho), limite de créditos.
- Tipos: *nativos* (criados pela plataforma), *personalizados* (do usuário), *contratados* (de um catálogo/marketplace) — todos o mesmo formato.
- **Equipe**: conjunto de agentes + papéis + regras de colaboração.
- **Sigma Agent**: orquestrador. Recebe um objetivo → planeja (grafo de tarefas) → delega a agentes da equipe → consolida resultados → pede aprovação nos pontos marcados. Cada etapa vira `run_step`, emite eventos e aparece no Canvas.
- **Comunicação entre agentes**: mensagens estruturadas registradas no banco (nunca chamadas diretas opacas), com o contexto filtrado pelas permissões do agente destinatário.
- **Memória**: curto prazo (thread da execução), longo prazo (bibliotecas de conhecimento com pgvector, escopo por workspace/canal/projeto).

---

## 4. Modelo inicial do banco de dados

Convenções: `id uuid`, `created_at`, `updated_at`, `deleted_at` (soft delete onde fizer sentido), `workspace_id` em toda tabela de negócio, `metadata jsonb` só para dados realmente variáveis.

### Identidade e tenancy
| Tabela | Campos principais |
|---|---|
| `profiles` | id (= auth.users.id), nome, avatar, idioma, fuso |
| `workspaces` | id, nome, slug, owner_id, plano_atual |
| `workspace_members` | workspace_id, user_id, role (owner/admin/editor/viewer) |
| `channels` | id, workspace_id, youtube_channel_id, título, nicho, idioma, status_conexão |
| `channel_members` | channel_id, user_id, role (restrição opcional por canal) |
| `oauth_connections` | id, workspace_id, provider (google/telegram/…), conta externa, tokens **criptografados**, scopes, expira_em |

### Trabalho
| Tabela | Campos principais |
|---|---|
| `ideas` | workspace_id, channel_id?, título, descrição, origem (usuário/agente/spyseo/telegram), status, score |
| `projects` | workspace_id, channel_id, idea_id?, nome, objetivo, status, prazo |
| `tasks` | project_id, título, status, responsável (usuário **ou** agente), depende_de[], prazo, prioridade |
| `calendar_events` | workspace_id, channel_id?, project_id?, tipo (publicação/gravação/reunião), início, fim |
| `conversations` | workspace_id, project_id?, channel_id?, tipo (chat/sigma/equipe/telegram), título |
| `messages` | conversation_id, autor_tipo (user/agent/system), autor_id, conteúdo (jsonb: texto, anexos, tool calls), tokens |

### Agentes
| Tabela | Campos principais |
|---|---|
| `agent_definitions` | workspace_id? (null = catálogo global), slug, nome, tipo (nativo/personalizado/contratado), instruções, modelo_preferido, tools[], autonomia, versão |
| `agent_installs` | workspace_id, agent_definition_id, configuração, limites de crédito, status (agentes contratados/ativados) |
| `teams` | workspace_id, project_id?, nome, coordenador (Sigma) |
| `team_members` | team_id, agent_install_id, papel |
| `agent_permissions` | agent_install_id, recurso (channel/project/library), escopo (read/write), concedido_por |
| `runs` | workspace_id, project_id?, team_id?, iniciado_por, objetivo, status (queued/running/awaiting_approval/succeeded/failed/cancelled), custo_créditos |
| `run_steps` | run_id, parent_step_id?, agent_install_id, tipo (plan/llm/tool/handoff/approval), entrada, saída, status, provedor, modelo, tokens, duração, erro |
| `approvals` | run_step_id, solicitado_a, decisão, comentário, decidido_em |

### Conteúdo, arquivos e conhecimento
| Tabela | Campos principais |
|---|---|
| `files` | workspace_id, channel_id?, project_id?, bucket, caminho, mime, tamanho, origem (upload/gerado), checksum |
| `content_items` | project_id, tipo (short/vídeo/roteiro/cena/narração/thumbnail), status, versão_atual |
| `content_versions` | content_item_id, número, dados (jsonb), file_ids[], criado_por (user/agente) |
| `knowledge_libraries` | workspace_id, channel_id?, nome, escopo |
| `knowledge_documents` | library_id, file_id?, título, status_indexação |
| `knowledge_chunks` | document_id, conteúdo, embedding `vector`, metadados |

### Métricas e concorrência
| Tabela | Campos principais |
|---|---|
| `channel_metrics_daily` | channel_id, data, views, inscritos, watch_time, receita?, … (particionada por data) |
| `video_metrics_daily` | channel_id, youtube_video_id, data, views, CTR, retenção, … |
| `competitors` | workspace_id, channel_id (o nosso), youtube_channel_id (o deles), notas |
| `competitor_snapshots` | competitor_id, data, dados públicos coletados via API oficial |

### Negócio, uso e auditoria
| Tabela | Campos principais |
|---|---|
| `plans` | código, nome, limites (jsonb), créditos_mensais, preço |
| `subscriptions` | workspace_id, plan_id, status, período, provider_ref (Stripe) |
| `credit_ledger` | workspace_id, delta (+/−), motivo (assinatura/compra/consumo/estorno/reserva), ref (run_id/job_id), saldo_após — **ledger imutável**, saldo é derivado |
| `usage_events` | workspace_id, provedor, modelo, unidade (tokens/segundos/imagens), quantidade, custo_real, run_step_id |
| `settings` | escopo (user/workspace/channel), chave, valor jsonb |
| `domain_events` | workspace_id, tipo, agregado, payload, publicado_em (outbox) |
| `audit_log` | workspace_id, ator (user/agent/system), ação, alvo, antes/depois, ip |
| `jobs` | workspace_id, fila, tipo, status, progresso, resultado, tentativas (espelho consultável da fila) |

### Isolamento
- **RLS em todas as tabelas de negócio**: acesso só se o usuário é membro do `workspace_id`; em tabelas com `channel_id`, também verifica a restrição por canal quando existir.
- Funções auxiliares `is_workspace_member(ws)` / `has_channel_access(ch)` como `security definer` com índices em `(workspace_id, user_id)`.
- O backend usa a *service role* **apenas** em workers e sempre filtrando por `workspace_id` explicitamente (dupla barreira: app + banco).
- Testes automatizados de RLS: usuário A nunca lê/grava dados do workspace B.

---

## 5. Estratégia de segurança

- **Segredos**: chaves de IA, YouTube, Stripe, Telegram só no backend (variáveis de ambiente validadas por Zod; em produção, gerenciador de segredos do host). Nenhuma variável sensível com prefixo `NEXT_PUBLIC_`. Verificação de segredos no CI (gitleaks).
- **Tokens OAuth de usuários**: criptografia em repouso (AES-256-GCM com chave fora do banco, ou Supabase Vault), refresh no backend, revogação ao desconectar.
- **Autorização em camadas**: papel no workspace → acesso ao canal → permissão do agente → política de autonomia. Checada na API e reforçada pelo RLS.
- **Agentes seguros**: tools com allowlist por agente; ações destrutivas/externas (publicar vídeo, apagar, gastar acima do limite, enviar mensagem) exigem aprovação conforme configuração; limite de passos, tempo e créditos por execução; conteúdo externo (páginas, comentários, transcrições) tratado como dado, nunca como instrução (mitigação de prompt injection).
- **Entrada e arquivos**: validação Zod em toda borda; upload por URL assinada com limite de tamanho/tipo; varredura de tipo real do arquivo.
- **Webhooks** (Stripe, Telegram): verificação de assinatura/secret token, idempotência por id do evento.
- **Abuso e custo**: rate limit por usuário/workspace/IP (Redis); teto de gasto diário por workspace.
- **Auditoria**: `audit_log` para ações sensíveis de usuários e agentes.
- **LGPD**: exportação e exclusão de dados por workspace; mínimo de dados pessoais; logs sem conteúdo sensível.
- **Desktop/extensão**: Tauri com allowlist de comandos e CSP; extensão MV3 com permissões mínimas e token de sessão curto.

---

## 6. Estratégia de escalabilidade

- **Escala independente por papel**: web (serverless/edge), API (horizontal, sem estado), workers separados por fila — `media` em máquinas com mais CPU/RAM, `agent-runs` limitado por concorrência e por limite de taxa de cada provedor de IA.
- **Filas com prioridade e concorrência por workspace** (evita que um cliente monopolize os workers); retry com backoff; dead-letter queue.
- **Banco**: índices compostos começando por `workspace_id`; particionamento por data em métricas e eventos; pool de conexões (Supavisor); réplica de leitura para analytics quando necessário.
- **Cache**: Redis para respostas das APIs do YouTube (economia de cota), sessões de rate limit e resultados caros.
- **Arquivos**: vídeos/imagens direto do cliente para o storage via URL assinada; entrega por CDN.
- **IA**: roteamento por custo/qualidade/disponibilidade, fallback entre provedores, cache de prompts quando o provedor suporta, saídas estruturadas para reduzir retrabalho.
- **Estado atual (Bloco 34)**: implantação de referência com **uma instância** da API (arquivos em disco local em `DATA_DIR`, filas e cache em processo); `GET /api/health` e `GET /api/ready` para o balanceador/orquestrador. Escalar horizontalmente exige o adaptador S3 e filas externas — ver `docs/IMPLANTACAO.md`.
- **Evolução**: módulos com fronteiras e eventos permitem extrair um serviço (ex.: `media`) sem reescrita; `JobQueue` permite migrar para Temporal se os workflows de agentes crescerem em complexidade.

---

## 7. Dependências técnicas e integrações (a verificar antes de implementar)

### Contas/infra necessárias
Supabase (projeto + CLI) · Redis gerenciado (Upstash/Railway) · Google Cloud (projeto, tela de consentimento OAuth) · conta Anthropic e demais provedores de IA escolhidos · bot do Telegram (BotFather) · Stripe (ou alternativa nacional) · Sentry · GitHub.

### Observações de integração (confirmar na documentação oficial no momento de cada bloco)
| Serviço | O que existe oficialmente | Pontos de atenção |
|---|---|---|
| YouTube Data API v3 | Leitura de canais/vídeos/playlists, busca, upload, edição de metadados | Cota diária por projeto (padrão 10.000 unidades); busca e upload são caros em unidades; uploads de projetos não auditados ficam privados até aprovação do Google; escopos sensíveis exigem verificação do app |
| YouTube Analytics / Reporting API | Métricas do **próprio** canal autorizado | Não dá métricas privadas de concorrentes |
| SpySEO (concorrentes) | Apenas dados **públicos** via Data API | Sem scraping (viola os Termos do YouTube); limites de cota |
| Telegram Bot API | Pública e gratuita, webhooks | Limites de envio por chat; usuário precisa iniciar conversa com o bot |
| Provedores de IA (texto) | Anthropic, OpenAI, Google etc. | Custos por token, limites de taxa, políticas de uso |
| Voz / imagem / vídeo IA | Varia por fornecedor | Nem todos têm API pública ou licença comercial — avaliar caso a caso no bloco de Shorts/narração |
| Stripe | Assinaturas, uso, webhooks | Disponibilidade e métodos (Pix) no Brasil; considerar alternativa local |
| Remotion | Composição de vídeo em React | Licença paga para empresas acima de certo porte |

### Dependências entre camadas (ordem de construção)
`config/logger` → `contracts` → `db` (+RLS) → `core` (tenancy, permissões, créditos, auditoria) → `events` + `queue` → `ai` → `agents` → `integrations` → módulos.

---

## 8. Plano de fundação (Fase 0 — próximo passo após aprovação)

Escopo deliberadamente pequeno: preparar o terreno para todos os blocos sem construir módulos de produto.

1. Monorepo (pnpm + Turborepo), lint, typecheck, Vitest, CI no GitHub Actions.
2. `packages/config` com validação de ambiente (dev/staging/prod) e `.env.example`.
3. `packages/db`: schema das tabelas de identidade, tenancy, eventos, auditoria, settings, créditos; políticas RLS + testes de isolamento.
4. `packages/core`: contexto de tenant, permissões, ledger de créditos, erros padronizados.
5. `packages/events` (outbox) e `packages/queue` (BullMQ) com um job de exemplo ponta a ponta.
6. `packages/ai`: interface de provedor + adaptador Anthropic + registro de uso (sem features de produto).
7. `apps/api` com carregamento de manifests de módulos; `apps/worker`; `apps/web` com login, criação de workspace e shell da central de comando.
8. Módulos `workspaces` e `channels` (sem OAuth do YouTube ainda) como modelo de referência de módulo.
9. ADRs em `docs/adr/` registrando cada decisão desta proposta.

Desktop, extensão e todos os módulos de produto ficam para os blocos correspondentes — a estrutura já os comporta.
