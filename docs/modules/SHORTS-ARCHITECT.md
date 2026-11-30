# Shorts Architect (Bloco 10)

Produção de YouTube Shorts: pesquisa, ideias, roteiro, cortes de vídeos longos, montagem vertical,
narração enviada, legendas, SEO, revisão, render em MP4 9:16 e exportação para publicação manual.

Rotas: `/shorts` (biblioteca), `/shorts/pesquisa` (pesquisa e ideias), `/shorts/:id` (estúdio).

## O que é real e o que não está integrado
| Recurso | Situação |
|---|---|
| Medição de mídia (duração, resolução, fps, áudio, legendas embutidas) | **Real** — `ffprobe` |
| Cortes, recorte 9:16, esmaecer, zoom lento em imagens, mixagem, legendas queimadas, MP4 1080×1920/720×1280 | **Real** — `ffmpeg` + `libass` (fonte Inter), tarefa assíncrona |
| Análise de cortes | **Real** — quadros extraídos do vídeo + transcrição enviada, analisados pelo Shorts Architect (IA com imagens). O áudio **não** é analisado e isso é registrado na análise. |
| Legendas sincronizadas | **Real** a partir de transcrição SRT/VTT enviada (ou embutida no vídeo), remapeada pelos cortes. A partir do roteiro, tempos **estimados** (marcado). |
| Pesquisa de oportunidades | **Real** — busca na web do provedor de IA; fontes anexadas pelo código. Sem métricas privadas de outros canais. |
| Roteiro, revisões, ajuste de duração, SEO, correções | **Real** — agentes contratados (Shorts Architect; Research Agent e SEO Agent quando contratados). Consome créditos. |
| Transcrição automática do áudio (voz → texto) | **Não integrado** (requer provedor) |
| Narração por voz sintética (ElevenLabs) | Pelo **ElevenLabs Sentence Sync** (Bloco 14): importa o roteiro do Short e envia a narração montada como mídia de narração |
| ElevenLabs Sentence Sync | **Integrado** (Bloco 14) — ver `docs/modules/SENTENCE-SYNC.md` |
| Geração de imagens/cenas (Visual Production Studio) | **Não integrado** (Bloco 11) — envie imagens próprias |
| Publicação/agendamento no YouTube | **Não integrado** (YouTube Data API) — exportação de MP4, SRT e metadados para publicação manual |

A interface mostra esses limites onde importam; nenhum botão finge executar algo indisponível.

## Fluxo
1. **Pesquisa** (`/shorts/pesquisa`): perfil do canal (nicho, público, objetivo, tom, idioma, duração) → oportunidades,
   ideias com ângulos e ganchos, fontes consultadas e pontos de atenção. “Criar Short desta ideia”.
2. **Roteiro**: gerar, pedir alterações, ajustar duração (15–90 s); ganchos alternativos; blocos com fala, visual,
   texto na tela e segundos. Toda alteração da IA guarda a versão anterior.
3. **Mídia**: upload em streaming (vídeo até 1 GB/3 h, áudio 100 MB, imagem 20 MB) com **declaração de direitos**
   obrigatória (próprio, licenciado, autorizado). Arquivos do projeto do Sigma vinculado podem ser usados. Original preservado.
   Vídeo: marcar início/fim, anexar SRT/VTT, “Sugerir cortes com IA” (fila assíncrona).
4. **Montagem**: trilha proporcional ao tempo (vídeo/imagem, áudio, legendas), ordem, duplicar, remover, trecho,
   duração, enquadramento horizontal do recorte 9:16, transição. Alerta acima de 60 s; limite de 180 s.
5. **Áudio**: manter/ajustar áudio original; narração e música enviadas, com início e volume.
6. **Legendas**: gerar do roteiro (estimado) ou da transcrição (sincronizado); editar texto e tempos; estilo (fonte,
   tamanho, posição, cores, contorno, caixa, maiúsculas); estilos reutilizáveis salvos no workspace.
7. **SEO**: títulos (≤ 100), descrição, hashtags, palavras-chave, CTAs e recomendações, gerados a partir do conteúdo real.
   O código verifica: termos sem respaldo no roteiro/legendas, possíveis promessas enganosas, limites e formato de hashtags.
8. **Exportar**: resolução, fps, qualidade, legendas gravadas → render (fila, progresso real, cancelar, tentar de novo).
   Downloads: MP4, SRT, metadados (.txt).
9. **Revisão**: assistir ao render da versão atual, revisar roteiro e metadados, pedir correção a um agente,
   enviar para revisão, **aprovar** (exige render da versão atual) ou **rejeitar** (com motivo). Mudar o vídeo depois
   volta a rascunho. **Nada é publicado automaticamente.**
10. **Versões**: salvar, comparar lado a lado (roteiro, duração, legendas, título) e restaurar (o estado anterior é guardado).

## Prévia
A prévia vertical reproduz a montagem a partir dos originais (trechos, recorte, transições, narração, legendas com o
mesmo estilo/proporção do render). O arquivo final é sempre o do render.

## Arquitetura
| Peça | Onde |
|---|---|
| `media.ts` | ffprobe, SRT/VTT, legendas embutidas, quadros, execução com progresso e cancelamento |
| `captions.ts` | linha do tempo, legendas (estimadas/remapeadas), ASS, `renderHash`, verificações antes do render |
| `render.ts` | plano de comandos ffmpeg (puro, testável) e execução |
| `jobs.ts` | fila durável (uma tarefa por vez), retomada após reinício (até 3 tentativas), cancelamento |
| `ai.ts` | instruções por tarefa, normalização do roteiro, verificação de SEO, validação de cortes |
| `service.ts` | `ShortsService`: projetos, versões, mídia, IA via agentes contratados (Agent Core), revisão, exportação, Sigma |
| `routes.ts` | API, upload em streaming, mídia com Range, downloads |

**Agent Core**: usa as definições, instruções e configurações dos agentes contratados (`systemPrompt`, `runOptions`),
cobra créditos por agente e registra consumo por Short (`usage_events` com `ref_type=short`).

**Sigma**: um Short pode ser vinculado a um projeto (contexto do briefing e arquivos anexados). O Sigma delega ao
agente Shorts Architect; no Agent Canvas, uma tarefa concluída do Shorts Architect ou Script Agent tem
“Produzir no Shorts Architect”, que cria o Short a partir da entrega aceita. Criação, render, aprovação e rejeição
são registrados na atividade do projeto.

## Banco
`shorts_projects`, `shorts_versions`, `shorts_media`, `shorts_jobs`, `shorts_research`, `caption_styles`,
`shorts_events` (migrações `0014_shorts.sql`, `0015_shorts_rls.sql`): RLS por workspace, FKs compostas com o
workspace, versões/eventos/pesquisas imutáveis.

## API (`/api/shorts`)
`GET|POST /` · `GET|PUT|DELETE /:id` · `POST /:id/script|seo|correction|captions|render|submit|review` ·
`POST /:id/versions` · `GET /:id/versions/:n` · `POST /:id/versions/:n/restore` · `POST /:id/media` (multipart) ·
`GET|POST /:id/project-files` · `POST /media/:id/transcript|analyze` · `DELETE /media/:id` · `GET /media/:id/content` (Range) ·
`POST /jobs/:id/cancel|retry` · `GET /:id/export/metadata|metadata.txt|captions.srt` · `GET|POST /research` ·
`GET|POST /caption-styles` · `DELETE /caption-styles/:id` · `POST /seo/check`

## Requisitos de produção
- `ffmpeg`/`ffprobe` com `libx264`, `aac` e `libass`, e as fontes Inter (ou DejaVu/Liberation) no servidor que executa os renders.
- Armazenamento local de mídia (em nuvem: o worker baixa para disco temporário — a interface `MediaStore` já separa isso).
- Fila em processo: para vários servidores, trocar `ShortsJobRunner` por BullMQ mantendo `enqueue/cancel`.

## Testes
- `modules/shorts/test/media.test.ts`: ffprobe, legenda embutida, quadros, SRT/VTT, legendas estimadas e remapeadas,
  ASS, **render real** (cortes, imagem com zoom, narração, legendas) e cancelamento.
- `modules/shorts/test/shorts.test.ts`: agentes obrigatórios e créditos, upload e validações, análise com quadros e
  transcrição, legendas, SEO com alertas, render, revisão/aprovação, reabertura, versões, isolamento, cancelar/retomar,
  delegação do Sigma, pesquisa.
- `apps/api/test/api.test.ts`: direitos obrigatórios, tipos, Range/416, exportação, isolamento.
- `e2e/shorts.cjs`: navegador — pesquisa → ideia → roteiro → upload real → transcrição → cortes → montagem → narração →
  legendas e estilo → SEO → render → revisão/aprovação → versões → celular.
