"use client";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, BarList, Button, ConfirmDialog, EmptyState, ErrorState, InlineAlert, Input, LineChart, LoadingState, Tabs } from "@seo-master/ui";
import { Coins, CreditCard, ExternalLink, InfinityIcon, Wallet } from "@seo-master/ui/icons";
import {
  BILLING_RESOURCE_LABEL, BILLING_RESOURCES, HISTORY_STATUS_LABEL, INTERVAL_LABEL, LIMIT_LABEL, PAYMENT_STATUS_LABEL, SUB_STATUS_LABEL,
  type HistoryItemDTO, type PlanDTO, type PlanLimits,
} from "@seo-master/contracts";
import { credits, date, dateTime, money, newKey, plansApi, usePlans, type HistoryFilter } from "./api";
import { LimitMeter, Section, Stat, Table, Td, errMsg } from "./parts";

const TABS = [
  { id: "planos", label: "Planos disponíveis" },
  { id: "meu-plano", label: "Meu plano" },
  { id: "carteira", label: "Minha carteira" },
  { id: "comprar", label: "Comprar créditos" },
  { id: "historico", label: "Histórico de consumo" },
  { id: "pagamentos", label: "Pagamentos e faturas" },
  { id: "custos", label: "Custos de utilização" },
] as const;

/** Área do usuário: planos, assinatura, carteira de créditos, compras, histórico e custos. */
export function PlansHome({ initialTab, paymentId }: { initialTab?: string; paymentId?: string }) {
  const [tab, setTab] = useState<string>(initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : "carteira");
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.searchParams.get("aba") !== tab) {
      u.searchParams.set("aba", tab);
      window.history.replaceState(null, "", u);
    }
  }, [tab]);
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand"><Wallet size={20} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">Planos e créditos</h1>
          <p className="text-sm text-fg-muted">Seu plano, a carteira de créditos, compras, histórico de consumo e quanto cada recurso custa.</p>
        </div>
      </header>
      <Tabs items={[...TABS]} value={tab} onChange={setTab} />
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {tab === "planos" && <PlansTab />}
        {tab === "meu-plano" && <MyPlan />}
        {tab === "carteira" && <WalletTab />}
        {tab === "comprar" && <BuyTab />}
        {tab === "historico" && <HistoryTab />}
        {tab === "pagamentos" && <PaymentsTab paymentId={paymentId} />}
        {tab === "custos" && <CostsTab />}
      </div>
    </div>
  );
}

const limitText = (k: keyof PlanLimits, v: number | null) => `${LIMIT_LABEL[k]}: ${v === null ? "sem limite" : v.toLocaleString("pt-BR")}`;

/* ---------------- Planos disponíveis ---------------- */

function PlansTab() {
  const cat = usePlans(["catalog"], plansApi.catalog);
  const sub = usePlans(["subscription"], plansApi.subscription);
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const change = useMutation({
    mutationFn: (p: PlanDTO) => plansApi.change(p.id, newKey()),
    onSuccess: (r) => {
      if (r.action === "checkout") window.location.assign(r.url);
      else if (r.action === "scheduled") setMsg({ tone: "success", text: `Mudança agendada: o novo plano vale a partir de ${date(r.effectiveAt)} (próxima renovação). Até lá, seu plano atual continua.` });
      else setMsg({ tone: "success", text: "Você já está neste plano." });
      void qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }),
  });
  if (cat.isLoading || sub.isLoading) return <LoadingState />;
  if (cat.error) return <ErrorState description={errMsg(cat.error)} onRetry={() => cat.refetch()} />;
  const c = cat.data!;
  const paid = sub.data?.provider === "stripe";
  return (
    <div className="flex flex-col gap-4">
      {!c.payments.configured && <InlineAlert tone="warning">Pagamentos ainda não configurados neste servidor: planos pagos e pacotes aparecem, mas não podem ser contratados até o administrador conectar o Stripe.</InlineAlert>}
      {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
      {!c.plans.length ? (
        <EmptyState title="Nenhum plano disponível" description="O administrador ainda não publicou planos." />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {c.plans.map((p) => {
            const current = p.id === c.currentPlanId;
            const pending = sub.data?.pendingPlan?.id === p.id;
            const lim = Object.entries(p.limits) as [keyof PlanLimits, number | null][];
            return (
              <li key={p.id} className={`flex flex-col gap-3 rounded-lg border p-5 ${current ? "border-brand-line bg-brand-soft/30" : "border-line bg-ink-850"}`} data-testid={`plan-${p.slug}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-semibold">{p.name}</h3>
                    {p.description && <p className="text-sm text-fg-muted">{p.description}</p>}
                  </div>
                  {current && <Badge tone="brand">Plano atual</Badge>}
                  {pending && <Badge tone="warning">Na próxima renovação</Badge>}
                </div>
                <p className="text-2xl font-semibold tabular-nums">
                  {p.priceCents === 0 ? "Gratuito" : money(p.priceCents, p.currency)}
                  {!!p.priceCents && <span className="text-sm font-normal text-fg-muted"> / {p.intervalCount > 1 ? `${p.intervalCount} ` : ""}{INTERVAL_LABEL[p.interval]}</span>}
                </p>
                <p className="text-sm"><Coins size={14} className="mr-1 inline text-brand" />{credits(p.credits)} por período{p.rollover ? " (acumulam)" : " (não acumulam)"}</p>
                <ul className="flex flex-col gap-1 text-xs text-fg-muted">
                  {lim.filter(([, v]) => v !== null).map(([k, v]) => <li key={k}>{limitText(k, v)}</li>)}
                  {lim.every(([, v]) => v === null) && <li>Sem limites adicionais além dos créditos.</li>}
                  <li>Agentes: {p.agents.includes("*") ? "todos do Marketplace" : p.agents.join(", ")}</li>
                  {!!p.features.length && <li>Módulos: {p.features.join(", ")}</li>}
                  {p.restrictions && <li>Restrições: {p.restrictions}</li>}
                </ul>
                <div className="mt-auto pt-2">
                  {current ? null : !p.purchasable ? (
                    <p className="text-xs text-fg-subtle">{p.priceCents ? "Contratação indisponível no momento." : ""}</p>
                  ) : (
                    <Button variant={p.priceCents ? "primary" : "outline"} loading={change.isPending && change.variables?.id === p.id} onClick={() => change.mutate(p)} data-testid={`choose-${p.slug}`}>
                      {paid ? (p.priceCents ? "Mudar para este plano" : "Voltar para este plano no fim do período") : p.priceCents ? "Assinar" : "Usar este plano"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-fg-subtle">Os 5 agentes iniciais (Script Agent, SEO Agent, Thumbnail Architect, Research Agent e Shorts Architect) são contratados sem taxa; o uso deles consome créditos normalmente.</p>
    </div>
  );
}

/* ---------------- Meu plano ---------------- */

function MyPlan() {
  const sub = usePlans(["subscription"], plansApi.subscription);
  const wallet = usePlans(["wallet"], plansApi.wallet);
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = () => void qc.invalidateQueries({ queryKey: ["plans"] });
  const cancel = useMutation({ mutationFn: plansApi.cancel, onSuccess: () => { setConfirm(false); done(); }, onError: (e) => setErr(errMsg(e)) });
  const resume = useMutation({ mutationFn: () => plansApi.resume(newKey()), onSuccess: (r) => (r.url ? window.location.assign(r.url) : done()), onError: (e) => setErr(errMsg(e)) });
  const portal = useMutation({ mutationFn: plansApi.portal, onSuccess: (r) => window.location.assign(r.url), onError: (e) => setErr(errMsg(e)) });
  if (sub.isLoading || wallet.isLoading) return <LoadingState />;
  if (sub.error) return <ErrorState description={errMsg(sub.error)} onRetry={() => sub.refetch()} />;
  const s = sub.data!;
  const w = wallet.data;
  const tone = s.status === "active" ? "success" : s.status === "past_due" ? "warning" : "outline";
  return (
    <div className="flex flex-col gap-5">
      {err && <InlineAlert>{err}</InlineAlert>}
      {w?.exempt && <OwnerNotice />}
      <div className="flex flex-col gap-3 rounded-lg border border-line bg-ink-850 p-5" data-testid="my-plan">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold">{s.plan.name}</h2>
          <Badge tone={tone as "success"}>{SUB_STATUS_LABEL[s.status]}</Badge>
          {s.cancelAtPeriodEnd && <Badge tone="warning">Cancelamento agendado</Badge>}
        </div>
        <p className="text-sm text-fg-muted">
          Período atual: {date(s.periodStart)} a {date(s.periodEnd)} · {credits(s.plan.credits)} por período
          {s.provider === "stripe" ? ` · ${money(s.plan.priceCents, s.plan.currency)} por ${INTERVAL_LABEL[s.plan.interval]}` : " · sem cobrança"}
        </p>
        {s.status === "past_due" && <InlineAlert tone="warning">O último pagamento não foi aprovado. Atualize a forma de pagamento para manter o plano.</InlineAlert>}
        {s.pendingPlan && <p className="text-sm">Mudança agendada para <strong>{s.pendingPlan.name}</strong> em {date(s.periodEnd)}.</p>}
        {s.cancelAtPeriodEnd && <p className="text-sm">A assinatura termina em {date(s.periodEnd)}; depois disso, sua conta volta ao plano gratuito. Os créditos do plano valem até lá.</p>}
        <div className="flex flex-wrap gap-2">
          {s.provider === "stripe" && !s.cancelAtPeriodEnd && <Button variant="danger" onClick={() => setConfirm(true)} data-testid="cancel-sub">Cancelar assinatura</Button>}
          {s.provider === "stripe" && s.cancelAtPeriodEnd && <Button variant="primary" loading={resume.isPending} onClick={() => resume.mutate()} data-testid="resume-sub">Manter assinatura (renovar)</Button>}
          {s.manageable && <Button variant="outline" leftIcon={<CreditCard size={14} />} loading={portal.isPending} onClick={() => portal.mutate()}>Forma de pagamento e dados de cobrança</Button>}
        </div>
      </div>
      {w && (
        <Section title="Limites do plano" description={w.exempt ? "Conta do proprietário: sem limites internos." : `Uso no período atual (renova em ${date(w.period.renewsAt)}).`}>
          <ul className="grid gap-4 rounded-lg border border-line bg-ink-850 p-4 md:grid-cols-2">{w.limits.map((l) => <LimitMeter key={l.key} l={l} />)}</ul>
        </Section>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => cancel.mutate()} loading={cancel.isPending} title="Cancelar assinatura?" description={`O plano continua ativo até ${date(s.periodEnd)}. Depois disso, a conta volta ao plano gratuito.`} confirmLabel="Cancelar no fim do período" />
    </div>
  );
}

function OwnerNotice() {
  return (
    <InlineAlert tone="neutral" className="flex items-start gap-2">
      <InfinityIcon size={16} className="mt-0.5 shrink-0 text-brand" />
      <span data-testid="owner-notice">Conta do proprietário: acesso interno ilimitado, sem cobrança de créditos nem limites de plano. O custo real dos provedores (APIs, hospedagem, armazenamento) continua sendo registrado no painel administrativo.</span>
    </InlineAlert>
  );
}

/* ---------------- Minha carteira ---------------- */

function WalletTab() {
  const w = usePlans(["wallet"], plansApi.wallet, { refetchInterval: 15_000 });
  if (w.isLoading) return <LoadingState />;
  if (w.error) return <ErrorState description={errMsg(w.error)} onRetry={() => w.refetch()} />;
  const d = w.data!;
  const low = !d.exempt && d.available < Math.max(50, d.received * 0.1);
  return (
    <div className="flex flex-col gap-5">
      {d.exempt && <OwnerNotice />}
      {low && <InlineAlert tone="warning">Saldo baixo. Compre créditos adicionais ou aguarde a renovação em {date(d.period.renewsAt)}.</InlineAlert>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Saldo disponível" value={d.exempt ? "Ilimitado" : d.available.toLocaleString("pt-BR")} hint={d.held ? `${d.held.toLocaleString("pt-BR")} reservados em operações em andamento` : "créditos"} tone="brand" testId="wallet-available" />
        <Stat label="Recebidos no período" value={d.received.toLocaleString("pt-BR")} hint="plano, pacotes e ajustes" />
        <Stat label="Consumidos no período" value={d.consumed.toLocaleString("pt-BR")} hint={`desde ${date(d.period.start)}`} testId="wallet-consumed" />
        <Stat label="Renovação" value={date(d.period.renewsAt)} hint={`Plano ${d.plan.name} · restam ${d.planRemaining.toLocaleString("pt-BR")} do plano`} />
      </div>
      {d.forecast ? (
        <InlineAlert tone={d.forecast.runsOutAt ? "warning" : "neutral"}>
          Previsão até a renovação (base: {d.forecast.daysOfData} dias com consumo): cerca de {d.forecast.projected.toLocaleString("pt-BR")} créditos no período.
          {d.forecast.runsOutAt ? ` No ritmo atual, o saldo acaba por volta de ${date(d.forecast.runsOutAt)}.` : " O saldo atual cobre o ritmo de uso."}
        </InlineAlert>
      ) : (
        !d.exempt && <p className="text-xs text-fg-subtle">A previsão aparece quando houver pelo menos 3 dias com consumo no período.</p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <LineChart title="Consumo diário" subtitle="Créditos por dia no período" points={d.daily.map((x) => ({ t: `${x.date}T12:00:00Z`, v: x.credits }))} format={(n) => (n === null ? "—" : credits(n))} />
        <BarList title="Recursos que mais consomem" subtitle="Créditos no período" rows={d.byResource.map((r) => ({ label: `${BILLING_RESOURCE_LABEL[r.resource]} (${r.operations} op.)`, value: r.credits }))} format={(n) => (n === null ? "—" : n.toLocaleString("pt-BR"))} />
        <BarList title="Agentes que mais consomem" subtitle="Créditos no período" rows={d.byAgent.map((r) => ({ label: r.agent, value: r.credits }))} format={(n) => (n === null ? "—" : n.toLocaleString("pt-BR"))} />
        <Section title="Limites do plano">
          <ul className="flex flex-col gap-3 rounded-lg border border-line bg-ink-850 p-4">{d.limits.map((l) => <LimitMeter key={l.key} l={l} />)}</ul>
        </Section>
      </div>
      <Section title="Créditos por origem" description="Os que vencem antes são usados primeiro.">
        <Table head={["Origem", "Recebidos", "Restantes", "Validade"]} label="Lotes de créditos" empty={!d.lots.length}>
          {d.lots.map((l, i) => (
            <tr key={i}>
              <Td>{({ plan: "Plano", pack: "Pacote comprado", adjustment: "Ajuste", legacy: "Saldo anterior", refund: "Estorno" } as Record<string, string>)[l.source] ?? l.source}</Td>
              <Td className="tabular-nums">{l.granted.toLocaleString("pt-BR")}</Td>
              <Td className="tabular-nums">{l.remaining.toLocaleString("pt-BR")}</Td>
              <Td>{l.expiresAt ? `até ${date(l.expiresAt)}` : "não vencem"}</Td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}

/* ---------------- Comprar créditos ---------------- */

function BuyTab() {
  const cat = usePlans(["catalog"], plansApi.catalog);
  const [err, setErr] = useState<string | null>(null);
  const buy = useMutation({ mutationFn: (packId: string) => plansApi.checkout({ packId, idempotencyKey: newKey() }), onSuccess: (r) => window.location.assign(r.url), onError: (e) => setErr(errMsg(e)) });
  if (cat.isLoading) return <LoadingState />;
  if (cat.error) return <ErrorState description={errMsg(cat.error)} onRetry={() => cat.refetch()} />;
  const c = cat.data!;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">O pagamento é feito no Stripe. Os créditos entram na carteira <strong>somente depois que o Stripe confirmar o pagamento</strong> — voltar para esta página não basta. Pix e boleto podem levar mais tempo.</p>
      {!c.payments.configured && <InlineAlert tone="warning">Pagamentos não configurados neste servidor. Não é possível comprar créditos agora.</InlineAlert>}
      {err && <InlineAlert>{err}</InlineAlert>}
      {!c.packs.length ? (
        <EmptyState icon={<Coins size={22} />} title="Nenhum pacote disponível" description="O administrador ainda não publicou pacotes de créditos para o seu plano." />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {c.packs.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-lg border border-line bg-ink-850 p-5" data-testid="pack">
              <h3 className="font-semibold">{p.name}</h3>
              {p.description && <p className="text-sm text-fg-muted">{p.description}</p>}
              <p className="text-2xl font-semibold tabular-nums">{credits(p.credits)}</p>
              <p className="text-sm">{money(p.priceCents, p.currency)} · {p.validityDays ? `válidos por ${p.validityDays} dias` : "não vencem"}</p>
              {p.rules.maxPerMonth && <p className="text-xs text-fg-subtle">Até {p.rules.maxPerMonth} compra(s) por mês.</p>}
              <div className="mt-auto pt-2">
                {p.purchasable ? <Button variant="primary" loading={buy.isPending && buy.variables === p.id} onClick={() => buy.mutate(p.id)} data-testid="buy-pack">Comprar</Button> : <p className="text-xs text-fg-subtle">Indisponível no momento.</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Histórico ---------------- */

const KIND_LABEL: Record<HistoryItemDTO["kind"], string> = { usage: "Consumo", grant: "Créditos do plano", purchase: "Compra", refund: "Estorno", expire: "Vencimento", hire: "Contratação", adjustment: "Ajuste", hold: "Reserva" };

function HistoryTab() {
  const [f, setF] = useState<HistoryFilter>({});
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const q = usePlans(["history", f, before], () => plansApi.history({ ...f, before, limit: 50 }));
  const w = usePlans(["wallet"], plansApi.wallet);
  const agents = useMemo(() => w.data?.byAgent.map((a) => a.agent) ?? [], [w.data]);
  const set = (k: keyof HistoryFilter, v: string) => { setPages([]); setF((o) => ({ ...o, [k]: v || undefined })); };
  const sel = "h-9 rounded-md border border-line bg-ink-900 px-2 text-sm";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Filtros do histórico">
        <label className="flex flex-col text-xs text-fg-subtle">De<Input type="date" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} aria-label="Data inicial" /></label>
        <label className="flex flex-col text-xs text-fg-subtle">Até<Input type="date" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} aria-label="Data final" /></label>
        <label className="flex flex-col text-xs text-fg-subtle">Recurso
          <select className={sel} value={f.resource ?? ""} onChange={(e) => set("resource", e.target.value)} aria-label="Recurso">
            <option value="">Todos</option>
            {BILLING_RESOURCES.map((r) => <option key={r} value={r}>{BILLING_RESOURCE_LABEL[r]}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-xs text-fg-subtle">Agente
          <select className={sel} value={f.agent ?? ""} onChange={(e) => set("agent", e.target.value)} aria-label="Agente">
            <option value="">Todos</option>
            {agents.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-xs text-fg-subtle">Tipo
          <select className={sel} value={f.kind ?? ""} onChange={(e) => set("kind", e.target.value)} aria-label="Tipo de operação">
            <option value="">Todos</option>
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} /> : (
        <>
          <Table head={["Data", "Serviço", "Agente", "Projeto", "Operação", "Quantidade", "Saldo antes", "Saldo depois", "Status"]} label="Histórico de consumo" empty={!q.data!.length}>
            {q.data!.map((h) => (
              <tr key={h.id} data-testid="history-row">
                <Td className="whitespace-nowrap">{dateTime(h.at)}</Td>
                <Td>{h.service}<div className="text-xs text-fg-subtle">{KIND_LABEL[h.kind]}{h.resource ? ` · ${BILLING_RESOURCE_LABEL[h.resource]}` : ""}</div></Td>
                <Td>{h.agent ?? "—"}</Td>
                <Td>{h.projectName ?? "—"}</Td>
                <Td className="max-w-xs break-words text-fg-muted">{h.operation}</Td>
                <Td className={`tabular-nums ${h.amount > 0 ? "text-success" : ""}`}>{h.amount > 0 ? "+" : ""}{h.amount.toLocaleString("pt-BR")}</Td>
                <Td className="tabular-nums">{h.balanceBefore?.toLocaleString("pt-BR") ?? "—"}</Td>
                <Td className="tabular-nums">{h.balanceAfter?.toLocaleString("pt-BR") ?? "—"}</Td>
                <Td>{HISTORY_STATUS_LABEL[h.status]}</Td>
              </tr>
            ))}
          </Table>
          <div className="flex gap-2">
            {pages.length > 0 && <Button variant="ghost" onClick={() => setPages(pages.slice(0, -1))}>Mais recentes</Button>}
            {q.data!.length === 50 && <Button variant="outline" onClick={() => setPages([...pages, q.data!.at(-1)!.at])}>Mais antigos</Button>}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Pagamentos e faturas ---------------- */

function PaymentsTab({ paymentId }: { paymentId?: string }) {
  const list = usePlans(["payments"], plansApi.payments);
  // Retorno do Checkout: mostra a situação REAL (só o webhook confirma). Consulta até sair de "aguardando".
  const one = usePlans(["payment", paymentId], () => plansApi.payment(paymentId!), { enabled: !!paymentId, refetchInterval: 3_000 });
  const qc = useQueryClient();
  const settled = one.data && !["pending", "processing"].includes(one.data.status);
  useEffect(() => {
    if (settled) void qc.invalidateQueries({ queryKey: ["plans"] });
  }, [settled, qc]);
  return (
    <div className="flex flex-col gap-4">
      {paymentId && one.data && (
        <InlineAlert tone={one.data.status === "paid" ? "success" : one.data.status === "failed" || one.data.status === "canceled" ? "danger" : "neutral"}>
          <span data-testid="payment-return">
            {one.data.status === "paid"
              ? `Pagamento confirmado pelo Stripe. ${one.data.creditsGranted ? `${credits(one.data.creditsGranted)} adicionados à carteira.` : ""}`
              : one.data.status === "pending" || one.data.status === "processing"
                ? "Aguardando a confirmação do pagamento pelo Stripe. Os créditos só entram depois dela (Pix e boleto podem levar mais tempo)."
                : `${PAYMENT_STATUS_LABEL[one.data.status]}. ${one.data.failureReason ?? ""}`}
          </span>
        </InlineAlert>
      )}
      {list.isLoading ? <LoadingState /> : list.error ? <ErrorState description={errMsg(list.error)} onRetry={() => list.refetch()} /> : (
        <Table head={["Data", "Descrição", "Valor", "Status", "Créditos", "Fatura"]} label="Pagamentos" empty={!list.data!.length}>
          {list.data!.map((p) => (
            <tr key={p.id} data-testid="payment-row">
              <Td className="whitespace-nowrap">{dateTime(p.paidAt ?? p.createdAt)}</Td>
              <Td>{p.description}{p.failureReason && <div className="text-xs text-fg-subtle">{p.failureReason}</div>}</Td>
              <Td className="tabular-nums">{money(p.amountCents, p.currency)}</Td>
              <Td><Badge tone={p.status === "paid" ? "success" : p.status === "failed" ? "warning" : "outline"}>{PAYMENT_STATUS_LABEL[p.status]}</Badge></Td>
              <Td className="tabular-nums">{p.creditsGranted ? `+${p.creditsGranted.toLocaleString("pt-BR")}` : "—"}</Td>
              <Td>
                {p.invoiceUrl ? (
                  <a className="inline-flex items-center gap-1 text-brand hover:underline" href={p.invoiceUrl} target="_blank" rel="noreferrer noopener">
                    {p.invoiceNumber ?? "Ver fatura"} <ExternalLink size={12} />
                  </a>
                ) : "—"}
                {p.invoicePdf && <a className="ml-2 text-xs text-fg-muted hover:underline" href={p.invoicePdf} target="_blank" rel="noreferrer noopener">PDF</a>}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

/* ---------------- Custos de utilização ---------------- */

function CostsTab() {
  const q = usePlans(["usage-costs"], plansApi.usageCosts);
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="flex flex-col gap-4">
      {d.exempt && <OwnerNotice />}
      <p className="text-sm text-fg-muted">Antes de cada operação, a plataforma verifica seus créditos, os limites do plano e o custo previsto, e reserva esse valor. Ao terminar, cobra o consumo medido; se a operação falhar ou for interrompida, a reserva é liberada sem cobrança.</p>
      <Table head={["Recurso", "Como é cobrado", "Operações no período", "Créditos no período"]} label="Custos por recurso">
        {d.resources.map((r) => (
          <tr key={r.resource} data-testid={`rate-${r.resource}`}>
            <Td>{r.label}</Td>
            <Td className="text-fg-muted">{r.rule}</Td>
            <Td className="tabular-nums">{r.operations.toLocaleString("pt-BR")}</Td>
            <Td className="tabular-nums">{r.credits.toLocaleString("pt-BR")}</Td>
          </tr>
        ))}
      </Table>
      <Section title="Contratação de agentes">
        <p className="text-sm text-fg-muted">Sem taxa de contratação: {d.hire.freeAgents.join(", ") || "nenhum"}.{Object.keys(d.hire.feeCredits).length ? ` Taxa única: ${Object.entries(d.hire.feeCredits).map(([k, v]) => `${k} (${v} créditos)`).join(", ")}.` : " Os demais agentes também não têm taxa no momento."} O uso de qualquer agente consome créditos.</p>
      </Section>
    </div>
  );
}
