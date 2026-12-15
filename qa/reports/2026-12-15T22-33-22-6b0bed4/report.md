# Relatório de QA — 2026-12-15 22:52 UTC

Commit `6b0bed4` · branch `claude/kind-ritchie-pljtam` · Node v22.23.5

**Resultado: aprovado** · falhas bloqueantes: 0

> Testes de agentes usam o provedor de IA de teste (FakeProvider/E2E): respostas simuladas, marcadas com provedor/modelo "fake". Execuções reais só com credenciais configuradas (ver estágio de integrações).

## Estágios

| # | Estágio | Severidade em falha | Status | Resumo | Duração |
|---|---|---|---|---|---|
| 1 | Formatação | Baixo | aprovado | 0 ocorrência(s) | 0 s |
| 2 | Análise estática | Alto | aprovado | 818 arquivos, 0 ocorrência(s) | 0 s |
| 3 | Verificação de tipos | Crítico | aprovado | 0 erro(s) de tipo | 174 s |
| 4 | Testes unitários | Crítico | aprovado | 12 arquivos · 64 aprovados · 0 falhas · 0 pendentes | — |
| 5 | Testes de integração | Crítico | aprovado | 36 arquivos · 252 aprovados · 0 falhas · 2 pendentes | — |
| 6 | Testes de interface (E2E) | Crítico | aprovado | 28 suítes · 319 etapas · 0 falha(s) · banco: Postgres (servidor real) · não executadas: desktop-electron | 708 s |
| 7 | Segurança | Crítico | aprovado | 4 arquivos · 38 aprovados · 0 falhas · 0 pendentes · auditoria: info 0, low 0, moderate 0, high 0, critical 0 | 1 s |
| 8 | Build de produção | Crítico | aprovado | todos os pacotes | 20 s |
| 9 | Integrações externas | Alto | aprovado | aprovadas: storage · pendentes: anthropic, gemini, elevenlabs, manus, youtube_data, youtube_analytics, telegram, stripe, notebooklm | 6 s |
| 10 | Desempenho | Médio | aprovado | resultado em qa/reports/2026-12-15T22-33-22-6b0bed4/perf.json (linha de base: docs/perf/baseline-after.json). Nenhuma capacidade de usuários simultâneos é afirmada. | 71 s |

## Totais

- Arquivos de teste (vitest): 48
- Testes aprovados: 316
- Testes com falha: 0
- Testes pendentes (pulados/todo): 2
- Suítes E2E executadas: 28 (319 etapas)
- Cobertura (src, v8): linhas 50.6% · instruções 46.6% · funções 35.5% · ramificações 35.8%

## Falhas

Nenhuma.

## Integrações externas (verificação oficial real)

| Integração | Resultado | Detalhe |
|---|---|---|
| anthropic | pendente | Falta configurar: ANTHROPIC_API_KEY. |
| gemini | pendente | Falta configurar: GEMINI_API_KEY. |
| elevenlabs | pendente | Falta configurar: ELEVENLABS_API_KEY. |
| manus | pendente | Falta configurar: MANUS_API_KEY. |
| youtube_data | pendente | Falta configurar: YOUTUBE_API_KEY. |
| youtube_analytics | pendente | Falta configurar: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI, TOKEN_ENCRYPTION_KEY. |
| telegram | pendente | Falta configurar: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_URL, TELEGRAM_WEBHOOK_SECRET. |
| stripe | pendente | Falta configurar: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, APP_PUBLIC_URL. |
| storage | aprovado | Disco local gravável; 23.385 MB livres. |
| notebooklm | pendente | Pendente: a única API oficial (NotebookLM Enterprise, Google Cloud, v1alpha) só gerencia cadernos e fontes — não há endpoint de consulta. Nada é chamado nem simulado; a base nativa é o SEO Knowledge S |

## Suítes de interface

| Suíte | Status | Etapas |
|---|---|---|
| admin | aprovado | 13 |
| analytics | aprovado | 12 |
| automation | aprovado | 12 |
| canvas | aprovado | 11 |
| channels | aprovado | 12 |
| core | aprovado | 12 |
| files | aprovado | 16 |
| idea-studio | aprovado | 11 |
| knowledge | aprovado | 8 |
| marketing | aprovado | 11 |
| marketplace | aprovado | 8 |
| navigation | aprovado | 14 |
| onboarding | aprovado | 8 |
| plans | aprovado | 11 |
| security | aprovado | 13 |
| shorts | aprovado | 12 |
| sigma | aprovado | 12 |
| spyseo | aprovado | 10 |
| studio | aprovado | 11 |
| teams | aprovado | 9 |
| telegram | aprovado | 10 |
| visual | aprovado | 18 |
| voice | aprovado | 9 |
| voiceover | aprovado | 7 |
| voicereview | aprovado | 11 |
| voicescript | aprovado | 10 |
| workspace-hub | aprovado | 12 |
| workspace | aprovado | 16 |

## Testes pendentes

Nenhum estágio pendente.

## Problemas conhecidos e riscos (qa/issues.json)

| ID | Severidade | Módulo | Status | Descrição |
|---|---|---|---|---|
| QA-001 | Baixo | modules/voice | corrigido | Narração/transcrição/vozes de projeto alheio respondiam 503 (ElevenLabs ausente) antes de verificar o dono |
| QA-002 | Baixo | modules/shorts | corrigido | DELETE de estilo de legenda inexistente ou de outro workspace respondia 204 |
| QA-003 | Baixo | apps/api | corrigido | Limite de recusas do monitor anti-abuso era fixo (40), impedindo varreduras em homologação |
| QA-004 | Baixo | modules/* | corrigido | 10 arquivos com linhas em branco no fim (git diff --check) |
| QA-005 | Médio | modules/marketing | corrigido | Cache de administradores guardava 'não é dono' enquanto o e-mail do dono aguardava verificação (Bloco 32) |
| QA-006 | Alto | modules/security | corrigido | nodemailer 7.0.13 com 4 vulnerabilidades altas e 15 moderadas (validação de certificado TLS, backtracking/complexidade quadrática, opção raw) |
| QA-007 | Médio | turbo.json | corrigido | pnpm build (turbo run build) falhava sempre: ciclo agent-core ↔ module-agents (devDependency de teste) com dependsOn ^build |
| QA-008 | Médio | modules/workspace | corrigido | Erro de hidratação do React (#418) no Novo Chat (/): o seletor de projetos hidratava com a lista já no cache (barra lateral), mas o HTML do servidor não tinha opções |
| QA-009 | Baixo | e2e/automation.cjs | corrigido | Teste E2E instável: procurava um diálogo de confirmação que a interface não tem e disputava com a abertura do diálogo de aprovação |
| QA-010 | Médio | workspace (NewTaskDialog) | corrigido | Diálogo "Nova tarefa" reaberto renderizava os valores da tarefa anterior; em máquina lenta a primeira digitação os gravava (tarefa criada com prioridade Alta, projeto e canal indevidos) |
| QA-011 | Crítico | billing (funções de crédito) | corrigido | Corrida na idempotência dos créditos: pedidos paralelos na primeira sessão geravam 500 (duplicate key credit_ledger_idem_uq) em credit_grant/credit_debit |
| QA-012 | Crítico | db (RLS) | corrigido | Dono do banco sem superusuário não conseguia SET ROLE app_user (PG16 dá ADMIN mas não SET ao criador do papel): todas as rotas autenticadas falhariam em produção gerenciada |
| QA-013 | Alto | web (implantação) | corrigido | API_ORIGIN do Next é fixado no build (routes-manifest); definir só em tempo de execução não tinha efeito |
| QA-014 | Médio | deploy | corrigido | deploy/.env.production.example estava ignorado pelo padrão .env.* do .gitignore |
| QA-015 | Médio | security (ApprovalGate) | corrigido | Visitante sem sessão em / ia para /entrar?next=/ em vez de /bem-vindo (corrida entre o redirecionamento 401 global e o da página) |
| R-001 | Alto | integrações | pendente | Nenhuma integração externa (Claude, Gemini, ElevenLabs, Manus, YouTube Data/Analytics, Telegram, Stripe) foi verificada com credencial real neste ambiente |
| R-002 | Alto | agentes | pendente | Qualidade das respostas dos agentes não testada contra modelos reais: os testes usam o provedor de teste (respostas simuladas, modelo 'fake') |
| R-003 | Alto | infraestrutura | aberto | PGlite embarcado bloqueia o event loop sob carga; nenhuma capacidade de usuários simultâneos foi medida em infraestrutura de produção |
| R-004 | Médio | apps/desktop | pendente | Suíte E2E do app Electron (desktop-electron) exige o binário do Electron e xvfb; fica fora do pipeline padrão |
| R-005 | Médio | e-mail | pendente | Envio real de e-mail (SMTP) não verificado: os testes usam o CapturingMailer |
| R-006 | Baixo | ferramentas | aceito | Sem ESLint/Prettier: análise estática = TypeScript estrito + regras do QA (testes focados/pulados, debugger, credenciais, conflitos) + git diff --check |
| R-007 | Baixo | integrações | aceito | NotebookLM sem API oficial de consulta: permanece não integrado (nada simulado) |

## Comparação com a execução anterior

Comparação: c9565b8 (2026-12-15) → 6b0bed4 (2026-12-15)

| Estágio | Antes | Depois |
|---|---|---|
| Formatação | não executado | aprovado |
| Análise estática | não executado | aprovado |
| Verificação de tipos | não executado | aprovado |
| Testes unitários | não executado | aprovado |
| Testes de integração | não executado | aprovado |
| Testes de interface (E2E) | falhou | aprovado |
| Segurança | não executado | aprovado |
| Build de produção | não executado | aprovado |
| Integrações externas | não executado | aprovado |
| Desempenho | não executado | aprovado |

Testes: aprovados 0 → 316 · falhas 0 → 0 · pendentes 0 → 2 · arquivos 0 → 48
Falhas novas: 0
Falhas resolvidas: 1
  - [Crítico] E2E onboarding
