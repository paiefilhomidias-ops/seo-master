# Telegram AI (Bloco 22)

Bot **oficial** do SEO Master no Telegram (Bot API oficial, `https://api.telegram.org`). Pelo bot o usuário
conversa com o Sigma e os agentes, acompanha projetos e tarefas, envia e recebe arquivos, aprova ações e recebe
notificações, usando **os mesmos serviços da plataforma**. O bot não tem uma lógica própria de agentes: as conversas
passam pelo `ConversationService` do Workspace, pelo Sigma e pelo Agent Core; as tarefas, pelo Workspace; os relatórios,
pelo SpySEO. Assim, tudo o que se faz no Telegram aparece no SEO Master e o contrário também.

Rota web: `/telegram`, onde o usuário vincula a conta, define permissões e notificações, consulta o histórico e desconecta.

## Peças
| Peça | Onde | Papel |
|---|---|---|
| Cliente Bot API | `modules/telegram/src/client.ts` | `call`, envio de arquivos (multipart), download (`getFile` + limite de 20 MB), erros tipados (`TelegramApiError`: 429 com `retry_after`, bloqueado ou conversa apagada = `unreachable`). O token nunca sai do servidor. |
| Vínculos | `modules/telegram/src/links.ts` | Códigos temporários, resgate, bloqueio por tentativas, revogação, histórico (`telegram_messages`) e auditoria (`telegram_audit`). |
| Entrega | `modules/telegram/src/delivery.ts` | Fila por conversa com ritmo (cerca de 1 mensagem/s por chat), *outbox* com retentativas controladas (até 5, com espera crescente), deduplicação por chave, varredura de notificações com categorias, horário de silêncio, limite por hora e resumo. |
| Sessão | `modules/telegram/src/session.ts` | Estado por vínculo (agente atual, projeto de contexto, conversa por agente e projeto, fluxo guiado em andamento, ações dos botões guardadas no servidor). |
| Bot | `modules/telegram/src/bot.ts` | Recebimento (deduplicação por `update_id`), fila por usuário, limite de 30 updates/min, verificação de identidade em cada update, comandos, menus, indicador "digitando", tarefas em segundo plano, aprovações com token. |
| Funcionalidades | `modules/telegram/src/features.ts` | Agentes, chat, arquivos, projetos, tarefas, Sigma, status, notificações, ajustes, manuais de canal, relatórios do SpySEO e execução das ações aprovadas. |
| Serviço | `modules/telegram/src/service.ts` | Inicialização (`getMe`, `setMyCommands`, perfil do bot, `setWebhook` ou long polling), verificação do `secret_token` em tempo constante, agendador (entrega, lembretes, notificações) e operações da página web. |
| Rotas | `modules/telegram/src/routes.ts` | `POST /api/telegram/webhook` (fora da sessão, protegido pelo segredo); `/api/telegram/{status,code,link,link/revoke,test,activity}` (com sessão). |
| Interface | `modules/telegram/src/ui` | `TelegramHome`: estado do bot, código de vinculação com contagem regressiva e deep link, permissões, notificações, histórico, aprovações, segurança e desconexão. |
| Banco | `packages/db` migrações `0038` e `0039` | `telegram_links`, `telegram_link_codes`, `telegram_updates`, `telegram_messages`, `telegram_sessions`, `telegram_outbox`, `telegram_approvals`, `telegram_jobs` e `telegram_audit`, todas com RLS por workspace e usuário. |

## Vinculação e segurança
- O código é gerado **na plataforma** pelo usuário com sessão. São 8 caracteres de um alfabeto sem ambiguidades, com validade de **10 minutos**, **uso único** e no máximo 6 por hora. Gerar outro código invalida o anterior. O banco guarda só o hash do código.
- O usuário envia o código ao bot, ou abre o deep link `t.me/<bot>?start=<código>`. Após **5 tentativas erradas**, aquela conta do Telegram fica bloqueada por 15 minutos.
- O nome de usuário do Telegram **nunca** é prova de identidade. A identidade é o `from.id` do update, ligado ao usuário por meio de um código validado no servidor. Em **cada update** o vínculo ativo é procurado de novo; um vínculo revogado deixa de funcionar na hora.
- Só conversas privadas são atendidas; grupos e canais são ignorados.
- Cada operação usa o `Actor` do dono do vínculo, ou seja, o mesmo controle de acesso e as mesmas RLS da plataforma. Projetos, tarefas e arquivos de outras contas não aparecem e não podem ser acessados, inclusive por botões antigos ou forjados, porque os ids são revalidados com o ator.
- As permissões do Telegram são um subconjunto das permissões da conta: conversar, projetos, tarefas, arquivos, aprovações e excluir/arquivar. A última vem desligada por padrão.
- A desconexão pode ser feita pela plataforma ou pelo `/disconnect`, que pede confirmação. O vínculo é revogado, as aprovações pendentes expiram e o chat recebe um aviso.
- A auditoria registra vinculação, tentativas inválidas, bloqueios, aprovações, recusas, exclusões, falhas de entrega e desconexões. A página web mostra esses registros na aba "Segurança".

## Webhook e processamento
- Em **produção** o modo é `webhook`. O `setWebhook` é chamado com `secret_token`, `allowed_updates = [message, callback_query]` e `max_connections = 20`. Requisições sem o cabeçalho `X-Telegram-Bot-Api-Secret-Token` correto recebem **401**. O cabeçalho é ocultado nos logs.
- Em **desenvolvimento** o modo é `polling` (`getUpdates` com espera longa e um único consumidor).
- O webhook responde imediatamente. O update é gravado em `telegram_updates` com `update_id` único, de modo que **repetições do Telegram não são processadas de novo**, e entra em uma fila por usuário, preservando a ordem.
- Estados de um update: `received`, `processing`, `done` ou `failed`. Ao reiniciar, updates interrompidos viram `failed` e os ainda não processados da última hora são retomados.
- Pedidos longos, como respostas de agentes, análises de projeto e relatórios, rodam em segundo plano (`telegram_jobs`) com o indicador "digitando". A resposta chega quando a geração termina, pelo mesmo evento que atualiza a plataforma.
- Limites da API respeitados:
  - texto até 4096 caracteres (respostas maiores são divididas ou enviadas como arquivo `.md`);
  - legenda até 1024 caracteres;
  - `callback_data` até 64 bytes (os botões levam só uma chave curta; a ação fica no servidor);
  - download até 20 MB e envio até 50 MB;
  - ritmo por chat, com espera em caso de 429 (`retry_after`).

## Funcionalidades
- **Chat central:** o texto livre vai para o agente atual, que por padrão é o Sigma. Há uma conversa exclusiva por agente e projeto, gravada no Workspace com origem "telegram". Por isso ela aparece também em AI Workspace.
- **Agentes** (`/agents`): Sigma, Script, SEO, Thumbnail Architect, Research, Shorts Architect, SpySEO, Channel Architect e Voiceover Architect.
  - Os agentes do Marketplace só aparecem se estiverem contratados ou autorizados. Caso contrário, o bot diz por quê.
  - SpySEO, Channel Architect e Voiceover Architect respondem com o contexto real dos respectivos módulos: canais coletados, manuais e narrações.
- **Comandos:** `/start`, `/help`, `/sigma`, `/agents`, `/projects`, `/tasks`, `/newtask`, `/status`, `/notifications`, `/settings`, `/newchat`, `/cancel` e `/disconnect`. Há também um teclado fixo com os principais.
- **Fluxos guiados:**
  - nova tarefa: título, projeto, prazo, lembrete, prioridade, agente e confirmação;
  - novo projeto;
  - comentário em tarefa;
  - pedido de alterações;
  - novo pedido ao Sigma;
  - relatório do SpySEO.
- **Projetos:**
  - lista e cartão com progresso real;
  - usar como contexto do chat;
  - atividade, análise pelo agente, criação das tarefas sugeridas;
  - resultados e arquivos (download);
  - arquivar, excluir e remover arquivo, sempre com confirmação e permissão.
- **Tarefas:**
  - abertas, com prazo e concluídas;
  - concluir, reabrir, mudar status (inclusive os personalizados), prioridade e prazo;
  - delegar a um agente pelo Agent Core, com aprovação;
  - comentar.
  - Tudo passa pelo `WorkspaceService`, com histórico e eventos.
- **Arquivos recebidos:** documentos, fotos, áudio (inclui voz OGG/Opus), vídeo e vídeo redondo.
  - Antes de salvar: limite de 20 MB e validação de tipo e assinatura pelo serviço de arquivos do Workspace.
  - Destinos possíveis: um projeto, a conversa atual (com a legenda como pedido) ou a pergunta "o que fazer com este arquivo?".
- **Arquivos enviados:** resultados, entregas, relatórios do SpySEO, manuais de canal e respostas longas, sempre como arquivos reais do armazenamento.
- **Sigma:**
  - pedidos, produções em andamento e cartão do plano;
  - aprovação do plano (com verificação de versão) e da entrega;
  - distribuição de tarefas proposta pelo Sigma (atribuir ou atribuir e executar).
- **Aprovações:**
  - Cada ação importante gera um registro `telegram_approvals` com token, validade de 30 minutos e resumo, e só é executada pelos botões **Confirmar** e **Cancelar**.
  - Mensagens como "sim" ou "ok" **não autorizam nada**: o bot responde explicando que é preciso usar os botões.
  - Na execução, o bot verifica o vínculo, o dono, o estado, a validade, a permissão e o estado atual do objeto (por exemplo, se o plano mudou de versão). Uma aprovação nunca é executada duas vezes, porque a atualização é atômica.
- **Notificações:**
  - Fonte: as notificações reais do Workspace (tarefas concluídas, prazos, atrasos, resultados de agentes, aprovações, falhas e atualizações de projeto).
  - Configuração por categoria, com máximo por hora; o excedente vira **um** resumo.
  - Horário de silêncio no fuso do workspace.
  - Notificações já lidas ou com mais de 24 h não são enviadas.
  - As mensagens têm botões de ação, como aprovar, concluir ou abrir no SEO Master.
  - Se o usuário bloquear o bot, a entrega para e fica registrada.

## Configuração externa
| Variável | Uso |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token do bot criado no @BotFather (`/newbot`). Fica só no servidor. |
| `TELEGRAM_MODE` | `webhook` (produção), `polling` (desenvolvimento, padrão) ou `off`. |
| `TELEGRAM_WEBHOOK_URL` | `https://SEU-DOMINIO/api/telegram/webhook`. Precisa ser HTTPS com certificado válido, nas portas 443, 80, 88 ou 8443. |
| `TELEGRAM_WEBHOOK_SECRET` | De 1 a 256 caracteres `A-Z a-z 0-9 _ -`. É obrigatório em produção quando há token. |
| `APP_PUBLIC_URL` | Endereço público do SEO Master, usado nos botões "Abrir no SEO Master". |

- O servidor precisa alcançar `api.telegram.org` pela rede.
- No @BotFather, pode-se definir a foto do bot (`/setuserpic`); a API não permite fazer isso pelo servidor de forma prática. Nome, descrições e comandos são definidos pelo próprio servidor na inicialização, e só quando diferem do atual.
- Sem token, a página `/telegram` mostra "pendente de configuração" com essa lista, e nada é simulado.

## Testes
- `modules/telegram/test/telegram.test.ts` usa a Bot API simulada no formato oficial e o banco real (PGlite com RLS). São 10 testes, cobrindo:
  - utilitários;
  - vinculação e segurança (expiração, uso único, bloqueio, isolamento);
  - webhook com deduplicação e limite;
  - chat com agentes e arquivos;
  - nova tarefa guiada;
  - projetos e aprovações, inclusive "sim" por texto não autorizar e botões de outra conta;
  - aprovação do plano do Sigma;
  - notificações (preferências, resumo, bot bloqueado);
  - desconexão pelo bot e pela web.
- `e2e/telegram.cjs` usa o navegador e o webhook real, com o segredo. O servidor de teste simula só a Bot API. São 10 passos:
  - menu e estado do bot;
  - 401 sem segredo;
  - código inválido;
  - vinculação pelo deep link;
  - código reutilizado recusado;
  - comandos e conversa com o Sigma;
  - permissões e limite persistidos;
  - histórico e segurança;
  - mensagem de teste;
  - desconexão revogando o acesso.

## Limitações conhecidas
- Agendador e filas em processo (um servidor); com vários servidores, mover para fila distribuída e um único consumidor do webhook.
- Respostas não são transmitidas token a token: o bot mostra "digitando" e envia a resposta completa.
- Áudio recebido é salvo como arquivo, mas não é transcrito (sem provedor de fala para texto integrado).
- Arquivos acima de 20 MB não podem ser baixados pela Bot API na nuvem; para isso, só com um servidor Bot API local.
- Não foi testado com o Telegram real neste ambiente (sem token). O formato das chamadas segue a documentação oficial da Bot API.
