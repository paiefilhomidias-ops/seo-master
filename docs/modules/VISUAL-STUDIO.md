# Visual Production Studio (Bloco 11)

Módulo `modules/visual` (`@seo-master/module-visual`), rotas `/visual`, `/visual/recursos/:id`, `/visual/composicoes/:id`, `/visual/videos/:id`, API em `/api/visual/*`.

## Escopo
**Fase 1 — edição visual de imagem:** geração de cenas e elementos, Asset Creator, biblioteca, Scene Architect, Visual
Director, editor de composição em camadas com renderização real no servidor e profundidade/parallax.

**Fase 2 — edição de vídeo (implementada):** linha do tempo com várias cenas, animações por camada com quadros-chave,
transições, faixas de áudio (narração, música, efeitos) e exportação do vídeo completo em MP4. Detalhes em
[Edição de vídeo](#edição-de-vídeo-fase-2).

## Motores de geração (o que cada um realmente faz)

| Motor | Tecnologia | Transparência | Edição | Situação |
|---|---|---|---|---|
| Imagem | Gemini API oficial, `gemini-2.5-flash-image` (`generateContent`, `x-goog-api-key`) | **Não nativa.** Pedimos fundo verde liso e removemos por cor (ffmpeg `colorkey`); o original fica como v1 | Sim (imagem atual enviada como entrada) | Ativo com `GEMINI_API_KEY`; sem chave a interface mostra "não configurado" e desativa os botões |
| Vetorial | Agente de sistema `asset-creator` (Claude) gera SVG → sanitizado → PNG (librsvg) | **Nativa** (SVG sem fundo) | Sim (redesenha a partir do SVG guardado) | Ativo com `ANTHROPIC_API_KEY` |
| Envio | PNG, JPEG, WebP (até 25 MB) | Mantém o canal alfa do arquivo | — | Ativo |

Custos: imagens Gemini são cobradas pelo `usageMetadata` real (US$ 0,30/M entrada, US$ 30/M saída, via `priceOf`);
as chamadas do Claude passam pelo `AgentCore` e `CreditGate` como o resto da plataforma. Créditos são verificados antes
de enfileirar.

## Asset Creator (ffmpeg, no servidor)
Cada operação cria **nova versão** (o original nunca é sobrescrito): remover fundo por cor (cor + tolerância), recortar
(px), ajustar escala, espelhar, pedir alterações à IA. Exportação em PNG, JPEG (sem alfa: fundo branco) e WebP
(`libwebp`). Remoção de fundo por cor funciona para fundos lisos — **não há segmentação automática de fundos complexos**.

## Biblioteca
Recursos com tipo (cena, ambiente, fundo, personagem, objeto, elemento, textura, referência, composição), nome, descrição,
etiquetas, projeto, canal, versões com origem/operação/prompt/dimensões/alfa. Busca, filtros, renomear, duplicar
(reaproveita o arquivo), arquivar, excluir (recusado se usado em composição), enviar aos arquivos do projeto.

## Agentes (sistema, via Agent Core)
- **Scene Architect** (`visual.scene_plan`): descrição ou roteiro → cenas com ambiente, atmosfera, iluminação, composição,
  enquadramento, estilo, elementos (plano, se é separável, prompt) e alternativas. Reordenar cenas, gerar elementos
  (vetorial) ou cena + elementos (Gemini), e **montar composição** com os recursos posicionados por plano.
- **Visual Director** (`visual.direction`, ferramenta `vision`): recebe até 6 imagens reais (miniaturas PNG) e as diretrizes
  visuais do canal; aponta diferenças de cor, luz, atmosfera e estilo com ajustes recomendados e dicas de composição.

## Editor de composição
Camadas com posição, tamanho, rotação, opacidade, recorte por lado, espelho, plano (fundo/intermediário/primeiro plano),
profundidade 0–1, visibilidade e bloqueio; ordem de empilhamento; arrastar e redimensionar no palco; setas/Delete;
salvamento automático com controle de revisão (conflito detectado), versões nomeadas e restauração.
A pré-visualização no navegador usa **a mesma matemática** do filtro ffmpeg (`compositionGraph`): recorte → escala →
espelho → rotação → opacidade, posicionado pelo centro. Exportação: imagem PNG/JPEG/WebP (salva na biblioteca como
versão do recurso "composição") e clipe parallax MP4 (H.264, 30 fps) em que cada camada desloca `câmera × profundidade`.

## Armazenamento e trabalhos
Tabelas `visual_assets`, `visual_asset_versions`, `visual_jobs`, `visual_compositions`, `visual_composition_versions`,
`visual_reports` (migrações `0022`, `0023` com RLS por workspace e FKs compostas). Arquivos no storage de mídia.
Trabalhos assíncronos com fila (concorrência 2), até 3 tentativas, cancelar, tentar de novo e retomada ao reiniciar.

## Edição de vídeo (Fase 2)
- **Vídeo = sequência de cenas**; cada cena usa uma composição (alterações na composição aparecem no vídeo). Duração
  por cena (0,5–60 s), reordenação, remoção, ajuste de duração arrastando a borda na linha do tempo.
- **Animações por camada** com quadros-chave relativos à composição: deslocamento X/Y, escala, rotação, opacidade e
  curva (linear, acelerar, desacelerar, suave). Predefinições geram quadros-chave editáveis (aparecer, desaparecer,
  entrar pela esquerda/direita, zoom lento, surgir com escala, flutuar). Movimento de câmera (parallax pela
  profundidade) opcional por cena.
- **Transições** de entrada: corte seco, dissolver, passar pelo preto/branco, cortinas, deslizar, abertura circular
  (filtro `xfade`). As transições sobrepõem o fim da cena anterior.
- **Áudio**: envio de MP3/WAV/M4A/AAC/OGG/WebM/FLAC (até 50 MB, duração lida com ffprobe); posição, corte inicial,
  duração, volume (0–200 %), fade de entrada/saída; arrastar na linha do tempo; **ajustar as cenas ao fim de um áudio**
  (sincronia com a narração, reescalando as durações proporcionalmente).
- **Pré-visualização** no navegador com relógio, reprodução, cursor e áudio sincronizado; usa as mesmas funções
  (`src/timeline.ts`) do render. Limites honestos: volume acima de 100 % só vale na exportação; o navegador não
  sincroniza áudio com precisão de quadro.
- **Exportação**: trabalho assíncrono (fila, cancelar, tentar de novo); cada cena é renderizada com os quadros-chave
  (expressões ffmpeg por quadro; opacidade via `sendcmd`), depois unidas com `xfade`/`concat` e mixadas com `amix`.
  Saída MP4 H.264 + AAC, 30 fps. Limite de 10 minutos por vídeo. O MP4 pode ser enviado aos arquivos do projeto.
- **Integrações**: "Criar vídeo com as cenas" a partir de uma proposta do Scene Architect (usa as composições já
  montadas e monta as que têm recursos); salvamento automático com revisão (conflito detectado), versões nomeadas,
  restauração, duplicar, arquivar.
- **Não incluído**: legendas/textos animados no vídeo, cortes de vídeo gravado (o Shorts Architect cobre vídeo
  gravado), keyframes de recorte e de profundidade, narração gerada por voz sintética (não há provedor de TTS integrado).
- Banco: `visual_videos`, `visual_video_versions`; `visual_jobs.video_id` (migrações `0024`, `0025`).

## Testes
- `modules/visual/test/visual.test.ts`: geração com remoção de fundo e cobrança, vetorial, edições/versões/exportação,
  biblioteca e isolamento entre workspaces, composição (conflito, histórico, PNG real, MP4 real), Scene Architect,
  Visual Director com imagens, formato da requisição Gemini.
- Vídeo (`visual.test.ts`): cenas, quadros-chave, transições, áudio real, versões, isolamento e exportação; o MP4 é
  conferido por pixel (a camada está onde a fórmula prevê em t = 0 e t = 1 s), duração e faixas H.264/AAC.
- `e2e/visual.cjs`: fluxo completo no navegador (18 etapas, incluindo vídeo), com o Gemini sem chave.
