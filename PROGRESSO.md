# SEO Master — Progresso do projeto

> Atualizado em 28/11/2026 (Bloco 27 concluído). Documento de referência rápida; detalhes técnicos em `docs/`.

## Situação geral

| Bloco | Módulo | Status |
|---|---|---|
| 1 | Identidade do projeto | ✅ Definido |
| 2 | Tecnologia e arquitetura | ✅ Planejado (`docs/ARQUITETURA.md`) |
| 3 | Identidade visual e Design System | ✅ Concluído |
| 4 | Idea Studio | ✅ Concluído |
| 5 | Sigma Agent | ✅ Concluído |
| 6 | Agent Marketplace | ✅ Concluído |
| 7 | AI Agent Studio | ✅ Concluído |
| 8 | Agent Canvas | ✅ Concluído |
| 9 | AI Teams (equipes de agentes) | ✅ Concluído |
| 10 | Shorts Architect | ✅ Concluído (com integrações externas pendentes) |
| 27 | Agent Core (infraestrutura central de agentes) | ✅ Concluído (só o Claude integrado como provedor) |
| 20 | Projects & AI Workspace | ⏭️ Próximo recomendado |

**Testes:** 88 testes automatizados + 8 suítes E2E no navegador (Idea Studio, Sigma, Marketplace, Studio, Canvas, Equipes, Shorts, Agent Core), todos passando após o Bloco 27.

**Atenção:**
- **Sem chave da Anthropic neste ambiente.** Tudo foi verificado com um provedor de IA de teste (respostas roteirizadas marcadas "[teste]"). A qualidade real das respostas do Claude ainda não foi avaliada. Para ativar: variável `ANTHROPIC_API_KEY` no ambiente (ou em `apps/api/.env`).
- **Processamento de vídeo** usa `ffmpeg`/`ffprobe` (com libx264, aac, libass) e fontes Inter instalados no servidor — requisito de produção.
- **Código no GitHub:** `paiefilhomidias-ops/seo-master`, branch `claude/kind-ritchie-pljtam` (ainda sem pull request para `main`).

---

## O que já foi feito

### Bloco 3 — Design System (`packages/ui`)
- Tokens centralizados (cores, tipografia, espaçamento, raios, sombras, animações); paleta padrão do Tailwind desligada.
- Logo (triângulo vermelho com triângulo branco interno) e slogan "Cresça o seu Império".
- Componentes: botões, cards, badges, campos, select acessível, diálogos, menus, abas, controle segmentado, barra de progresso, Markdown seguro, estados de carregamento/vazio/erro, AppShell com sidebar recolhível.
- Família de chat universal: `AIChatLayout`, `ChatSidebar`, `ChatHistory`, `ChatMessage`, `ChatComposer`, `AttachmentButton`, `ModelSelector`, `AgentSelector`, `VoiceControls`, `MessageActions`, `GenerationIndicator`.
- Vitrine em `/design-system`.

### Bloco 4 — Idea Studio (`modules/ideas`, rota `/ideias`)
- Entrevista conversacional (uma pergunta por vez) com painel de progresso.
- Briefing estruturado gerado pela IA, editável (salvamento automático com controle de versão), revisões pelo chat.
- Confirmação e envio ao Sigma (pacote completo e imutável: briefing, conversa, anexos, restrições).
- Histórico: continuar, duplicar, excluir, transformar ideia antiga em novo projeto. Anexos com verificação de tipo.

### Bloco 5 — Sigma Agent (`modules/sigma`, rota `/sigma`)
- Recebe briefings do Idea Studio por evento (outbox) ou projetos iniciados na conversa.
- Plano estruturado (etapas, tarefas, dependências, prioridades, critérios, estimativa de créditos) validado pelo código; editável.
- Seleção automática ou manual de agentes; autonomia assistida / semiautônoma / autônoma.
- Motor de execução: dependências, paralelismo (até 3), revisão de cada entrega pelo Sigma, até 2 revisões, novas tentativas em falhas, orçamento de tokens, consolidação verificada.
- Memória de projeto, individual de agentes e compartilhada; registro de atividades; retomada após reinício.
- Interface: chat + abas Plano, Execução, Entrega, Memória, Ajustes.

### Bloco 6 — Agent Marketplace (`modules/agents`, rotas `/agentes/...`)
- Cinco agentes oficiais com instruções reais: Script Agent, SEO Agent, Thumbnail Architect, Research Agent (pesquisa real na web com fontes verificadas), Shorts Architect.
- Contratação gratuita; uso consome créditos (`packages/billing`): 1 crédito = US$ 0,01 de custo de IA, plano Gratuito com 1.000 créditos/mês e até 10 agentes ativos (valores provisórios).
- Meus Agentes: ativar/desativar, autorizar em projetos, histórico de uso, consumo, conversa individual, instruções extras.
- Sigma usa somente agentes contratados, ativos e autorizados; recomenda contratações.

### Bloco 7 — AI Agent Studio (`/agentes/studio`)
- Criador simplificado (entrevista → configuração), configuração avançada (10 abas), importação/exportação.
- Identidade, personalidade, instruções estruturadas compiladas no prompt real, "Melhorar com IA".
- Modelos: Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 (Gemini listado como não integrado); modelo alternativo.
- Ferramentas com permissões (imagem, áudio e APIs marcadas "Em breve"), memória e arquivos de conhecimento, autonomia e limites de créditos.
- AI Profile Creator: avatares vetoriais (SVG) gerados por IA e sanitizados; upload de imagem própria.
- Ambiente de testes com avaliação automática; versões, restauração, duplicação, exclusão lógica, ativação.
- Workflows visuais executáveis (React Flow): entrada, agente, condição sim/não, saída, aprovação, critérios de conclusão.

### Bloco 8 — Agent Canvas (`modules/canvas`, rotas `/canvas`, `/canvas/:id`, `/canvas/modelos`)
Detalhes em `docs/modules/AGENT-CANVAS.md`.
- Sigma: tarefas com **condição sim/não** e status "Pulada", prazo opcional, proteção contra tarefa cancelada "revivida", comando `add_agent`, sinal de mudança por projeto; consumo agora é registrado **por tarefa** (`usage_events.task_key`) e também quando a tarefa é cancelada durante a execução.
- **Duas visões reais**: Fluxo de tarefas (cartões por dependência, estado, agente, condição, prazo, problemas; prévia do plano em rascunho) e Equipe (Sigma + agentes com avatar, especialidade, estado, tarefa atual, progresso; dependências entre agentes derivadas das tarefas).
- **Estados reais** de agentes e Sigma: Disponível, Aguardando tarefa, Planejando, Executando, Aguardando aprovação, Concluído, Com erro, Pausado — animação só com trabalho em andamento.
- **Painel de detalhes** (tarefa, agente e Sigma): objetivo, instruções, etapas concluídas/pendentes, resultados, decisões, problemas, próximas ações com botões reais (autorizar, aceitar, refazer com orientação/outro agente, cancelar, retomar), consumo, atividade, ferramentas e **conversa individual** do agente.
- **Tempo real por SSE** (`ChangeHub`); indicador "Ao vivo" só com conexão aberta, senão "Atualização periódica".
- **Organização**: arrastar, grupos com nome/cor (mover o grupo move os membros), salvar layout com versão, organizar automaticamente — nada disso altera a execução.
- **Edição do fluxo real**: conectar/desconectar tarefas, nova tarefa/etapa, redistribuir agente, condição, prazo, remover; resumo das mudanças → validação pelo Sigma → nova versão do plano que só vale após aprovação.
- **Comandos ao Sigma** pelo Canvas; pausar/retomar; aprovar plano e entrega.
- **Modelos de fluxo**: salvar do projeto, duplicar, editar no editor visual, excluir, aplicar com verificação de agentes/ferramentas e substituição de agentes indisponíveis.
- **Histórico de execuções**: uma por versão aprovada, com estado, duração, tarefas, agentes, problemas, resultado, consumo e linha do tempo.
- Banco: `canvas_layouts`, `flow_templates` (RLS por workspace), coluna `usage_events.task_key` — migrações `0010_canvas.sql` e `0011_canvas_rls.sql`.
- Design System: `ActionMenu` aceita gatilho com texto; novos ícones (Save, Group, Ungroup, History, LayoutTemplate, Radio, LayoutGrid).

**Arquivos criados (Bloco 8):** `modules/canvas/**` (derive, service, routes, manifest, ui/: CanvasBoard, CanvasHome, DetailPanel, FlowEditor, HistoryPanel, nodes, api; test/canvas.test.ts), `packages/contracts/src/canvas.ts`, `packages/db/migrations/0010_canvas.sql`, `0011_canvas_rls.sql`, `apps/web/components/CanvasRoutes.tsx`, `apps/web/app/(platform)/canvas/**`, `e2e/canvas.cjs`, `docs/modules/AGENT-CANVAS.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/billing/src/index.ts`, `packages/events/src/index.ts`, `packages/contracts/src/index.ts`, `packages/ui/src/icons.ts`, `packages/ui/src/components/Overlay.tsx`, `modules/sigma/src/{core,engine}.ts`, `apps/api/src/app.ts`, `apps/api/test/api.test.ts`, `apps/api/package.json`, `apps/web/{package.json,next.config.ts,lib/modules.ts}`, `docs/modules/SIGMA.md`, `e2e/README.md`.

### Bloco 9 — AI Teams (`modules/teams`, rotas `/equipes`, `/equipes/nova`, `/equipes/:id`)
Detalhes em `docs/modules/AI-TEAMS.md`.
- Equipes **compartilhadas** (vários projetos) e **exclusivas** (um projeto); nome, descrição, objetivo, acordos de trabalho, ícone e cor.
- Membros do Marketplace e do AI Agent Studio (só contratados), responsabilidades, ordem, **líder**; **“Sugerir com o Sigma”** (IA real, consome créditos, filtra agentes inventados).
- **Associação a projetos**: autoriza membros (Marketplace), põe o Sigma em seleção manual com a equipe e aplica a coordenação (automática / aprovar plano / aprovar cada etapa → autonomia).
- **Sigma coordena**: planejador recebe papéis, líder e acordos (tarefa final de integração do líder); cada agente recebe `<sua_equipe>` (Agent Core). Fila, paralelismo, revisões, conflitos, falhas e custos são os do Sigma — nenhum sistema paralelo.
- **Substituição com redistribuição** de tarefas; remoção bloqueada se houver trabalho sem substituto.
- **Pausar** (pausa segura dos projetos; Sigma não retoma com equipe pausada), **reativar** (retoma o que a pausa interrompeu), **arquivar/restaurar**, **duplicar**.
- Painel: agentes e responsabilidades, estado real agregado, progresso, consumo por agente, tarefas com dependências, pendências, projetos, contribuições e histórico; tempo real pelo SSE do Canvas.
- **Agent Canvas**: moldura da equipe e selo de líder na visão de equipe.
- Banco: `agent_teams`, `agent_team_members`, `project_teams`, `agent_team_events` (RLS) — migrações `0012_teams.sql`, `0013_teams_rls.sql`.

**Arquivos criados (Bloco 9):** `modules/teams/**` (context, service, routes, manifest, ui/: TeamsPages, TeamForm, api; test/teams.test.ts), `packages/contracts/src/teams.ts`, `packages/db/migrations/0012_teams.sql`, `0013_teams_rls.sql`, `apps/web/components/TeamsRoutes.tsx`, `apps/web/app/(platform)/equipes/**`, `e2e/teams.cjs`, `docs/modules/AI-TEAMS.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/{index,canvas}.ts`, `packages/agents/src/{types,executor}.ts`, `packages/ui/src/icons.ts`, `modules/sigma/src/{core,service,engine,prompts}.ts`, `modules/canvas/src/{derive,service}.ts`, `modules/canvas/src/ui/{nodes,CanvasBoard}.tsx`, `apps/api/src/app.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/api/package.json`, `apps/web/{package.json,next.config.ts,lib/modules.ts}`, `docs/modules/{SIGMA,AGENT-CANVAS}.md`, `e2e/README.md`.

### Bloco 10 — Shorts Architect (`modules/shorts`, rotas `/shorts`, `/shorts/pesquisa`, `/shorts/:id`)
Detalhes em `docs/modules/SHORTS-ARCHITECT.md`.
- **Pesquisa e ideias** com busca real na web (Research Agent ou Shorts Architect): oportunidades, ângulos, ganchos, fontes; “Criar Short desta ideia”.
- **Roteiro** por agente contratado: gerar, revisar com pedido, ajustar duração, ganchos alternativos, blocos (fala, visual, texto na tela, segundos).
- **Vídeos longos**: upload em streaming com declaração de direitos, medição real (ffprobe), legenda embutida extraída, SRT/VTT enviado, **cortes sugeridos pela IA a partir de quadros reais + transcrição** (áudio não analisado — registrado).
- **Montagem** com trilhas (vídeo/imagem, áudio, legendas), recorte 9:16 ajustável, esmaecer, zoom lento; **prévia vertical** fiel ao render.
- **Áudio**: áudio original, narração e música enviadas (início e volume).
- **Legendas**: do roteiro (estimadas) ou da transcrição (sincronizadas com a fala, remapeadas pelos cortes); edição de texto e tempos; estilos reutilizáveis.
- **SEO** a partir do conteúdo real, com verificação pelo código (termos sem respaldo, promessas enganosas, limites de título/hashtags).
- **Render real** MP4 1080×1920/720×1280 com ffmpeg em fila assíncrona: progresso, cancelamento, nova tentativa, retomada após reinício.
- **Revisão**: assistir ao render, pedir correção a agente, enviar, aprovar (exige render da versão atual) ou rejeitar; mudança no vídeo volta a rascunho. Nada é publicado automaticamente.
- **Exportação** MP4/SRT/metadados para publicação manual; **versões** com comparação e restauração; salvamento automático com controle de versão.
- **Integração**: agentes do Marketplace (Agent Core, créditos por agente), Sigma (projeto vinculado, arquivos do projeto, delegação via “Produzir no Shorts Architect” no Canvas, eventos na atividade).
- Banco: `shorts_projects`, `shorts_versions`, `shorts_media`, `shorts_jobs`, `shorts_research`, `caption_styles`, `shorts_events` (RLS) — migrações `0014`, `0015`.

**Arquivos criados (Bloco 10):** `modules/shorts/**` (media, captions, render, jobs, ai, service, routes; ui/: ShortsLibrary, ShortStudio, Preview, ScriptPanel, EditPanels, CaptionsPanel, PublishPanels, api; test/media.test.ts, shorts.test.ts), `packages/contracts/src/shorts.ts`, `packages/db/migrations/0014_shorts.sql`, `0015_shorts_rls.sql`, `apps/web/components/ShortsRoutes.tsx`, `apps/web/app/(platform)/shorts/**`, `e2e/shorts.cjs`, `e2e/fixtures/{aula-teste.mp4,aula-teste.srt,narracao-teste.mp3}`, `docs/modules/SHORTS-ARCHITECT.md`.
**Arquivos modificados (Bloco 10):** `packages/db/src/schema.ts`, `packages/contracts/src/index.ts`, `packages/agents/src/catalog.ts`, `packages/ui/src/icons.ts`, `apps/api/src/{app,storage}.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/api/package.json`, `apps/web/{package.json,next.config.ts,lib/modules.ts}`, `modules/canvas/src/ui/{DetailPanel,CanvasBoard}.tsx`, `e2e/README.md`.

### Bloco 27 — Agent Core (`packages/agent-core`, rota `/agentes/core`)
Detalhes em `docs/modules/AGENT-CORE.md`.
- **Execução única** (`AgentCore.execute`) para todos os módulos: Marketplace (chat), AI Agent Studio (testes e assistente), Workflows, Sigma (plano, tarefas, revisão, consolidação), Equipes (sugestão), Shorts Architect e Idea Studio. Nenhum módulo chama a IA ou cobra créditos diretamente.
- **Identidade e configuração**: agentes do Marketplace, próprios (Studio) e de sistema (Sigma, Idea Studio, assistente do Studio); registro de identidades com modelo, ferramentas, contexto, autonomia, limites e uso do dia.
- **Modelos**: escolha por agente contratado (principal + alternativo), configuração do agente ou padrão da plataforma; **disjuntor por provedor** (3 falhas → pausa crescente) com troca automática para o alternativo; cancelamento real (`AbortSignal`).
- **Provedores**: só o Claude é integrado; Gemini, ElevenLabs, Manus e NotebookLM aparecem como **não integrados**, com o motivo.
- **Falhas**: novas tentativas para erros transitórios, idempotência por tarefa/tentativa (sem execução nem cobrança duplicada), retomada após reinício, agentes alternativos, erros padronizados; nunca resultados fictícios.
- **Custos e monitoramento**: `agent_runs` registra cada execução (módulo, agente, modelo pedido/efetivo, tokens, créditos, custo estimado, duração, tentativas, erro); visão geral por módulo, agente, modelo e dia.
- **Memória** por escopo (compartilhada, do agente, do projeto, **da equipe**) com regras de visibilidade e permissões de contexto; criar, editar e remover pelo painel.
- **Comunicação estruturada** (`agent_comms`): resultado compartilhado, pedido de informação/revisão, problema, instrução do usuário; limite de encadeamento, deduplicação e entrega no contexto da próxima tarefa (sem laços). Usada pelo Sigma.
- **Tarefas individuais** (`agent_tasks`) com estados Aguardando, Na fila, Em execução, Aguardando aprovação, Pausada, Concluída, Falhou, Cancelada; autonomia **Manual/Assistido/Automático**; pausar, retomar, cancelar, pedir alterações; dependências e agente alternativo.
- **Segurança**: RLS por workspace, permissões no servidor, ferramentas checadas por agente, ações externas só com permissão declarada + aprovação, conteúdo externo tratado como dado não confiável, chaves só no servidor.
- Banco: `agent_runs`, `agent_comms`, `agent_tasks`; `memory_entries` ganhou escopo `team` — migrações `0016`, `0017`.

**Arquivos criados (Bloco 27):** `packages/agent-core/**` (errors, identity, execute, memory, comms, tasks, monitor, service, routes; test/core.test.ts), `packages/ai/src/registry.ts`, `packages/agents/src/{context,system}.ts`, `packages/contracts/src/core.ts`, `packages/db/migrations/0016_agent_core.sql`, `0017_agent_core_rls.sql`, `modules/agents/src/ui/core/{api.ts,CorePage.tsx,index.ts}`, `apps/web/app/(platform)/agentes/core/page.tsx`, `e2e/core.cjs`, `docs/modules/AGENT-CORE.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/{index,sigma,agents}.ts`, `packages/ai/src/{types,anthropic,fake,index}.ts`, `packages/agents/src/{executor,types,catalog,index}.ts`, `modules/agents/src/{directory,service,studio,workflows}.ts`, `modules/agents/src/ui/{shared,index}.tsx`, `modules/sigma/src/{core,service,engine}.ts`, `modules/sigma/test/sigma.test.ts`, `modules/ideas/src/service.ts`, `modules/shorts/src/service.ts`, `modules/teams/src/service.ts`, `apps/api/src/app.ts`, `apps/api/test/api.test.ts`, `apps/web/components/AgentsRoutes.tsx`, `package.json` dos módulos.

---

## Decisões importantes

### Identidade visual
| Item | Decisão |
|---|---|
| Fundo (preto da marca) | `#101010` (`ink-950`) |
| Superfícies (cinza-escuro da marca) | `#252525` (`ink-800`); painéis `#161616`, cards `#1C1C1C` |
| Vermelho da marca | `#D71920` — só para ação e destaque, nunca base de gradiente (verificado em teste) |
| Texto | Branco `#FFFFFF`; secundário `#B5B5B5`; terciário `#8F8F8F` |
| Gradientes | Apenas neutros (grafite), uso pontual |
| Fonte da interface | Inter (variável, auto-hospedada via Fontsource) |
| Fonte de marca | Playfair Display Italic (slogan e momentos de marca) |
| Ícones | Lucide, traço 1,75, conjunto curado em `@seo-master/ui/icons` |
| Tema | Escuro; foco com anel vermelho; respeita "reduzir movimento" |

### Stack
| Camada | Escolha |
|---|---|
| Linguagem / monorepo | TypeScript; pnpm workspaces + Turborepo |
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4, TanStack Query |
| Backend | Fastify 5, validação com Zod 4 |
| Banco | PostgreSQL (Supabase em produção; PGlite embarcado em desenvolvimento/testes), Drizzle ORM, **RLS por workspace** |
| IA | Camada própria de provedores; adaptador Anthropic (SDK oficial, saídas estruturadas, fallback de servidor, pesquisa web) |
| Agentes | Runtime próprio (`packages/agents`) com menor privilégio de contexto |
| Eventos | Outbox `domain_events` + despachante em processo |
| Grafos visuais | @xyflow/react (React Flow) |
| Testes | Vitest (unidade/integração), Playwright (E2E) |
| Autenticação | Modo de desenvolvimento com 2 usuários demo; Supabase Auth previsto (produção recusa o modo dev) |

### Princípios
- Um ecossistema integrado: módulos se comunicam por contratos (`packages/contracts`), eventos e o diretório central de agentes.
- Nada de IA simulada como se fosse real; recursos indisponíveis aparecem como "Em breve" ou "não integrado".
- Isolamento de dados garantido no banco (RLS) e na aplicação; segredos só no backend.
- Ações externas importantes sempre exigem aprovação.

---

## Estrutura de arquivos

```
seo-master/
├─ PROGRESSO.md                 ← este arquivo
├─ README.md
├─ apps/
│  ├─ api/                      Fastify: autenticação dev, arquivos, rotas dos módulos
│  │  ├─ src/ (app.ts, server.ts, auth.ts, files.ts, storage.ts, config.ts)
│  │  └─ test/ (api.test.ts, e2e-server.ts — servidor com IA de teste)
│  └─ web/                      Next.js
│     ├─ app/(platform)/        rotas: / (chat), ideias, sigma, agentes/* (inclui agentes/core), canvas/*, equipes/*, shorts/*, design-system, [module] (em breve)
│     ├─ components/            sidebar, rotas cliente dos módulos, providers
│     └─ lib/modules.ts         registro de navegação dos módulos
├─ modules/
│  ├─ ideas/                    Idea Studio (service, routes, interview, prompts, ui/)
│  ├─ sigma/                    Sigma Agent (core, engine, runner, service, planner, policy, prompts, routes, ui/)
│  ├─ canvas/                   Agent Canvas (derive, service, routes com SSE, ui/)
│  ├─ teams/                    AI Teams (context, service, routes, ui/)
│  ├─ shorts/                   Shorts Architect (media, captions, render ffmpeg, jobs, ai, service, routes, ui/)
│  └─ agents/                   Marketplace + Studio + workflows (directory, service, studio, workflows, svg, ui/)
├─ packages/
│  ├─ ui/                       Design System (tokens, componentes, chat, ícones, theme.css)
│  ├─ contracts/                Schemas Zod compartilhados (ideas, sigma, agents, studio)
│  ├─ db/                       Esquema Drizzle, migrações 0000–0017, RLS
│  ├─ ai/                       Provedores de IA, registro de provedores e saúde, catálogo de modelos, provedor de teste
│  ├─ agent-core/               Agent Core: execução única, execuções, memória, comunicação, tarefas, monitor, rotas /api/core
│  ├─ agents/                   Catálogo de agentes, agentes de sistema, contexto com orçamento, compilador de instruções, executor
│  ├─ billing/                  Planos e créditos
│  ├─ events/                   Despachante do outbox e ChangeHub (tempo real)
│  └─ config/                   tsconfig base
├─ e2e/                         Testes de navegador (idea-studio, sigma, marketplace, studio, canvas, teams, shorts, core) + fixtures de mídia
└─ docs/
   ├─ ARQUITETURA.md, DESIGN-SYSTEM.md
   └─ modules/ (IDEA-STUDIO, SIGMA, MARKETPLACE, AGENT-STUDIO, AGENT-CANVAS, AI-TEAMS, SHORTS-ARCHITECT, AGENT-CORE)
```

---

## O que ainda falta

### Próximo bloco recomendado: Bloco 20 — Projects & AI Workspace
Com o núcleo de agentes pronto (Fase 3), o próximo passo é dar aos agentes e equipes o contexto de
**projetos e canais**: projetos com tarefas e entregas, vínculo de equipes exclusivas, memória de
projeto/canal já suportada pelo Agent Core e o calendário editorial que Shorts e Sigma consomem.

### Pendências do Bloco 27
- [ ] Adaptadores e testes reais de outros provedores (Gemini, ElevenLabs; Manus/NotebookLM dependem de API oficial).
- [ ] Fila distribuída (BullMQ) para tarefas do Core e estado do disjuntor compartilhado entre servidores (hoje em processo).
- [ ] Painel administrativo multi‑workspace (Administração) e alertas de custo/limite.
- [ ] Memória de canal e bibliotecas (módulos Canais e SEO Knowledge Studio).
- [ ] Avaliar com o Claude real (sem chave neste ambiente): retentativas, alternativo e custos estimados.

### Pendências do Bloco 9
- [ ] Vínculo de equipes exclusivas a **canais** (depende do módulo Canais / Bloco 16).
- [x] Memória própria da equipe (Bloco 27: escopo `team` no Agent Core).
- [ ] Integração com Projects & AI Workspace, SEO Master Workspace, YouTube Analytics e SEO Knowledge Studio (módulos ainda não construídos).
- [ ] Revisão por pares automática entre agentes (hoje: tarefa de integração do líder + revisão do Sigma).

### Pendências do Bloco 10
- [ ] Transcrição automática do áudio (provedor de voz → texto) para legendas e análise da fala.
- [ ] Narração sintética e ElevenLabs Sentence Sync (Blocos 13 e 14).
- [ ] Geração de imagens/cenas e efeitos avançados (Visual Production Studio, Bloco 11).
- [ ] Publicação e agendamento via YouTube Data API (Blocos 19/29) — hoje, exportação para publicação manual.
- [ ] Integração com Projects & AI Workspace, SEO Master Workspace (calendário editorial) e YouTube Analytics.
- [ ] Fila distribuída (BullMQ) e armazenamento em nuvem para renders em produção.

### Pendências do Bloco 8 (melhorias futuras)
- [ ] Tempo real com várias instâncias (Supabase Realtime/Redis no lugar do `ChangeHub` em processo).
- [ ] Pausar/cancelar por agente (hoje: pausa do projeto e cancelamento por tarefa).
- [ ] Desfazer/refazer na edição do fluxo; edição de nomes de etapas existentes.
- [ ] Avaliar a experiência com IA real (sem chave neste ambiente).

### Pendências gerais
- [x] Repositório no GitHub (branch de desenvolvimento enviada; falta PR para `main`).
- [ ] Configurar `ANTHROPIC_API_KEY` e avaliar a qualidade real das respostas.
- [ ] Autenticação real (Supabase Auth) e banco/armazenamento no Supabase.
- [ ] Definir valores reais de planos e créditos.
- [ ] Provedores de imagem, voz e vídeo (avatares fotorrealistas, narração, Shorts).
- [ ] Módulos ainda "em breve": Projetos, Shorts Studio, Equipes, Métricas, SpySEO, Canais (YouTube), Agenda, Telegram, Administração, SEO Knowledge Studio.
- [ ] Fila distribuída (BullMQ) e Supabase Realtime para rodar com vários servidores.
- [ ] Leitura de PDF nos arquivos de conhecimento dos agentes.
