# Relatório de QA — 2026-12-15 22:31 UTC

Commit `c9565b8` (com alterações não commitadas) · branch `claude/kind-ritchie-pljtam` · Node v22.23.5

**Resultado: bloqueado** · falhas bloqueantes: 1

> Testes de agentes usam o provedor de IA de teste (FakeProvider/E2E): respostas simuladas, marcadas com provedor/modelo "fake". Execuções reais só com credenciais configuradas (ver estágio de integrações).

## Estágios

| # | Estágio | Severidade em falha | Status | Resumo | Duração |
|---|---|---|---|---|---|
| 1 | Formatação | Baixo | não executado | fora da seleção (--only) | — |
| 2 | Análise estática | Alto | não executado | fora da seleção (--only) | — |
| 3 | Verificação de tipos | Crítico | não executado | fora da seleção (--only) | — |
| 4 | Testes unitários | Crítico | não executado | fora da seleção (--only) | — |
| 5 | Testes de integração | Crítico | não executado | fora da seleção (--only) | — |
| 6 | Testes de interface (E2E) | Crítico | falhou | 1 suítes · 1 etapas · 1 falha(s) · banco: Postgres (servidor real) · não executadas: admin, analytics, automation, canvas, channels, core, desktop-electron, files, idea-studio, knowledge, marketing, marketplace, navigation, plans, security, shorts, sigma, spyseo, studio, teams, telegram, visual, voice, voiceover, voicereview, voicescript, workspace-hub, workspace | 34 s |
| 7 | Segurança | Crítico | não executado | fora da seleção (--only) | — |
| 8 | Build de produção | Crítico | não executado | fora da seleção (--only) | — |
| 9 | Integrações externas | Alto | não executado | fora da seleção (--only) | — |
| 10 | Desempenho | Médio | não executado | fora da seleção (--only) | — |

## Totais

- Arquivos de teste (vitest): 0
- Testes aprovados: 0
- Testes com falha: 0
- Testes pendentes (pulados/todo): 0
- Suítes E2E executadas: 1 (1 etapas)
- Cobertura: não medida nesta execução

## Falhas

| Severidade | Estágio | Módulo | Falha | Aprovação |
|---|---|---|---|---|
| Crítico | ui | e2e/onboarding | E2E onboarding | — |

<details><summary>Detalhes</summary>

### E2E onboarding

```
FAIL visitante na raiz vai para a apresentação pública: page.waitForURL: Timeout 20000ms exceeded. | =========================== logs =========================== | waiting for navigation until "load" |   navigated to "http://localhost:3100/"

```
</details>

## Suítes de interface

| Suíte | Status | Etapas |
|---|---|---|
| onboarding | falhou | 1 |

## Testes pendentes

- Formatação: fora da seleção (--only)
- Análise estática: fora da seleção (--only)
- Verificação de tipos: fora da seleção (--only)
- Testes unitários: fora da seleção (--only)
- Testes de integração: fora da seleção (--only)
- Segurança: fora da seleção (--only)
- Build de produção: fora da seleção (--only)
- Integrações externas: fora da seleção (--only)
- Desempenho: fora da seleção (--only)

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
| R-001 | Alto | integrações | pendente | Nenhuma integração externa (Claude, Gemini, ElevenLabs, Manus, YouTube Data/Analytics, Telegram, Stripe) foi verificada com credencial real neste ambiente |
| R-002 | Alto | agentes | pendente | Qualidade das respostas dos agentes não testada contra modelos reais: os testes usam o provedor de teste (respostas simuladas, modelo 'fake') |
| R-003 | Alto | infraestrutura | aberto | PGlite embarcado bloqueia o event loop sob carga; nenhuma capacidade de usuários simultâneos foi medida em infraestrutura de produção |
| R-004 | Médio | apps/desktop | pendente | Suíte E2E do app Electron (desktop-electron) exige o binário do Electron e xvfb; fica fora do pipeline padrão |
| R-005 | Médio | e-mail | pendente | Envio real de e-mail (SMTP) não verificado: os testes usam o CapturingMailer |
| R-006 | Baixo | ferramentas | aceito | Sem ESLint/Prettier: análise estática = TypeScript estrito + regras do QA (testes focados/pulados, debugger, credenciais, conflitos) + git diff --check |
| R-007 | Baixo | integrações | aceito | NotebookLM sem API oficial de consulta: permanece não integrado (nada simulado) |

## Comparação com a execução anterior

Comparação: c9565b8 (2026-12-15) → c9565b8 (2026-12-15)

| Estágio | Antes | Depois |
|---|---|---|
| Formatação | não executado | não executado |
| Análise estática | não executado | não executado |
| Verificação de tipos | não executado | não executado |
| Testes unitários | não executado | não executado |
| Testes de integração | não executado | não executado |
| Testes de interface (E2E) | falhou | falhou |
| Segurança | não executado | não executado |
| Build de produção | não executado | não executado |
| Integrações externas | não executado | não executado |
| Desempenho | não executado | não executado |

Testes: aprovados 0 → 0 · falhas 0 → 0 · pendentes 0 → 0 · arquivos 0 → 0
Falhas novas: 0
Falhas resolvidas: 0
