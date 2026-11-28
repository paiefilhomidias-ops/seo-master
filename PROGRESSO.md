# SEO Master — Progresso do projeto

> Atualizado em 28/11/2026. Documento de referência rápida; detalhes técnicos em `docs/`.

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
| 8 | Agent Canvas | 🟡 Em andamento (início) |

**Testes:** 61 testes automatizados + 4 suítes E2E no navegador (Idea Studio, Sigma, Marketplace, Studio), todos passando (início do Bloco 8 incluído).

**Atenção:**
- **Sem chave da Anthropic neste ambiente.** Tudo foi verificado com um provedor de IA de teste (respostas roteirizadas marcadas "[teste]"). A qualidade real das respostas do Claude ainda não foi avaliada. Para ativar: variável `ANTHROPIC_API_KEY` no ambiente (ou em `apps/api/.env`).
- **O código está só em commits locais** (6 commits) — ainda não há repositório no GitHub. Se a sessão for encerrada sem enviar, o trabalho se perde.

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

### Bloco 8 — Agent Canvas (em andamento)
Já feito (testado e commitado):
- Tarefas do Sigma com **condição sim/não** (caminhos alternativos) e status "Pulada"; prazo opcional por tarefa.
- Condições avaliadas antes de qualquer aprovação; ramo não escolhido é pulado e a tarefa de junção executa.
- Proteção: tarefa cancelada durante a execução não é "revivida" pelo resultado tardio.
- Sinal de mudança de estado por projeto (base para atualizações em tempo real no Canvas).
- Comando `add_agent` no chat do Sigma (autoriza agente contratado no projeto).
- Migração `0009_task_conditions.sql`.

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
│     ├─ app/(platform)/        rotas: / (chat), ideias, sigma, agentes/*, design-system, [module] (em breve)
│     ├─ components/            sidebar, rotas cliente dos módulos, providers
│     └─ lib/modules.ts         registro de navegação dos módulos
├─ modules/
│  ├─ ideas/                    Idea Studio (service, routes, interview, prompts, ui/)
│  ├─ sigma/                    Sigma Agent (core, engine, runner, service, planner, policy, prompts, routes, ui/)
│  └─ agents/                   Marketplace + Studio + workflows (directory, service, studio, workflows, svg, ui/)
├─ packages/
│  ├─ ui/                       Design System (tokens, componentes, chat, ícones, theme.css)
│  ├─ contracts/                Schemas Zod compartilhados (ideas, sigma, agents, studio)
│  ├─ db/                       Esquema Drizzle, migrações 0000–0009, RLS
│  ├─ ai/                       Provedores de IA, catálogo de modelos, provedor de teste
│  ├─ agents/                   Catálogo de agentes, ferramentas, compilador de instruções, executor
│  ├─ billing/                  Planos e créditos
│  ├─ events/                   Despachante do outbox
│  └─ config/                   tsconfig base
├─ e2e/                         Testes de navegador (idea-studio, sigma, marketplace, studio)
└─ docs/
   ├─ ARQUITETURA.md, DESIGN-SYSTEM.md
   └─ modules/ (IDEA-STUDIO, SIGMA, MARKETPLACE, AGENT-STUDIO)
```

---

## O que ainda falta

### Bloco 8 — Agent Canvas (próximo passo)
- [x] Rodar os testes do Sigma após as mudanças de condições e commitar.
- [ ] Tabelas de layouts e modelos de fluxo (com RLS).
- [ ] Estado do Canvas por projeto: Sigma, agentes (avatar, especialidade, tarefa atual, estado real, progresso), cartões de tarefa, conexões.
- [ ] Painel de detalhes da tarefa e do agente (conversa, histórico, resultados, ferramentas, consumo, pausar/cancelar).
- [ ] Atualizações em tempo real (SSE) a partir do sinal de mudança; indicador "ao vivo" só quando conectado.
- [ ] Organização manual: arrastar, grupos/equipes, salvar layout (sem alterar execução).
- [ ] Edição do fluxo real (dependências, condições, redistribuição, nova tarefa) com confirmação e validação pelo Sigma.
- [ ] Comandos ao Sigma pelo Canvas.
- [ ] Modelos de fluxo reutilizáveis (salvar, duplicar, editar, aplicar com validação de agentes/ferramentas).
- [ ] Histórico visual de execuções (linha do tempo, agentes, problemas, resultado, duração, consumo).
- [ ] Testes, E2E e documentação.

### Pendências gerais
- [ ] Repositório no GitHub para enviar os commits.
- [ ] Configurar `ANTHROPIC_API_KEY` e avaliar a qualidade real das respostas.
- [ ] Autenticação real (Supabase Auth) e banco/armazenamento no Supabase.
- [ ] Definir valores reais de planos e créditos.
- [ ] Provedores de imagem, voz e vídeo (avatares fotorrealistas, narração, Shorts).
- [ ] Módulos ainda "em breve": Projetos, Shorts Studio, Equipes, Métricas, SpySEO, Canais (YouTube), Agenda, Telegram, Administração, SEO Knowledge Studio.
- [ ] Fila distribuída (BullMQ) e Supabase Realtime para rodar com vários servidores.
- [ ] Leitura de PDF nos arquivos de conhecimento dos agentes.
