import Stripe from "stripe";

/**
 * Integração com o Stripe pelo SDK oficial (stripe-node). Só o backend fala com o Stripe: a chave
 * secreta nunca chega ao navegador. Pagamentos são confirmados EXCLUSIVAMENTE por webhooks
 * assinados (Stripe-Signature, HMAC-SHA256, tolerância de 5 minutos) — nunca pelo retorno do
 * usuário à página de sucesso.
 */
export type StripeConfig = {
  secretKey?: string | null;
  webhookSecret?: string | null;
  /** URL pública do app (retorno do Checkout e do portal). */
  appUrl: string;
  /** Testes: cliente HTTP simulado (o SDK continua montando e assinando as chamadas). */
  fetch?: typeof fetch;
};

export class StripeGateway {
  readonly client: Stripe | null;
  constructor(readonly cfg: StripeConfig) {
    this.client = cfg.secretKey
      ? new Stripe(cfg.secretKey, { maxNetworkRetries: 2, timeout: 30_000, appInfo: { name: "SEO Master" }, ...(cfg.fetch ? { httpClient: Stripe.createFetchHttpClient(cfg.fetch) } : {}) })
      : null;
  }

  /** Compras só com chave E segredo do webhook (sem webhook não há como confirmar pagamento). */
  get configured() {
    return Boolean(this.client && this.cfg.webhookSecret);
  }

  get stripe() {
    if (!this.client || !this.cfg.webhookSecret) throw new Error("Pagamentos não configurados (STRIPE_SECRET_KEY e STRIPE_WEBHOOK_SECRET).");
    return this.client;
  }

  /** Verifica a assinatura do webhook com o corpo BRUTO. Lança erro se inválida ou antiga. */
  verify(raw: Buffer | string, signature: string | undefined): Stripe.Event {
    if (!this.client || !this.cfg.webhookSecret) throw new Error("Webhook do Stripe não configurado.");
    if (!signature) throw new Error("Assinatura ausente.");
    return this.client.webhooks.constructEvent(raw, signature, this.cfg.webhookSecret);
  }

  url(path: string) {
    return `${this.cfg.appUrl.replace(/\/+$/, "")}${path}`;
  }
}

export type { Stripe };
