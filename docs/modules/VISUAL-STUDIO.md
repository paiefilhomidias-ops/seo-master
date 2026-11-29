# Visual Production Studio (Bloco 11)

Módulo `modules/visual` (`@seo-master/module-visual`), rotas `/visual`, `/visual/recursos/:id`, `/visual/composicoes/:id`, API em `/api/visual/*`.

## Escopo: MVP (Fase 1) × vídeo (Fase 2)

**Fase 1 — implementada (edição visual de imagem):**
geração de cenas e elementos, Asset Creator, biblioteca, Scene Architect, Visual Director, editor de composição em camadas
com renderização real no servidor e profundidade/parallax (pré-visualização + clipe MP4 de câmera).

**Fase 2 — separada e NÃO implementada (edição de vídeo):** timeline com várias cenas em sequência, animações por
elemento (keyframes de posição/escala/rotação/opacidade), transições entre cenas, sincronização com narração/áudio e
exportação do vídeo completo. O único movimento existente hoje é o clipe de parallax de uma composição (câmera linear).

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

## Testes
- `modules/visual/test/visual.test.ts`: geração com remoção de fundo e cobrança, vetorial, edições/versões/exportação,
  biblioteca e isolamento entre workspaces, composição (conflito, histórico, PNG real, MP4 real), Scene Architect,
  Visual Director com imagens, formato da requisição Gemini.
- `e2e/visual.cjs`: fluxo completo no navegador (14 etapas), com o Gemini sem chave.
