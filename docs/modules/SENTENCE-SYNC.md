# ElevenLabs Sentence Sync (Bloco 14)

Módulo `modules/voice` (`@seo-master/module-voice`), rotas `/narracao` e `/narracao/:id` (abas Frases, Roteiro e divisão,
Montagem e exportação, Voiceover Review), API em `/api/voice/*`. Adaptador oficial em `packages/ai/src/tts.ts`.

## ElevenLabs — o que é usado da API oficial
| Recurso | Endpoint | Uso |
|---|---|---|
| Vozes da conta | `GET /v1/voices` | Lista só as vozes já disponíveis na conta (pré-definidas, da biblioteca ou próprias). **Nenhum endpoint de clonagem é chamado ou exposto.** |
| Modelos | `GET /v1/models` | Só modelos de text-to-speech; idiomas, `can_use_style`, `can_use_speaker_boost`, limite de caracteres. |
| Assinatura | `GET /v1/user/subscription` | Cota de caracteres usada/limite (se a chave tiver permissão; senão, "desconhecida"). |
| Narração com tempos | `POST /v1/text-to-speech/{voice}/with-timestamps?output_format=mp3_44100_128` | Áudio MP3 + tempos por caractere; `voice_settings` (estabilidade, semelhança, estilo, speaker boost, velocidade); `previous_text`/`next_text` (frases vizinhas) para continuidade; `language_code` só nos modelos que aceitam (Flash/Turbo v2.5). |
| Speech-to-Text | `POST /v1/speech-to-text` (`scribe_v1`, palavras com tempos) | Conferência de pronúncia: transcreve o áudio aprovado e compara com o texto. |

A chave (`ELEVENLABS_API_KEY`) fica só no servidor. Erros oficiais viram mensagens claras (chave recusada, cota esgotada,
voz sem permissão, limite de requisições — este com novas tentativas automáticas).

## Divisão e sincronização
- **Divisão** (`src/split.ts`, determinística, também usada na prévia da interface): limpa Markdown (títulos, ênfase,
  links, tabelas) e indicações entre colchetes; rótulos "Narração:"; parágrafos e listas; frases por pontuação
  (. ! ? …) respeitando abreviações (Sr., Dr., etc.), iniciais, números (R$ 2.500,00), aspas; modo "uma frase por
  segmento" ou "juntar até o tamanho-alvo"; frases longas quebradas em ; : — , (ou espaço).
- **Edição manual**: editar texto, separar (sempre num espaço), unir vizinhas, inserir, reordenar, remover (fica no
  histórico), pausa própria por frase, voz própria por frase.
- **Associação permanente** (tabelas `voice_segments` e `voice_takes`): id da frase, texto original, texto editado,
  arquivo de áudio de cada versão, configuração exata (voz, modelo, idioma, parâmetros), duração, tempos por palavra,
  medições, transcrição, créditos, estado e histórico.
- **Desatualização**: cada versão guarda uma impressão digital (texto + voz + modelo + idioma imposto + parâmetros).
  Se a frase ou a voz mudar, a frase fica "Desatualizada" — e volta a "Pronta" se o texto voltar ao do áudio aprovado.
- **Redividir o roteiro** reaproveita as frases de texto idêntico (com áudio e versões); as demais saem da lista mas
  continuam guardadas.

## Regeneração seletiva
- "Gerar pendentes" gera **só** frases sem áudio ou desatualizadas; as que não mudaram nunca são geradas de novo.
- **Regenerar Frase**: editar o texto, ajustar a voz da frase, gerar nova versão. Se a frase já tem áudio aprovado, a
  nova versão é **candidata**: aparece para comparar (ouvir atual × nova) e só substitui após "Aprovar"; "Manter a
  atual" a descarta (continua no histórico). Restaurar qualquer versão anterior pelo histórico.
- Uma versão já gerada com exatamente o mesmo texto e configuração é reaproveitada sem custo.
- As demais frases nunca são tocadas.

## Montagem
- Ordem atual das frases; pausa entre frases e entre parágrafos (padrões) e pausa própria por frase; aparar silêncios
  medidos nas pontas (mantém 40 ms); micro-fades de 5–10 ms contra cliques; MP3 192 kbps, WAV PCM 16 bits ou M4A (AAC).
- Bloqueia se faltar áudio; avisa frases desatualizadas (montar mesmo assim é opcional e fica registrado).
- Gera também **legendas SRT** com os tempos reais de cada frase na montagem.
- "Ouvir tudo em sequência" reproduz as frases aprovadas com as pausas, sem montar.

## Voiceover Review (só o que é medido de verdade)
- Medido com ffmpeg em cada versão: duração, silêncio nas pontas, pausas internas ≥ 400 ms, volume médio e de pico,
  caracteres por segundo. A revisão aponta: ritmo fora da mediana (±25 %), volume fora da mediana (±3 dB) ou saltos
  entre frases (> 4 dB), possível saturação, pausas internas longas, fim sem respiro (possível corte), frases
  desatualizadas ou sem áudio.
- Pronúncia: com "Conferir pronúncia" (Speech-to-Text), taxa de erro por palavra e palavras não reconhecidas.
- **Não avaliado** (dito na interface): naturalidade, entonação e fluidez — nenhum provedor integrado faz essa análise.

## Integrações
- **Script Agent**: importa entregas de tarefas (Sigma) e respostas em conversas. **Shorts Architect**: importa o
  roteiro (gancho escolhido, narração das partes, CTA) e recebe a narração montada como mídia de narração
  (`rights = generated`). **Visual Production Studio**: a narração montada entra como faixa de narração de um vídeo.
  **Projetos**: narração e SRT vão para os arquivos do projeto. **Documentos**: TXT, Markdown, SRT/VTT, DOCX.
- **Créditos**: cobrança por frase (caracteres reais devolvidos pela ElevenLabs) e por segundo transcrito, no mesmo
  livro de créditos da plataforma (`usage_events`, finalidade `voice.tts` / `voice.stt`), com verificação de saldo
  antes de enfileirar. Preço de referência: US$ 0,30/mil caracteres (Multilingual), US$ 0,15/mil (Flash/Turbo),
  US$ 0,40/hora (STT). A fatura real é a da conta ElevenLabs.
- **Agent Core**: o provedor aparece no painel de provedores (configurado ou não). Não há agente LLM no fluxo.
- **VoiceScript Architect** (Bloco 12) envia roteiros já preparados com as pausas como `pauseAfterMs` das frases;
  **Voiceover Architect** (Bloco 13) é o mesmo módulo. O **Voiceover Review** (Bloco 15,
  `docs/modules/VOICEOVER-REVIEW.md`) analisa a montagem frase a frase (tempo de cada frase na montagem, STT por take),
  aponta a frase exata e pede uma versão candidata só dela; a troca acontece só com "Aprovar e substituir", sem
  mexer nas demais frases nem apagar versões. A revisão rápida desta página continua existindo.

## Trabalhos
Fila própria (concorrência 3), estados na fila/gerando/erro por frase, cancelar, tentar de novo, retomada ao reiniciar,
até 3 tentativas automáticas para erros temporários (rede, limite de requisições).

## Testes
- `packages/ai/test/tts.test.ts`: formato exato das chamadas oficiais (endpoint, cabeçalho, corpo, `language_code` só
  onde aceito, STT multipart), mapeamento de erros, ausência de clonagem, preços de referência.
- `modules/voice/test/voice.test.ts` (ffmpeg real): divisão; geração só do necessário; contexto vizinho; candidata,
  aprovação, restauração, descarte, reaproveitamento sem custo; voz própria; separar/unir/inserir/reordenar/remover;
  redivisão preservando áudios; falha de cota; montagem (duração e pausas conferidas com ffprobe), SRT; conferência de
  pronúncia; integrações; importação (Script Agent, TXT, SRT, DOCX); isolamento entre workspaces.
- `apps/api/test/api.test.ts`: sem chave → status honesto e 503 na geração.
- `e2e/voice.cjs`: fluxo completo no navegador (10 etapas) com um provedor de voz **de teste** (MP3 real via ffmpeg).
