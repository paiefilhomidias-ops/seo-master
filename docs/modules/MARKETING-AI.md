# Marketing AI e Admin Panel (Bloco 23)

Agente exclusivo do **administrador da plataforma** para analisar o negócio SEO Master e apoiar a
estratégia de marketing. Rotas web `/marketing` (8 áreas) e `/admin` (Admin Panel). Código em
`modules/marketing`, contratos em `packages/contracts/src/marketing.ts`.

## Quem tem acesso

| Papel | Como se obtém | Permissões |
|---|---|---|
| **Dono** | e-mail em `PLATFORM_ADMIN_EMAILS` (variável do servidor, separada por vírgulas) | todas |
| **Analista** | concedido por um dono, para um usuário já cadastrado | escolhidas: `financial` (dados financeiros), `campaigns`, `competitors`, `decisions` (aprovar/recusar) |

- Sem `PLATFORM_ADMIN_EMAILS`, ninguém é administrador e as duas áreas ficam bloqueadas.
- Retirar um e-mail da variável revoga o dono no próximo início do servidor (`sync()`).
- **Controle no backend:** toda rota `/api/admin/*` e `/api/marketing/*` chama `PlatformAdmins.require(userId, permissão)` antes de ler qualquer dado (403 caso contrário). Esconder o menu (`adminOnly` em `apps/web/lib/modules.ts`) é só conveniência.
- **Banco:** as 15 tabelas `mkt_*` têm RLS ativado **sem política** para `app_user` e `REVOKE ALL` (migração `0041`): uma consulta de usuário comum falha mesmo que alguém tente acessar diretamente.
- Conversas do chat são **pessoais** (cada administrador vê só as suas). Análises, campanhas, relatórios e decisões são compartilhados entre administradores.

## Workspace interno

O agente roda pelo **Agent Core** (identidade de sistema `marketing-ai`, `platformOnly`, oculta do
Marketplace e dos clientes) num workspace `kind = 'platform'` criado automaticamente (índice único
parcial: só existe um). Os membros desse workspace são exatamente os administradores ativos.
- A sessão normal (`/api/session`) ignora esse workspace: o administrador continua usando o próprio workspace de cliente.
- As execuções de IA ficam registradas em `agent_runs`/`usage_events` desse workspace **sem cobrar créditos** de ninguém (`InternalCredits`): aparecem no financeiro como "uso interno".
- A memória do agente usa `memory_entries` (escopo `agent`, `marketing-ai`) desse workspace, com limite configurável.

## Dados e privacidade

O Marketing AI **nunca** lê conversas, arquivos, projetos ou textos dos usuários. Ele recebe
**fatos numerados agregados** (F1, F2…) calculados no servidor:
- Contagens de usuários, workspaces, planos, uso por funcionalidade (registros criados em 18 módulos), funis, falhas de execução, coortes semanais, custos medidos.
- Grupos com menos de 3 usuários têm o detalhe suprimido nos fatos enviados à IA.
- Nenhum e-mail ou nome de cliente entra no prompt (verificado em teste).
- Os workspaces de administração não entram nas métricas de usuários, uso e assinaturas.

Todas as afirmações da IA são conferidas no servidor:
- **Análises e relatórios:** um "fato" precisa citar ids de fatos existentes; sem evidência válida vira **hipótese**.
- **Concorrentes:** um item "verificado" precisa de um trecho literal presente na página lida pelo servidor; senão é **rebaixado para hipótese** (e contado).

## Indicadores (Visão geral)

| Indicador | Fonte | Situação |
|---|---|---|
| Usuários cadastrados, novos | `users` (não admins) | disponível |
| Usuários ativos | união das colunas de autoria das tabelas de recursos + `usage_events` | disponível |
| Assinaturas gratuitas / pagas | plano atual de `workspaces` | **parcial**: não há histórico de planos nem confirmação de pagamento |
| Novas assinaturas, cancelamentos, MRR, receita total, conversão | — | **indisponível**: não há integração de pagamentos |
| Retenção | ativos no período anterior que voltaram | disponível quando houve ativos antes |
| Campanhas com resultados | `mkt_campaign_results` (informados pelo administrador, com fonte) | disponível com resultados |
| Custos operacionais | `mkt_costs` (informados, rateados por dia) | disponível com custos informados |
| Custos com APIs de IA | tokens/caracteres × preço de tabela do modelo | estimativa; inclui o uso interno |

Períodos: 7, 30 e 90 dias, este mês, mês passado e personalizado, sempre comparados com o período anterior de mesma duração. Série diária para usuários ativos, novos e custo de IA.

## Áreas

1. **Visão geral:** 14 indicadores com comparação, evolução e "Integrações que faltam".
2. **Marketing AI Chat:** padrão de chat do SEO Master (`AIChatLayout`); contexto com perfil do negócio, fatos, memória, decisões e relatórios recentes; mostra os fatos usados; ações propostas viram pedidos de aprovação.
3. **Análises:** painéis de comportamento (uso, funis, falhas, coortes) e financeiro (custo por tipo, créditos por plano, margem estimada por plano, evolução de 6 meses, desequilíbrios); análises da IA de comportamento, estratégia (9 focos), melhorias e finanças.
4. **Campanhas:** geração pela IA, editor estruturado, versões com restauração, revisão pela IA, situação, resultados manuais com fonte, pedido de envio/publicação (aprovação).
5. **Concorrentes:** cadastro de páginas públicas (até 8), leitura segura no servidor (`safeFetch` do Knowledge Studio: bloqueia endereços internos), análise por categoria, histórico.
6. **Relatórios:** diário (ontem), semanal (7 dias), mensal (mês anterior) e personalizado; automáticos opcionais (agendador de hora em hora, sem duplicar); exportação Markdown e CSV.
7. **Recomendações:** geradas por análises, relatórios e concorrentes, com justificativa, impacto esperado (hipótese) e prioridade; aceitar, concluir, descartar, reabrir; ações pendentes com aprovar/recusar/cancelar.
8. **Configurações:** perfil do negócio, moeda e cotação do dólar, preço de tabela por plano, relatórios automáticos, limite de memória (só donos), custos operacionais (financeiro), memória, administradores.

**Admin Panel (`/admin`):** indicadores resumidos, contagens com atalhos, último relatório, histórico de decisões, administradores e auditoria paginada.

## Autonomia e aprovações

Análises, relatórios e pesquisas rodam sozinhos. Estes 7 tipos **só** existem como pedido
(`mkt_actions`), que um administrador com a permissão `decisions` aprova ou recusa:
alterar preços, modificar planos, criar promoção, enviar campanha, publicar conteúdo, alterar
configuração comercial, executar despesa ou operação externa.

Não há integração de pagamentos, e-mail ou redes sociais. Por isso **aprovar registra a decisão e
não executa nada**: o retorno diz "Nenhuma integração executa esta ação automaticamente".

## Auditoria

`mkt_audit` registra: consultas de comportamento e financeiro, visualização e exportação de
relatórios, mensagens do chat, análises, campanhas (criar, versão, restaurar, resultado, pedido),
concorrentes e pesquisas, decisões, custos, configurações, memória e concessão/remoção de
administradores.

## API

Todas sob `/api`, todas com verificação de administrador:
- `GET /admin/summary | /admin/decisions | /admin/audit?before=`; `GET/POST /admin/admins`; `DELETE /admin/admins/:userId`
- `GET /marketing/overview|behavior|financial?preset=&from=&to=`
- `GET/PATCH /marketing/settings`; `GET/POST /marketing/costs`; `DELETE /marketing/costs/:id`; `GET /marketing/memory`; `DELETE /marketing/memory/:id`
- `GET/POST /marketing/conversations`; `PATCH/DELETE /marketing/conversations/:id`; `GET/POST /marketing/conversations/:id/messages`
- `GET/POST /marketing/analyses`; `GET /marketing/analyses/:id`
- `GET /marketing/recommendations?status=`; `POST /marketing/recommendations/:id/decision`
- `GET /marketing/actions?status=`; `POST /marketing/actions/:id/decision|cancel`
- `GET/POST /marketing/campaigns`; `GET/PATCH /marketing/campaigns/:id`; `POST …/versions|restore|revise|results|launch`; `DELETE …/results/:resultId`
- `GET/POST /marketing/competitors`; `PATCH/DELETE /marketing/competitors/:id`; `POST …/research`; `GET …/history`
- `GET/POST /marketing/reports`; `GET /marketing/reports/:id`; `GET /marketing/reports/:id/export?format=md|csv`

## Dependências externas não configuradas

| Falta | Efeito | Para ativar |
|---|---|---|
| Pagamentos (ex.: Stripe, Mercado Pago, Asaas) | MRR, receita, novas assinaturas, cancelamentos e conversão indisponíveis; planos parciais; margens só estimadas | integrar o provedor e gravar eventos de assinatura |
| Envio de e-mail / redes sociais / anúncios | campanhas não são enviadas nem publicadas; resultados manuais | integração oficial + execução da ação aprovada |
| Faturas de infraestrutura e provedores de IA | custos operacionais manuais; custo de IA pelo preço de tabela | importação das faturas |
| `ANTHROPIC_API_KEY` | chat, análises, campanhas, pesquisas e relatórios indisponíveis (indicadores funcionam) | configurar a chave |

## Testes

- `modules/marketing/test/marketing.test.ts` (10 testes, PGlite + IA de teste): acesso e RLS, indicadores, financeiro, chat e privacidade, aprovações, análises, campanhas, concorrentes, relatórios, retomada após reinício.
- `e2e/marketing.cjs` (11 passos): bloqueio de usuário comum (menu, página e 403 em rotas), indicadores, chat, aprovação, análises, campanhas, concorrentes, relatórios e exportação, configurações, analista com permissões e revogação, Admin Panel com auditoria.
