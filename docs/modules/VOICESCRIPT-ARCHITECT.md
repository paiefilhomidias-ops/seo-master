# VoiceScript Architect (Bloco 12)

Prepara roteiros escritos para a narração sem mudar o significado. Fica entre a criação do roteiro (Script Agent,
Idea Studio, AI Workspace, Shorts, Sigma, documentos) e a narração (Voiceover Architect / ElevenLabs Sentence Sync).
Código em `modules/voice` (mesmo módulo da narração); rotas web `/voicescript` e `/voicescript/:id`; API `/api/voicescript/*`.

## Modelo
- **Roteiro** (`voice_scripts`): nome do vídeo, projeto, canal, ideia, idioma (pt, en, es, fr, de, it), estilo,
  configurações (intensidade 1–5, expressividade 1–5, público, duração desejada, instruções permanentes, pontos da
  revisão da narração), origem e narração vinculada.
- **Versões imutáveis** (`voice_script_versions`): a v1 é sempre o original. Cada adaptação aplicada, edição manual,
  ajuste de frase, restauração ou texto trazido da narração cria uma versão nova — nada é substituído em silêncio.
- **Documento da versão**: parágrafos → frases `{text, pauseAfterMs, emphasis[], intonation}` + glossário de pronúncia.
  O texto da frase é sempre texto puro, sem marcação.
- **Propostas** (`voice_script_proposals`): resultado de uma adaptação, com decisão por item (pendente, aceita,
  rejeitada). Só a aplicação cria versão; uma proposta feita sobre uma versão antiga não pode ser aplicada.

## Adaptação (Agent Core)
- Agente de sistema `voicescript-architect`, finalidade `voicescript.adapt`, saída estruturada (`VoiceScriptAgentOutput`),
  créditos e registro em `agent_runs` como qualquer execução do Core.
- O agente recebe as frases numeradas (`s1…sN`) por parágrafo e devolve **alterações por intervalo de frases** dentro de
  um parágrafo, com tipo (ritmo, fluidez, transição, divisão, clareza, repetição, naturalidade, ênfase, suspense,
  pronúncia, pausa) e motivo; mais análise por frase, pausas, ênfases, entonação e pronúncia.
- O servidor valida tudo: frases inexistentes, fora do trecho escolhido, sobrepostas ou atravessando parágrafos são
  descartadas (e contadas num aviso); marcações no texto (SSML, `<break>`, indicações entre colchetes, Markdown) são
  removidas; avisos automáticos quando a adaptação some com números ou nomes próprios ou muda muito o tamanho.
- **8 estilos** (Cinematográfico, Documental, Conversacional, Dramático, Educativo, Épico, Jornalístico, Narrativo), cada
  um com uma orientação de contenção ("não dramatize o que não é dramático") e um perfil de voz correspondente.
- **Contexto automático** (sem perguntar de novo): público, duração e instruções do roteiro; briefing da ideia (Idea
  Studio: tema, público, duração, estilo narrativo); projeto; canal e diretrizes de identidade do Channel Architect;
  pontos da última revisão da narração. A interface mostra o contexto usado e a origem de cada item.
- **Trecho**: adaptar o roteiro inteiro ou só parágrafos escolhidos (os demais vão como contexto, não editáveis).
- **Verificação local sem IA** (sempre disponível): frases longas, repetições próximas, números, siglas, abreviações.

## Pausas e ênfases — só o que a voz suporta
A ElevenLabs não recebe marcação inventada. As **pausas** viram a configuração real `pauseAfterMs` das frases no
Sentence Sync (casadas pela contagem acumulada de palavras, arredondadas a 50 ms, entre 150 e 3000 ms). **Ênfase,
entonação e pronúncia** ficam como orientação no roteiro e no "roteiro do narrador" (exportação para leitura humana);
nunca são inseridas no texto enviado à voz sintética.

## Interface
- **Lista**: pesquisa, filtro por projeto, arquivados, selos "Proposta para revisar" e "Enviado à narração".
- **Novo roteiro**: colar/escrever, enviar documento (TXT, MD, SRT/VTT, DOCX) ou importar do Script Agent, Shorts
  Architect, AI Workspace, Sigma ou Idea Studio; idioma, estilo e projeto.
- **Editor** com abas:
  - *Adaptação*: alterações agrupadas por parágrafo com diferença palavra a palavra, aceitar/rejeitar cada uma (e
    "aceitar/rejeitar todas"), pausas/ênfases/entonação/pronúncia com decisão própria, prévia do resultado,
    "Aplicar aceitas (nova versão)" e "Descartar proposta".
  - *Roteiro preparado*: frases com pausas, ênfases e entonação; clique numa frase para ajustá-las; edição manual do
    texto (frases idênticas mantêm as indicações); palavras e duração estimada × meta; copiar.
  - *Comparar*: quaisquer duas versões (inclusive o original), frase a frase.
  - *Histórico*: versões com ver, comparar e restaurar; adaptações solicitadas e o que foi aceito.
  - Painel lateral: adaptar (inteiro ou parágrafos, instruções da vez), usar o roteiro, análise, contexto, configurações.
- **Usar o roteiro**: enviar ao Voiceover Architect ou gerar por frases (Sentence Sync) — nova narração ou atualizar a
  vinculada (frases iguais mantêm o áudio) com as pausas; baixar .txt, .md e roteiro do narrador; salvar nos arquivos
  do projeto; entregar ao Sigma.
- No editor de narração, **"Revisar roteiro (VoiceScript)"** traz o texto editado na narração como nova versão e os
  pontos de ritmo, pausas e pronúncia da revisão (Sentence Sync) como notas para a próxima adaptação.

## Integrações efetivas
| Integração | Como |
|---|---|
| Agent Core | execução, créditos, `agent_runs`, provedores |
| Idea Studio | importação da ideia (briefing vira contexto) |
| Script Agent, Shorts Architect, AI Workspace | importação pelas mesmas fontes do Voiceover |
| Sigma | importa o resultado de uma tarefa; entrega o roteiro salvo no projeto com nota `voicescript_ready` |
| Projects & AI Workspace | projeto/canal herdados; arquivo .md/.txt salvo pelo serviço de arquivos |
| Channel Architect | diretrizes de identidade do canal no contexto |
| Voiceover Architect / Sentence Sync | envio com `sourceRef voicescript:<id>:<versão>` e pausas reais |
| Revisão da narração | volta pelo botão do editor de narração (texto + pontos da revisão) |

## API
`GET/POST /voicescript/scripts`, `GET/PATCH/DELETE /voicescript/scripts/:id`, `POST …/:id/duplicate`,
`GET …/:id/versions/:n`, `POST …/:id/versions`, `POST …/:id/restore`, `PATCH …/:id/sentence`, `POST …/:id/adapt`,
`GET …/:id/proposals`, `POST /voicescript/proposals/:id/{decide,apply,discard}`, `POST …/:id/voice`,
`POST …/:id/project-file`, `POST …/:id/sigma`, `POST /voicescript/from-voice/:voiceProjectId`,
`GET /voicescript/sources`, `POST /voicescript/sources/import`, `POST /voicescript/import/document`.

## Banco e segurança
Migrações `0055_voicescript_architect.sql` e `0056_voicescript_architect_rls.sql`: RLS por workspace (leitura para
membros, escrita para quem pode escrever), chaves compostas com o workspace para projeto, canal, ideia e narração
(`ON DELETE SET NULL` da coluna), versões e propostas apagadas com o roteiro.

## Testes
- `modules/voice/test/voicescript.test.ts` (9): documento (divisão, limpeza de indicações, preservação de anotações),
  diferenças, aplicação parcial, validação da saída do agente, plano de pausas, serviço completo (adaptar → decidir →
  aplicar, proposta desatualizada, trecho, versões, restauração, envio à narração, volta da narração).
- `apps/api/test/api.test.ts` ("API do VoiceScript Architect"): rotas, isolamento 404, validação, Agent Core.
- `e2e/voicescript.cjs` (10 etapas): menu, criação, adaptação, aceite/rejeição, prévia, aplicação, ajuste de frase,
  comparação, copiar/exportar, envio ao Sentence Sync com pausas e sem marcação, volta pela narração, edição manual,
  restauração, adaptação de um parágrafo, isolamento entre workspaces e celular sem rolagem horizontal.

## Limitações
- Testado com o provedor de IA de teste (formato real da saída); falta validar a qualidade com o modelo real.
- Ênfase e entonação não são enviadas à ElevenLabs (a API não tem controle por palavra compatível com os modelos usados).
- O Voiceover Review (Bloco 15) envia trechos como proposta pendente (`proposeFromReview`): versões alternativas viram
  alterações a aceitar; sem elas, notas da próxima adaptação.
- O Sigma não dispara adaptações automaticamente; ele entrega resultados que o usuário importa, e recebe o roteiro pronto.
