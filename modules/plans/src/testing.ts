import Stripe from "stripe";

/**
 * Stripe SIMULADO — usado só em testes automatizados e no servidor de E2E. Responde às chamadas
 * HTTP que o SDK oficial faz e gera eventos de webhook assinados com o segredo de teste (pelo
 * próprio SDK). Nunca é usado pelo servidor real.
 */
type Obj = Record<string, any>;

function parseForm(body: string): Obj {
  const out: Obj = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const path = k.replace(/\]/g, "").split("[");
    let cur = out;
    path.forEach((p, i) => {
      if (i === path.length - 1) cur[p] = v;
      else cur = cur[p] ??= {};
    });
  }
  return out;
}

export class FakeStripe {
  private n = 0;
  readonly products = new Map<string, Obj>();
  readonly sessions = new Map<string, Obj>();
  readonly subs = new Map<string, Obj>();
  readonly calls: { method: string; path: string; body: Obj }[] = [];
  readonly signer = new Stripe("sk_test_fake");

  constructor(readonly webhookSecret = "whsec_test_fake") {}

  private id(prefix: string) {
    return `${prefix}_${(++this.n).toString().padStart(6, "0")}`;
  }

  /** fetch compatível com Stripe.createFetchHttpClient. */
  fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? parseForm(init.body) : {};
    this.calls.push({ method, path: url.pathname, body });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "request-id": this.id("req") } });
    const p = url.pathname;
    if (method === "POST" && p === "/v1/products") {
      const prod = { id: this.id("prod"), object: "product", name: body.name, metadata: body.metadata ?? {} };
      this.products.set(prod.id, prod);
      return json(prod);
    }
    if (method === "POST" && p === "/v1/checkout/sessions") {
      const li = body.line_items?.["0"]?.price_data ?? {};
      const s = {
        id: this.id("cs_test"),
        object: "checkout.session",
        mode: body.mode,
        url: `https://checkout.stripe.test/pay/${this.n}`,
        status: "open",
        payment_status: "unpaid",
        client_reference_id: body.client_reference_id ?? null,
        metadata: body.metadata ?? {},
        amount_total: Number(li.unit_amount ?? 0),
        currency: String(li.currency ?? "brl"),
        customer: body.customer ?? null,
        subscription: null,
        payment_intent: null,
        success_url: body.success_url,
        _sub: { metadata: body.subscription_data?.metadata ?? {}, interval: li.recurring?.interval, product: li.product },
      };
      this.sessions.set(s.id, s);
      return json(this.public(s));
    }
    const sm = p.match(/^\/v1\/subscriptions\/([\w]+)$/);
    if (sm) {
      const sub = this.subs.get(sm[1]!);
      if (!sub) return json({ error: { type: "invalid_request_error", message: "No such subscription" } }, 404);
      if (method === "POST") {
        if (body.cancel_at_period_end !== undefined) sub.cancel_at_period_end = body.cancel_at_period_end === "true";
        if (body.metadata) for (const [k, v] of Object.entries(body.metadata)) (v === "" ? delete sub.metadata[k] : (sub.metadata[k] = v));
        const it = body.items?.["0"];
        if (it?.price_data) sub.items.data[0].price = { unit_amount: Number(it.price_data.unit_amount), currency: it.price_data.currency, product: it.price_data.product };
      }
      return json(sub);
    }
    if (method === "POST" && p === "/v1/billing_portal/sessions") return json({ id: this.id("bps"), object: "billing_portal.session", url: `https://billing.stripe.test/session/${this.n}`, customer: body.customer });
    return json({ error: { type: "invalid_request_error", message: `Rota não simulada: ${method} ${p}` } }, 404);
  };

  private public(s: Obj) {
    const { _sub, ...rest } = s;
    void _sub;
    return rest;
  }

  /** Evento assinado pronto para POST no webhook. */
  event(type: string, object: Obj) {
    const payload = JSON.stringify({ id: this.id("evt"), object: "event", api_version: "2026-11-18.endive", created: Math.floor(Date.now() / 1000), type, livemode: false, pending_webhooks: 1, request: { id: null, idempotency_key: null }, data: { object } });
    const header = this.signer.webhooks.generateTestHeaderString({ payload, secret: this.webhookSecret });
    return { payload, header, type };
  }

  private invoice(sub: Obj, reason: "subscription_create" | "subscription_cycle", paid: boolean) {
    const it = sub.items.data[0];
    return {
      id: this.id("in"),
      object: "invoice",
      billing_reason: reason,
      status: paid ? "paid" : "open",
      amount_paid: paid ? it.price.unit_amount : 0,
      amount_due: it.price.unit_amount,
      currency: it.price.currency,
      number: `TEST-${this.n}`,
      hosted_invoice_url: `https://invoice.stripe.test/i/${this.n}`,
      invoice_pdf: `https://invoice.stripe.test/i/${this.n}/pdf`,
      parent: { type: "subscription_details", subscription_details: { subscription: sub.id, metadata: sub.metadata } },
      payments: { object: "list", data: [{ id: this.id("inpay"), object: "invoice_payment", payment: { type: "payment_intent", payment_intent: this.id("pi") } }] },
    };
  }

  /**
   * O cliente paga no Checkout. Devolve os eventos que o Stripe enviaria (na ordem). `paid=false`
   * simula método assíncrono (Pix/boleto) ainda não compensado.
   */
  complete(sessionId: string, opts: { paid?: boolean } = {}) {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error("sessão inexistente");
    const paid = opts.paid ?? true;
    s.status = "complete";
    s.payment_status = paid ? "paid" : "unpaid";
    s.customer ??= this.id("cus");
    if (s.mode === "payment") {
      s.payment_intent = this.id("pi");
      return [this.event("checkout.session.completed", this.public(s))];
    }
    const now = Math.floor(Date.now() / 1000);
    const end = now + (s._sub.interval === "year" ? 365 : 30) * 86_400;
    const sub = {
      id: this.id("sub"),
      object: "subscription",
      status: paid ? "active" : "incomplete",
      customer: s.customer,
      cancel_at_period_end: false,
      canceled_at: null,
      start_date: now,
      metadata: { ...s._sub.metadata },
      items: { object: "list", data: [{ id: this.id("si"), object: "subscription_item", current_period_start: now, current_period_end: end, price: { unit_amount: s.amount_total, currency: s.currency, product: s._sub.product } }] },
    };
    this.subs.set(sub.id, sub);
    s.subscription = sub.id;
    const events = [this.event("checkout.session.completed", this.public(s))];
    if (paid) events.push(this.event("invoice.paid", this.invoice(sub, "subscription_create", true)));
    return events;
  }

  /** Renovação do período (nova fatura paga ou recusada). */
  renew(subId: string, opts: { paid?: boolean } = {}) {
    const sub = this.subs.get(subId)!;
    const it = sub.items.data[0];
    const paid = opts.paid ?? true;
    if (paid) {
      const len = it.current_period_end - it.current_period_start;
      it.current_period_start = it.current_period_end;
      it.current_period_end += len;
      sub.status = "active";
      return [this.event("invoice.paid", this.invoice(sub, "subscription_cycle", true))];
    }
    sub.status = "past_due";
    return [this.event("invoice.payment_failed", this.invoice(sub, "subscription_cycle", false)), this.event("customer.subscription.updated", sub)];
  }

  /** Fim da assinatura (cancelada no fim do período ou por inadimplência). */
  end(subId: string) {
    const sub = this.subs.get(subId)!;
    sub.status = "canceled";
    sub.canceled_at = Math.floor(Date.now() / 1000);
    return [this.event("customer.subscription.deleted", sub)];
  }

  expire(sessionId: string) {
    const s = this.sessions.get(sessionId)!;
    s.status = "expired";
    return [this.event("checkout.session.expired", this.public(s))];
  }

  refund(paymentIntent: string, amount: number) {
    return [this.event("charge.refunded", { id: this.id("ch"), object: "charge", payment_intent: paymentIntent, refunded: true, amount, amount_refunded: amount })];
  }

  sessionByPayment(paymentId: string) {
    return [...this.sessions.values()].find((s) => s.client_reference_id === paymentId) ?? null;
  }
}
