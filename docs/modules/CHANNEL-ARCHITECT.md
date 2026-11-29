# Channel Architect (Bloco 16)

Cria um canal do zero ou reformula um canal existente por meio de uma entrevista conduzida por IA, e
organiza o resultado no **Manual de Identidade do Canal** — versionado, exportável e compartilhado com os
agentes de produção pelo Agent Core.

Rotas: `/canais` (canais, criar, reformular), `/canais/:id?tab=` (visão do canal), `/canais/:id/arquiteto?s=`
(assistente em 8 etapas), `/canais/:id/manual?v=` (impressão/PDF). API: `/api/channels/*` e `/api/channel-sessions/*`.

## Reaproveitado (sem duplicar)
| Já existia | Uso |
|---|---|
| Tabela `channels` (cadastrada no Bloco 20 e ligada a `projects.channel_id`) | É o canal. Ganhou descrição, nicho, situação, versão vigente, autor e atualização. Canais cadastrados no Projects & AI Workspace podem ganhar identidade pelo Channel Architect. |
| Padrão de entrevista do Idea Studio | Turno com resposta + fatos extraídos, tópicos pulados, “pronto para construir”. |
| Agent Core | Toda chamada de IA (agente de sistema `channel-architect`): custos, limites, falhas e registro. Diretrizes dos canais entram no contexto dos agentes pelo Core. |
| SVG do AI Agent Studio | O sanitizador por lista de permissões (agora também com `text/tspan` e atributos de fonte) garante peças seguras. |
| ffmpeg (Shorts) | Conversão real SVG → PNG (librsvg) nas medidas do YouTube. |
| Agentes, equipes, projetos | Autorizações de agentes/equipes por canal; projetos vinculados ao canal. |

## Banco
`channel_sessions` (modo, etapa, respostas, dados atuais, análise, decisões), `channel_messages`, `channel_versions`
(manual versionado: rascunho → aprovado → anterior/descartado; preservados), `channel_assets` (propostas e peças),
`channel_links` (agentes e equipes autorizados), `channel_events` (histórico). RLS por workspace e chaves compostas
garantindo que tudo fica no mesmo workspace. Migrações `0020`, `0021`.

## Entrevista inteligente
- A cada mensagem, o Channel Architect recebe a conversa, os anexos, os dados atuais do canal (reformulação) e o
  **estado da entrevista**: respostas já registradas e tópicos em aberto (14 tópicos: nome, nicho/subnicho, tema,
  público, faixa etária/interesses, objetivos, diferenciais/concorrentes, personalidade/posicionamento, comunicação,
  visual, tipos de conteúdo, formatos, frequência, crescimento).
- Ele faz **uma pergunta por vez**, ligada à última resposta, aprofundando o que ficou vago e pulando o que já se sabe;
  oferece opções específicas do nicho quando ajuda.
- Devolve, em estrutura validada, só o que é novo ou **corrigido** (correções substituem o valor anterior) e os tópicos
  que o usuário pulou. O código aplica e **salva a cada turno**.
- O usuário edita ou pula qualquer resposta no painel lateral (salvo na hora) e retoma a entrevista quando quiser — a
  sessão ativa do canal é reaberta. Se a IA falhar, a mensagem fica salva e há “Tentar novamente”.
- Para construir: nicho, público, objetivos e tipos de conteúdo respondidos ou pulados (o resto a IA propõe).

## Etapas e Manual de Identidade
1. **Início** — criação ou reformulação (na reformulação: dados atuais).
2. **Entrevista**.
3. **Posicionamento** — nome e alternativas, descrição, proposta de valor, posicionamento, público, personalidade, tom,
   diferenciais, pilares, diretrizes narrativas, estilo de títulos e de thumbnails. (Reformulação: análise e decisões antes.)
4. **Identidade visual** — paleta (hex), tipografia, elementos gráficos, estilo de thumbnails, referências, conceitos de
   logo e banner; propostas vetoriais de logotipo, foto de perfil, banner (área segura do YouTube) e modelo de thumbnail;
   variações, comparação lado a lado, aprovação (uma por tipo), envio de imagens próprias, download SVG/PNG.
5. **Conteúdo** — estratégia (séries/quadros, categorias, formatos, ideias iniciais com gancho, vídeos longos, Shorts,
   frequência, plano editorial por período, evolução) e comunicação/roteiro (narração, linguagem, ritmo, estrutura,
   introduções, desenvolvimento, encerramentos, CTAs, o que evitar).
6. **Manual** — documento completo gerado a partir das seções (o mesmo texto da exportação).
7. **Revisão e aprovação** — seções prontas/alteradas em relação à versão vigente, preservados, comparação.
8. **Salvo** — canal ativo com o manual aprovado.

Cada etapa pode ser **refeita com um pedido** (“mais ousado”, “menos jargão”) e os campos principais, a paleta e a
tipografia são **editáveis**. Há um único **rascunho** por canal; aprovar transforma o rascunho na versão vigente e a
anterior fica no histórico (imutável). Versões antigas podem ser lidas e usadas como base de uma nova proposta.

**Exportação:** Markdown (`/api/channels/:id/manual.md?version=`) e página de impressão (salvar como PDF pelo navegador).

## Reformulação
1. Dados atuais: pela **YouTube Data API v3** (oficial; `YOUTUBE_API_KEY`) — título, descrição, @, país, data, palavras-chave,
   estatísticas públicas e últimos uploads — ou informados pelo usuário (nome, descrição, títulos recentes, o que funciona).
2. Entrevista focada no que mudar e no que manter.
3. **Análise**: por elemento (nome, descrição, posicionamento, público, personalidade, tom, pilares, títulos, thumbnails,
   visual, formatos, frequência) — como está, avaliação e recomendação (preservar/atualizar/substituir).
4. **O usuário decide** por elemento. A IA recebe as decisões e o código **garante** a preservação: valores preservados
   são recopiados por cima do que a IA propuser (do manual aprovado; sem manual, do canal atual/análise).
5. A proposta é um rascunho; **nada é aplicado sem aprovação**.

## Diretrizes para os agentes (Agent Core)
`channelGuidelinesFor` (packages/agent-core/src/channels.ts) entrega as diretrizes do **manual aprovado** do canal do
projeto: tom, público, pilares, títulos, thumbnails, estrutura dos vídeos, introduções, encerramentos, CTAs, cores e o que
evitar. Regras: agentes contratados só recebem se **autorizados no canal** (diretamente ou por equipe autorizada); Sigma e
o Assistente recebem sempre; canal arquivado ou sem manual aprovado → nada.
Usado em: tarefas do Sigma (seção `diretrizes_do_canal` do contexto), planejamento do Sigma, tarefas do Agent Core,
conversas dos projetos (AI Workspace) e Shorts Architect (Shorts de projetos vinculados ao canal).

## Integrações
| Módulo | Situação |
|---|---|
| Agent Core, Sigma, Projects & AI Workspace, Agent Marketplace (Script, SEO, Thumbnail, Research), AI Agent Studio (agentes próprios), AI Teams, Shorts Architect | **Integrados** (diretrizes, autorização, projetos, execução). |
| YouTube Data API v3 (dados públicos) | **Implementada**; ativa com `YOUTUBE_API_KEY`. |
| YouTube Analytics / dados privados (OAuth do dono do canal) | Não implementado — exibido como indisponível. |
| Gemini, Visual Production Studio | Não integrados — peças são vetoriais (SVG/PNG); a interface informa. |
| Idea Studio, SEO Knowledge Studio, SpySEO, SEO Master Workspace (agenda dedicada) | Idea Studio ainda não escolhe canal; os demais módulos não existem ainda. |

## Testes
- `modules/channels/test/channels.test.ts` — criação completa (entrevista adaptativa, correção, edição/pulo, retomada,
  isolamento, etapas, peça SVG sanitizada → PNG real, edição, aprovação, exportação, diretrizes por autorização e arquivo),
  reformulação (dados informados, análise, decisões, preservação garantida duas vezes, descarte, restauração, histórico) e
  cliente da YouTube Data API (endereços, consulta oficial, erros).
- `apps/api/test/api.test.ts` — “API do Channel Architect”.
- `e2e/channels.cjs` — criação e reformulação completas no navegador, troca de canais e celular.
