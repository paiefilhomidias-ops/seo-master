# Relatório de QA — 2026-12-15 22:19 UTC

Commit `739b13c` (com alterações não commitadas) · branch `claude/kind-ritchie-pljtam` · Node v22.23.5

**Resultado: bloqueado** · falhas bloqueantes: 9

> Testes de agentes usam o provedor de IA de teste (FakeProvider/E2E): respostas simuladas, marcadas com provedor/modelo "fake". Execuções reais só com credenciais configuradas (ver estágio de integrações).

## Estágios

| # | Estágio | Severidade em falha | Status | Resumo | Duração |
|---|---|---|---|---|---|
| 1 | Formatação | Baixo | não executado | fora da seleção (--only) | — |
| 2 | Análise estática | Alto | não executado | fora da seleção (--only) | — |
| 3 | Verificação de tipos | Crítico | não executado | fora da seleção (--only) | — |
| 4 | Testes unitários | Crítico | não executado | fora da seleção (--only) | — |
| 5 | Testes de integração | Crítico | não executado | fora da seleção (--only) | — |
| 6 | Testes de interface (E2E) | Crítico | falhou | 27 suítes · 244 etapas · 9 falha(s) · banco: Postgres (servidor real) · não executadas: desktop-electron | 920 s |
| 7 | Segurança | Crítico | não executado | fora da seleção (--only) | — |
| 8 | Build de produção | Crítico | não executado | fora da seleção (--only) | — |
| 9 | Integrações externas | Alto | não executado | fora da seleção (--only) | — |
| 10 | Desempenho | Médio | não executado | fora da seleção (--only) | — |

## Totais

- Arquivos de teste (vitest): 0
- Testes aprovados: 0
- Testes com falha: 0
- Testes pendentes (pulados/todo): 0
- Suítes E2E executadas: 27 (244 etapas)
- Cobertura: não medida nesta execução

## Falhas

| Severidade | Estágio | Módulo | Falha | Aprovação |
|---|---|---|---|---|
| Crítico | ui | e2e/admin | E2E admin | — |
| Crítico | ui | e2e/canvas | E2E canvas | — |
| Crítico | ui | e2e/channels | E2E channels | — |
| Crítico | ui | e2e/idea-studio | E2E idea-studio | — |
| Crítico | ui | e2e/marketing | E2E marketing | — |
| Crítico | ui | e2e/navigation | E2E navigation | — |
| Crítico | ui | e2e/teams | E2E teams | — |
| Crítico | ui | e2e/telegram | E2E telegram | — |
| Crítico | ui | e2e/voiceover | E2E voiceover | — |

<details><summary>Detalhes</summary>

### E2E admin

```
ok   usuário comum: sem menu, página bloqueada e 403 no servidor
ok   proprietário: visão geral com dados reais
ok   usuários: detalhe sem conteúdo privado, suspensão e reativação com motivo
ok   níveis de acesso: definidos e sem promoção pela interface
ok   financeiro: receita confirmada separada de custos estimados
ok   agentes: desativar bloqueia a contratação no servidor
ok   integrações: verificação real, credenciais mascaradas, NotebookLM pendente, modelos e ativar/desativar
ok   Marketing AI: só agregados, com link para o módulo
ok   configurações: mudança crítica pede confirmação; versões e reversão
ok   manutenção: usuário comum recebe 503 e aviso; administrador entra
ok   logs: auditoria encadeada íntegra e eventos de segurança
FAIL recuperação: execução manual e cópia de segurança verificável: locator.click: Timeout 30000ms exceeded. | Call log: |   - waiting for getByTestId('create-backup') | 

```
### E2E canvas

```
FAIL pré-condição: agentes e projeto com plano: page.goto: Timeout 30000ms exceeded.

```
### E2E channels

```
FAIL pré-condição: agente contratado: page.goto: Timeout 30000ms exceeded. | Call log: |   - navigating to "http://localhost:3100/agentes", waiting until "networkidle" | 

```
### E2E idea-studio

```
FAIL home vazio: page.goto: Timeout 30000ms exceeded.

```
### E2E marketing

```
FAIL usuário comum: sem menu, página bloqueada e 403 no servidor: page.goto: Timeout 30000ms exceeded. | Call log: |   - navigating to "http://localhost:3100/", waiting until "networkidle" | 

```
### E2E navigation

```
ok   dados reais: projeto, agente e tarefa
ok   dashboard com dados reais
ok   barra lateral: categorias, página atual e admin visível ao admin
ok   recolher categoria (salvo no servidor)
ok   pesquisa Ctrl+K abre projeto
ok   favorito pelo cabeçalho aparece na barra lateral
ok   notificação real: agente aguardando aprovação
ok   atividades em andamento no cabeçalho
ok   página de pesquisa: categoria e ordenação
ok   preferências: notificações e animações
ok   404 dentro da plataforma mantém a navegação
FAIL outra conta: sem admin e sem resultados alheios: page.goto: Timeout 30000ms exceeded. | Call log: |   - navigating to "http://localhost:3100/painel", waiting until "networkidle" | 

```
### E2E teams

```
FAIL pré-condição: agentes e projeto: page.goto: Timeout 30000ms exceeded.

```
### E2E telegram

```
FAIL menu e bot ativo (webhook): page.goto: Timeout 30000ms exceeded. | Call log: |   - navigating to "http://localhost:3100/", waiting until "networkidle" | 

```
### E2E voiceover

```
FAIL biblioteca vazia e nova narração: page.goto: Timeout 30000ms exceeded. | Call log: |   - navigating to "http://localhost:3100/", waiting until "networkidle" | 

```
</details>

## Suítes de interface

| Suíte | Status | Etapas |
|---|---|---|
| admin | falhou | 12 |
| analytics | aprovado | 12 |
| automation | aprovado | 12 |
| canvas | falhou | 1 |
| channels | falhou | 1 |
| core | aprovado | 12 |
| files | aprovado | 16 |
| idea-studio | falhou | 1 |
| knowledge | aprovado | 8 |
| marketing | falhou | 1 |
| marketplace | aprovado | 8 |
| navigation | falhou | 12 |
| plans | aprovado | 11 |
| security | aprovado | 13 |
| shorts | aprovado | 12 |
| sigma | aprovado | 12 |
| spyseo | aprovado | 10 |
| studio | aprovado | 11 |
| teams | falhou | 1 |
| telegram | falhou | 1 |
| visual | aprovado | 18 |
| voice | aprovado | 9 |
| voiceover | falhou | 1 |
| voicereview | aprovado | 11 |
| voicescript | aprovado | 10 |
| workspace-hub | aprovado | 12 |
| workspace | aprovado | 16 |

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

Comparação: 21bf71a (2026-12-15) → 739b13c (2026-12-15)

| Estágio | Antes | Depois |
|---|---|---|
| Formatação | aprovado | não executado |
| Análise estática | aprovado | não executado |
| Verificação de tipos | aprovado | não executado |
| Testes unitários | aprovado | não executado |
| Testes de integração | aprovado | não executado |
| Testes de interface (E2E) | aprovado | falhou |
| Segurança | aprovado | não executado |
| Build de produção | aprovado | não executado |
| Integrações externas | aprovado | não executado |
| Desempenho | não executado | não executado |

Testes: aprovados 313 → 0 · falhas 0 → 0 · pendentes 0 → 0 · arquivos 47 → 0
Falhas novas: 9
  - [Crítico] E2E admin
  - [Crítico] E2E canvas
  - [Crítico] E2E channels
  - [Crítico] E2E idea-studio
  - [Crítico] E2E marketing
  - [Crítico] E2E navigation
  - [Crítico] E2E teams
  - [Crítico] E2E telegram
  - [Crítico] E2E voiceover
Falhas resolvidas: 0
