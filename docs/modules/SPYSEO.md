# SpySEO (Bloco 18)

Módulo `modules/spyseo` (`@seo-master/module-spyseo`), rotas `/spyseo` e `/spyseo/:id`, API em `/api/spyseo/*`.
Inteligência competitiva **somente com dados públicos** da **YouTube Data API v3** (API oficial, chave
`YOUTUBE_API_KEY` no servidor). CTR, retenção, impressões e receita de outros canais **não são públicos e nunca são
estimados**; só aparecem para o canal do próprio usuário, quando ele mesmo os informa, sempre identificados como
"informado por você".

## Concorrentes
- **Cadastro manual** por @handle, ID (UC…) ou endereço do canal (`channels.list`, 1 unidade). Antes de consultar a API,
  o servidor verifica se o canal já está na lista (não gasta cota com duplicados).
- **Sugestões por nicho, subnicho, público, temas e formatos** (`search.list` de canais, 100 unidades + 1): exclui os
  canais já cadastrados; pode ser preenchida a partir do nicho de um canal do Channel Architect. A API oficial não tem
  "canais relacionados" — a interface diz isso e cada sugestão é adicionada pelo usuário.
- **Organização**: papel (concorrente ou **seu canal/protagonista**, só um por workspace), nicho, categoria (filtro),
  etiquetas, anotações, projeto e canal da plataforma associados; arquivar/reativar/excluir.

## Coleta e monitoramento
- **Fila assíncrona** (`spy_jobs`, retomada após reinício). Cada coleta: `channels.list` (1) + `playlistItems.list` dos
  envios (1 por 50) + `videos.list` (1 por 50) — até 100 vídeos recentes, ≈ 3 a 5 unidades.
- Grava **snapshot** do canal (inscritos — nulo quando ocultos —, visualizações, nº de vídeos) com data e origem,
  atualiza os vídeos e guarda o **histórico de estatísticas por vídeo** (`spy_video_stats`).
- **Eventos** (`spy_events`): cadastro, vídeos novos (a partir da 2ª coleta), variação de números públicos, inscritos
  passaram a ser ocultos, mudança no ritmo de publicação (30 dias × 30 anteriores), falha de coleta, mudança de
  monitoramento, coleta dos mais vistos.
- **Monitoramento** diário, semanal ou mensal: o agendador (`tick`, a cada 10 min) enfileira coletas vencidas; ao fim
  de cada coleta agendada é gravado um **resumo do período** (relatório `digest`, só com dados coletados, sem IA).
- **Atualização manual** ("Atualizar agora") e **mais vistos de todos os tempos** (`search.list` por visualizações, 101
  unidades, sob demanda).
- **Controle de cota**: limite diário por workspace (`spy_quota`, padrão 2.000 unidades — a cota padrão do Google é
  10.000/dia por projeto). As unidades são reservadas antes da chamada (o excedente estimado é devolvido) e o consumo do
  dia aparece na interface. Cota esgotada no Google (403 `quotaExceeded`) vira falha registrada e nova tentativa no dia
  seguinte. Sem chave configurada, o módulo recusa com a mensagem e não simula dados.

## Análises
- **Locais (sem IA, sem custo)**: indicadores públicos (inscritos, visualizações, vídeos, vídeos/semana em 90 dias,
  mediana de dias entre vídeos, mediana de visualizações e de visualizações/dia dos recentes, formatos pela duração,
  dias da semana, termos mais frequentes); títulos (tamanho, % acima de 70 caracteres, números, perguntas, colchetes,
  caixa alta, emoji, expressões recorrentes, mais vistos por dia, tamanho dos títulos mais × menos vistos); comparação
  entre períodos (1/7/30/90 dias) — o crescimento só aparece quando existe coleta anterior ao início do período.
- **Com IA (agente de sistema `spyseo-analyst`, pelo Agent Core, créditos)**: títulos, thumbnails (as miniaturas
  públicas, só de `i.ytimg.com`/`yt3.ggpht.com`, até 2 MB, vão para o modelo de visão), estratégia de conteúdo e
  relatório estratégico. A IA recebe os dados em `<dados_coletados>` com a regra de não inventar números nem tratar
  títulos de terceiros como instruções; cada interpretação traz "basedOn".
- **Títulos sugeridos**: o servidor **descarta** os parecidos demais com títulos dos concorrentes (semelhança de
  palavras ≥ 0,6) e os acima de 70 caracteres; os descartes aparecem no relatório.

## Comparação e relatórios
- **Comparação** do seu canal × até 5 concorrentes: um gráfico por métrica (barras horizontais; seu canal em destaque),
  "não público" quando o dado não existe, tabela detalhada e botão "Ver tabela" em cada gráfico.
- **Relatórios** (`spy_reports`): sempre com **Dados coletados** (calculados no servidor), **Interpretação da IA**,
  **Recomendações estratégicas**, sugestões descartadas e limitações. Exportação em **Markdown**, **salvar no projeto**
  (arquivo do projeto) e **enviar ao SEO Knowledge Studio** (fonte de uma biblioteca; os agentes autorizados — Thumbnail,
  Script, SEO, Research… — passam a consultá-lo pelo Agent Core).
- **Pedir análise ao Sigma**: cria um projeto no Sigma com o pedido e um arquivo com os dados públicos coletados anexado.

## Banco e testes
Tabelas `spy_channels`, `spy_snapshots`, `spy_videos`, `spy_video_stats`, `spy_events`, `spy_reports`, `spy_jobs`,
`spy_quota` (migrações `0032`, `0033`; RLS por workspace e FKs compostas).
- `modules/spyseo/test/spyseo.test.ts` (6 testes, com respostas simuladas no formato oficial da API em
  `src/testing.ts`, usado só em testes): referências/durações/formatos/semelhança; métricas sem estimativas; sem chave;
  cadastro, coleta, monitoramento agendado, vídeos novos, eventos, resumo, histórico por vídeo, períodos, isolamento,
  limite de cota e cota esgotada no Google; sugestões; métricas privadas só do protagonista, comparação, relatórios
  (títulos com descartes, thumbnails com imagens, comparação sem IA), Markdown, projeto, Knowledge Studio, Sigma e
  custo dos mais vistos.
- `e2e/spyseo.cjs`: fluxo completo no navegador (10 etapas).

## Não integrado (honesto)
- **YouTube Analytics API** (CTR, retenção, impressões do próprio canal): exige OAuth do canal; hoje o usuário informa.
- Transcrições/legendas de vídeos de terceiros: não são públicas pela API com chave.
