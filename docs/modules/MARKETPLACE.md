# Agent Marketplace (Bloco 6)

Biblioteca de especialistas prontos, contratação gratuita, gerenciamento ("Meus Agentes") e integração com
o Sigma e com o futuro AI Agent Studio.

## Contratar × Utilizar × Consumir
| Conceito | O que é | Custo |
|---|---|---|
| Contratar | Adicionar o agente ao workspace (`agent_hires`) | Gratuito |
| Utilizar | O agente executa uma tarefa no Sigma ou responde numa conversa | Consome créditos |
| Consumir recursos de IA | Tokens de cada chamada (`usage_events`) convertidos em créditos (`credit_ledger`) | 1 crédito = US$ 0,01 de custo de IA |

Planos (`@seo-master/billing`): Gratuito 1.000 créditos/mês e até 10 agentes ativos; Criador; Estúdio.
Concessão mensal idempotente. Sem saldo: Idea Studio e conversas retornam 402; o Sigma pausa o projeto
(`needs_attention`) sem marcar tarefas como falhas. RLS impede que usuários concedam créditos a si mesmos.

## Os cinco agentes (`packages/agents/src/catalog.ts`)
| Agente | Especialidade | Ferramentas disponíveis | Planejadas |
|---|---|---|---|
| Script Agent | Roteiros, ganchos, narrativa, encerramentos | Contexto do projeto, arquivos | — |
| SEO Agent | Títulos, descrições, palavras-chave, tags, posicionamento | Contexto do projeto | Dados do YouTube |
| Thumbnail Architect | Conceitos, composição, contraste, prompts de imagem | Contexto do projeto | Geração de imagens |
| Research Agent | Pesquisa com fontes verificáveis | **Busca e leitura na web (reais)**, arquivos | — |
| Shorts Architect | Oportunidades, roteiros curtos, montagem, narração, SRT, checklist | Contexto, legendas SRT | Narração em áudio, montagem |

Cada agente tem instruções especializadas, escopos de contexto (menor privilégio), limitações declaradas e
listagem (exemplos, integrações, modelos, faixa de créditos). Ferramentas "planejadas" aparecem como "Em breve".

### Pesquisa real (Research Agent)
`AnthropicProvider` com `webResearch`: fase 1 com as ferramentas de servidor `web_search_20260209` e
`web_fetch_20260209` (retoma `pause_turn`), fase 2 de estruturação sem ferramentas (saída estruturada e
citações não coexistem). As **fontes anexadas à entrega vêm dos resultados reais da busca** (citações),
adicionadas pelo código — nunca escritas de memória pelo modelo.

## Estrutura central (`modules/agents`)
- `AgentDirectory`: catálogo oficial + agentes próprios (`custom_agents`), resolvidos pelo que o workspace
  contratou, mantém ativo e autorizou em cada projeto (`project_agents`). É a **única** fonte de agentes do Sigma.
- `MarketplaceService`: catálogo com status de contratação, contratação/reativação (limite do plano),
  ativar/desativar, configurações (instruções adicionais aplicadas sem substituir as regras do agente),
  autorizar/remover em projetos (remover preserva histórico e contratação), histórico de uso, créditos e
  conversas individuais (com pesquisa real para o Research Agent).

## Integração com o Sigma
- Ao criar/receber um projeto, todos os agentes ativos são autorizados (o usuário pode remover em Ajustes).
- O planejador recebe só agentes autorizados (capacidades, ferramentas e limites) e **recomenda** agentes do
  Marketplace ainda não autorizados; a interface oferece "Contratar e adicionar".
- O código valida o plano contra os agentes autorizados (e a equipe manual). Na execução, a autorização é
  verificada de novo: agente desativado ou removido não executa (tarefa vai para decisão do usuário).
- Consumo de cada tarefa é atribuído ao agente contratado (`usage_events.hire_id`).

## AI Agent Studio (preparado)
`custom_agents` + `POST /api/agents/custom` (cria privado e contrata) e `POST /api/agents/custom/:id/submit`
(envia para revisão). Publicação pública (`published`) só pode ser definida pela revisão da plataforma — a RLS
impede o usuário de publicar. A interface do Studio é o próximo passo.

## API (`/api/agents`)
`GET overview|catalog|catalog/:slug|hires|hires/:id|conversations/:id` ·
`POST catalog/:slug/hire|hires/:id/projects|hires/:id/chat|conversations/:id/retry|custom|custom/:id/submit` ·
`PATCH hires/:id` (ativar/desativar) · `PUT hires/:id/settings` · `DELETE hires/:id/projects/:projectId`
