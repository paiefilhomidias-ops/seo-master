# YouTube Analytics (Bloco 19)

Módulo `modules/analytics` (`@seo-master/module-analytics`), rotas `/metricas`, `/metricas/:id` e
`/metricas/:id/videos/:videoId`, API em `/api/analytics/*`. Conecta canais **do próprio usuário** por OAuth 2.0 e mostra
dados oficiais com **fonte, atualidade e disponibilidade** de cada métrica. Nada é simulado em produção.

## Documentação oficial consultada (dezembro de 2026)
- YouTube Analytics API — métricas, dimensões, relatórios de canal e `reports.query`: métricas processadas têm **atraso
  de 48–72 h**; relatório por tempo (`day`/`month`, opcional `creatorContentType`), principais vídeos (`video`,
  `maxResults` ≤ 200 e `sort` obrigatórios), retenção (`elapsedVideoTimeRatio`, um vídeo por consulta).
- `creatorContentType` (desde 01/01/2019): `VIDEO_ON_DEMAND`, `SHORTS`, `LIVE_STREAM`, `STORY`, `UNSPECIFIED`.
- Mudança de 31/03/2025: nos Shorts, `views` conta cada início/repetição; `engagedViews` mantém o critério anterior.
- **Impressões e CTR não existem na Analytics API**. Desde 15/01/2026 vêm da **YouTube Reporting API**, relatório
  `channel_reach_basic_a1` (`video_thumbnail_impressions`, `video_thumbnail_impressions_ctr`, por dia e vídeo): o job
  gera relatórios diários (~48 h depois) e **até 30 dias de histórico** anteriores à criação; dados retroativos
  ("backfill") substituem o dia.
- OAuth para aplicativos web: `access_type=offline`, consentimento granular (o app confere os escopos concedidos),
  `invalid_grant` = autorização revogada/expirada, revogação em `oauth2.googleapis.com/revoke`.

## Permissões e estados de integração
| Estado | Significado | O que a interface faz |
|---|---|---|
| **Pendente de configuração** | Faltam `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` ou `TOKEN_ENCRYPTION_KEY` | Lista o que falta e os passos; não mostra botão de conectar |
| **Conectado** (`active`) | Tokens válidos (renovados automaticamente) | Sincroniza diariamente e sob demanda |
| **Reconexão necessária** (`reauth_required`) | O Google respondeu `invalid_grant` (acesso revogado/expirado) | Aviso + "Reconectar"; dados já coletados continuam visíveis |
| **Desconectado** (`disconnected`) | O usuário desconectou: autorização revogada no Google e tokens apagados | Mostra os dados guardados (totais a partir do histórico) |

Escopos (somente leitura, mínimos): `youtube.readonly` e `yt-analytics.readonly` (obrigatórios);
`yt-analytics-monetary.readonly` só se o usuário marcar "incluir receita". Sem os obrigatórios, a conexão é recusada e
o token, revogado.

Segurança: estado anti-CSRF guardado como hash e ligado ao usuário (10 min, uso único), **PKCE S256**, tokens
criptografados com **AES-256-GCM** (`TOKEN_ENCRYPTION_KEY`), nunca enviados ao navegador; o retorno do Google exige a
mesma sessão que iniciou a autorização; renovação com trava por conexão e nova tentativa em 401.

## Métricas por fonte e disponibilidade
| Indicador | Fonte | Atualidade | Indisponível quando |
|---|---|---|---|
| Visualizações, visualizações engajadas, tempo de exibição, duração média, % média assistida, ganho/perda de inscritos | YouTube Analytics API | Processado (48–72 h) | Antes da primeira sincronização |
| Inscritos atuais | YouTube Data API | Contagem atual (pode ser arredondada) | Canal oculta o número; filtros por tipo/vídeo ("não se aplica") |
| Impressões e CTR | YouTube Reporting API | Diário (~48 h); histórico só 30 dias antes da conexão | Relatório ainda não gerado; período fora da cobertura (parcial ou "fora da cobertura") |
| Receita estimada | YouTube Analytics API (monetário) | Processado; ajustes no fim do mês | Sem permissão de receita; canal sem dados monetários |
| Inscritos por dia, marcos | Calculado (total atual − ganhos líquidos posteriores) | Derivado | Sem total de inscritos |

Cada cartão mostra valor, período anterior de mesmo tamanho, diferença absoluta e percentual, minigráfico, explicação,
período e fonte; métricas indisponíveis aparecem com o motivo (sem zero inventado).

## Funcionalidades
- **Painel**: indicadores acima, gráfico do indicador escolhido (com tabela), visualizações por tipo, exportação CSV.
- **Filtros**: 7/28/90/365 dias ou personalizado; canal; vídeo; Shorts/vídeos longos/ao vivo/canal inteiro; data de
  publicação; indicador. Totais do período consultados na Analytics API (exatos, com cache); série diária guardada;
  filtros de vídeo usam `filters=video==…` (até 500 por consulta).
- **Vídeos**: métricas do período por vídeo (até 1.000), impressões/CTR por vídeo; **página do vídeo** com período ×
  anterior, evolução diária, total desde a publicação e **curvas de retenção** (absoluta e relativa).
- **Shorts**: indicadores só de Shorts, engajamento (curtidas+comentários+compartilhamentos ÷ visualizações), lista e
  **frequência semanal de publicação × visualizações** (relação observada, não causa).
- **Comparações**: período × período; vídeo × vídeo **do mesmo tipo** nos primeiros 7/28 dias após publicar (janela
  justa) ou no mesmo período; canal × canal (período alinhado ao dado processado comum). Diferenças absolutas e %.
- **Histórico**: visualizações, horas e saldo de inscritos por mês (até 2 anos sincronizados), inscritos estimados,
  publicações por mês, vídeos recentes × antigos, marcos (criação, primeiro vídeo/Short, faixas de inscritos, melhor
  dia), contagens registradas a cada sincronização.
- **Relatórios inteligentes**: fatos numerados calculados no servidor (F1, F2…) + análise da IA pelo Agent Core
  (`analytics-analyst`) com itens marcados **fato** ou **hipótese**; evidências inexistentes são removidas e "fato" sem
  evidência vira hipótese; sem promessas. Exportação **PDF** (LibreOffice no servidor) e **CSV** (UTF-8 com BOM).
- **Sincronização assíncrona** (`yta_jobs`, retomada após reinício, diária automática): Data API (canal, vídeos) →
  Analytics API (2 anos na primeira vez; depois incremental com 5 dias de sobreposição) → tipos de conteúdo por vídeo →
  Reporting API (alcance) → resumo para agentes. Cache de consultas (`yta_cache`: 6 h recentes, 7 dias para períodos
  fechados; usa a última resposta se a API falhar).

## Agentes
Pelo Agent Core (`analyticsContextFor`): só quando o projeto está ligado ao canal da plataforma vinculado à conexão e o
dono liberou o agente nas permissões. Sigma (resumo para priorizar — também no planejamento), SEO Agent (vídeos e CTR),
Script Agent (retenção), Thumbnail Architect (impressões/CTR, **sem presumir causalidade**), Shorts Architect (Shorts),
Research Agent. Receita só com permissão explícita. **SpySEO**: "Importar do YouTube Analytics" no canal protagonista,
com fonte registrada, nunca aplicado a concorrentes.

## Banco e testes
Tabelas `yta_connections`, `yta_oauth_states`, `yta_daily`, `yta_videos`, `yta_reach_daily`, `yta_reach_reports`,
`yta_snapshots`, `yta_cache`, `yta_jobs`, `yta_events`, `yta_reports` (migrações `0034`, `0035`; RLS por workspace;
estados OAuth só do próprio usuário).
- `modules/analytics/test/analytics.test.ts` (8): criptografia/PKCE/períodos/CTR/marcos; integração pendente; OAuth
  (escopos mínimos, PKCE, estado de outro usuário, cancelamento, permissão desmarcada, estado reutilizado); conexão,
  sincronização e painel (fontes, disponibilidade, filtros consistentes, 365 dias, personalizado, fora da cobertura),
  vídeos, retenção, Shorts, comparações, histórico; receita com/sem monetização e canais; renovação, revogação,
  reconexão, desconexão e exclusão; agentes e SpySEO; relatório (evidências, CSV, PDF real).
- `e2e/analytics.cjs` (12 etapas) com o Google simulado **somente no servidor de teste** (`FakeGoogle`, tela de
  consentimento de teste, mesmos formatos das APIs).

## Configuração (produção)
1. Google Cloud: ativar YouTube Data API v3, YouTube Analytics API e YouTube Reporting API.
2. Tela de consentimento OAuth com os escopos acima (apps não verificados só aceitam usuários de teste).
3. Cliente OAuth "Aplicativo da Web" com o endereço de retorno `https://<seu domínio>/api/analytics/oauth/callback`.
4. `apps/api/.env`: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`,
   `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`). PDF requer LibreOffice (`soffice`) no servidor.
