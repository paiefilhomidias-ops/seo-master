# Voiceover Architect (Bloco 13)

Módulo `modules/voice` (mesmo pacote do ElevenLabs Sentence Sync — Bloco 14, que ele incorpora), rotas `/narracao`
(biblioteca) e `/narracao/:id` (abas Roteiro e adaptação, Narração inteira, Frases (Sentence Sync), Montagem, Revisão e
exportação), API em `/api/voice/*`. Serviço: `VoiceoverService` (`src/voiceover.ts`), que estende o `VoiceService`.

## Integração com a ElevenLabs
Reaproveita o adaptador oficial do Bloco 14 (`packages/ai/src/tts.ts`): vozes da conta (`/v1/voices`), modelos
(`/v1/models`), cota (`/v1/user/subscription`), text-to-speech com tempos (`/v1/text-to-speech/{voz}/with-timestamps`)
e Speech-to-Text (`/v1/speech-to-text`). A chave `ELEVENLABS_API_KEY` fica só no servidor. **Sem clonagem de voz**:
nenhum endpoint de criação/clonagem é chamado; só vozes já disponíveis na conta podem ser usadas.

## Recursos
- **Roteiro**: manual, documentos (TXT, MD, SRT/VTT, DOCX), Script Agent (entregas e conversas), Shorts Architect,
  AI Workspace (respostas de chats) e arquivos de texto dos projetos. Editável antes de gerar.
- **Adaptação para a fala** (agente de sistema `voiceover-architect` pelo Agent Core, finalidade `voice.adapt`):
  estilos Cinematográfico, Documental, Conversacional, Dramático, Educacional, Épico, Informativo ou instruções
  próprias. Regras: não acrescentar nem remover informação, manter a ordem, sem SSML/marcações; pode ajustar pontuação,
  pausas, ritmo, transições, ênfase e escrever números/siglas por extenso. A proposta mostra **original × adaptado**,
  cada mudança com motivo, e **avisos automáticos** (variação de tamanho > 30 %, números que sumiram em algarismos,
  nomes próprios ausentes). O usuário aceita (pode editar antes), ou descarta. Ao aceitar, o roteiro é redividido e
  frases idênticas mantêm o áudio.
- **Voz**: seletor com informações da voz (categoria, rótulos, descrição, amostra oficial), modelo, idioma (imposto só
  nos modelos que aceitam), estilo de narração (perfis de parâmetros, incluindo os 7 estilos), estabilidade,
  semelhança, exagero de estilo (só em modelos compatíveis), velocidade, reforço de semelhança — com explicação de cada
  parâmetro. **Predefinições** reutilizáveis no workspace. **Comparar vozes**: a mesma frase (até 200 caracteres) em
  até 3 vozes, com custo real.
- **Narração inteira** (uma geração, até 5.000 caracteres): status real, fila assíncrona, reprodutor, nova versão
  (candidata), comparação lado a lado, aprovação, restauração, histórico; versões idênticas são reaproveitadas sem custo.
- **Frase a frase**: todo o ElevenLabs Sentence Sync (Bloco 14) — divisão, regeneração seletiva, montagem e SRT.
- **Limites de créditos e custos**: limite por narração (créditos), verificado antes de cada geração, comparação e
  transcrição junto com o saldo do workspace; estimativa exibida antes; confirmação obrigatória acima de 50 créditos;
  limites por operação (5.000 caracteres na narração inteira, 200 na amostra, 3 vozes, 20.000 na adaptação). Todo gasto
  de voz é registrado por narração (`usage_events`, `ref_type = voice_project`) e mostrado no cabeçalho.
- **Revisão antes da exportação (obrigatória)**: para a narração inteira ou a montagem, a revisão mede ritmo, volume,
  pausas, fim do áudio, versão desatualizada ou pendente e — com "Conferir pronúncia" — compara a transcrição com o
  texto. Naturalidade, entonação e fluidez aparecem como **não avaliadas**. Só depois de "Aprovar para exportação"
  (com justificativa obrigatória se houver pontos de alta prioridade) o servidor libera **baixar** (`?download=1`),
  **salvar no projeto**, **usar no vídeo** do Visual Studio e **usar no Short**. A aprovação vale para aquele arquivo;
  uma nova versão exige nova aprovação.
- **Biblioteca**: narrações (pesquisa por nome/texto, reprodução, duração, voz, projeto, créditos, aprovação,
  renomear, duplicar com versões, excluir), áudios (narrações inteiras, montagens e frases, todas as versões, com
  exclusão do que não está em uso) e predefinições.

## Integrações
Agent Core (adaptação, créditos de IA, painel de provedores), ElevenLabs, Sentence Sync, Script Agent, Shorts Architect
(importa roteiro; recebe narração), Visual Production Studio (faixa de narração do vídeo), Projects & AI Workspace
(importa chats e arquivos; salva narração e SRT). **VoiceScript Architect** (Bloco 12, `docs/modules/VOICESCRIPT-ARCHITECT.md`) prepara o roteiro antes
(alterações aceitas uma a uma, versões, pausas enviadas como `pauseAfterMs`) e recebe de volta o texto editado e os
pontos da revisão pelo botão "Revisar roteiro (VoiceScript)"; a adaptação rápida daqui continua disponível. O **Voiceover
Review** (Bloco 15, `docs/modules/VOICEOVER-REVIEW.md`) faz a análise completa da narração inteira ou da montagem
(atalho "Revisar narração (Voiceover Review)" no editor); a revisão obrigatória antes da exportação continua aqui. O
Sigma não dispara narrações (pode pedir uma revisão de narração com `request_voice_review`).

## Banco
`voice_full_takes`, `voice_adaptations`, `voice_presets`; `voice_projects` ganhou `current_full_take_id`,
`budget_credits`, `export_approval` (migrações `0028`, `0029`).

## Testes
- `modules/voice/test/voice.test.ts`: adaptação (regras no prompt, avisos, aceite e redivisão), narração inteira
  (versões, candidata, aprovação, restauração), comparação de vozes, predefinições (isoladas por workspace), limite de
  créditos, revisão e aprovação (bloqueio, justificativa, liberação de download), biblioteca (pesquisa, áudios,
  exclusão, duplicação, remoção), roteiros do AI Workspace.
- `e2e/voiceover.cjs`: fluxo completo no navegador (7 etapas); `e2e/voice.cjs` atualizado para a exportação revisada.
