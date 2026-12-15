# Testes, qualidade e QA (Bloco 33)

Este documento descreve como a qualidade do SEO Master é verificada, o que cada estágio cobre,
como ler os relatórios e quais limites os testes têm.

## Princípios

- **Nada é inventado.** Um estágio que não rodou aparece como "não executado". Uma integração sem
  credencial aparece como **pendente**, nunca como aprovada.
- **Respostas simuladas ficam marcadas.** Os testes de agentes usam o provedor de IA de teste
  (`FakeProvider` nos testes automatizados; respostas com "[teste]" no E2E). Cada execução simulada
  é gravada com o modelo `fake` e o consumo com o provedor `fake`. Uma execução real só existe com
  credencial configurada (ver o estágio de integrações).
- **Ambientes próprios.** Os testes criam bancos PGlite temporários e contas próprias. Nada roda
  contra o banco de produção, e não se criam dados fictícios em produção.
- **Falha não se esconde.** Não se desativa um teste (`.skip`/`.only` são barrados pela análise
  estática) nem se muda o resultado esperado sem motivo técnico. Uma falha só deixa de bloquear
  com uma aprovação explícita em `qa/waivers.json`.

## Ferramentas

| Necessidade | Ferramenta | Observação |
|---|---|---|
| Testes unitários e de integração | Vitest 5.1.2 (já usado em 29 pacotes) | Integração = arquivo que sobe banco (`createDb`), a API (`buildApp`) ou processos reais (ffmpeg) |
| Cobertura | `@vitest/coverage-v8` 5.1.2 | Provedor oficial do Vitest; mede `src/**` de cada pacote |
| Interface (E2E) | Playwright + Chromium (`e2e/*.cjs`) | Contra a API de teste (`apps/api/test/e2e-server.ts`) e o build de produção do web |
| Tipos | TypeScript estrito (`tsc` por pacote, via turbo) | |
| Formatação | `git diff --check` | Espaços no fim da linha, linhas em branco no fim do arquivo, marcadores de conflito |
| Análise estática | Regras do `scripts/qa/run.mjs` | `.only`, `.skip`, `debugger`, credenciais no código, marcadores de conflito |
| Dependências | `pnpm audit --prod` | Vulnerabilidade crítica bloqueia; alta é registrada como falha de severidade Alta |
| Integrações externas | `pnpm --filter @seo-master/api qa:integrations` | As mesmas verificações oficiais do Admin › Integrações, sem custo de geração |
| Desempenho | `apps/api/test/perf/bench.ts` (Bloco 32) | Opcional (`--perf`) |
| Pipeline | GitHub Actions `.github/workflows/quality.yml` | |

Não foram adotados ESLint nem Prettier: exigiriam reformatar e reconfigurar o repositório inteiro.
A análise estática fica no TypeScript estrito e nas regras do QA (risco R-006 em `qa/issues.json`).

## Pipeline

```bash
node scripts/qa/run.mjs                        # todos os estágios, exceto interface e desempenho
node scripts/qa/run.mjs --e2e=all              # inclui as suítes de interface
node scripts/qa/run.mjs --e2e=navigation,files # suítes escolhidas
node scripts/qa/run.mjs --only=static,types    # só alguns estágios
node scripts/qa/run.mjs --perf                 # inclui o benchmark
node scripts/qa/run.mjs compare qa/reports/<A> qa/reports/<B>
```

| # | Estágio | Severidade de uma falha | O que verifica |
|---|---|---|---|
| 1 | Formatação | Baixo | `git diff --check` no repositório inteiro |
| 2 | Análise estática | Alto (credencial ou conflito: Crítico) | Testes focados ou pulados, `debugger`, segredos, conflitos |
| 3 | Tipos | Crítico | `typecheck` de todos os pacotes |
| 4 | Unitários | Crítico | Arquivos Vitest sem banco nem API |
| 5 | Integração | Crítico | Arquivos Vitest com banco, API ou processos reais |
| 6 | Interface (E2E) | Crítico | Suítes Playwright; a API de teste é reiniciada para cada suíte |
| 7 | Segurança | Crítico | Testes de isolamento, permissões e varredura, mais `pnpm audit --prod` |
| 8 | Build de produção | Crítico | `turbo run build` (web, desktop e extensão) |
| 9 | Integrações externas | Alto | Verificação oficial real; sem credencial = pendente |
| 10 | Desempenho | Médio | Benchmark opcional; nenhuma capacidade de usuários é afirmada |

**Bloqueio:** o runner termina com código 1 quando há uma falha **Crítica** sem aprovação. No GitHub,
torne o check "Qualidade / qa" obrigatório na proteção da branch principal. Assim a publicação
automática fica bloqueada até a falha ser corrigida ou aprovada.

**Aprovação explícita** (`qa/waivers.json`): só vale com `stage`, `approvedBy` (o responsável
autorizado), `reason` técnico e, de preferência, `expires`. O relatório mostra quem aprovou e por quê.

## Relatórios, histórico e comparação

Cada execução grava os seguintes arquivos:

- `qa/reports/<data>-<commit>/report.json`: todos os dados (estágios, arquivos de teste, falhas, cobertura, integrações);
- `qa/reports/<data>-<commit>/report.md`: o mesmo conteúdo legível, com:
  - testes executados, aprovados, com falha e pendentes;
  - falhas por severidade (Crítico, Alto, Médio, Baixo) e módulo afetado;
  - cobertura;
  - integrações;
  - estágios pendentes;
  - problemas conhecidos;
  - **comparação com a execução anterior** (falhas novas e resolvidas, variação de testes e de cobertura);
- `qa/history.jsonl`: uma linha por execução, para acompanhar a evolução entre versões.

Os problemas encontrados, as correções e os riscos ficam em `qa/issues.json`. Cada um tem severidade,
módulo, status (corrigido, aberto, pendente ou aceito), a correção e o teste de regressão.

## Cobertura funcional dos testes

### Unidade e regras de negócio
Créditos, planos e reservas (`packages/billing`), autenticação, sessões, senhas, CSRF e aprovações
(`modules/security`), permissões de agentes e ferramentas (`packages/agent-core`), validação real de
arquivos (`packages/files`), identificação do proprietário (`packages/billing`, `qa-sweep`) e
processamento de tarefas (`modules/workspace`). Os erros dos provedores também têm testes: o
Claude (autenticação, limite, sobrecarga, erro do servidor, rede) e o Gemini, o Manus e a ElevenLabs
(`packages/ai`).

### Agentes (cada um individualmente)
`packages/agent-core/test/agents-each.test.ts` roda cada agente de sistema e cada agente do Marketplace
pelo Agent Core. Para cada um, verifica:

- as instruções enviadas ao modelo (identidade, tarefa do módulo e regras de segurança);
- o modelo escolhido (o `requestedModel` gravado é o da definição);
- as ferramentas autorizadas: uma ferramenta não habilitada é recusada antes de chamar a IA;
- a contratação;
- o registro da execução, com o resultado salvo;
- a cobrança de créditos;
- a nova tentativa após falha transitória;
- o registro de falha definitiva, sem resultado inventado;
- a marca de execução simulada.

Equipes, dependências entre agentes, memória, contexto e comunicação com o Sigma já são cobertos em
`packages/agent-core/test/core.test.ts` e nos módulos Sigma e Teams.

### Integrações entre módulos
| Integração | Onde é testada |
|---|---|
| Sigma ↔ Core | `modules/sigma/test`, `packages/agent-core/test/core.test.ts`, E2E `sigma` |
| Marketplace ↔ Studio | `modules/agents/test`, E2E `marketplace`, `studio` |
| Canvas ↔ execução real | `modules/canvas/test`, E2E `canvas` |
| Idea Studio ↔ Script Agent | `modules/ideas/test`, E2E `idea-studio` |
| VoiceScript ↔ Voiceover | `modules/voice/test`, E2E `voicescript` |
| Voiceover ↔ Sentence Sync | `modules/voice/test`, E2E `voiceover`, `voice` |
| Review ↔ áudio | `modules/voice/test` (ffmpeg real), E2E `voicereview` |
| Workspace ↔ armazenamento | `modules/files/test`, `packages/files/test`, E2E `files`, `workspace` |
| Hub ↔ tarefas | `modules/workspace/test/hub.test.ts`, E2E `workspace-hub` |
| Analytics ↔ APIs oficiais | `modules/analytics/test` (Google simulado no transporte HTTP), E2E `analytics` |
| SpySEO ↔ YouTube público | `modules/spyseo/test`, E2E `spyseo` |
| Telegram ↔ autenticação | `modules/telegram/test`, E2E `telegram` |
| Admin ↔ permissões | `modules/admin/test`, `apps/api/test/qa-sweep.test.ts`, E2E `admin` |
| Knowledge ↔ base | `modules/knowledge/test`, E2E `knowledge` |

Nesses testes, as APIs externas (Google, YouTube, Telegram, Stripe, ElevenLabs) são simuladas no
transporte HTTP, no formato oficial. Isso prova o fluxo da plataforma, **não** que a integração real
funciona. O que prova a integração real é o estágio 9, com credenciais.

### Segurança e privacidade (`apps/api/test/qa-sweep.test.ts`)
- **Todas as rotas** da API (tabela de rotas do Fastify, mais de 700): sem sessão, toda rota não pública responde 401 e nenhuma responde 5xx.
- **Admin e Marketing:** um usuário comum com cabeçalhos ou cookies forjados (`x-platform-admin`, `x-owner`, `role=owner`) recebe 403 em todas as rotas `/api/admin*` e `/api/marketing*`.
- **IDOR:**
  - o usuário A cria recursos em 16 áreas (projetos, conversas, tarefas, canais, eventos, arquivos, pastas, ideias, Sigma, equipes, Knowledge, voz, VoiceScript, Shorts, memória, contratações);
  - o usuário B chama cada rota com os ids de A;
  - nenhuma leitura devolve dados de A, nenhuma escrita é aceita e nenhuma rota responde 5xx.
- **Proprietário:**
  - é reconhecido só pelo servidor: `PLATFORM_OWNER_USER_ID` mais o dono verificado em `PLATFORM_ADMIN_EMAILS`;
  - acessa todos os módulos e usa a IA com saldo zero;
  - o custo externo continua registrado por provedor;
  - o usuário comum sem créditos recebe 402;
  - sem a configuração no servidor, o mesmo e-mail volta a ser comum.

### Desempenho
Ver `docs/PERFORMANCE.md`. **Nenhuma capacidade em número de usuários simultâneos é afirmada.**

## Limites conhecidos

Ver `qa/issues.json` (itens `R-*`):

- integrações externas sem credencial real neste ambiente;
- qualidade das respostas não avaliada com modelos reais;
- PGlite sob carga;
- Electron fora do pipeline;
- SMTP real não verificado;
- sem linter dedicado;
- NotebookLM sem API de consulta.
