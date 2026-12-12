# Integrações de IA e serviços externos (Bloco 29)

Camada central que conecta os provedores de IA e de dados ao SEO Master. Os agentes **nunca** chamam uma API
diretamente: tudo passa pelo **Agent Core** (`packages/agent-core`) → **roteador de provedores**
(`packages/ai/src/router.ts`) → **adaptador** de cada API oficial. Trocar ou acrescentar um provedor =
registrar um adaptador e seus modelos no catálogo; nenhum agente muda.

```
Agente / módulo ──► AgentCore.execute ──► ProviderRouter ──► AnthropicProvider  (Claude Messages API)
   (permissões, créditos,      (capacidades,     │          GeminiProvider     (Gemini generateContent)
    modelo, saúde, retentativas) disponibilidade,│          ManusProvider      (Manus API v2, tarefas)
                                 ativação admin) │
Visual Studio ─────────────────────────────────── GeminiImageProvider (Gemini 2.5 Flash Image)
Voz (Sentence Sync, VoiceScript, Voiceover) ───── ElevenLabsProvider  (ElevenLabs API v1)
SpySEO / Channel Architect ────────────────────── YouTube Data API v3 (chave, cota)
Analytics ─────────────────────────────────────── YouTube Analytics API v2 (OAuth 2.0 por usuário)
Telegram AI ───────────────────────────────────── Telegram Bot API (webhook com segredo)
```

## 1. Arquitetura de provedores

| Arquivo | Papel |
|---|---|
| `packages/ai/src/registry.ts` | `PROVIDERS`: id, nome, categoria, capacidades, autenticação, API oficial, serviços, limites e custos conhecidos, variável da credencial, situação (`integrated`). `ProviderHealth`: disjuntor por provedor. |
| `packages/ai/src/models.ts` | `MODEL_CATALOG`: modelos de texto/raciocínio com **capacidades documentadas** (`text`, `reasoning`, `vision`, `pdf`, `web_research`, `structured`), qualidade, velocidade, preço e execução longa. `selectModel`, `missingCapabilities`, `modelsInfo`. |
| `packages/ai/src/router.ts` | `ProviderRouter` (um `AIProvider` para todo o sistema) e `requiredCapabilities`. |
| `packages/ai/src/anthropic.ts`, `gemini.ts`, `manus.ts`, `image.ts`, `tts.ts` | Adaptadores das APIs oficiais. |
| `packages/agent-core/src/execute.ts` | `pickModels` (usuário > contratação > agente > plataforma) e `resolveModel` (capacidades + disponibilidade). |
| `modules/admin/src/integrations.ts` | Painel de integrações: verificações reais, uso, custos, erros, modelos, ativar/desativar. |
| `apps/api/src/app.ts` | Montagem: credenciais lidas do ambiente **só no servidor**; integrações desativadas no admin aplicadas a cada chamada. |

Disponibilidade de um modelo = adaptador implementado **e** credencial configurada **e** integração ativa no
painel. A interface mostra o motivo real quando algo não está disponível; nada é simulado.

## 2. Seleção de modelos

* **Ordem da escolha:** modelo da conversa (usuário) > contratação > configuração do agente > padrão da plataforma
  (`SEO_MASTER_AI_MODEL`, padrão `claude-opus-5-5`).
* **Capacidades exigidas** pela tarefa são calculadas da própria requisição: imagens → `vision`, PDF → `pdf`,
  pesquisa na internet → `web_research`; toda saída de agente é `structured`.
* **Escolha manual** sem a capacidade → erro claro (“O modelo X não oferece pesquisa na internet… Escolha outro
  modelo”). **Escolha automática** → o melhor modelo capaz e disponível **do mesmo provedor** do padrão
  (`selectModel` considera capacidade, disponibilidade, qualidade, custo e velocidade). Nenhum capaz → erro claro.
  Execuções longas (Manus) nunca são escolhidas automaticamente.
* **Alternativo (fallback):** só para falhas técnicas (indisponibilidade, limite, 5xx), nunca para recusas.
  Entre provedores **diferentes** só quando o alternativo foi configurado explicitamente no agente ou na
  contratação e atende às mesmas capacidades; na escolha do usuário, o alternativo é do mesmo provedor.
  Assim não há troca silenciosa de fornecedor que altere o resultado ou gere custos inesperados.
* **Especialidades:** Sigma, Script, SEO e agentes textuais → Claude (SEO e Research com a pesquisa na web do
  Claude; a Manus pode ser configurada como modelo de um agente de pesquisa). Thumbnail Architect / Visual
  Studio → Gemini Image. Voiceover Architect, VoiceScript e Sentence Sync → ElevenLabs. Análise de imagens pode
  usar Claude ou Gemini Flash (ambos com `vision`).

## 3. Provedores

### Claude (Anthropic) — integrado
* API: Messages API oficial (`@anthropic-ai/sdk`), `beta.messages.parse` com saída estruturada validada por Zod;
  pesquisa na web em duas fases (`web_search_20260209`/`web_fetch_20260209` → organização estruturada);
  fallback de servidor para recusas de política (Opus/Sonnet).
* Modelos: Opus 5.5, Sonnet 5.5, Haiku 5.5 — texto, raciocínio, imagens, PDF, pesquisa na web.
* Parâmetros: modelo, `effort` (low/medium/high), `max_tokens`, cancelamento (AbortSignal).
* Tokens de entrada/saída registrados em `usage_events` e `agent_runs`; custo estimado pela tabela de preços.
* Credencial: `ANTHROPIC_API_KEY`. Verificação no painel: `GET /v1/models`.
* **Streaming:** a API oferece, mas os agentes usam saída estruturada validada (o resultado só é válido quando
  completo). A conversa do AI Workspace mostra a mensagem “gerando” e atualiza ao concluir. Streaming parcial de
  texto na interface ficou como próximo passo.

### Gemini (Google) — integrado
* API: `POST https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent`, cabeçalho
  `x-goog-api-key`.
* **Texto e análise multimodal** (`GeminiProvider`): `gemini-3.8-flash` e `gemini-3.1-flash-lite` — texto,
  imagens e PDF enviados como `inlineData`, `systemInstruction`, `responseMimeType: application/json` +
  `responseJsonSchema` (gerado do esquema Zod) com validação local, `thinkingConfig.thinkingLevel` a partir do
  `effort`, tokens de entrada + saída + raciocínio. Bloqueios (`promptFeedback.blockReason`, `finishReason`
  SAFETY/PROHIBITED_CONTENT…) viram recusa; 401/403 → indisponível; 429 → limite (nova tentativa); 5xx → falha
  temporária; tempo limite de 120 s. **Esses modelos não geram imagens**; a pesquisa na web do Gemini não é usada.
* **Imagens** (`GeminiImageProvider`, Visual Production Studio — thumbnails, logos, banners, elementos):
  `gemini-2.5-flash-image`, geração e edição com referências e proporções; **sem fundo transparente**.
* Credencial: `GEMINI_API_KEY`. Verificação: `GET /v1beta/models`.

### ElevenLabs — integrado (Blocos 15–17)
* API oficial v1: vozes da conta (próprias/licenciadas), modelos, text-to-speech com tempos (`with-timestamps`),
  velocidade e parâmetros de voz, idioma onde o modelo aceita, speech-to-text (Scribe) para o Voiceover Review,
  cota da assinatura. **Sem clonagem de voz.**
* Interface padronizada `TTSProvider` usada por Sentence Sync, VoiceScript e Voiceover Architect (prévia,
  regeneração por frase, exportação). Credencial: `ELEVENLABS_API_KEY`.

### Manus AI — integrado (API oficial v2), opcional
* Verificação: existe API pública oficial e documentada (`https://open.manus.ai/docs/v2`), autenticação por chave
  `x-manus-api-key`, tarefas assíncronas com resultado estruturado.
* Adaptador `ManusProvider` (modelo `manus-standard`): `task.create` (privada, oculta da lista, **sem modo
  interativo**, `structured_output_schema`), `task.detail` a cada 10 s, `task.listMessages` →
  `structured_output_result` validado, `task.stop` em cancelamento, erro, pedido de confirmação ou tempo limite
  (20 min). Entrada limitada a ~5 mil tokens de texto; não envia imagens/PDF.
* Consumo em **créditos Manus** (`credit_usage`) registrado em `usage_events.provider_unit/provider_units`; o
  custo em US$ só é estimado se o administrador cadastrar a tarifa (unidade `credits`) e é confirmado na conta
  Manus. Sem tarifa cadastrada (valor maior que zero), apenas a conta isenta (proprietário) pode executar — evita uso
  sem cobrança. O administrador cadastra em Planos › Custos › "Adicionar tarifa de créditos do Manus" (US$ por milhão
  de créditos).
* Limites: `task.create` 10/min; `task.detail`/`task.listMessages` 100/min. Credencial: `MANUS_API_KEY`.
  Verificação: `GET /v2/task.list`.

### YouTube Data API v3 — integrado quando configurado
* Chave de API (`YOUTUBE_API_KEY`), somente dados públicos (canais, vídeos, títulos, descrições, estatísticas,
  busca) para SpySEO, Channel Architect, SEO e Research. Cota diária controlada e registrada (`spy_quota`).

### YouTube Analytics API — integrado com OAuth 2.0
* Cada usuário autoriza o próprio canal (PKCE + estado, tokens criptografados com `TOKEN_ENCRYPTION_KEY`,
  revogação). Escopos somente leitura; receita só com `yt-analytics-monetary.readonly`. Métricas privadas só de
  canais autorizados.

### Telegram Bot API — integrado quando configurado
* `TELEGRAM_BOT_TOKEN` + webhook com segredo; vínculo de conta por código de uso único; respeita permissões,
  limites e isolamento de dados de cada usuário.

### NotebookLM — **pendente (sem integração)**
* A única API oficial é a do **NotebookLM Enterprise** (Google Cloud, v1alpha, licença Gemini Enterprise): cria,
  lista e exclui cadernos e envia/exclui fontes, mas **não tem endpoint de consulta/chat às fontes**. Não é
  adequada para consulta fundamentada; nada é chamado nem automatizado. O **SEO Knowledge Studio** é a base de
  conhecimento nativa (índice, recuperação e chat com citações).

## 4. Painel de integrações (Admin → Integrações)

Para cada serviço: categoria, API oficial, autenticação, credencial mascarada (4 últimos caracteres), estado
(`ok`, `degraded`, `down`, `not_configured`, `not_integrated`, `disabled`), última verificação e último uso,
operações e custo estimado em 30 dias, créditos do provedor (Manus), disjuntor, modelos com capacidades e preço,
limites e custos conhecidos, erros recentes e requisitos. **Ativar/desativar** (Claude, Gemini, ElevenLabs,
Manus) exige a permissão `integrations`, pede confirmação (motivo obrigatório ao desativar), vai para a auditoria
e para o histórico versionado das configurações (`integrations.disabled`). Desativada, nenhuma chamada sai para
o provedor e os módulos mostram a indisponibilidade.

Rotas: `GET /api/admin/integrations`, `POST /api/admin/integrations/:id/check`,
`POST /api/admin/integrations/:id/status` `{ enabled, reason, confirm }`.

## 5. Custos

* Cada chamada registra em `usage_events`: provedor, modelo, finalidade, tokens (ou unidades do provedor),
  agente, contratação, tarefa, projeto, usuário, recurso, **custo estimado** (micro-US$) e `exempt`.
* Admin → Financeiro: custo por provedor (estimado × **confirmado** pela fatura, lançado em “Custos confirmados”),
  por período, agente, projeto e usuário.
* **Proprietário principal:** acesso interno gratuito e ilimitado (sem débito de créditos, assinatura ou bloqueio
  comercial). Os custos reais dos provedores continuam registrados (`exempt = true`) e aparecem separados; cotas,
  tarifas e limites técnicos dos fornecedores continuam valendo.

## 6. Segurança e falhas

* Chaves só em variáveis de ambiente do servidor; nunca no frontend nem em logs (o painel mascara e os erros das
  verificações passam por `redactText`). Credenciais OAuth isoladas por usuário e criptografadas em repouso.
* Respostas validadas (esquemas Zod/JSON); tempo limite por chamada; novas tentativas com espera exponencial só
  para falhas transitórias; disjuntor por provedor (3 falhas → pausa crescente até 10 min); falhas registradas em
  `agent_runs`, incidentes e verificações; mensagens claras ao usuário. Falha de um provedor não derruba os demais.

## 7. Variáveis de ambiente (nomes)

`ANTHROPIC_API_KEY`, `SEO_MASTER_AI_MODEL`, `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `MANUS_API_KEY`,
`YOUTUBE_API_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`,
`TOKEN_ENCRYPTION_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_URL`, `TELEGRAM_WEBHOOK_SECRET`.

## 8. Testes

* `packages/ai/test/providers.test.ts`: Gemini (formato exato da requisição, imagem/PDF inline, esquema JSON,
  raciocínio, tokens, bloqueios, erros oficiais, alternativo só no Gemini), Manus (criação privada e não
  interativa, acompanhamento, resultado estruturado, créditos, `task.stop` em espera/erro/tempo limite, erros
  oficiais, recusa de imagens), roteador (despacho, disponibilidade, ativação no admin, capacidades, alternativo
  entre provedores só quando compatível) e seleção automática.
* `packages/ai/test/anthropic.test.ts`, `tts.test.ts`: Claude e ElevenLabs.
* `packages/agent-core/test/core.test.ts`: escolha e resolução de modelo por capacidade.
* `modules/admin/test/admin.test.ts`: painel (Manus verificado, NotebookLM pendente, ativar/desativar auditado sem
  chamadas ao provedor, modelos e capacidades do Gemini).
* As chamadas reais às APIs dependem das chaves do ambiente: sem elas, os testes usam transporte HTTP simulado
  que confere o formato oficial, e o painel mostra “Não configurada”.
