# SEO Master — Progresso do projeto

> Atualizado em 15/12/2026 (Bloco 33 — Testes, qualidade e QA concluído). Documento de referência rápida; detalhes técnicos em `docs/`.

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
| 20 | Projects & AI Workspace | ✅ Concluído (canais sem conexão com o YouTube) |
| 16 | Channel Architect (canais) | ✅ Concluído (YouTube Data API pronta para chave; Gemini/Analytics pendentes) |
| 11 | Visual Production Studio | ✅ Concluído: imagem (Fase 1) e vídeo (Fase 2); Gemini pronto para chave |
| 12 | VoiceScript Architect | ✅ Concluído (adaptação pelo Agent Core com aceite por alteração; pausas reais no Sentence Sync) |
| 14 | ElevenLabs Sentence Sync | ✅ Concluído (API oficial pronta para chave `ELEVENLABS_API_KEY`) |
| 13 | Voiceover Architect | ✅ Concluído (incorpora o Sentence Sync; mesma chave ElevenLabs) |
| 15 | Voiceover Review | ✅ Concluído (medição real com ffmpeg + STT ElevenLabs; correção com aprovação pelo Sentence Sync e VoiceScript; naturalidade não avaliada) |
| 17 | SEO Knowledge Studio | ✅ Concluído (nativo, sem NotebookLM; recuperação pelo Agent Core) |
| 18 | SpySEO | ✅ Concluído (YouTube Data API pronta para chave `YOUTUBE_API_KEY`; importa métricas do próprio canal do YouTube Analytics) |
| 19 | YouTube Analytics | ✅ Concluído (OAuth 2.0 + Data, Analytics e Reporting APIs; aguardando credenciais OAuth do Google) |
| 21 | SEO Master Workspace (tarefas, agenda, calendário editorial) | ✅ Concluído (avisos no app e no Telegram; e-mail não configurado) |
| 22 | Telegram AI (bot oficial) | ✅ Concluído (Bot API oficial pronta para `TELEGRAM_BOT_TOKEN`; não testado com o Telegram real) |
| 23 | Marketing AI + Admin Panel (administrador da plataforma) | ✅ Concluído (sem integração de pagamentos: receita, MRR e conversão aparecem como indisponíveis) |
| 24 | Desktop Automation (aplicativo desktop, extensão do navegador, aprovações) | ✅ MVP seguro concluído (sem instaladores assinados nem publicação na Chrome Web Store) |
| 25 | Plans & Credits (planos, carteira, pacotes, assinaturas, custos) | ✅ Concluído (Stripe oficial pronto para `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`; preços dos planos pagos a definir pelo administrador) |
| 26 | Admin Panel (administração da plataforma, níveis de acesso, recuperação após falhas) | ✅ Concluído (9 seções com dados reais; Manus sem integração oficial; cópias automáticas só no banco embarcado) |
| 28 | Segurança, privacidade e permissões (contas, sessões, aprovações, LGPD) | ✅ Concluído (login próprio por senha; e-mail via SMTP genérico a configurar; sem 2FA) |
| 29 | Integrações de IA (Claude, Gemini, Manus, ElevenLabs, YouTube; roteador por capacidade) | ✅ Concluído (adaptadores testados com transporte HTTP simulado no formato oficial; nenhuma chave real neste ambiente; NotebookLM pendente por falta de API de consulta) |
| 30 | Arquivos e armazenamento (gerenciador, validação real, segurança, versões, compartilhamento, espaço) | ✅ Concluído (disco local; S3 e OCR pendentes; antivírus ClamAV opcional por `CLAMAV_HOST`) |
| 31 | UX e navegação global (barra lateral, cabeçalho, pesquisa global, notificações, Dashboard, preferências) | ✅ Concluído (preferências e avisos salvos no servidor; busca no banco sensível a acentos) |
| 32 | Desempenho e escalabilidade | ✅ Concluído (medido antes/depois; RLS em conjunto, índices, streaming do chat, Admin › Desempenho; sem afirmação de capacidade em usuários) |
| 33 | Testes, qualidade e QA | ✅ Concluído (pipeline de 10 estágios com relatório, histórico e bloqueio de falha crítica; varredura de rotas/IDOR/proprietário; agentes um a um com respostas simuladas marcadas; integrações externas pendentes por falta de credenciais) |

**Testes:** 193 testes automatizados + 23 suítes E2E (Admin Panel, Plans & Credits com Stripe simulado, Idea Studio, Sigma, Marketplace, Studio, Canvas, Equipes, Shorts, Agent Core, Projects & AI Workspace, SEO Master Workspace, Channel Architect, Visual Studio com vídeo, Sentence Sync, Voiceover Architect, Knowledge Studio, SpySEO, YouTube Analytics, Telegram AI, Marketing AI, Desktop Automation com app desktop pela linha de comando e extensão no Chromium, app Electron), todos passando após o Bloco 25. No Bloco 26: 193 testes, typecheck de 30 pacotes e as suítes Admin Panel, Marketing AI, Plans & Credits, Telegram, Projects & AI Workspace, Agent Core, SpySEO e Idea Studio passando.

No Bloco 28: 221 testes automatizados (módulo de segurança 18, API 24 incluindo 10 de segurança com contas reais), typecheck de 31 pacotes, a nova suíte E2E de segurança (login por senha real) e a regressão de 23 suítes E2E passando (Analytics, Automação, Marketing AI, Telegram e Workspace ajustadas para confirmar o novo diálogo de aprovação; a do app Electron não foi executada neste bloco).

No Bloco 29: 237 testes automatizados em 27 pacotes (IA 20 com os adaptadores Gemini/Manus e o roteador; Agent Core 9 incluindo 3 com os adaptadores reais sobre HTTP simulado), typecheck de 31 pacotes, a suíte E2E do Admin Panel (modelos e capacidades, NotebookLM pendente, Manus sem chave, desativar/reativar o Gemini com auditoria) e a regressão de Plans & Credits, Agent Core, Studio, Sigma, Visual Studio e Sentence Sync.

No Bloco 30: 251 testes automatizados em 29 pacotes (motor de arquivos 9 com arquivos reais de cada formato, disfarces e segurança; API 26 incluindo 2 do fluxo completo de arquivos; módulo de arquivos 3), typecheck de 33 pacotes, a nova suíte E2E de Arquivos (16 etapas: envio em partes de 20 MB, arquivo disfarçado recusado, pré-visualizações reais, versões, compartilhamento entre contas, link com aprovação, lixeira e espaço) e a regressão de Projects & AI Workspace, Knowledge Studio e Telegram AI (que passaram a usar o mesmo motor de arquivos).

No Bloco 31: 258 testes automatizados em 29 pacotes (API 4 novos de navegação: relevância, pesquisa com isolamento, preferências parciais, atividades/dashboard; Workspace 1 de categorias e silenciamento de notificações; Design System 2 de tabelas Markdown), typecheck de todos os pacotes, build do web, a nova suíte E2E de navegação global (14 etapas, incluindo celular/tablet/notebook e teclado) e a regressão das 25 suítes E2E com servidor novo para cada uma (seletores ajustados aos novos nomes de módulos e ao menu de perfil no cabeçalho; a do app Electron não foi executada).

**Atenção:**
- **Login por senha é o padrão** (`AUTH_MODE=password`): cadastro em `/cadastro`, login em `/entrar`. `AUTH_MODE=dev` (usuários de demonstração) só em desenvolvimento — a API recusa em produção.
- **E-mail (SMTP genérico):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Sem eles, confirmação de e-mail e recuperação de senha aparecem como indisponíveis. O **proprietário só é reconhecido com e-mail confirmado**: sem SMTP, confirme pela linha de comando `pnpm --filter @seo-master/api account verify-email <e-mail>`.
- **Produção:** `NODE_ENV=production`, `APP_PUBLIC_URL` com https, `WEB_ORIGINS` com o domínio do site e `TRUST_PROXY` com o proxy reverso. Detalhes em `docs/SECURITY.md`.
- **Sem chave da Anthropic neste ambiente.** Tudo foi verificado com um provedor de IA de teste (respostas roteirizadas marcadas "[teste]"). A qualidade real das respostas do Claude ainda não foi avaliada. Para ativar: variável `ANTHROPIC_API_KEY` no ambiente (ou em `apps/api/.env`).
- **Gemini:** opcional, variável `GEMINI_API_KEY`. Texto, visão e PDF pelos modelos `gemini-3.8-flash` e `gemini-3.1-flash-lite`; imagens pelo `gemini-2.5-flash-image` (só ele gera imagens). Sem a chave, os modelos aparecem como indisponíveis e o Visual Studio usa só ilustração vetorial e envios.
- **Manus AI:** opcional, variável `MANUS_API_KEY` (API v2 oficial, tarefas de pesquisa de longa duração). Cobra em créditos próprios: sem tarifa em Planos › Custos ("Adicionar tarifa de créditos do Manus"), só a conta do proprietário pode usá-lo.
- **ElevenLabs (voz):** opcional, variável `ELEVENLABS_API_KEY`. Sem ela, o Sentence Sync prepara roteiro e frases, mas não gera áudio (a interface informa).
- **YouTube Data API:** opcional, variável `YOUTUBE_API_KEY` (dados públicos de canais na reformulação). Sem ela, o usuário informa os dados.
- **Telegram (bot):** opcional, `TELEGRAM_BOT_TOKEN` (@BotFather), `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_URL` (HTTPS), `TELEGRAM_WEBHOOK_SECRET` e `APP_PUBLIC_URL`. Sem token, a página Telegram AI mostra "pendente de configuração".
- **Pagamentos (Stripe):** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` e `APP_PUBLIC_URL`; webhook em `/api/plans/webhook/stripe` (eventos em `docs/modules/PLANS-CREDITS.md`). Sem as chaves, a compra aparece como indisponível. Conta do proprietário: `PLATFORM_OWNER_USER_ID` (UUID) + dono em `PLATFORM_ADMIN_EMAILS`.
- **Administradores da plataforma:** variável `PLATFORM_ADMIN_EMAILS` (e-mails separados por vírgula) define os donos do Admin Panel e do Marketing AI. Sem ela, ninguém acessa essas áreas. Outros níveis (administrador, operador, analista) só pela linha de comando do servidor: `pnpm --filter @seo-master/api admin:grant <e-mail> <nível>`; o proprietário ajusta permissões ou remove acesso no Admin Panel.
- **Arquivos:** pré-visualização usa `pdftoppm`/`pdftotext` (poppler), LibreOffice (`soffice`) e `ffmpeg`/`ffprobe` no servidor. Antivírus opcional: `CLAMAV_HOST`/`CLAMAV_PORT` (clamd); sem ele, só a verificação estrutural. Conteúdo em `DATA_DIR/uploads`.
- **Processamento de vídeo** usa `ffmpeg`/`ffprobe` (com libx264, aac, libass) e fontes Inter instalados no servidor — requisito de produção.
- **Código no GitHub:** `paiefilhomidias-ops/seo-master`, branch `claude/kind-ritchie-pljtam` (ainda sem pull request para `main`).

---

## O que já foi feito
### Bloco 34 — Implementação final, preparação e lançamento — `docs/IMPLANTACAO.md`, `docs/OPERACAO.md`, `docs/LANCAMENTO.md`
**Classificação: pronto para homologação.** Não é uma autorização de publicação: a decisão é exclusiva do proprietário.
- **Validação em Postgres real** (antes só PGlite, de conexão única): E2E completo com banco novo por suíte (`node scripts/qa/run.mjs --e2e=all --pg=<url>`), varredura de segurança com dono do banco **não-superusuário** (`QA_DATABASE_URL`) e teste de concorrência de créditos (`packages/billing/test/concurrency.pg.test.ts`, roda com `TEST_DATABASE_URL`).
- **Defeitos reais corrigidos:** corrida na idempotência dos créditos (migração `0062`, QA-011); `SET ROLE app_user` com dono não-superusuário no PG16 (migração `0061`, QA-012); `API_ORIGIN` do Next fixado no build (QA-013); exemplo de env de produção ignorado pelo git (QA-014); redirecionamento do visitante sem sessão (QA-015).
- **Infraestrutura:** `GET /api/health` (vivo) e `GET /api/ready` (banco + escrita em `DATA_DIR`, 503 se falhar); produção exige `DATABASE_URL` (Postgres) salvo `EMBEDDED_DB_IN_PRODUCTION=allow`; `Dockerfile`, `deploy/docker-compose.prod.yml`, `deploy/Caddyfile`, `deploy/.env.production.example`; `scripts/ops/{backup,restore}.sh` testados de ponta a ponta; `account-admin show`.
- **Primeiro uso:** `/bem-vindo` (página pública), `/comecar` (roteiro de primeiros passos calculado com dados reais do usuário: canal, projeto, agente contratado, conversa; opcionais Analytics, Knowledge e Telegram marcados "Indisponível neste servidor" quando não configurados), `/ajuda`, `/termos` e `/privacidade` **como rascunho** (sem preços nem condições comerciais).
- **Fluxos entre módulos:** 9 de 10 com evidência E2E/integração; Agent Studio → Core → Canvas coberto por partes (sem teste encadeado único).
- **Preparação da homologação** (`docs/HOMOLOGACAO.md`): overlay `deploy/docker-compose.homolog.yml`, proxy fechado `deploy/Caddyfile.homologacao` (senha HTTP Basic com hash bcrypt, `noindex`; webhooks e `/api/health|ready` liberados), `deploy/.env.homologacao.example`, `DEPLOY_STAGE=homologacao` (faixa "Homologação" na interface; a API não sobe com chave live do Stripe), `scripts/ops/preflight.mjs` (confere o arquivo de variáveis sem imprimir valores) e `scripts/ops/smoke.mjs` (teste pós-implantação: 19/19 com API em produção + Postgres + Caddy 2.10 real). Corrigido: compose de produção não era YAML válido (QA-016). Banco da homologação: Postgres 16 no próprio servidor (Ubuntu 24.04), só na rede interna; `deploy/postgres-init/01-dono-da-aplicacao.sh` cria o dono `seomaster` sem superusuário; serviço `backup` (`run --rm backup`). Verificado num PG16 novo: 63 migrações com esse dono, cadastro, login, rota com RLS, backup e restauração.

**Arquivos criados (Bloco 34):** `packages/db/migrations/0061_app_user_membership.sql`, `0062_credit_idempotency_race.sql`, `packages/billing/test/concurrency.pg.test.ts`, `apps/web/components/{OnboardingRoute,PublicPages}.tsx`, `apps/web/app/(platform)/comecar/page.tsx`, páginas públicas `bem-vindo`, `termos`, `privacidade`, `ajuda`, `apps/web/.env.example`, `e2e/onboarding.cjs`, `Dockerfile`, `.dockerignore`, `deploy/*`, `scripts/ops/{backup,restore}.sh`, `docs/{IMPLANTACAO,OPERACAO,LANCAMENTO}.md`.
**Arquivos modificados:** `apps/api/src/{app,config,navigation,account-admin}.ts`, `apps/api/.env.example`, `apps/api/test/{navigation,qa-sweep}.test.ts`, `packages/contracts/src/navigation.ts`, `packages/db/migrations/meta/_journal.json`, `modules/security/src/ui/{api.ts,ApprovalGate.tsx,AuthPages.tsx,index.ts}`, `apps/web/lib/{modules,nav}.ts`, `e2e/admin.cjs`, `scripts/qa/run.mjs`, `qa/issues.json`, `.gitignore`.

### Bloco 33 — Testes, qualidade e QA (`scripts/qa/run.mjs`, `qa/`, `.github/workflows/quality.yml`) — `docs/QA.md`
- **Pipeline em ordem** (formatação → análise estática → tipos → unitários → integração → interface E2E → segurança → build de produção → integrações externas → desempenho opcional); falha Crítica sem aprovação em `qa/waivers.json` encerra com erro e bloqueia a publicação (check obrigatório no GitHub).
- **Relatórios** em `qa/reports/<data>-<commit>/report.{json,md}` (executados, aprovados, falhas, pendentes, severidade, módulo, cobertura v8, integrações, comparação com a execução anterior) e histórico em `qa/history.jsonl`; `node scripts/qa/run.mjs compare A B`.
- **Varredura da API** (`apps/api/test/qa-sweep.test.ts`): todas as 700+ rotas sem sessão → 401; usuário comum com cabeçalhos/cookies forjados → 403 no Admin/Marketing; IDOR com recursos reais de 16 áreas (nenhum vazamento, nenhuma escrita aceita, nenhum 5xx); proprietário reconhecido só pelo servidor, ilimitado internamente, com custo externo registrado, e usuário comum sujeito a créditos (402).
- **Agentes um a um** (`packages/agent-core/test/agents-each.test.ts`): todos os agentes de sistema e do Marketplace — instruções, modelo, ferramentas autorizadas, registro, cobrança, repetição e falha; execuções simuladas marcadas com modelo/provedor `fake`.
- **Integrações externas** (`pnpm --filter @seo-master/api qa:integrations`): verificação oficial real; sem credencial = pendente (neste ambiente só o armazenamento local está aprovado).
- **Correções**: dono verificado antes do provedor de voz (QA-001), DELETE de estilo de legenda inexistente → 404 (QA-002), `ABUSE_DENIALS_PER_WINDOW` (QA-003), formatação (QA-004), nodemailer 7 → 10.6.0 sem vulnerabilidades (QA-006), `turbo run build` que falhava por ciclo de devDependency (QA-007), erro de hidratação no seletor de projetos (QA-008), E2E instável (QA-009) e diálogo "Nova tarefa" que reaproveitava os valores da tarefa anterior em máquinas lentas — achado só no GitHub Actions; mesma correção no motivo dos diálogos do Admin e no nome de modelo do Canvas (QA-010). Registro completo em `qa/issues.json`.

- **Execução final** (`qa/reports/2026-12-15T15-58-53-7e67cd4/`): 313 testes automatizados em 47 arquivos (64 unitários, 249 de integração, 0 falhas), 27 suítes E2E com 311 etapas, tipos e build aprovados, `pnpm audit --prod` sem vulnerabilidades, cobertura de linhas 50,6% (funções 35,4%); integrações externas pendentes (sem credenciais); E2E do Electron e desempenho não executados.
- **GitHub Actions** (workflow "Qualidade"): as execuções 49587743487 e 49592323024 bloquearam a publicação por 1 falha E2E (workspace-hub) que não ocorria localmente — causa real corrigida em QA-010, com teste de regressão. **Execução 49603449853 (commit f36a369): aprovada** — todos os estágios, 27 suítes E2E com 311 etapas e 0 falhas.

**Arquivos criados (Bloco 33):** `scripts/qa/run.mjs`, `qa/{issues,waivers}.json`, `qa/reports/`, `qa/history.jsonl`, `.github/workflows/quality.yml`, `apps/api/src/qa-integrations.ts`, `apps/api/test/qa-sweep.test.ts`, `packages/agent-core/test/agents-each.test.ts`, `docs/QA.md`.
**Arquivos modificados:** `apps/api/src/{app,config}.ts`, `apps/api/{package.json,.env.example}`, `modules/voice/src/{service,voiceover}.ts`, `modules/shorts/src/service.ts`, `modules/security/package.json`, `modules/admin/test/admin.test.ts`, `packages/ai/test/anthropic.test.ts`, `turbo.json`, `package.json`, `.gitignore`, 10 arquivos com linha em branco final, `modules/workspace/src/ui/ConversationView.tsx` (hidratação, QA-008), `e2e/automation.cjs` (QA-009), `modules/workspace/src/ui/hub/TaskPanel.tsx`, `modules/admin/src/ui/parts.tsx`, `modules/canvas/src/ui/CanvasBoard.tsx`, `e2e/workspace-hub.cjs` (QA-010).

### Bloco 32 — Desempenho e escalabilidade (`apps/api/src/{perf,performance}.ts`, `packages/db/src/monitor.ts`, Admin › Desempenho) — `docs/PERFORMANCE.md`
- **Medição reproduzível** (`apps/api/test/perf/bench.ts`): 200 projetos, 3.000 tarefas, chat com 5.000 mensagens, 16 requisições simultâneas; resultados em `docs/perf/baseline-{before,after}.json`. Ex.: dashboard p50 3,8 s → 0,85 s; chat longo 1,49 s → 0,17 s; painel do workspace 2,1 s → 0,34 s; não lidas 449 → 76 ms.
- **RLS em conjunto** (`0060`): políticas avaliam a lista de workspaces do usuário uma vez por consulta, com a mesma regra de acesso.
- **Índices** (`0059`): 174 chaves estrangeiras usadas em filtros e índices parciais (não lidas, anexos, gerando, tarefas); restam só colunas de autoria.
- **Consultas**: painel de tarefas agregado no SQL, contagens sem carregar listas, anexos sem ler o chat inteiro.
- **Chat**: streaming oficial do Claude com texto parcial salvo a cada 400 ms (sem sobreposição) e exibido com o indicador real; SDK com 1 retentativa (sem multiplicar as do Agent Core) e tempo limite.
- **Cache** só do nível de administrador (10 s, por usuário, invalidado nas alterações).
- **Admin › Desempenho**: rotas (p50/p95/p99, 5xx, volume/min), memória, CPU, event loop, consultas lentas (sem valores), pool, filas com estados reais e itens lentos, disco, banco, arquivos/lixeira, custos externos por provedor (proprietário separado), falhas e disponibilidade das integrações; zerar estatísticas auditado.
- **Proprietário**: continua isento de planos/créditos só pelo servidor; custo do provedor registrado; limites técnicos valem para todos.

**Arquivos criados (Bloco 32):** `apps/api/src/{perf,performance}.ts`, `apps/api/test/perf/bench.ts`, `packages/db/src/monitor.ts`, `packages/db/migrations/0059_perf_indexes.sql`, `0060_rls_set_based.sql`, `packages/ai/src/partial-json.ts`, `packages/ai/test/partial-json.test.ts`, `modules/admin/src/ui/SectionPerformance.tsx`, `docs/PERFORMANCE.md`, `docs/perf/baseline-{before,after}.json`.
**Arquivos modificados:** `apps/api/src/{app,config,navigation}.ts`, `apps/api/.env.example`, `packages/db/src/{client,index}.ts`, `packages/ai/src/{types,anthropic,fake}.ts`, `packages/ai/test/anthropic.test.ts`, `packages/agent-core/src/execute.ts`, `modules/workspace/src/{conversations,tasks,notifications,projects}.ts`, `modules/workspace/src/ui/ConversationView.tsx`, `modules/marketing/src/admins.ts`, `modules/admin/src/ui/{AdminHome,api}.ts*`, `e2e/admin.cjs`.

### Bloco 15 — Voiceover Review (`modules/voice`, rotas `/revisao-narracao`, `/revisao-narracao/:id`) — `docs/modules/VOICEOVER-REVIEW.md`
- **Análise real** de narrações do Voiceover Architect/Sentence Sync ou de arquivos enviados (MP3, WAV, M4A/AAC, OGG/Opus, WebM, FLAC; até 30 min/200 MB, validados com ffprobe): loudness EBU R128, pico, saturação, ruído, silêncios e pausas, silêncio digital (cortes), F0 (entonação e variação), envelope, palavras/min e articulação; transcrição pela ElevenLabs (STT oficial) alinhada ao roteiro (palavras trocadas e faltando por frase).
- **12 critérios** com estado ok/atenção/problema/**não avaliado** e a base de cada conclusão; naturalidade sempre "não avaliado" (sem modelo perceptivo); sem transcrição, pronúncia/articulação/ritmo por frase ficam "não avaliados" com o motivo. Notas apresentadas como não científicas nem absolutas.
- **Montagem do Sentence Sync frase a frase**: STT por versão de cada frase, posicionada pelo tempo real na montagem; o ponto de atenção aponta a frase exata.
- **Fila assíncrona** com estados reais e etapa atual, retomada ao reiniciar; falha de STT registrada sem inventar dados.
- **Relatório pelo Agent Core** (agente de sistema `voiceover-review`): avaliação geral, positivos, prioridades, sugestões por trecho e versão alternativa da frase quando cabe; validado no servidor. Sem Core, resumo automático identificado como tal.
- **Interface**: envio com progresso ou escolha do áudio do projeto, player, linha do tempo com forma de onda, pausas e marcadores clicáveis, trechos com tocar trecho, status (resolvido/ignorado), texto × narração, relatório com métricas e comparação, histórico de ações, lista por projeto; atalho no editor de narração.
- **Correção com aprovação**: regenerar só a frase (versão candidata → ouvir atual/nova → aprovar e substituir ou descartar; demais frases e versões anteriores intactas); aplicar versão alternativa ao texto da frase (com confirmação); enviar trechos ao VoiceScript como proposta pendente.
- **Nova análise** cria outra revisão ligada à anterior, com comparação; relatório `.md` e "Salvar no projeto" (arquivo novo).
- **Sigma**: ação `request_voice_review` pede a revisão da narração mais recente do projeto e recebe a nota `voice_review_ready`.
- Banco: `voice_reviews` com RLS por workspace — migrações `0057`, `0058`; áudio servido com Range só ao dono; original preservado.

**Arquivos criados (Bloco 15):** `packages/contracts/src/voicereview.ts`, `packages/db/migrations/0057_voiceover_review.sql`, `0058_voiceover_review_rls.sql`, `modules/voice/src/{review-audio,review-analysis,review,review-routes}.ts`, `modules/voice/src/ui/{review-api.ts,ReviewHome.tsx,ReviewEditor.tsx}`, `modules/voice/test/review.test.ts`, `apps/web/app/(platform)/revisao-narracao/{page,[id]/page}.tsx`, `e2e/voicereview.cjs`, `docs/modules/VOICEOVER-REVIEW.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/{index,sigma}.ts`, `packages/agents/src/system.ts`, `packages/agent-core/src/execute.ts`, `packages/ui/src/icons.ts`, `modules/voice/src/{index,voicescript}.ts`, `modules/voice/src/ui/{index.ts,VoiceEditor.tsx}`, `modules/sigma/src/{service,prompts}.ts`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/web/{lib/modules.ts,components/VoiceRoutes.tsx}`, `e2e/README.md`, `docs/modules/{SENTENCE-SYNC,VOICEOVER-ARCHITECT,VOICESCRIPT-ARCHITECT,AGENT-CORE}.md`.

### Bloco 12 — VoiceScript Architect (`modules/voice`, rotas `/voicescript`, `/voicescript/:id`) — `docs/modules/VOICESCRIPT-ARCHITECT.md`
- **Roteiros para narração** criados a partir de texto colado, documento (TXT, MD, SRT/VTT, DOCX) ou importados do Script Agent, Shorts Architect, AI Workspace, Sigma e Idea Studio; idioma (6), estilo (8: Cinematográfico, Documental, Conversacional, Dramático, Educativo, Épico, Jornalístico, Narrativo — cada um com orientação de contenção), intensidade e expressividade.
- **Adaptação pelo Agent Core** (agente de sistema `voicescript-architect`): análise por frase (ritmo, fluidez, transições, comprimento, clareza, repetições, pausas, ênfase, suspense, naturalidade, pronúncia) e alterações por trecho com tipo e motivo; o servidor valida escopo, sobreposição e parágrafos e remove marcações. Contexto automático: ideia, projeto, canal e diretrizes do Channel Architect, público, duração, instruções e pontos da revisão da narração.
- **Controle do usuário**: aceitar ou rejeitar cada alteração, pausa, ênfase, entonação e pronúncia; prévia; aplicar cria versão nova (o original é a v1 e nunca muda); pedir nova versão; adaptar só parágrafos escolhidos; ajustar pausa/ênfase/entonação por frase; edição manual; comparar quaisquer duas versões; restaurar; histórico de versões e adaptações.
- **Pausas só no formato que a voz suporta**: viram `pauseAfterMs` das frases no Sentence Sync; ênfase, entonação e pronúncia ficam como orientação e no "roteiro do narrador" — nada de SSML ou marcação no texto enviado à ElevenLabs.
- **Saídas**: copiar, baixar .txt/.md/roteiro do narrador, salvar nos arquivos do projeto, entregar ao Sigma (nota `voicescript_ready`), enviar ao Voiceover Architect ou gerar por frases (nova narração ou atualizar a vinculada). No editor de narração, "Revisar roteiro (VoiceScript)" traz de volta o texto editado e os pontos da revisão.
- Banco: `voice_scripts`, `voice_script_versions`, `voice_script_proposals` com RLS e chaves compostas por workspace — migrações `0055`, `0056`.

**Arquivos criados (Bloco 12):** `packages/contracts/src/voicescript.ts`, `packages/db/migrations/0055_voicescript_architect.sql`, `0056_voicescript_architect_rls.sql`, `modules/voice/src/{scriptdoc,voicescript,voicescript-routes}.ts`, `modules/voice/src/ui/{voicescript-api.ts,VoiceScriptHome.tsx,VoiceScriptEditor.tsx}`, `modules/voice/test/voicescript.test.ts`, `apps/web/app/(platform)/voicescript/{page,[id]/page}.tsx`, `e2e/voicescript.cjs`, `docs/modules/VOICESCRIPT-ARCHITECT.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/{index,voice}.ts`, `packages/agents/src/system.ts`, `packages/agent-core/src/execute.ts`, `packages/ui/src/icons.ts`, `modules/voice/src/{index,split}.ts`, `modules/voice/src/ui/{index.ts,shared.tsx,VoiceEditor.tsx}`, `apps/api/src/app.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/web/{lib/modules.ts,components/VoiceRoutes.tsx}`, `e2e/{voice.cjs,README.md}`, `docs/modules/{VOICEOVER-ARCHITECT,SENTENCE-SYNC,AGENT-CORE}.md`.

### Bloco 31 — UX e navegação global (`apps/web` shell, `apps/api/src/navigation.ts`, rotas `/painel`, `/busca`, `/conta?aba=preferencias`) — `docs/UX-NAVIGATION.md`
- **Barra lateral por categorias** (Início, Criação, Agentes e IA, Crescimento, Operação, Administração) com os 17 módulos pedidos, Favoritos, Projetos recentes, Chats recentes, página atual destacada, avisos reais por módulo e categorias recolhíveis salvas no servidor. Administração só para administradores (e validada na API); módulos desligados no Admin Panel somem.
- **Cabeçalho global**: título ou trilha da página, favorito, pesquisa (Ctrl/⌘+K), atividades em andamento, notificações, configurações e perfil (créditos ou "acesso ilimitado" do proprietário).
- **Pesquisa global** (`GET /api/nav/search`): projetos, conversas, agentes, equipes, tarefas, arquivos (inclusive conteúdo extraído), conhecimento, canais, vídeos e configurações; cada fonte com as permissões e o RLS do próprio módulo; filtro por categoria e ordenação por relevância ou data; paleta e página `/busca` (a busca avançada do Workspace segue em "Avançada").
- **Central de notificações** no cabeçalho com categorias, não lidas, marcar uma/todas, abrir o recurso, histórico e preferências; novos eventos reais: falha no processamento de arquivo, integração do YouTube Analytics desconectada e relatório periódico do SpySEO; categorias silenciadas respeitadas ao gravar (aprovações e segurança são obrigatórias).
- **Dashboard** (`/painel`) com dados reais (contagens, em andamento, projetos e conversas recentes, prazos, créditos, atalhos) e o slogan "Cresça o seu Império.".
- **Preferências por usuário** no servidor (`user_preferences` com RLS): categorias recolhidas, favoritos, recentes, notificações silenciadas, densidade e reduzir animações — em Minha conta › Preferências.
- **Trilhas** (`usePageMeta`) no espaço do projeto: Projetos › Projeto › Área › Conversa · Agente; painel da tarefa com ligações para projeto, agente, equipe, canal e conversa.
- **Estados padronizados** (`StateView`: processando, aguardando aprovação, indisponível, falha de integração, sucesso, sem resultados) e páginas de erro/404/carregamento — nunca tela em branco. Markdown dos chats com tabelas e links seguros.
- **Acessibilidade e responsividade**: "Pular para o conteúdo", foco visível, rótulos, Esc fecha painéis, `prefers-reduced-motion`; sem rolagem horizontal em 390/820/1280/1440 px.

**Arquivos criados (Bloco 31):** `packages/contracts/src/navigation.ts`, `packages/db/migrations/0053_ux_preferences.sql`, `0054_ux_preferences_rls.sql`, `apps/api/src/navigation.ts`, `apps/api/test/navigation.test.ts`, `packages/ui/src/components/PageMeta.tsx`, `apps/web/lib/nav.ts`, `apps/web/components/{GlobalHeader,CommandPalette,GlobalSearchPage,HomeDashboard,PreferencesPanel,ViewPreferences}.tsx`, `apps/web/app/(platform)/{painel/page,error,loading,not-found}.tsx`, `apps/web/app/{not-found,global-error}.tsx`, `e2e/navigation.cjs`, `docs/UX-NAVIGATION.md`.

### Bloco 30 — Arquivos e armazenamento (`packages/files`, `modules/files`, rotas `/arquivos` e `/compartilhado/[token]`) — `docs/FILES-STORAGE.md`
- **Motor único** (`@seo-master/files`, `FileCore`): todos os módulos (Projetos, Conversas, Tarefas, Knowledge Studio, Telegram, Automação, Agent Core) gravam e leem arquivos por ele; o banco guarda só metadados.
- **Tipo real conferido** (assinatura e estrutura, não a extensão) para PDF, DOC/DOCX, RTF, TXT, MD, XLS/XLSX, CSV, PPT/PPTX, PNG, JPG, WEBP, GIF, SVG, MP3, WAV, M4A, AAC, OGG, MP4, MOV, WEBM, ZIP e JSON; arquivos disfarçados são recusados com o motivo.
- **Segurança em camadas:** macros, PDF ativo, SVG ativo, ZIP perigoso (bomba, caminhos, executáveis, criptografia), EICAR e ClamAV opcional; arquivo bloqueado não abre, não baixa e não chega aos agentes. Conteúdo servido só pela API com `sandbox`/`nosniff`.
- **Envio** múltiplo com progresso, cancelamento e nova tentativa; acima de 16 MB em partes de 8 MB com retomada; duplicados detectados (SHA-256 no navegador e no servidor) e gravados uma vez; processamento assíncrono.
- **Pré-visualizações reais** (só com status Pronto): páginas renderizadas com zoom (PDF, Word, PowerPoint), tabelas (Excel/CSV), imagens com zoom, players de áudio/vídeo, texto/Markdown, lista de ZIP.
- **Organização:** pastas e subpastas, pastas de projeto, etiquetas, favoritos, busca (inclusive no texto), filtros, ordenação, lista/grade, recentes, compartilhados comigo.
- **Versões** com histórico, restauração (nova versão, nada sobrescrito) e comparação por texto; Knowledge Studio reindexa na nova versão e remove o índice na exclusão.
- **Compartilhamento** privado por padrão: concessão por conta (ver/baixar/editar dados, com validade; por pasta), links temporários (até 30 dias, com aprovação, revogáveis, contador de acessos).
- **Lixeira** (30 dias), restauração, exclusão definitiva e esvaziar com confirmação e aprovação (`file.purge`); retenção automática.
- **Espaço:** uso por plano (`storageMb`), conta do proprietário sem limite nem créditos (custos reais no Admin), capacidade física do servidor respeitada; painel com distribuição, maiores arquivos e histórico.
- **Agentes:** acesso dos agentes por arquivo e restrição a agentes específicos; conteúdo tratado como dado.

**Arquivos criados (Bloco 30):** `packages/files/` (`src/{zip,detect,scan,extract,process,diff,local,core,index}.ts`, `test/{fixtures,intake.test,core.test}.ts`), `modules/files/` (`src/{service,routes,index}.ts`, `src/ui/{api.ts,FileViewer.tsx,FileDetail.tsx,FilesHome.tsx,SharedLinkPage.tsx,index.ts}`), `packages/contracts/src/files.ts`, `packages/db/migrations/0051_file_storage.sql`, `0052_file_storage_rls.sql`, `apps/api/test/files.test.ts`, `apps/web/app/(platform)/arquivos/page.tsx`, `apps/web/app/compartilhado/[token]/page.tsx`, `apps/web/components/FilesRoutes.tsx`, `e2e/files.cjs`, `docs/FILES-STORAGE.md`.

### Bloco 29 — Integrações de IA (`packages/ai`, `packages/agent-core`, Admin › Integrações) — `docs/AI-INTEGRATIONS.md`
- **Catálogo com capacidades** (`packages/ai/src/models.ts`): cada modelo declara provedor, capacidades (texto, raciocínio, visão, PDF, pesquisa na web, saída estruturada), qualidade, velocidade e preço. Claude Opus/Sonnet/Haiku 5.5, Gemini 3.8 Flash e 3.1 Flash-Lite, Manus (longa duração). O Gemini de imagens fica separado e só ele aparece como "gera imagens".
- **Adaptadores reais** pelas APIs oficiais: `GeminiProvider` (REST `generateContent`, JSON Schema na resposta, nível de raciocínio, bloqueios de segurança tratados como recusa), `ManusProvider` (API v2: `task.create` com esquema de saída, acompanhamento por `task.detail`, resultado em `task.listMessages`, parada em `task.stop`; consumo em créditos do provedor registrado).
- **Roteador central** (`ProviderRouter`): escolhe o adaptador pelo modelo, confere capacidades e disponibilidade; só troca de provedor em falha temporária e para um modelo compatível. Escolha manual sem a capacidade exigida é recusada com explicação (nunca troca em silêncio).
- **Agent Core:** `resolveModel` substitui a checagem antiga; modelos cobrados em unidades próprias (Manus) exigem tarifa definida pelo administrador, exceto para a conta do proprietário (uso registrado com custo "a confirmar").
- **Uso:** `usage_events` ganha `provider_unit`/`provider_units` (migração 0050); tarifa nova com unidade "créditos do provedor".
- **Admin › Integrações:** categoria, API, autenticação, modelos com capacidades e disponibilidade, limites, custos, unidades consumidas em 30 dias; ativar/desativar Claude, Gemini, ElevenLabs e Manus com confirmação e motivo (registrado na auditoria); integração desativada não é testada nem usada. Chaves só mascaradas.
- **NotebookLM:** continua "não integrado" — a API do NotebookLM Enterprise não oferece consulta aos cadernos; o Knowledge Studio segue nativo.

### Bloco 28 — Segurança, privacidade e permissões (`modules/security`, rotas `/entrar`, `/cadastro`, `/recuperar-senha`, `/redefinir-senha`, `/verificar-email`, `/conta`)
Detalhes em `docs/SECURITY.md`. Todos os controles estão no servidor; a interface só conduz o fluxo.
- **Autenticação própria**: cadastro (aceite LGPD), login, logout, recuperação de senha (link de 1 h, encerra todas as sessões), confirmação de e-mail (24 h), troca de senha (encerra as outras sessões e avisa), sessões no servidor com cookie HttpOnly/SameSite/Secure e token guardado como hash (7 dias sem uso, 30 dias no total), lista de sessões e encerramento das outras, exclusão da conta com senha e frase.
- **Senhas**: scrypt com parâmetros autodescritivos; mínimo de 10 caracteres; recusa senhas comuns ou com o e-mail/nome.
- **Perfis**: proprietário identificado no backend (UUID ou e-mail **confirmado**; registrar o e-mail do dono não dá acesso), administradores só com as permissões concedidas, usuário comum só com os próprios dados (RLS), agentes só com ferramentas autorizadas (recusas viram eventos de segurança).
- **Operações sensíveis com aprovação** descrita pelo servidor (excluir projeto/arquivo/conversa, desconectar YouTube Analytics, desvincular Telegram, remover dispositivo, encerrar sessões, exportar dados, alterar administradores): 428 → confirmação (senha quando exigida) → execução de uso único, mesma ação e mesmo alvo, válida 15 min, resultado registrado. Diálogo global (`ApprovalGate`) sem mudar os módulos.
- **Proteções**: bloqueio **temporário** por força bruta (conta e IP), limite nas rotas de autenticação, CSRF (origem + SameSite), cabeçalhos de segurança/CSP/HSTS, monitor de abuso com pausa de 5 min, redirecionamento interno apenas.
- **Conversas privadas por padrão**, compartilhamento com o workspace pelo criador e histórico de acesso.
- **Privacidade (LGPD)** em Minha conta: dados guardados, exportação JSON (com aprovação, válida 48 h, só o titular baixa), política de retenção, exclusão da conta (mantém só registros fiscais por 5 anos e logs sem conteúdo); limpeza automática a cada 6 h, inclusive o conteúdo de arquivos na lixeira há 30 dias.
- **Minha conta**: perfil, segurança (senha, sessões, aprovações), atividade da conta, integrações conectadas (YouTube Analytics com escopos, Telegram, dispositivos) e dados e privacidade. Barra lateral com menu "Conta" (Minha conta / Sair) e aviso para confirmar o e-mail.
- Banco: migrações `0048_security.sql` e `0049_security_rls.sql` (9 tabelas novas; `users.email_verified_at`/`deleted_at`, `agent_conversations.visibility`, `files.purged_at`).

**Arquivos criados (Bloco 28):** `modules/security/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{crypto,mailer,limits,activity,errors,sessions,auth,approvals,privacy,http,routes,testing,index}.ts`, `src/ui/{api.ts,ApprovalGate.tsx,AuthPages.tsx,AccountHome.tsx,index.ts}`, `test/security.test.ts`), `packages/contracts/src/security.ts`, `packages/db/migrations/0048_security.sql`, `0049_security_rls.sql`, `apps/api/src/{sensitive,account,account-admin}.ts`, `apps/api/test/security.test.ts`, `apps/web/app/{entrar,cadastro,recuperar-senha,redefinir-senha,verificar-email}/page.tsx`, `apps/web/app/(platform)/conta/page.tsx`, `apps/web/components/AuthRoutes.tsx`, `e2e/security.cjs`, `docs/SECURITY.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{index,common,workspace}.ts`, `packages/agent-core/src/{execute,service}.ts`, `modules/workspace/src/{conversations,routes}.ts`, `modules/marketing/src/admins.ts`, `apps/api/{package.json,.env.example,src/app.ts,src/auth.ts,src/config.ts,src/storage.ts,test/api.test.ts,test/e2e-server.ts}`, `apps/web/{package.json,next.config.ts,components/Providers.tsx,components/PlatformSidebar.tsx,components/PlatformNotice.tsx}`, `e2e/{analytics.cjs,README.md}`, `README.md`, `pnpm-lock.yaml`, `PROGRESSO.md`.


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

### Bloco 20 — Projects & AI Workspace (`modules/workspace`, rotas `/`, `/chat/:id`, `/projetos`, `/projetos/:id`, `/busca`)
Detalhes em `docs/modules/PROJECTS-WORKSPACE.md`.
- **AI Workspace real no lugar do chat de demonstração** da página inicial: novo chat, escolha de modelo e agente (Assistente SEO Master, Sigma, agentes do Marketplace e próprios), colaboradores (agentes ou equipe inteira), anexos (texto, imagens e PDFs lidos pelo modelo), Markdown com blocos de código copiáveis, **geração assíncrona com indicador real e interrupção**, continuar resposta, tentar de novo, renomear, arquivar, busca no histórico e paginação.
- **Conversas unificadas**: o mesmo armazenamento das conversas do Marketplace; um componente de conversa (`ConversationView`) para o AI Workspace e para os chats dos projetos, montado sobre os componentes de chat do Design System.
- **Projetos** com espaço próprio e abas: Visão geral (com **análise do Sigma**: tarefas, agentes e equipes reais recomendados), Chats, Agentes (autorização de contexto), Equipes, Arquivos, Tarefas, Calendário, Histórico e Configurações (salvamento automático, acesso da IA ao contexto, modelo padrão, arquivar, excluir). Criar, editar, duplicar, arquivar, restaurar e excluir (com confirmação pelo nome).
- **Transferência de contexto**: vincular/mover/desvincular conversas e **transformar conversa em projeto** (dados sugeridos pela IA) preservando a mesma conversa — histórico, anexos, modelo, agentes, resultados —, levando os anexos para o projeto, autorizando os agentes e, opcionalmente, gravando um resumo na memória do projeto.
- **Arquivos**: envio em streaming até 500 MB com conferência de assinatura, visualização (imagem, PDF, vídeo/áudio com Range, texto), download, categorias, busca por nome e conteúdo, compartilhamento com agentes autorizados e **versões**.
- **Tarefas e agenda (SEO Master Workspace)**: prazos e horários, prioridade, progresso, agente responsável; delegar cria a tarefa do Agent Core vinculada (sem duplicar); agenda mensal com tarefas, tarefas de agentes, plano do Sigma e prazos de projetos.
- **Notificações** (sino na sidebar): aprovações e resultados de agentes, situação do Sigma, prazos de hoje/amanhã e atrasados.
- **Pesquisa global** (projetos, conversas, arquivos; filtros por canal, data, agente e categoria), projetos recentes, chats em andamento, cadastro de canais.
- Banco: `project_files`, `work_tasks`, `notifications`; `projects`, `agent_conversations`, `agent_messages` e `files` estendidos — migrações `0018`, `0019`.

**Arquivos criados (Bloco 20):** `modules/workspace/**` (deps, errors, context, conversations, projects, files, tasks, notifications, search, service, routes; ui/: api, shared, ConversationView, ConversationDialogs, ProjectsHome, ProjectPage, FilesPanel, TasksPanel, SearchAndNotifications; test/workspace.test.ts), `packages/contracts/src/workspace.ts`, `packages/db/migrations/0018_workspace.sql`, `0019_workspace_rls.sql`, `packages/ui/src/components/CodeBlock.tsx`, `apps/web/components/WorkspaceRoutes.tsx`, `apps/web/app/(platform)/{chat/[id],projetos,projetos/[id],busca}/page.tsx`, `e2e/workspace.cjs`, `docs/modules/PROJECTS-WORKSPACE.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/{index,core}.ts`, `packages/agents/src/system.ts` (Assistente SEO Master), `packages/agent-core/src/{execute,tasks,service}.ts` (modelo do usuário, eventos de tarefas), `packages/ui/src/{components/Markdown.tsx,icons.ts}`, `modules/sigma/src/{core,service}.ts` (criação de projeto, arquivos do projeto, evento de situação), `modules/agents/src/service.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/{app,files}.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/web/{app/(platform)/page.tsx,components/PlatformSidebar.tsx,lib/modules.ts,next.config.ts,package.json}`. **Removido:** `apps/web/components/HomeChat.tsx` (chat de demonstração).

### Bloco 16 — Channel Architect (`modules/channels`, rotas `/canais`, `/canais/:id`, `/canais/:id/arquiteto`, `/canais/:id/manual`)
Detalhes em `docs/modules/CHANNEL-ARCHITECT.md`.
- **Entrevista inteligente**: uma pergunta por vez, adaptada às respostas anteriores e ao que falta (14 tópicos); correções, respostas livres, pular tópicos, painel para editar respostas; salvamento a cada turno e retomada.
- **Assistente em 8 etapas**: início → entrevista → posicionamento → identidade visual → conteúdo → manual → revisão/aprovação → salvo. Cada etapa refeita com pedido do usuário; campos, paleta e tipografia editáveis.
- **Manual de Identidade do Canal** versionado (rascunho, aprovado, anteriores, descartados), exportação em Markdown e página para impressão/PDF; usar versão antiga como base.
- **Identidade visual**: direção (paleta, tipografia, elementos, thumbnails, referências) e peças vetoriais geradas pela IA (logo, foto de perfil, banner com área segura, modelo de thumbnail), variações, comparação, aprovação, upload próprio, **PNG real** via ffmpeg. Gemini/Visual Production Studio informados como não integrados.
- **Estratégia** (séries, categorias, formatos, ideias com gancho, longos, Shorts, frequência, plano editorial, evolução) e **comunicação/roteiro** (narração, linguagem, ritmo, estrutura, introduções, encerramentos, CTAs, o que evitar).
- **Reformular canal**: dados públicos pela **YouTube Data API v3** (oficial, com chave) ou informados; análise por elemento; decisões preservar/atualizar/substituir; **preservação garantida no código**; proposta só vale após aprovação.
- **Vários canais** isolados, troca de canal na página, agentes/equipes autorizados, projetos vinculados, histórico.
- **Diretrizes aos agentes pelo Agent Core** (`channelGuidelinesFor`): Sigma (tarefas e planejamento), tarefas do Core, chats dos projetos e Shorts — só para agentes autorizados no canal.
- Banco: `channel_sessions`, `channel_messages`, `channel_versions`, `channel_assets`, `channel_links`, `channel_events`; `channels` estendido — migrações `0020`, `0021`.

**Arquivos criados (Bloco 16):** `modules/channels/**` (errors, youtube, manual, prompts, service, routes; ui/: api, shared, ArchitectWizard, ChannelPages; test/channels.test.ts), `packages/contracts/src/channels.ts`, `packages/agent-core/src/channels.ts`, `packages/db/migrations/0020_channel_architect.sql`, `0021_channel_architect_rls.sql`, `apps/web/components/ChannelRoutes.tsx`, `apps/web/app/(platform)/canais/**`, `e2e/channels.cjs`, `docs/modules/CHANNEL-ARCHITECT.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/index.ts`, `packages/agents/src/{system,types,executor}.ts` (agente de sistema e seção `diretrizes_do_canal`), `packages/agent-core/src/{execute,tasks,index}.ts`, `modules/agents/src/svg.ts` (texto seguro), `modules/sigma/src/{engine,service}.ts`, `modules/workspace/src/context.ts`, `modules/shorts/src/service.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/{app,config}.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/README.md`.

### Bloco 11 — Visual Production Studio (`modules/visual`, rotas `/visual`, `/visual/recursos/:id`, `/visual/composicoes/:id`, `/visual/videos/:id`)
Detalhes em `docs/modules/VISUAL-STUDIO.md`. Fase 1 = edição visual de imagem; **Fase 2 = edição de vídeo (concluída)**.
- **Geração**: Gemini oficial (`gemini-2.5-flash-image`, com chave) e ilustração vetorial (Claude → SVG → PNG) com fundo transparente nativo; várias versões, fila assíncrona, cancelar/tentar de novo, custo real cobrado; diretrizes visuais do canal no prompt.
- **Asset Creator**: remover fundo por cor, recortar, escala, espelhar, pedir alterações à IA, histórico de versões (original preservado), exportar PNG/JPEG/WebP, enviar ao projeto.
- **Biblioteca**: busca, filtros (tipo, projeto, canal, arquivados), envio de imagens, renomear/metadados, duplicar, arquivar, excluir (protegido se em uso).
- **Scene Architect** (roteiro → cenas, reordenar, gerar elementos/cena, montar composição) e **Visual Director** (análise de consistência com as imagens reais).
- **Editor de composição**: camadas (ordem, visibilidade, bloqueio), arrastar/redimensionar, rotação, opacidade, recorte, espelho, plano e profundidade; salvamento automático com revisão; versões e restauração; **render real** no servidor (mesma matemática da prévia).
- **Profundidade/parallax**: pré-visualização animada e clipe MP4 real.
- **Fase 2 — vídeo**: linha do tempo com várias cenas (composições), duração arrastável, animações por camada com quadros-chave (posição, escala, rotação, opacidade, curvas) e predefinições, câmera/parallax por cena, 8 transições (xfade), faixas de narração/música/efeitos com corte, volume e fades, ajuste das cenas à narração, pré-visualização com áudio sincronizado, versões, exportação MP4 (H.264 + AAC) assíncrona, envio ao projeto, vídeo direto de uma proposta do Scene Architect.
- Banco: `visual_assets`, `visual_asset_versions`, `visual_jobs`, `visual_compositions`, `visual_composition_versions`, `visual_reports`, `visual_videos`, `visual_video_versions` — migrações `0022`–`0025`.

**Arquivos criados (Fase 2):** `modules/visual/src/{timeline,videoRender,video}.ts`, `modules/visual/src/ui/VideoEditor.tsx`, `packages/db/migrations/0024_visual_video.sql`, `0025_visual_video_rls.sql`, `apps/web/app/(platform)/visual/videos/[id]/page.tsx`, `e2e/fixtures/narracao-video.mp3`.
**Arquivos modificados (Fase 2):** `packages/db/src/schema.ts`, `packages/contracts/src/visual.ts`, `modules/visual/src/{service,routes,index}.ts`, `modules/visual/src/ui/{api,VisualHome,index}.ts(x)`, `modules/visual/test/visual.test.ts`, `apps/api/src/app.ts`, `apps/web/components/VisualRoutes.tsx`, `apps/web/lib/modules.ts`, `e2e/visual.cjs`, `e2e/channels.cjs` (espera pela troca de aba antes de trocar de canal), `docs/modules/VISUAL-STUDIO.md`.

**Arquivos criados (Bloco 11):** `modules/visual/**` (imaging, service, routes; ui/: api, VisualHome, CompositionEditor; test/visual.test.ts), `packages/ai/src/image.ts`, `packages/contracts/src/visual.ts`, `packages/db/migrations/0022_visual_studio.sql`, `0023_visual_studio_rls.sql`, `apps/web/components/VisualRoutes.tsx`, `apps/web/app/(platform)/visual/**`, `e2e/visual.cjs`, `e2e/fixtures/referencia.png`, `docs/modules/VISUAL-STUDIO.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/ai/src/{index,models,registry}.ts`, `packages/agents/src/system.ts`, `packages/agent-core/src/execute.ts`, `packages/agent-core/test/core.test.ts`, `packages/contracts/src/index.ts`, `packages/ui/src/icons.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/{app,config}.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/core.cjs`, `e2e/README.md`.

### Bloco 14 — ElevenLabs Sentence Sync (`modules/voice`, rotas `/narracao`, `/narracao/:id`)
Detalhes em `docs/modules/SENTENCE-SYNC.md`.
- **Adaptador oficial ElevenLabs** (`packages/ai/src/tts.ts`): vozes da conta (sem clonagem), modelos, assinatura, text-to-speech com tempos por caractere e contexto vizinho, speech-to-text (`scribe_v1`); erros mapeados; chave só no servidor.
- **Divisão inteligente** determinística (pontuação, abreviações, números, Markdown, colchetes, parágrafos, listas, tamanho-alvo) e edição manual (editar, separar, unir, inserir, reordenar, remover, pausa e voz por frase); redivisão preserva os áudios de frases idênticas.
- **Sincronização texto ↔ áudio**: cada frase guarda texto original/editado, versões de áudio com configuração exata, duração, tempos por palavra, medições, transcrição, créditos e estado; impressão digital detecta áudio desatualizado.
- **Regeneração seletiva**: só o que mudou é gerado; "Regenerar Frase" cria candidata para comparar e aprovar; restaurar versões; reaproveitamento sem custo.
- **Montagem** com pausas (padrão e por frase), aparar silêncios, MP3/WAV/M4A e legendas SRT com tempos reais; reprodução em sequência.
- **Voiceover Review** só com medições reais (ritmo, volume, pausas, continuidade, saturação) e pronúncia via STT; naturalidade/entonação/fluidez declaradas como não avaliadas.
- **Integrações**: Script Agent e Shorts (importar roteiro), documentos (TXT/MD/SRT/VTT/DOCX), projetos (arquivos), Visual Studio (faixa de narração do vídeo), Shorts (mídia de narração), créditos por frase.
- Banco: `voice_projects`, `voice_segments`, `voice_takes`, `voice_jobs` — migrações `0026`, `0027`.

**Arquivos criados (Bloco 14):** `packages/ai/src/tts.ts`, `packages/ai/test/tts.test.ts`, `packages/contracts/src/voice.ts`, `modules/voice/**` (split, audio, service, routes, fake [só testes], ui/: api, shared, VoiceHome, VoiceEditor; test/voice.test.ts), `packages/db/migrations/0026_sentence_sync.sql`, `0027_sentence_sync_rls.sql`, `apps/web/components/VoiceRoutes.tsx`, `apps/web/app/(platform)/narracao/**`, `e2e/voice.cjs`, `docs/modules/SENTENCE-SYNC.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/ai/src/{index,models,registry}.ts`, `packages/contracts/src/index.ts`, `packages/agents/src/catalog.ts`, `modules/visual/src/video.ts` (faixa a partir de arquivo), `modules/shorts/src/service.ts` (narração gerada), `modules/shorts/src/ui/{ScriptPanel,EditPanels}.tsx`, `apps/api/src/{app,config}.ts`, `apps/api/test/{api.test,e2e-server}.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `packages/agent-core/test/core.test.ts`, `e2e/core.cjs`, `e2e/README.md`, `docs/modules/SHORTS-ARCHITECT.md`.

### Bloco 13 — Voiceover Architect (`modules/voice`, rotas `/narracao`, `/narracao/:id`)
Detalhes em `docs/modules/VOICEOVER-ARCHITECT.md`. Incorpora o ElevenLabs Sentence Sync (mesmo módulo).
- **Adaptação para a fala** pelo Agent Core (agente de sistema `voiceover-architect`): 7 estilos ou instruções próprias, sem alterar o significado; original × adaptado, mudanças explicadas, avisos automáticos; aceitar (editável) ou descartar.
- **Voz**: informações das vozes, idiomas compatíveis, parâmetros oficiais explicados, perfis de estilo, **predefinições** salvas, **comparação de vozes** com amostras reais.
- **Narração inteira** (uma geração) com fila, status, reprodutor, versões, comparação, aprovação e restauração; **frase a frase** via Sentence Sync.
- **Limites de créditos e custos**: limite por narração, estimativa e confirmação acima de 50 créditos, limites por operação, gasto registrado por narração.
- **Revisão obrigatória antes da exportação**: medições, pronúncia (STT), aprovação com justificativa se houver pontos graves; só então baixar, salvar no projeto, usar no vídeo ou no Short (bloqueio no servidor).
- **Biblioteca**: narrações, áudios (todas as versões) e predefinições — pesquisar, reproduzir, renomear, duplicar, excluir.
- Correção: erro de hidratação intermitente na página inicial (AI Workspace) — a lista de conversas agora renderiza o mesmo estado do servidor na primeira passada.
- Banco: `voice_full_takes`, `voice_adaptations`, `voice_presets`; colunas novas em `voice_projects` — migrações `0028`, `0029`.

**Arquivos criados (Bloco 13):** `modules/voice/src/voiceover.ts`, `modules/voice/src/ui/VoiceoverParts.tsx`, `packages/db/migrations/0028_voiceover_architect.sql`, `0029_voiceover_architect_rls.sql`, `e2e/voiceover.cjs`, `docs/modules/VOICEOVER-ARCHITECT.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/contracts/src/voice.ts`, `packages/agents/src/system.ts`, `packages/agent-core/src/execute.ts`, `modules/voice/src/{service,routes,index}.ts`, `modules/voice/src/ui/{api,VoiceEditor,VoiceHome}.tsx`, `modules/voice/{package.json,test/voice.test.ts}`, `modules/workspace/src/ui/ConversationView.tsx`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/web/{lib/modules.ts,components/VoiceRoutes.tsx,app/(platform)/narracao/page.tsx}`, `e2e/voice.cjs`, `e2e/README.md`.

### Bloco 17 — SEO Knowledge Studio (`modules/knowledge`, rotas `/conhecimento`, `/conhecimento/:id`)
Detalhes em `docs/modules/KNOWLEDGE-STUDIO.md`. Nativo (sem NotebookLM).
- **Bibliotecas** com objetivo, categoria, projeto/canal, fontes, agentes autorizados e histórico.
- **Fontes**: PDF, DOC/DOCX/ODT/RTF, planilhas (XLSX/XLS/ODS/CSV), TXT/MD/HTML, SRT/VTT, links públicos (proteção contra SSRF), textos, arquivos de projetos (sem cópia), Manual do canal, transcrições do Shorts e entregas de agentes; processamento assíncrono com falhas honestas; versões e substituição que tiram o conteúdo antigo do índice.
- **Índice próprio** no Postgres (português com radicais + palavras exatas, sem acentos) e assuntos por TF-IDF; **chat RAG** com citações verificadas (trecho, página/seção, versão, contexto, original), fonte × interpretação, "não encontrei" sem IA, conversas salvas.
- **Ferramentas de estudo** (10 tipos, mapa mental em árvore) com cobertura real; **acesso dos agentes pelo Agent Core** (autorização explícita, projeto/canal, fontes permitidas, consulta registrada) em Sigma, tarefas do Core, AI Workspace e Shorts; acesso de atualização registra entregas aprovadas.
- Banco: 11 tabelas `kb_*` — migrações `0030`, `0031`.

**Arquivos criados (Bloco 17):** `packages/agent-core/src/knowledge.ts`, `packages/contracts/src/knowledge.ts`, `modules/knowledge/**` (extract, fetch, service, routes; ui/: api, KnowledgeHome, LibraryPage; test/knowledge.test.ts), `packages/db/migrations/0030_knowledge_studio.sql`, `0031_knowledge_studio_rls.sql`, `apps/web/components/KnowledgeRoutes.tsx`, `apps/web/app/(platform)/conhecimento/**`, `e2e/knowledge.cjs`, `docs/modules/KNOWLEDGE-STUDIO.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/agent-core/src/{index,tasks,execute}.ts`, `packages/agents/src/{types,executor,system}.ts`, `packages/ai/src/registry.ts`, `packages/contracts/src/index.ts`, `modules/sigma/src/{engine,service}.ts`, `modules/workspace/src/conversations.ts`, `modules/shorts/src/service.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/README.md`.

### Bloco 18 — SpySEO (`modules/spyseo`, rotas `/spyseo`, `/spyseo/:id`)
Detalhes em `docs/modules/SPYSEO.md`. Somente dados públicos (YouTube Data API v3, chave `YOUTUBE_API_KEY`).
- **Concorrentes**: cadastro por @/ID/endereço; sugestões por nicho/subnicho/público/temas/formatos pela busca oficial (101 unidades); papel (seu canal × concorrente), categoria, etiquetas, anotações, projeto/canal.
- **Coleta assíncrona** com snapshot datado (origem YouTube Data API), até 100 vídeos recentes, histórico por vídeo, eventos (vídeos novos, números públicos, ritmo), **monitoramento** diário/semanal/mensal com resumo do período, atualização manual, **cota diária por workspace** com consumo visível.
- **Análises** locais (indicadores, formatos, dias da semana, títulos, períodos) e com IA pelo Agent Core (`spyseo-analyst`): títulos (sugestões parecidas com as dos concorrentes ou longas são descartadas), thumbnails (visão), estratégia e relatório estratégico.
- **Comparação** seu canal × concorrentes com gráficos (uma métrica por gráfico, tabela sempre disponível) e **relatórios** que separam dados coletados, interpretação e recomendações; Markdown, projeto, Knowledge Studio e **pedido ao Sigma**.
- Métricas privadas (CTR, retenção, impressões) só do próprio canal, informadas pelo usuário. Banco: 8 tabelas `spy_*` — migrações `0032`, `0033`.

**Arquivos criados (Bloco 18):** `packages/contracts/src/spyseo.ts`, `modules/spyseo/**` (youtube, analysis, service, routes, testing; ui/: api, charts, ReportView, SpyHome, ChannelPage; test/spyseo.test.ts), `packages/db/migrations/0032_spyseo.sql`, `0033_spyseo_rls.sql`, `apps/web/components/SpyRoutes.tsx`, `apps/web/app/(platform)/spyseo/**`, `e2e/spyseo.cjs`, `docs/modules/SPYSEO.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/index.ts`, `packages/agents/src/system.ts`, `packages/agent-core/src/execute.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/README.md`.

### Bloco 19 — YouTube Analytics (`modules/analytics`, rotas `/metricas`, `/metricas/:id`, `/metricas/:id/videos/:videoId`)
Detalhes em `docs/modules/YOUTUBE-ANALYTICS.md` (inclui o que a documentação oficial do Google estabelece).
- **Conexão OAuth 2.0** (vários canais): escopos mínimos somente leitura (receita opcional), PKCE, estado anti-CSRF por usuário, tokens criptografados (AES-256-GCM) só no servidor, renovação automática, revogação detectada (reconexão), desconectar mantendo ou excluindo dados. Sem credenciais: estado "pendente" com o que configurar.
- **Métricas separadas por fonte e disponibilidade**: Analytics API (processadas, 48–72 h), Reporting API (impressões e CTR, `channel_reach_basic_a1`, histórico de 30 dias), Data API (contagens atuais), derivadas (inscritos por dia). Indisponível = motivo, nunca zero.
- **Painel** com 10 indicadores (valor, período anterior, diferença absoluta e %, tendência, explicação, período, fonte), filtros (7/28/90/365/personalizado, tipo, vídeo, data de publicação, indicador), CSV.
- **Vídeos** (página com retenção), **Shorts** (sem misturar com longos; frequência × resultado), **comparações** (períodos, vídeos do mesmo tipo em janela justa, canais), **histórico** (meses, inscritos estimados, publicações, antigos × recentes, marcos), **relatórios** (fatos do servidor + IA com fato/hipótese verificados; PDF e CSV).
- **Agentes** pelo Agent Core com permissão por agente e por canal/projeto (Sigma, SEO, Script, Thumbnail — sem presumir causalidade —, Shorts, Research); **SpySEO** importa métricas do próprio canal com fonte.
- Banco: 11 tabelas `yta_*` — migrações `0034`, `0035`. Gráficos movidos para o Design System (`packages/ui/src/components/Charts.tsx`), usados por SpySEO e Analytics.

**Arquivos criados (Bloco 19):** `packages/contracts/src/analytics.ts`, `packages/agent-core/src/analytics.ts`, `packages/ui/src/components/Charts.tsx`, `modules/analytics/**` (crypto, google, periods, service, queries, reports, routes, testing; ui/: api, parts, AnalyticsHome, ConnectionPage, VideoPage, ReportsTab; test/analytics.test.ts), `packages/db/migrations/0034_youtube_analytics.sql`, `0035_youtube_analytics_rls.sql`, `apps/web/components/AnalyticsRoutes.tsx`, `apps/web/app/(platform)/metricas/**`, `e2e/analytics.cjs`, `docs/modules/YOUTUBE-ANALYTICS.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{index,spyseo}.ts`, `packages/agents/src/{system,types,executor}.ts`, `packages/agent-core/src/{execute,tasks,index}.ts`, `packages/ui/src/{index,icons}.ts`, `modules/sigma/src/{engine,service}.ts`, `modules/shorts/src/service.ts`, `modules/spyseo/src/{service,routes}.ts`, `modules/spyseo/src/ui/{api,charts,ChannelPage,ReportView}.tsx`, `modules/spyseo/test/spyseo.test.ts`, `modules/agents/src/ui/core/CorePage.tsx`, `apps/api/src/{app,config}.ts`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/README.md`.

### Bloco 26 — Admin Panel (`modules/admin`, rota `/admin`)
Detalhes em `docs/modules/ADMIN-PANEL.md`. Administração completa da plataforma com autorização no servidor em todas as rotas.
- **Níveis:** Proprietário (`PLATFORM_ADMIN_EMAILS`), Administrador, Operador e Analista com 12 permissões; promoção só pela linha de comando (`admin:grant`), sem botão na interface; ninguém age sobre si mesmo ou sobre nível igual/superior.
- **9 seções:** Visão geral (dados reais; receita e custos só com permissão financeira), Usuários (detalhe só com contagens e auditado; suspensão/reativação com motivo e confirmação, bloqueio na API, no Telegram e na automação), Planos e assinaturas (Stripe real), Financeiro (receita confirmada × créditos × custo estimado × custo confirmado, nunca somados), Agentes e equipes (ativar/desativar com bloqueio no servidor; Sigma não desativa; personalizados só em totais), Integrações (verificação real nas APIs oficiais, credencial mascarada, Manus "não integrada"), Marketing AI (agregados), Logs e segurança (incidentes, auditoria encadeada, eventos de segurança, recuperação) e Configurações (versões, mudanças críticas com confirmação, reversão, manutenção, módulos).
- **Proprietário:** isento de planos, créditos e limites (decidido no backend); custos continuam registrados.
- **Logs protegidos:** tabelas só de inclusão (gatilho contra UPDATE/DELETE/TRUNCATE, sem acesso para `app_user`), cadeia SHA-256 verificável, segredos removidos antes de gravar.
- **Recuperação após falhas críticas:** na inicialização (detecta encerramento não limpo), a cada 15 min e manual — execuções presas encerradas com estorno das reservas, reservas vencidas, cadeia da auditoria, disco, configurações; erros fatais e 5xx viram incidentes com aviso aos administradores; cópias do banco com SHA-256, download do proprietário e restauração por `DB_RESTORE_FILE`.
- **Plataforma:** nome da plataforma na barra lateral, módulos desativados somem para usuários comuns, aviso de manutenção/módulo desativado.
- Banco: migrações `0046`, `0047` (8 tabelas + colunas de suspensão e último acesso em `users`).

**Arquivos criados (Bloco 26):** `modules/admin/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{errors,sanitize,audit,incidents,settings,integrations,recovery,policy,service,routes,index}.ts`, `src/ui/{api.ts,parts.tsx,SectionsA.tsx,SectionsB.tsx,AdminHome.tsx,index.ts}`, `test/admin.test.ts`), `packages/contracts/src/admin.ts`, `packages/db/migrations/0046_admin_panel.sql`, `0047_admin_panel_security.sql`, `apps/api/src/{integration-probes,admin-grant}.ts`, `apps/web/components/{AdminRoutes,PlatformNotice}.tsx`, `e2e/admin.cjs`, `docs/modules/ADMIN-PANEL.md`.
**Arquivos modificados:** `packages/db/src/{client,schema}.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{index,common}.ts`, `packages/agent-core/src/{execute,service}.ts`, `modules/marketing/src/{admins,routes}.ts`, `modules/marketing/src/ui/Settings.tsx`, `modules/telegram/src/{deps,bot}.ts`, `modules/automation/src/{deps,devices}.ts`, `apps/api/{package.json,.env.example,src/app.ts,src/config.ts,src/server.ts,test/e2e-server.ts}`, `apps/web/{app/(platform)/admin/page.tsx,app/(platform)/layout.tsx,components/MarketingRoutes.tsx,components/PlatformSidebar.tsx,lib/modules.ts,next.config.ts,package.json}`, `e2e/{marketing.cjs,README.md}`, `pnpm-lock.yaml`, `PROGRESSO.md`.

### Bloco 25 — Plans & Credits (`packages/billing`, `modules/plans`, rotas `/planos` e `/cobranca`)
Detalhes em `docs/modules/PLANS-CREDITS.md`. Planos, pacotes e regras ficam no banco e são administrados pela interface; todo consumo passa por uma única carteira de créditos.
- **Planos** com preço, periodicidade, créditos, limites (IA, imagens, áudios, vídeos, armazenamento, projetos, agentes, automações), módulos, agentes permitidos e restrições; criar (rascunho), editar, ativar, desativar e excluir (arquiva se houver assinaturas/pagamentos). Iniciais: Gratuito (ativo) e Criador/Estúdio como **rascunho sem preço** (o administrador define).
- **Carteira** com lotes por validade (FIFO), livro-razão com saldo antes/depois e idempotência, **reservas** antes de cada operação (30 min), cobrança do valor real e estorno em falha; saldo só muda por funções `SECURITY DEFINER` (frontend não altera créditos).
- **Agent Core e módulos**: verificação prévia (agente permitido, módulo, limite e saldo) antes de iniciar; reserva `run:<id>` e cobrança única; Visual (imagem e vídeo), Voz, Agentes (contratação e uso), Automação e Marketing integrados. Cinco agentes iniciais sem taxa de contratação (Script, SEO, Thumbnail Architect, Research, Shorts Architect), configurável.
- **Bloqueios** dizem o limite, o uso, a renovação e as alternativas.
- **Stripe** (SDK oficial): Checkout de pacotes e assinaturas, **confirmação só pelo webhook assinado** (eventos idempotentes na mesma transação), Pix/boleto em processamento, renovação, falha → Em atraso, cancelamento/retomada, troca de plano na próxima fatura, portal de faturas, reembolso retira os créditos restantes.
- **Custos reais**: cada chamada registra custo estimado pela tabela do provedor (referência marcada "confirmar" até o administrador ajustar); custos confirmados das faturas lançados à parte; estimado × confirmado por provedor.
- **Conta do proprietário**: isenção decidida no backend (`PLATFORM_OWNER_USER_ID` + dono ativo em `mkt_admins` + dono do workspace); créditos 0, mas o custo real continua registrado e aparece no painel.
- **Interface**: usuário (Planos disponíveis, Meu plano, Minha carteira com gráficos e previsão, Comprar créditos, Histórico com filtros, Pagamentos e faturas, Custos de utilização); administração (planos, pacotes, configuração de custos, receita, custos por provedor, consumo por usuário com ajuste auditado, regras e auditoria).
- Banco: migrações `0044`, `0045`. O Marketing AI passou a ler os planos do banco.

**Arquivos criados (Bloco 25):** `packages/billing/src/rules.ts`, `packages/contracts/src/billing.ts`, `packages/db/migrations/0044_plans_and_credits.sql`, `0045_plans_and_credits_rls.sql`, `meta/0044_snapshot.json`, `modules/plans/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{errors,stripe,service,routes,testing,index}.ts`, `src/ui/{api.ts,parts.tsx,PlansHome.tsx,BillingAdmin.tsx,index.ts}`, `test/plans.test.ts`), `apps/web/app/(platform)/{planos,cobranca}/page.tsx`, `apps/web/components/PlansRoutes.tsx`, `e2e/plans.cjs`, `docs/modules/PLANS-CREDITS.md`.
**Arquivos modificados:** `packages/billing/{package.json,src/index.ts,test/credits.test.ts}`, `packages/db/{src/schema.ts,migrations/meta/_journal.json}`, `packages/contracts/src/{index,marketing}.ts`, `packages/agent-core/src/execute.ts`, `packages/ui/src/icons.ts`, `modules/agents/src/service.ts`, `modules/automation/{package.json,src/deps.ts,src/service.ts}`, `modules/marketing/{src/service.ts,src/metrics.ts,test/marketing.test.ts}`, `modules/visual/src/{service,video}.ts`, `modules/voice/src/service.ts`, `apps/api/{package.json,.env.example,src/app.ts,src/config.ts,test/e2e-server.ts}`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `pnpm-lock.yaml`, `e2e/README.md`, `PROGRESSO.md`.

### Bloco 24 — Desktop Automation (`modules/automation`, `apps/desktop`, `apps/extension`, rota `/automacao`)
Detalhes, MVP seguro e limites do aplicativo em `docs/modules/DESKTOP-AUTOMATION.md`. Agentes executam tarefas autorizadas no computador e no navegador do usuário, sempre por um catálogo fechado de operações validado no servidor.
- **Servidor:** pareamento por código (10 min, uso único, hash) → token por dispositivo (só hash no banco, revogável); plano do agente pelo Agent Core feito antes de ler conteúdo externo e validado por inteiro; fila no Postgres com reivindicação e lease (sem duplicidade; dispositivo offline pausa), chave de idempotência, limite por hora, retomada após reinício; aprovações por grupo de etapas; auditoria completa.
- **Catálogo:** 14 operações (arquivos, páginas, resumo por IA, documento no projeto). Publicar, enviar mensagens, alterar configurações, finanças, credenciais e executar programas não existem como operação.
- **Agentes:** Sigma (todas), Script, SEO, Thumbnail Architect, Shorts Architect e Research Agent, cada um com seu subconjunto; o usuário restringe por agente, operação e aplicação.
- **Autonomia:** Manual (padrão), Supervisionado, Autonomia limitada; nunca ultrapassa as permissões; destrutivas sempre pedem aprovação; regras recalculadas a cada etapa.
- **Aplicativo desktop** (Electron + linha de comando, mesmo núcleo; Windows/macOS/Linux): só pastas escolhidas nele (somente leitura por padrão), realpath e links simbólicos recusados, padrões sensíveis bloqueados, lixeira própria, cópia de segurança, token no chaveiro do sistema (arquivo 0600 quando não há chaveiro, com aviso).
- **Extensão** (Chrome/Edge, MV3): lê páginas e preenche formulários só nos domínios permitidos (no SEO Master e no navegador), aviso com "Parar" na aba, recusa captcha/senha/cartão/campos ocultos, nunca envia formulários.
- **Interface:** Visão geral, Automações, Execuções em andamento, Central de aprovações, Aplicações conectadas, Permissões, Histórico (filtros por agente, projeto, aplicação, data e situação + auditoria) e Configurações; painel "Automações" no Agent Canvas; "Automatizar" na tarefa do Workspace; resultados no projeto, comentários e conclusão da tarefa, notificações.
- Banco: migrações `0042`, `0043` (8 tabelas `auto_*` com RLS por usuário).

**Arquivos criados (Bloco 24):** `modules/automation/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{deps,policy,devices,service,routes,index}.ts`, `src/ui/{api.ts,parts.tsx,Tabs.tsx,AutomationHome.tsx,index.ts}`, `test/automation.test.ts`), `apps/desktop/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `build.mjs`, `src/core/{config,client,executor,runner}.ts`, `src/cli.ts`, `src/electron/{main,preload}.ts`, `src/renderer/{index.html,style.css,app.ts}`, `test/executor.test.ts`), `apps/extension/` (`package.json`, `tsconfig.json`, `build.mjs`, `static/{manifest.json,popup.html,popup.css}`, `src/{background,page,popup}.ts`), `packages/contracts/src/automation.ts`, `packages/db/migrations/0042_desktop_automation.sql`, `0043_desktop_automation_rls.sql`, `modules/canvas/src/ui/AutomationsPanel.tsx`, `apps/web/app/(platform)/automacao/page.tsx`, `apps/web/components/AutomationRoutes.tsx`, `e2e/automation.cjs`, `e2e/desktop-electron.cjs`, `docs/modules/DESKTOP-AUTOMATION.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/index.ts`, `packages/ui/src/icons.ts`, `modules/canvas/src/ui/CanvasBoard.tsx`, `modules/workspace/src/ui/hub/TaskPanel.tsx`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `pnpm-lock.yaml`, `.gitignore`, `e2e/README.md`, `PROGRESSO.md`.

### Bloco 23 — Marketing AI e Admin Panel (`modules/marketing`, rotas `/marketing` e `/admin`)
Detalhes em `docs/modules/MARKETING-AI.md`. Agente exclusivo do administrador da plataforma, executado pelo Agent Core (identidade de sistema `marketing-ai`, oculta dos clientes) num workspace interno.
- **Acesso:** donos por `PLATFORM_ADMIN_EMAILS`; analistas concedidos por donos com permissões (financeiro, campanhas, concorrentes, decisões). Verificação no backend em todas as rotas (403); tabelas `mkt_*` com RLS sem política para usuários comuns; menu visível só para administradores.
- **Indicadores reais** (14) com período, comparação e evolução diária; sem pagamentos integrados, MRR, receita, novas assinaturas, cancelamentos e conversão aparecem **indisponíveis com o motivo**; planos como cobertura parcial.
- **Comportamento agregado:** uso de 18 funcionalidades, funis, falhas, coortes semanais; grupos com menos de 3 usuários sem detalhe; nenhum conteúdo, arquivo ou dado pessoal de usuário.
- **Financeiro:** custo de IA medido (texto, imagem, áudio; uso interno separado), créditos por plano, custos operacionais informados (rateados), margem **estimada** por plano a partir de preços de tabela informados, evolução de 6 meses, desequilíbrios.
- **Chat** no padrão do SEO Master, com fatos numerados (F1…), memória entre conversas (limite configurável) e ações propostas só como pedido de aprovação.
- **Análises** (comportamento, estratégia em 9 focos, melhorias, finanças) e **relatórios** (diário, semanal, mensal, personalizado; automáticos opcionais; exportação Markdown/CSV) com fato × hipótese conferido no servidor; recomendações com justificativa, impacto esperado e prioridade.
- **Campanhas:** geração/revisão pela IA, editor, versões e restauração, resultados manuais com fonte, pedido de envio/publicação.
- **Concorrentes:** só páginas públicas lidas pelo servidor (bloqueio de endereços internos); "verificado" exige trecho literal da página, senão vira hipótese.
- **Aprovações** obrigatórias para preços, planos, promoções, envio de campanhas, publicação, configurações comerciais e despesas; aprovar registra a decisão (nenhuma integração executa). **Auditoria** de consultas sensíveis, decisões e mudanças de acesso.
- **Admin Panel:** resumo, contagens, decisões, administradores e auditoria.
- Banco: migrações `0040`, `0041` (15 tabelas `mkt_*` + `workspaces.kind`).

**Arquivos criados (Bloco 23):** `modules/marketing/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{errors,admins,metrics,service,routes,index}.ts`, `src/ui/{api.ts,parts.tsx,Overview.tsx,Chat.tsx,Analyses.tsx,Decisions.tsx,Campaigns.tsx,Competitors.tsx,Reports.tsx,Settings.tsx,MarketingHome.tsx,AdminPanel.tsx,index.ts}`, `test/marketing.test.ts`), `packages/contracts/src/marketing.ts`, `packages/db/migrations/0040_marketing_ai.sql`, `0041_marketing_ai_rls.sql`, `apps/web/app/(platform)/{admin,marketing}/page.tsx`, `apps/web/components/MarketingRoutes.tsx`, `e2e/marketing.cjs`, `docs/modules/MARKETING-AI.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{index,common}.ts`, `packages/agents/src/{system,types}.ts`, `packages/agent-core/src/{execute,service}.ts`, `packages/ui/src/icons.ts`, `apps/api/src/{app,auth,config}.ts`, `apps/api/.env.example`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,components/PlatformSidebar.tsx,next.config.ts,package.json}`, `e2e/README.md`, `PROGRESSO.md`.

### Bloco 22 — Telegram AI (`modules/telegram`, rota `/telegram`)
Detalhes em `docs/modules/TELEGRAM-AI.md`. Bot oficial (Bot API) que usa os serviços centrais: conversas do Workspace, Sigma, Agent Core, tarefas e notificações do Workspace, SpySEO, Channel Architect e Voiceover Architect — nada de lógica de agente duplicada.
- **Vinculação** por código temporário gerado na plataforma (10 min, uso único, hash no banco, 6 por hora, bloqueio de 15 min após 5 erros), deep link `t.me/<bot>?start=`; identidade = `from.id` vinculado, verificada em cada update; nome de usuário nunca é prova.
- **Webhook seguro** (`secret_token` comparado em tempo constante; 401 sem ele) ou long polling em desenvolvimento; deduplicação por `update_id`; fila por usuário; limite de 30 updates/min; retomada após reinício; respostas longas em segundo plano com "digitando".
- **Chat central e agentes** (`/agents`): Sigma, Script, SEO, Thumbnail Architect, Research, Shorts Architect, SpySEO, Channel Architect, Voiceover Architect; conversa exclusiva por agente e projeto (aparece também no AI Workspace).
- **Comandos** `/start /help /sigma /agents /projects /tasks /newtask /status /notifications /settings /newchat /cancel /disconnect`, teclado fixo e fluxos guiados (nova tarefa, novo projeto, comentário, alterações, pedido ao Sigma, relatório SpySEO).
- **Projetos, tarefas e arquivos** pelos serviços do Workspace (refletidos nos dois sentidos); arquivos recebidos validados (20 MB, tipo e assinatura; voz OGG aceita) e enviados como arquivos reais.
- **Aprovações** só pelos botões, com token, validade de 30 min, permissão e verificação do estado atual; "sim"/"ok" por texto não autoriza. Planos e entregas do Sigma, distribuição de tarefas, delegação, exclusões.
- **Notificações** reais do Workspace por categoria, limite por hora com resumo, silêncio no fuso do workspace, botões de ação; entrega com ritmo por chat, retentativas e registro se o bot for bloqueado.
- **Página web**: estado do bot, código com contagem regressiva, permissões, notificações, histórico, aprovações, segurança, mensagem de teste e desconexão.
- Banco: migrações `0038`, `0039` (9 tabelas `telegram_*` com RLS).

**Arquivos criados (Bloco 22):** `modules/telegram/` (`package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{client,deps,format,links,delivery,session,bot,features,service,routes,index}.ts`, `src/ui/{api.ts,TelegramHome.tsx,index.ts}`, `test/telegram.test.ts`), `packages/contracts/src/telegram.ts`, `packages/db/migrations/0038_telegram_ai.sql`, `0039_telegram_ai_rls.sql`, `apps/web/app/(platform)/telegram/page.tsx`, `apps/web/components/TelegramRoutes.tsx`, `e2e/telegram.cjs`, `docs/modules/TELEGRAM-AI.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{index,workspace}.ts`, `modules/workspace/src/{conversations,files,notifications,routes}.ts`, `modules/workspace/src/ui/ConversationView.tsx`, `modules/workspace/test/hub.test.ts`, `apps/api/src/{app,config}.ts`, `apps/api/test/e2e-server.ts`, `apps/api/package.json`, `apps/web/{lib/modules.ts,next.config.ts,package.json}`, `e2e/README.md`, `PROGRESSO.md`.

### Bloco 21 — SEO Master Workspace (`modules/workspace`, rota `/workspace`)
Detalhes em `docs/modules/SEO-MASTER-WORKSPACE.md`. Estende o Bloco 20 (mesmas tabelas de tarefas e notificações).
- **Painel**: tarefas por status, atrasadas, próximos prazos, projetos ativos com progresso real, vídeos em produção, publicações confirmadas, atividade dos agentes, eventos e notificações.
- **Tarefas completas**: projeto, canal, responsável, agente, equipe, tipo, início/prazo, prioridade, status, subtarefas, anexos, comentários, histórico; criar, editar, duplicar, excluir com confirmação, concluir, reabrir.
- **Status personalizáveis** (com categoria), refletidos em todas as visões; **visões** Lista (paginada), Kanban, Calendário, Linha do tempo, Por projeto, Por canal; filtros e pesquisa.
- **Agenda** dia/semana/mês com eventos, reuniões, produção, lembretes, prazos automáticos, recorrência (diária/semanal/mensal/personalizada, sem duplicar), fuso do workspace, arrastar para mover.
- **Calendário editorial** por canal (ideia → pronto; vídeo/Short/live); "publicado/agendado" só com confirmação pela conexão YouTube Analytics do canal.
- **Agentes**: atribuição manual, envio ao Agent Core com aprovação, distribuição proposta pelo Sigma, SpySEO executando relatórios reais; progresso de agente "não mensurável" (sem porcentagem inventada).
- **Agent Canvas**: painel "Tarefas do Workspace" (estado, aprovação, dependências, resultado, erros). **Notificações**: histórico, filtros, lembretes no app.
- Banco: migrações `0036`, `0037` (6 tabelas novas + colunas em `work_tasks`, `yta_videos.publish_at`).
- Correções: PATCH parcial apagava campos (`.partial()` do Zod 4 aplicava `default`) — helper `patchOf`; títulos de diálogos aninhados com id duplicado.

**Arquivos criados (Bloco 21):** `modules/workspace/src/{schedule,events,hub}.ts`, `modules/workspace/src/ui/hub/{api.ts,TaskPanel.tsx,TaskViews.tsx,Agenda.tsx,Editorial.tsx,Hub.tsx,index.ts}`, `modules/workspace/test/hub.test.ts`, `modules/canvas/src/ui/WorkTasksPanel.tsx`, `packages/contracts/src/patch.ts`, `packages/db/migrations/0036_seo_master_workspace.sql`, `0037_seo_master_workspace_rls.sql`, `apps/web/app/(platform)/workspace/page.tsx`, `e2e/workspace-hub.cjs`, `docs/modules/SEO-MASTER-WORKSPACE.md`.
**Arquivos modificados:** `packages/db/src/schema.ts`, `packages/db/migrations/meta/_journal.json`, `packages/contracts/src/{workspace,index,channels,knowledge,sigma}.ts`, `packages/ui/src/{icons.ts,components/Overlay.tsx}`, `modules/workspace/src/{tasks,notifications,service,routes,index}.ts`, `modules/workspace/src/ui/{TasksPanel,SearchAndNotifications,index}.tsx`, `modules/workspace/test/workspace.test.ts`, `modules/canvas/src/{service,routes}.ts`, `modules/canvas/src/ui/CanvasBoard.tsx`, `modules/canvas/test/canvas.test.ts`, `modules/analytics/src/{google,service}.ts`, `apps/api/src/app.ts`, `apps/api/test/e2e-server.ts`, `apps/web/{lib/modules.ts,components/WorkspaceRoutes.tsx}`, `e2e/workspace.cjs`, `e2e/README.md`.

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
│     ├─ app/(platform)/        rotas: / e chat/:id (AI Workspace), projetos/*, busca, canais/*, visual/*, narracao/*, ideias, sigma, agentes/* (inclui agentes/core), canvas/*, equipes/*, shorts/*, conhecimento/*, spyseo/*, metricas/*, design-system, [module] (em breve)
│     ├─ components/            sidebar, rotas cliente dos módulos, providers
│     └─ lib/modules.ts         registro de navegação dos módulos
├─ modules/
│  ├─ ideas/                    Idea Studio (service, routes, interview, prompts, ui/)
│  ├─ sigma/                    Sigma Agent (core, engine, runner, service, planner, policy, prompts, routes, ui/)
│  ├─ canvas/                   Agent Canvas (derive, service, routes com SSE, ui/)
│  ├─ teams/                    AI Teams (context, service, routes, ui/)
│  ├─ analytics/                YouTube Analytics (OAuth, Data/Analytics/Reporting APIs, painel, vídeos, Shorts, comparações, relatórios, ui/)
│  ├─ spyseo/                   SpySEO (YouTube Data API com cota, coleta/monitoramento, análises, relatórios, ui/)
│  ├─ knowledge/                SEO Knowledge Studio (extração, leitura segura de links, índice, chat RAG, estúdio, acesso, ui/)
│  ├─ voice/                    Voiceover Architect + ElevenLabs Sentence Sync (adaptação, narração inteira, frases, montagem, revisão/exportação, biblioteca, ui/)
│  ├─ visual/                   Visual Production Studio (imaging ffmpeg, service, routes, ui/)
│  ├─ channels/                 Channel Architect (entrevista, manual versionado, reformulação, peças SVG/PNG, YouTube Data API, ui/)
│  ├─ workspace/                Projects & AI Workspace + SEO Master Workspace (projetos, conversas, arquivos, tarefas, status, agenda, editorial, notificações, busca, ui/)
│  ├─ shorts/                   Shorts Architect (media, captions, render ffmpeg, jobs, ai, service, routes, ui/)
│  └─ agents/                   Marketplace + Studio + workflows (directory, service, studio, workflows, svg, ui/)
├─ packages/
│  ├─ ui/                       Design System (tokens, componentes, chat, ícones, theme.css)
│  ├─ contracts/                Schemas Zod compartilhados (ideas, sigma, agents, studio)
│  ├─ db/                       Esquema Drizzle, migrações 0000–0037, RLS
│  ├─ ai/                       Provedores de IA, registro de provedores e saúde, catálogo de modelos, provedor de teste
│  ├─ agent-core/               Agent Core: execução única, execuções, memória, comunicação, tarefas, monitor, rotas /api/core
│  ├─ agents/                   Catálogo de agentes, agentes de sistema, contexto com orçamento, compilador de instruções, executor
│  ├─ billing/                  Planos e créditos
│  ├─ events/                   Despachante do outbox e ChangeHub (tempo real)
│  └─ config/                   tsconfig base
├─ e2e/                         Testes de navegador (idea-studio, sigma, marketplace, studio, canvas, teams, shorts, core, workspace, workspace-hub, channels, visual, voice, voiceover, knowledge, spyseo, analytics) + fixtures de mídia
└─ docs/
   ├─ ARQUITETURA.md, DESIGN-SYSTEM.md
   └─ modules/ (IDEA-STUDIO, SIGMA, MARKETPLACE, AGENT-STUDIO, AGENT-CANVAS, AI-TEAMS, SHORTS-ARCHITECT, AGENT-CORE, PROJECTS-WORKSPACE, CHANNEL-ARCHITECT, VISUAL-STUDIO, SENTENCE-SYNC, VOICEOVER-ARCHITECT, KNOWLEDGE-STUDIO, SPYSEO, YOUTUBE-ANALYTICS, SEO-MASTER-WORKSPACE)
```

---

## O que ainda falta

### Próximo passo recomendado
Configurar as credenciais e validar com dados reais: Anthropic (IA), YouTube Data API (`YOUTUBE_API_KEY`) e o cliente
OAuth do Google para o YouTube Analytics (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`,
`GOOGLE_OAUTH_REDIRECT_URI`, `TOKEN_ENCRYPTION_KEY`), com um canal real de usuário de teste. Depois: publicação e
agendamento pela YouTube Data API (o mesmo OAuth, com escopo de envio), e o bot do Telegram com token real (Bloco 22).

### Pendências do Bloco 34 (antes de publicar — lista completa em `docs/LANCAMENTO.md`)
- [ ] Validar cada integração com credenciais reais (Anthropic, Gemini, ElevenLabs, YouTube Data API, OAuth do Google, Telegram, Stripe, SMTP).
- [ ] Construir e subir a imagem Docker no servidor de homologação (roteiro pronto em `docs/HOMOLOGACAO.md`; `docker build` não validado aqui).
- [ ] Armazenamento em disco local: uma instância só até existir adaptador S3.
- [ ] Revisão jurídica de Termos e Privacidade; definir canal de suporte (`SUPPORT_EMAIL`), preços e condições comerciais (proprietário).
- [ ] Teste encadeado único Agent Studio → Core → Canvas.

### Pendências do Bloco 15
- [ ] Testar com a API real da ElevenLabs (STT) e com o Claude real (verificado com provedores de teste no formato real).
- [ ] Naturalidade da voz não é avaliada (nenhum modelo perceptivo de áudio integrado).
- [ ] Análise por frase só na montagem atual; montagem desatualizada é analisada como arquivo inteiro.
- [ ] Pedido pelo Sigma coberto por teste de unidade (sem E2E pelo chat).

### Pendências do Bloco 12
- [ ] Validar a qualidade das adaptações com o modelo real (verificadas com o provedor de teste no formato real da saída).
- [ ] Ênfase e entonação não são enviadas à voz sintética (sem controle por palavra compatível nos modelos ElevenLabs usados); ficam como orientação.
- [ ] O Sigma não dispara adaptações sozinho: entrega resultados que o usuário importa e recebe o roteiro pronto.
- [x] Voiceover Review (Bloco 15) envia trechos ao VoiceScript como proposta pendente.

### Pendências do Bloco 31
- [ ] Busca sem distinção de acentos também no banco (extensão `unaccent` ou coluna normalizada); hoje só a pontuação ignora acentos.
- [ ] Trilhas nas demais telas de detalhe (Sigma, canais, bibliotecas, vídeos) — hoje no espaço do projeto.
- [ ] Notificações por e-mail (somente no app e no Telegram).
- [ ] Reordenar favoritos arrastando na barra lateral (hoje por setas em Preferências).

### Pendências do Bloco 30
- [ ] Adaptador de armazenamento compatível com S3 (hoje disco local em `DATA_DIR/uploads`; necessário para vários servidores).
- [ ] OCR para documentos digitalizados (hoje: aviso de "sem texto selecionável").
- [ ] Configurar o ClamAV em produção (`CLAMAV_HOST`); sem ele a verificação é só estrutural.
- [ ] Novas versões enviadas por contas convidadas com permissão "editar" (hoje só o dono).
- [ ] Restaurar da lixeira recolocando o arquivo como fonte do Knowledge Studio (hoje é preciso associar de novo).
- [ ] Links compartilhados para pastas inteiras (hoje: por arquivo).

### Pendências do Bloco 29
- [ ] Validar cada provedor com chave real (Anthropic, Gemini, Manus, ElevenLabs): todos verificados só com respostas simuladas no formato oficial.
- [ ] Respostas do Claude em streaming na interface (hoje a resposta chega completa).
- [ ] Definir a tarifa dos créditos do Manus (Planos › Custos) para liberar o uso a contas comuns.
- [ ] NotebookLM: aguardar API oficial de consulta; não há integração.
- [ ] Gemini com pesquisa na web (Grounding) e Manus com anexos: não implementados (o roteador recusa essas combinações).

### Pendências do Bloco 28
- [ ] Configurar um SMTP real e validar a entrega (verificado com caixa de saída só de teste).
- [ ] Autenticação em dois fatores (TOTP) e login social (Google) — não fazem parte deste bloco.
- [ ] Limites e sessões em cache por servidor: com vários servidores, usar Redis para o cache de sessão e o monitor de abuso.
- [x] Varredura de arquivos enviados: tipo real, verificação estrutural e ClamAV opcional (Bloco 30).
- [ ] Papéis por pessoa dentro de workspaces compartilhados (hoje: um workspace de cliente por usuário).
- [ ] Revisão de segurança externa (pentest) antes do lançamento.

### Pendências do Bloco 26
- [x] Manus AI: integrado pela API v2 oficial no Bloco 29.
- [ ] Cópias automáticas só para o banco embarcado (PGlite); com Postgres/Supabase usar PITR do provedor.
- [ ] Armazenar cópias fora do servidor (hoje em `DATA_DIR/backups`, mesmo disco).
- [ ] Alertas por e-mail/Telegram para incidentes críticos (hoje: notificações no app dos administradores).
- [x] Autenticação real (Bloco 28: login próprio por senha; a promoção por e-mail exige a conta cadastrada e confirmada).
- [ ] Estados por servidor (cache de suspensões, configurações e disjuntor) precisam de sincronização para vários servidores.

### Pendências do Bloco 25
- [ ] Configurar a conta Stripe real (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_PUBLIC_URL`, endpoint e eventos) e validar em modo de teste do Stripe — verificado com respostas simuladas no formato do SDK oficial (a documentação do Stripe não estava acessível neste ambiente).
- [ ] Definir preços, créditos e limites dos planos Criador e Estúdio (rascunhos sem preço) e dos pacotes; conferir a tabela de custos de referência com as faturas reais dos provedores.
- [ ] Reembolso de fatura de assinatura depende do `payment_intent` informado nos pagamentos da fatura; reembolso parcial não retira créditos (só o total).
- [ ] Hospedagem, armazenamento e taxas do Stripe só entram como custos confirmados lançados pelo administrador (sem importação automática de faturas).
- [ ] Definir `PLATFORM_OWNER_USER_ID` no servidor de produção.
- [ ] Cobrança proporcional (proration) na troca de plano: hoje a troca vale na próxima fatura.

### Pendências do Bloco 24
- [ ] Instaladores assinados do aplicativo desktop (electron-builder: .exe com assinatura, .dmg notarizado, AppImage/.deb) e atualização automática.
- [ ] Publicar a extensão na Chrome Web Store / Edge Add-ons (hoje: carregar sem compactação).
- [ ] Testar o chaveiro do sistema em Windows, macOS e Linux com desktop real (neste ambiente não há chaveiro; o app usou o arquivo 0600 e avisou).
- [ ] Rodar o binário do Electron exige aprovar o script de instalação (`pnpm approve-builds`).
- [ ] Integrações oficiais com aplicativos externos (Google Drive, Docs, YouTube Studio etc.) por API — fora do MVP; hoje só arquivos locais e páginas.
- [ ] Fila distribuída e agendador fora do processo para vários servidores.
- [ ] Avaliar o planejamento com o Claude real (verificado com o planejador de teste).

### Pendências do Bloco 23
- [x] Integração de pagamentos (Bloco 25: Stripe; receita confirmada no painel de cobrança). Indicadores do Marketing AI ainda a ligar à receita confirmada.
- [ ] Execução das ações aprovadas (alterar preços/planos, promoções, envio de e-mail, publicação em redes, despesas): exige integrações oficiais; hoje aprovar só registra a decisão.
- [ ] Resultados de campanhas automáticos (APIs de anúncios e e-mail); hoje são informados com a fonte.
- [ ] Importação de faturas (infraestrutura e provedores de IA); hoje custos operacionais são informados e o custo de IA usa o preço de tabela.
- [ ] Histórico de planos por workspace (mudanças de plano) para comparar assinaturas entre períodos.
- [ ] Agendador de relatórios automáticos em processo (um servidor); fila distribuída para vários servidores.
- [ ] Avaliar as análises com o Claude real (verificado só com a IA de teste).

### Pendências do Bloco 22
- [ ] Configurar o bot real (token do @BotFather, webhook HTTPS com segredo, `APP_PUBLIC_URL`) e validar com o Telegram real — tudo foi verificado com a Bot API simulada no formato oficial.
- [ ] Foto do bot: definir no @BotFather (`/setuserpic`).
- [ ] Fila e agendador em processo (um servidor); com vários servidores, fila distribuída e um único consumidor.
- [ ] Transcrição de mensagens de voz (sem provedor de fala para texto); hoje o áudio é salvo como arquivo.
- [ ] Respostas em streaming (hoje: "digitando" e resposta completa); arquivos acima de 20 MB exigem servidor Bot API local.
- [ ] E-mail como canal de aviso externo.

### Pendências do Bloco 21
- [x] Avisos pelo Telegram (Bloco 22). E-mail ainda pendente.
- [ ] Agendador de lembretes em processo (um servidor); fila distribuída para vários servidores.
- [ ] Publicação/agendamento real no YouTube (escopo de envio da Data API); hoje o editorial só confirma pelo YouTube Analytics do canal (sem conexão = "não verificável").
- [ ] Recorrência por "n-ésimo dia da semana do mês" (ex.: 2ª terça); hoje: diária, semanal (dias), mensal (dia do mês), com intervalo e fim.
- [ ] Arrastar na visão "dia" da agenda e redimensionar eventos; hoje: mover arrastando em mês/semana e editar horário no diálogo.
- [ ] Permissões por pessoa (hoje: membros do workspace; escrita para owner/admin/editor, como no Bloco 20).

### Pendências do Bloco 19
- [ ] Validar com o Google real (cliente OAuth, usuário de teste, canal real); verificação do app pelo Google para uso público (escopos sensíveis).
- [ ] Impressões e CTR só existem a partir de 30 dias antes da conexão (limite da Reporting API); períodos anteriores aparecem como "fora da cobertura".
- [ ] Dados "em tempo real" de vídeos recentes (YouTube Studio) não existem na API; usamos contagens atuais da Data API e métricas processadas (48–72 h).
- [ ] Origem de tráfego, demografia, geografia e dispositivos (a API oferece; não foram pedidos neste bloco).
- [ ] Agendador e cache em processo (um servidor); fila distribuída para vários servidores.
- [ ] PDF depende do LibreOffice no servidor (CSV não).

### Pendências do Bloco 18
- [ ] YouTube Analytics API (OAuth do canal) para CTR, retenção e impressões do próprio canal; hoje: informadas pelo usuário.
- [ ] Testar com a API real (respostas verificadas com dados simulados no formato oficial) e com o Claude real.
- [ ] Coleta além dos 100 vídeos mais recentes (histórico completo custa mais cota; hoje: recentes + "mais vistos" sob demanda).
- [ ] Agendador em processo (um servidor); com vários servidores, mover para fila distribuída.
- [ ] Thumbnail Architect e Channel Architect como consumidores diretos dos relatórios (hoje: via Knowledge Studio e projeto).
- [x] Métricas privadas do próprio canal pelo YouTube Analytics (Bloco 19: importação com fonte).

### Pendências do Bloco 17
- [ ] Busca semântica por embeddings (hoje: índice textual com radicais e sinônimos exatos; perguntas com palavras muito diferentes das fontes podem não achar trechos). Requer um provedor de embeddings.
- [ ] OCR para PDFs digitalizados (falham com o motivo).
- [ ] Transcrições automáticas de vídeos do YouTube (exigem acesso oficial às legendas por OAuth); hoje: SRT/VTT enviados.
- [ ] Agentes com acesso de atualização registram entregas aprovadas pelo Sigma; não editam fontes existentes.
- [ ] AI Teams como grupo de acesso e Thumbnail Architect como módulo próprio ainda não existem (os agentes de equipes acessam pelas autorizações individuais).
- [ ] Testar com o Claude real (respostas verificadas com o provedor de teste e com a validação de citações no servidor).

### Pendências do Bloco 13
- [ ] Testar com a API real da ElevenLabs e com o Claude real (adaptação verificada com respostas de teste).
- [x] Voiceover Review como módulo próprio (Bloco 15). VoiceScript Architect: feito no Bloco 12.
- [ ] O Sigma ainda não dispara narrações; a integração é por importação do roteiro e envio do resultado.
- [ ] Excluir uma narração remove os registros, mas os arquivos de áudio continuam no armazenamento (podem estar em uso em projetos, vídeos ou Shorts).

### Pendências do Bloco 14
- [ ] Testar com a API real da ElevenLabs (tudo foi verificado com um provedor de voz de teste e com o formato oficial das requisições).
- [x] VoiceScript Architect (Bloco 12), Voiceover Architect (Bloco 13) e Voiceover Review (Bloco 15) existem.
- [ ] Naturalidade, entonação e fluidez não são avaliadas (sem provedor de análise perceptiva).
- [ ] Sigma: as tarefas do Sigma ainda não disparam a geração de narração automaticamente (importação manual do roteiro).
- [ ] Usar o Speech-to-Text no Shorts Architect para transcrição automática dos vídeos enviados.

### Pendências do Bloco 11
- [ ] Vídeo: textos e legendas animados, quadros-chave de recorte/profundidade, narração por voz sintética (sem provedor de TTS integrado), edição de vídeo gravado dentro do editor de cenas.
- [ ] Vídeo: cancelar interrompe entre cenas (o ffmpeg da cena em andamento termina antes).
- [ ] Configurar `GEMINI_API_KEY` e avaliar a qualidade real das imagens (testado só com provedor falso e o formato oficial da requisição).
- [ ] Remoção de fundo de imagens complexas (segmentação) — hoje só por cor; o Gemini não gera transparência nativa.
- [ ] Rotação/redimensionamento por alças no palco (rotação hoje pelo painel de propriedades); seleção múltipla e agrupamento.
- [ ] Gerar thumbnails/banners do Channel Architect pelo Visual Studio.

### Pendências do Bloco 16
- [ ] Usar o Visual Studio (Gemini, já integrado no Bloco 11) para logos raster, banners e thumbnails do canal.
- [ ] OAuth do YouTube para dados privados (YouTube Analytics) e aplicar nome/descrição/banner direto no canal (hoje: exportar e aplicar manualmente).
- [ ] Configurar `YOUTUBE_API_KEY` e validar a busca pública com canais reais (implementada e testada com respostas simuladas da API).
- [ ] Idea Studio escolher o canal da ideia (o campo existe) e usar as diretrizes na entrevista.
- [x] SpySEO, SEO Knowledge Studio e YouTube Analytics construídos (Blocos 17–19); o YouTube Analytics alimenta os agentes autorizados do canal.
- [ ] Fontes do Google nas peças (hoje: Inter/Arial no SVG e no PNG; a fonte escolhida fica registrada no manual).

### Pendências do Bloco 20
- [ ] Respostas em streaming token a token (hoje: geração assíncrona com indicador real e interrupção).
- [x] Canais com identidade e diretrizes (Bloco 16); conexão OAuth com o YouTube ainda pendente.
- [x] Agenda (Bloco 21) e lembretes pelo Telegram (Bloco 22).
- [ ] Extração de texto de DOCX/XLSX e transcrição de áudio/vídeo para o contexto dos agentes.
- [ ] Papéis por pessoa dentro do workspace (hoje: membros compartilham projetos e conversas; escrita para owner/admin/editor).
- [ ] Armazenamento em nuvem e fila distribuída para gerações com vários servidores.

### Pendências do Bloco 27
- [ ] Adaptadores e testes reais de outros provedores (Gemini, ElevenLabs; Manus/NotebookLM dependem de API oficial).
- [ ] Fila distribuída (BullMQ) para tarefas do Core e estado do disjuntor compartilhado entre servidores (hoje em processo).
- [x] Painel administrativo da plataforma (Bloco 23: Admin Panel). Alertas de custo/limite ainda pendentes.
- [ ] Memória de canal e bibliotecas (módulos Canais e SEO Knowledge Studio).
- [ ] Avaliar com o Claude real (sem chave neste ambiente): retentativas, alternativo e custos estimados.

### Pendências do Bloco 9
- [x] Equipes associadas a **canais** (Bloco 16: autorização para as diretrizes do canal).
- [x] Memória própria da equipe (Bloco 27: escopo `team` no Agent Core).
- [x] Integração com Projects & AI Workspace (Bloco 20: equipes por projeto, membros em conversas).
- [x] Integração com YouTube Analytics e SEO Knowledge Studio pelo Agent Core (Blocos 17 e 19; por agente autorizado).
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

### Pendências do Bloco 33
- [ ] Rodar `qa:integrations` com as credenciais reais em homologação (Claude, Gemini, ElevenLabs, Manus, YouTube Data/Analytics, Telegram, Stripe).
- [ ] Avaliar a qualidade das respostas dos agentes com modelos reais (os testes atuais usam respostas simuladas).
- [ ] Tornar o check "Qualidade / qa" obrigatório na proteção da branch principal do GitHub.
- [ ] E2E do app Electron e envio SMTP real fora do pipeline automático.
- [ ] Linter dedicado (ESLint) em bloco próprio.

### Pendências do Bloco 32
- [ ] Postgres em produção (PGlite bloqueia o event loop sob carga).
- [ ] Busca de texto completo nas mensagens (hoje linear).
- [ ] Dashboard/busca global com menos consultas por requisição; página de tarefas mais enxuta.
- [ ] Teste de carga em ambiente de produção antes de qualquer afirmação de capacidade.

### Pendências gerais
- [x] Repositório no GitHub (branch de desenvolvimento enviada; falta PR para `main`).
- [ ] Configurar `ANTHROPIC_API_KEY` e avaliar a qualidade real das respostas.
- [x] Autenticação real (Bloco 28: login próprio por senha na API).
- [ ] Banco/armazenamento no Supabase.
- [ ] Definir valores reais de planos e créditos.
- [ ] Provedores de imagem, voz e vídeo (avatares fotorrealistas, narração, Shorts).
- [x] Administração da plataforma (Bloco 23: Admin Panel e Marketing AI). Nenhum módulo "em breve" restante.
- [ ] Fila distribuída (BullMQ) e Supabase Realtime para rodar com vários servidores.
- [ ] Leitura de PDF nos arquivos de conhecimento dos agentes.
