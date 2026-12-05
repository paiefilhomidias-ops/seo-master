# Plans & Credits (`packages/billing`, `modules/plans`, rotas `/planos` e `/cobranca`)

Planos e créditos são administrados no banco. Todo consumo das operações de IA e de mídia passa pela mesma carteira. Os pagamentos são feitos pelo Stripe, e só o webhook assinado confirma uma compra.

## Peças

| Parte | Onde | Papel |
|---|---|---|
| Motor de créditos | `packages/billing` (`CreditService`, `rules.ts`) | Plano efetivo, limites, saldo, reservas, cobrança, concessões, regras, isenção do proprietário |
| Banco | migrações `0044`, `0045` | `billing_plans`, `billing_packs`, `billing_settings`, `billing_subscriptions`, `billing_payments`, `billing_webhook_events`, `billing_confirmed_costs`, `billing_audit`, `credit_wallets`, `credit_lots`, `credit_holds`, `credit_ledger` |
| Módulo | `modules/plans` (`PlansService`, `StripeGateway`, rotas) | Catálogo, Checkout, webhooks, assinaturas, faturas e administração |
| Interface | `modules/plans/src/ui` | `PlansHome` (usuário, `/planos`) e `BillingAdmin` (administração, `/cobranca`) |

## Carteira

- **Lotes** (`credit_lots`) guardam a origem (plano, pacote, ajuste), o valor recebido, o que resta, a validade e o pagamento de origem. O consumo usa primeiro o lote que vence antes (FIFO por validade).
- **Livro-razão** (`credit_ledger`): cada movimento registra o saldo antes e depois, a chave de idempotência, o recurso, o agente, o projeto e o pagamento.
- **O saldo só muda por funções `SECURITY DEFINER`.**
  - O usuário só pode chamar, e apenas no próprio workspace: `app.credit_hold`, `app.credit_release` e `app.credit_debit` (esta é idempotente pela chave).
  - Só o sistema chama `app.credit_grant` e `app.credit_take`.
  - A RLS impede `INSERT` e `UPDATE` diretos nas tabelas de créditos. O frontend não tem nenhuma rota que altere saldo; o ajuste manual é exclusivo do administrador e fica auditado.
- **Reservas** (`credit_holds`) duram 30 minutos.
  - A operação reserva a estimativa antes de começar.
  - Ao terminar, cobra o valor real e libera a reserva com a mesma chave (`run:<id>`), por isso não há cobrança dupla.
  - Se falhar, a reserva é estornada.
  - Reservas vencidas são liberadas pela manutenção, que roda a cada 10 minutos.

## Plano efetivo e período

- Uma assinatura com status `active` ou `past_due` usa o plano assinado e o período da assinatura.
- Sem assinatura, vale o plano padrão (gratuito), com períodos por mês do calendário.
- **Créditos do plano:**
  - **Gratuito:** concedidos na primeira operação de cada período (chave `grant:YYYY-MM`).
  - **Assinatura:** concedidos a cada `invoice.paid` (chave `grant:inv:<fatura>`).
  - Vencem no fim do período, a menos que o plano permita acumular (`rollover`).
- **Limites por período:**
  - créditos de IA, imagens, áudios e vídeos;
  - armazenamento, projetos e agentes ativos;
  - automações;
  - módulos liberados (`features`) e agentes permitidos (`agents`).
- **Mensagem de bloqueio** (`BillingBlockDTO`): diz qual limite foi atingido, o uso atual, o máximo, a data de renovação e as alternativas (comprar créditos, mudar de plano, aguardar a renovação).

## Regras de créditos (configuráveis pelo administrador)

- **Modo por recurso.**
  - **"Custo":** padrão para textos, pesquisas, imagens, thumbnails, áudio e voz. Os créditos são proporcionais ao custo medido do provedor: 100 créditos por US$ 1, com mínimo de 1 por operação.
  - **"Fixo":** para vídeos (renderização local), processamento de arquivos e automações. O valor inicial é 0 até o administrador definir.
- **Tabela de custo dos provedores** (US$ por milhão de tokens, caracteres, imagens etc.).
  - Começa com os valores de referência copiados no código, marcados como **"Referência (confirmar)"**.
  - Quando o administrador edita um valor, ele passa a aparecer como "Informado".
- **Agentes sem taxa de contratação:** `script-agent`, `seo-agent`, `thumbnail-architect`, `research-agent` e `shorts-architect`. O uso deles continua consumindo créditos. As taxas dos demais agentes ficam em `slug=créditos`.
- **Reserva prévia de saída por chamada de IA:** 4.000 tokens por padrão.

## Conta do proprietário

- **Requisitos para a isenção** (todos verificados no backend, em `app.billing_exempt`):
  - `PLATFORM_OWNER_USER_ID` (UUID do usuário) está definido no ambiente do servidor;
  - existe uma linha em `mkt_admins` com papel `owner`, origem `env` e não revogada;
  - o usuário é o criador do workspace e tem papel `owner` nele.
- O workspace interno da plataforma também é isento.
- Um e-mail ou qualquer valor enviado pelo navegador não concede isenção.
- **O uso isento continua registrado** com o custo real estimado (`cost_micro_usd`), créditos 0 e `exempt = true`. Ele aparece em "Custos por provedor" como "Uso interno do proprietário".

## Pagamentos (Stripe)

- **Checkout:**
  - `price_data` no momento da compra, com um produto criado uma única vez por plano ou pacote;
  - metadados `workspace_id`, `payment_id` e `plan_id`/`pack_id`;
  - chave de idempotência por pedido.
- **Quem confirma é o webhook.** Voltar para a `success_url` só mostra "Aguardando a confirmação do pagamento pelo Stripe"; a página consulta o pagamento até que ele saia de "pendente".
- **Webhook:** `POST /api/plans/webhook/stripe`.
  - A assinatura é verificada no corpo bruto (`constructEvent`); sem ela, a resposta é 400.
  - O ID do evento é gravado na mesma transação das mudanças, então um evento repetido não tem efeito.
  - Uma falha devolve 500 para o Stripe reenviar.
- **Eventos a assinar no painel do Stripe:**
  - `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`;
  - `invoice.paid`, `invoice.payment_failed`;
  - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`;
  - `charge.refunded`.
- **Status da assinatura:**
  - Ativa = `active`/`trialing`
  - Em atraso = `past_due`/`unpaid`
  - Cancelada = `canceled`
  - Expirada = `incomplete_expired`
  - Pendente = `incomplete`
  - Em processamento = Checkout concluído com pagamento assíncrono (Pix/boleto) ainda não compensado
- **Troca de plano:**
  - **Upgrade ou downgrade entre planos pagos:** fica agendado e vale na próxima fatura do ciclo (`invoice.paid` com `billing_reason = subscription_cycle`). Os créditos do novo plano entram nessa fatura.
  - **Pago → gratuito:** cancela no fim do período.
  - **Cancelar e retomar** alteram `cancel_at_period_end` na assinatura.
  - **Faturas e método de pagamento** ficam no portal do cliente do Stripe.
- **Reembolso total:** retira os créditos que ainda restam do lote daquele pagamento (`app.credit_take`).

## Interface

- **Usuário (`/planos`):**
  - Planos disponíveis
  - Meu plano (limites, cancelar, retomar, portal)
  - Minha carteira (saldo, recebidos, consumidos, renovação, previsão, gráfico diário, recursos, agentes, lotes)
  - Comprar créditos
  - Histórico de consumo (filtros por período, agente, projeto, recurso e tipo)
  - Pagamentos e faturas
  - Custos de utilização
- **Administração (`/cobranca`)**, com a permissão `billing` do admin da plataforma; a API responde 403 para os demais:
  - Gerenciamento de planos
  - Pacotes de créditos
  - Configuração de custos (tabela dos provedores + custos confirmados das faturas)
  - Visão geral de receita (só pagamentos confirmados)
  - Custos por provedor (estimado × confirmado, uso do proprietário, últimas chamadas)
  - Consumo por usuário (com ajuste de saldo auditado)
  - Regras de créditos e auditoria
- **Ciclo de vida dos planos:**
  - Novos planos nascem como rascunho e só podem ser ativados com preço definido.
  - Desativar não afeta quem já assina.
  - Excluir um plano com assinaturas ou pagamentos arquiva o plano em vez de apagá-lo.

## Configuração

Estas variáveis ficam em `apps/api/.env`:

| Variável | Uso |
|---|---|
| `STRIPE_SECRET_KEY` | Chave secreta da conta Stripe (`sk_live_…`/`sk_test_…`). Sem ela, a compra fica indisponível e a interface diz isso. |
| `STRIPE_WEBHOOK_SECRET` | Segredo do endpoint de webhook (`whsec_…`). |
| `APP_PUBLIC_URL` | Endereço público do app, usado nas URLs de retorno do Checkout e do portal. |
| `PLATFORM_OWNER_USER_ID` | UUID do usuário proprietário. Também precisa ser dono em `PLATFORM_ADMIN_EMAILS`. |

## Testes

- `packages/billing/test/credits.test.ts` (8 testes): conversão, concessão por período, dívida, reservas idempotentes, limites, taxa de contratação, isenção do proprietário, antifraude (RLS e funções) e reembolso.
- `modules/plans/test/plans.test.ts` (6 testes), com o Stripe simulado (`FakeStripe`, eventos assinados com o segredo de teste): administração, pacote liberado só pelo webhook, evento duplicado, assinatura inválida, reembolso, pagamento assíncrono e expiração, ciclo completo da assinatura, permissões e regras, custos, receita e ajuste.
- `e2e/plans.cjs`:
  - bloqueio para usuário comum;
  - criação de plano e pacote;
  - retorno do Checkout sem crédito;
  - webhook forjado recusado;
  - confirmação e reenvio sem duplicar;
  - histórico;
  - assinatura só após o webhook;
  - cancelar e retomar;
  - renovação recusada → "Em atraso";
  - receita no painel.
