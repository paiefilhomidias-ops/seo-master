# Relatório de QA — 2026-12-15 15:30 UTC

Commit `8712767` (com alterações não commitadas) · branch `claude/kind-ritchie-pljtam` · Node v22.23.5

**Resultado: bloqueado** · falhas bloqueantes: 5

> Testes de agentes usam o provedor de IA de teste (FakeProvider/E2E): respostas simuladas, marcadas com provedor/modelo "fake". Execuções reais só com credenciais configuradas (ver estágio de integrações).

## Estágios

| # | Estágio | Severidade em falha | Status | Resumo | Duração |
|---|---|---|---|---|---|
| 1 | Formatação | Baixo | aprovado | 0 ocorrência(s) | 0 s |
| 2 | Análise estática | Alto | aprovado | 801 arquivos, 0 ocorrência(s) | 0 s |
| 3 | Verificação de tipos | Crítico | falhou | 5 erro(s) de tipo | 163 s |
| 4 | Testes unitários | Crítico | aprovado | 12 arquivos · 64 aprovados · 0 falhas · 0 pendentes | — |
| 5 | Testes de integração | Crítico | aprovado | 35 arquivos · 249 aprovados · 0 falhas · 0 pendentes | — |
| 6 | Testes de interface (E2E) | Crítico | não executado | use --e2e=all ou --e2e=suite1,suite2 | 0 s |
| 7 | Segurança | Crítico | aprovado | 4 arquivos · 38 aprovados · 0 falhas · 0 pendentes · auditoria: info 0, low 0, moderate 0, high 0, critical 0 | 1 s |
| 8 | Build de produção | Crítico | aprovado | todos os pacotes | 8 s |
| 9 | Integrações externas | Alto | aprovado | aprovadas: storage · pendentes: anthropic, gemini, elevenlabs, manus, youtube_data, youtube_analytics, telegram, stripe, notebooklm | 7 s |
| 10 | Desempenho | Médio | não executado | use --perf | 0 s |

## Totais

- Arquivos de teste (vitest): 47
- Testes aprovados: 313
- Testes com falha: 0
- Testes pendentes (pulados/todo): 0
- Suítes E2E executadas: 0 (0 etapas)
- Cobertura (src, v8): linhas 50.6% · instruções 46.6% · funções 35.4% · ramificações 35.8%

## Falhas

| Severidade | Estágio | Módulo | Falha | Aprovação |
|---|---|---|---|---|
| Crítico | types | @seo-master/agent-core | Erro de tipo | — |
| Crítico | types | @seo-master/agent-core | Erro de tipo | — |
| Crítico | types | @seo-master/agent-core | Erro de tipo | — |
| Crítico | types | @seo-master/agent-core | Erro de tipo | — |
| Crítico | types | @seo-master/agent-core | Erro de tipo | — |

<details><summary>Detalhes</summary>

### Erro de tipo

```
@seo-master/agent-core:typecheck: test/agents-each.test.ts(75,66): error TS2322: Type 'string' is not assignable to type '"assistant" | "sigma" | "idea-studio" | "studio-assistant" | "channel-architect" | "analytics-analyst" | "spyseo-analyst" | "knowledge-studio" | "voiceover-architect" | "voicescript-architect" | ... 4 more ... | "marketing-ai"'.
```
### Erro de tipo

```
@seo-master/agent-core:typecheck: test/agents-each.test.ts(82,56): error TS2322: Type 'string' is not assignable to type '"assistant" | "sigma" | "idea-studio" | "studio-assistant" | "channel-architect" | "analytics-analyst" | "spyseo-analyst" | "knowledge-studio" | "voiceover-architect" | "voicescript-architect" | ... 4 more ... | "marketing-ai"'.
```
### Erro de tipo

```
@seo-master/agent-core:typecheck: test/agents-each.test.ts(88,68): error TS2322: Type 'string' is not assignable to type '"assistant" | "sigma" | "idea-studio" | "studio-assistant" | "channel-architect" | "analytics-analyst" | "spyseo-analyst" | "knowledge-studio" | "voiceover-architect" | "voicescript-architect" | ... 4 more ... | "marketing-ai"'.
```
### Erro de tipo

```
@seo-master/agent-core:typecheck: test/agents-each.test.ts(98,61): error TS2345: Argument of type '"invalid_response"' is not assignable to parameter of type '"cancelled" | "unavailable" | "refused" | "invalid_output" | "rate_limited" | "provider_error"'.
```
### Erro de tipo

```
@seo-master/agent-core:typecheck: test/agents-each.test.ts(100,63): error TS2322: Type 'string' is not assignable to type '"assistant" | "sigma" | "idea-studio" | "studio-assistant" | "channel-architect" | "analytics-analyst" | "spyseo-analyst" | "knowledge-studio" | "voiceover-architect" | "voicescript-architect" | ... 4 more ... | "marketing-ai"'.
```
</details>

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
| storage | aprovado | Disco local gravável; 30.113 MB livres. |
| notebooklm | pendente | Pendente: a única API oficial (NotebookLM Enterprise, Google Cloud, v1alpha) só gerencia cadernos e fontes — não há endpoint de consulta. Nada é chamado nem simulado; a base nativa é o SEO Knowledge S |

## Testes pendentes

- Testes de interface (E2E): não solicitado nesta execução
- Desempenho: não solicitado nesta execução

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
| R-001 | Alto | integrações | pendente | Nenhuma integração externa (Claude, Gemini, ElevenLabs, Manus, YouTube Data/Analytics, Telegram, Stripe) foi verificada com credencial real neste ambiente |
| R-002 | Alto | agentes | pendente | Qualidade das respostas dos agentes não testada contra modelos reais: os testes usam o provedor de teste (respostas simuladas, modelo 'fake') |
| R-003 | Alto | infraestrutura | aberto | PGlite embarcado bloqueia o event loop sob carga; nenhuma capacidade de usuários simultâneos foi medida em infraestrutura de produção |
| R-004 | Médio | apps/desktop | pendente | Suíte E2E do app Electron (desktop-electron) exige o binário do Electron e xvfb; fica fora do pipeline padrão |
| R-005 | Médio | e-mail | pendente | Envio real de e-mail (SMTP) não verificado: os testes usam o CapturingMailer |
| R-006 | Baixo | ferramentas | aceito | Sem ESLint/Prettier: análise estática = TypeScript estrito + regras do QA (testes focados/pulados, debugger, credenciais, conflitos) + git diff --check |
| R-007 | Baixo | integrações | aceito | NotebookLM sem API oficial de consulta: permanece não integrado (nada simulado) |
