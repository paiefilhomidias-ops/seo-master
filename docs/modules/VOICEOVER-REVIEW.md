# Voiceover Review (Bloco 15)

Revisão real de narrações: o áudio é medido (ffmpeg), transcrito (STT da ElevenLabs, API oficial) e comparado com o
roteiro; cada ponto de atenção tem tempo, critério, explicação, importância e sugestão, e pode ser corrigido sem sair da
revisão (Sentence Sync e VoiceScript), sempre com aprovação do usuário. Código em `modules/voice` (mesmo módulo da
narração); rotas web `/revisao-narracao` e `/revisao-narracao/:id`; API `/api/voice-review/*`.

## O que é analisado (e o que não é)
Nada é atribuído a algo que o sistema não mede. Cada critério mostra **ok / atenção / problema / não avaliado** com a
base da conclusão; o relatório tem uma seção "Não avaliado" com o motivo.

| Critério | Base real | Quando fica "não avaliado" |
|---|---|---|
| Naturalidade da voz | — | **Sempre**: exige modelo perceptivo de áudio, não integrado |
| Fluidez | repetições e palavras a mais na transcrição; pausas no sinal | sem transcrição e sem pausas |
| Ritmo e velocidade | palavras/min (geral e por frase) e articulação (palavras/s de fala) | sem transcrição |
| Pausas | silêncios medidos no sinal (início, fim, internos, longos) | — |
| Entonação | final de perguntas pela altura da voz (F0) | sem F0 ou sem tempos de palavra |
| Clareza da pronúncia | palavras do roteiro ouvidas diferente (alinhamento roteiro × transcrição) | sem transcrição ou sem roteiro |
| Articulação | parte do roteiro não reconhecida | sem transcrição |
| Variação vocal | faixa de F0 em semitons por frase (monotonia) | sem F0 |
| Consistência entre frases | nível (LUFS/RMS) e velocidade entre frases | uma frase só |
| Adequação ao estilo | velocidade e variação comparadas ao perfil do estilo escolhido | estilo "Não definido" |
| Cortes e interrupções | silêncio digital no meio da fala, fim/início abruptos | — |
| Qualidade técnica | loudness integrado (EBU R128), pico verdadeiro, saturação (clipping), ruído de fundo, DC | — |

Motor: `modules/voice/src/review-audio.ts` (probe, PCM 16 kHz mono, `loudnorm`/`astats`, quadros de 20 ms, silêncios,
F0 por autocorrelação, envelope para a linha do tempo, alinhamento roteiro × transcrição) e
`modules/voice/src/review-analysis.ts` (regras). Os números aparecem com o que foi medido ("Medido: LUFS -27.4").
As notas **não são científicas nem absolutas** — o relatório diz isso.

## Origem do áudio
- **Áudio do projeto**: montagem do Sentence Sync ou narração inteira do Voiceover Architect (lista em
  `GET /voice-review/sources`, com arquivos de áudio do workspace). Na **montagem atual**, cada frase é transcrita a
  partir da sua própria versão (take) e posicionada pelo tempo real na montagem (considera o corte de silêncio), então
  o ponto de atenção aponta a frase exata do Sentence Sync.
- **Envio de arquivo**: MP3, WAV, M4A/AAC, OGG/Opus, WebM, FLAC; até 30 min e 200 MB; validação do tipo e da duração
  (ffprobe) antes de entrar na fila. O original é guardado sem alteração; formatos que o navegador não toca ganham uma
  cópia MP3 só para ouvir.
- Roteiro: o texto da narração vem junto; para arquivos, colar ou importar (VoiceScript, documento, etc.).
- Transcrição opcional (créditos de transcrição verificados antes). Sem ela, a revisão fica só com o sinal e declara o
  que deixou de avaliar — sem inventar transcrição, tempos ou problemas de pronúncia.

## Processamento
Fila assíncrona no servidor com estados reais (`queued → processing → done | failed`) e etapa atual; retomada na
inicialização da API (`resumeAll`). Arquivos ainda em processamento pelo módulo de arquivos são aguardados. Falha de
STT não derruba a revisão: o motivo é registrado e a análise do sinal continua.

**Relatório pelo Agent Core** (agente de sistema `voiceover-review`, finalidade `voicereview.report`): recebe só as
medições e os apontamentos (com ids) e devolve avaliação geral, pontos positivos, prioridades e sugestões por
apontamento. O servidor valida os ids, remove marcações e só aceita "versão alternativa" em apontamentos ligados a
texto de uma frase. Sem o Core, há resumo automático (marcado como tal). Tempos, problemas e transcrição nunca vêm do
agente.

## Correção com aprovação
- **Tocar trecho**: o reprodutor para sozinho no fim do trecho; áudio servido com Range (206) e só para o workspace dono.
- **Sentence Sync**: "Regenerar esta frase" (confirmação) cria uma **versão candidata** só daquela frase; o painel
  "Frases no Sentence Sync" toca a atual e a nova; **Aprovar e substituir** ou **Descartar**. As outras frases e as versões
  anteriores ficam intactas. Narração inteira: mesmo fluxo com `generateFull`.
- **Versão alternativa** do agente: "Usar versão alternativa na frase" altera o texto da frase (confirmação); o áudio
  só muda quando o usuário regenera.
- **VoiceScript**: marcar trechos → "Enviar ao VoiceScript": vira **proposta pendente** (versões alternativas como
  alterações a aceitar) ou notas da próxima adaptação; nada é aplicado sem o usuário.
- Status por apontamento: em aberto, resolvido, ignorado. Todas as ações ficam no histórico da revisão.

## Relatório, comparação e histórico
- Abas: Trechos (linha do tempo + lista com filtros), Texto × narração (por frase, com palavras trocadas/faltando),
  Relatório (métricas, critérios, não avaliado, comparação), Histórico (ações).
- **Nova análise** cria outra revisão ligada à anterior (nunca sobrescreve) e mostra a comparação de métricas e de
  apontamentos por critério.
- Exportar `.md` (`GET /voice-review/reviews/:id/report.md`) ou **Salvar no projeto** (arquivo novo nos arquivos do projeto).
- Lista com histórico por projeto (filtro) e atalho "Revisar narração (Voiceover Review)" no editor de narração.

## Sigma
Ação de chat `request_voice_review` (projeto da conversa): escolhe a narração mais recente do projeto com montagem ou
narração inteira e pede a revisão (`requestedBy = "sigma"`). Ao terminar, o Sigma recebe a nota `voice_review_ready`
(ou `voice_review_failed`) com o resumo e o link.

## API
`GET/POST /voice-review/reviews`, `GET /voice-review/sources`, `POST /voice-review/upload` (multipart: campo `options`
JSON antes do arquivo), `GET/PATCH/DELETE /voice-review/reviews/:id`, `POST …/:id/reanalyze`,
`PATCH …/:id/issues/:issueId`, `POST …/:id/issues/:issueId/regenerate`, `POST …/:id/issues/:issueId/apply-text`,
`GET …/:id/sync`, `POST …/:id/takes`, `POST …/:id/to-script`, `POST …/:id/report/save`, `GET …/:id/report.md`,
`GET …/:id/audio[?original=1]`.

## Banco
`voice_reviews` (migrações `0057`, `0058`) com RLS por workspace; arquivos pelo módulo de arquivos (`project_files`),
com o original preservado.

## Testes
- `modules/voice/test/review.test.ts`: áudio sintético (ffmpeg) com queda, silêncios, F0 ≈ 180 Hz, volume baixo e
  saturação; alinhamento; fluxo completo com Sentence Sync (regenerar → aprovar → demais frases iguais, 2 versões);
  VoiceScript; comparação; relatório; isolamento; envio sem Core e sem STT; cópia MP3 com original idêntico; Sigma.
- `e2e/voicereview.cjs`: interface completa (menu, atalho da narração, análise da montagem, linha do tempo, tocar
  trecho, Range, regenerar/aprovar, VoiceScript, texto × narração, relatório, nova análise com comparação, salvar no
  projeto, envio de WAV sem transcrição, isolamento entre workspaces, celular).

## Limitações
- Naturalidade não é avaliada (sem modelo perceptivo de áudio integrado).
- Transcrição depende da chave `ELEVENLABS_API_KEY`; nos testes, o provedor simulado só transcreve áudio gerado por ele.
- Análise por frase só para a montagem atual (se a narração mudou depois da montagem, o arquivo é analisado inteiro).
- Sigma testado por unidade (sem E2E de chat).
