"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, BarList, Button, Columns, ConfirmDialog, Dialog, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Tabs, Textarea } from "@seo-master/ui";
import { Lock, Pencil, Plus, Receipt, Trash2 } from "@seo-master/ui/icons";
import {
  BILLING_RESOURCE_LABEL, BILLING_RESOURCES, COST_PROVIDER_LABEL, COST_PROVIDERS, INTERVAL_LABEL, LIMIT_LABEL, PLAN_STATUS_LABEL,
  type BillingResource, type CreditRate, type PackDTO, type PackInput, type PlanDTO, type PlanInput, type PlanLimits, type ProviderRate,
} from "@seo-master/contracts";
import { credits, date, dateTime, money, plansApi, usd, usePlans, useSession, type Range } from "./api";
import { Section, Stat, Table, Td, errMsg } from "./parts";

const TABS = [
  { id: "planos", label: "Gerenciamento de planos" },
  { id: "pacotes", label: "Pacotes de créditos" },
  { id: "config-custos", label: "Configuração de custos" },
  { id: "receita", label: "Visão geral de receita" },
  { id: "provedores", label: "Custos por provedor" },
  { id: "consumo", label: "Consumo por usuário" },
  { id: "regras", label: "Regras de créditos" },
] as const;

/** Administração de planos e cobrança. A proteção real está no backend (403 sem a permissão "billing"). */
export function BillingAdmin({ initialTab }: { initialTab?: string }) {
  const s = useSession();
  const [tab, setTab] = useState<string>(initialTab && TABS.some((t) => t.id === initialTab) ? initialTab : "planos");
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.searchParams.get("aba") !== tab) {
      u.searchParams.set("aba", tab);
      window.history.replaceState(null, "", u);
    }
  }, [tab]);
  if (s.isLoading) return <LoadingState />;
  if (!s.data?.platformAdmin?.permissions?.billing)
    return (
      <div className="mx-auto max-w-xl p-8" data-testid="billing-admin-only">
        <EmptyState icon={<Lock size={22} />} title="Área exclusiva da administração" description="Planos, preços, custos e receita só ficam disponíveis para administradores da plataforma com a permissão “Planos e cobrança”." />
      </div>
    );
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand"><Receipt size={20} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">Planos e cobrança</h1>
          <p className="text-sm text-fg-muted">Planos, pacotes, tabelas de custo, receita confirmada, custos reais dos provedores e consumo por conta.</p>
        </div>
      </header>
      <StatusBar />
      <Tabs items={[...TABS]} value={tab} onChange={setTab} />
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {tab === "planos" && <PlansAdmin />}
        {tab === "pacotes" && <PacksAdmin />}
        {tab === "config-custos" && <CostConfig />}
        {tab === "receita" && <Revenue />}
        {tab === "provedores" && <ProviderCosts />}
        {tab === "consumo" && <Consumption />}
        {tab === "regras" && <Rules />}
      </div>
    </div>
  );
}

function StatusBar() {
  const q = usePlans(["admin", "status"], plansApi.status);
  if (!q.data) return null;
  const d = q.data;
  return (
    <div className="flex flex-wrap gap-2 text-xs" data-testid="billing-status">
      <Badge tone={d.payments ? "success" : "warning"}>{d.payments ? "Stripe conectado" : `Stripe não configurado${!d.stripeKey ? " (STRIPE_SECRET_KEY)" : ""}${!d.webhookSecret ? " (STRIPE_WEBHOOK_SECRET)" : ""}`}</Badge>
      <Badge tone={d.ownerConfigured ? "success" : "outline"}>{d.ownerConfigured ? "Conta do proprietário configurada" : "PLATFORM_OWNER_USER_ID não definido"}</Badge>
    </div>
  );
}

const useInvalidate = () => {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["plans"] });
};
const lbl = "flex flex-col gap-1 text-xs text-fg-subtle";
const sel = "h-9 rounded-md border border-line bg-ink-900 px-2 text-sm text-fg";
const toCents = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(",", ".")) * 100));
const fromCents = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
const toInt = (s: string) => (s.trim() === "" ? null : Math.max(0, Math.round(Number(s))));
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/* ---------------- Planos ---------------- */

function PlansAdmin() {
  const q = usePlans(["admin", "plans"], plansApi.adminPlans);
  const inv = useInvalidate();
  const [edit, setEdit] = useState<PlanDTO | "new" | null>(null);
  const [del, setDel] = useState<PlanDTO | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const status = useMutation({ mutationFn: (p: { id: string; status: "active" | "inactive" }) => plansApi.planStatus(p.id, p.status), onSuccess: inv, onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }) });
  const remove = useMutation({
    mutationFn: (id: string) => plansApi.deletePlan(id),
    onSuccess: (r) => { setDel(null); inv(); setMsg({ tone: "success", text: r.archived ? "O plano tem assinaturas ou pagamentos: foi arquivado (histórico preservado)." : "Plano excluído." }); },
    onError: (e) => { setDel(null); setMsg({ tone: "danger", text: errMsg(e) }); },
  });
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  return (
    <Section title="Planos" description="Preços, créditos e limites são definidos aqui. Desativar não afeta quem já assina; mudanças de preço valem para novas assinaturas e trocas de plano." actions={<Button variant="primary" leftIcon={<Plus size={14} />} onClick={() => setEdit("new")} data-testid="new-plan">Novo plano</Button>}>
      {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
      <Table head={["Plano", "Preço", "Créditos", "Limites", "Assinantes", "Status", "Ações"]} label="Planos">
        {q.data!.map((p) => (
          <tr key={p.id} data-testid={`admin-plan-${p.slug}`}>
            <Td><strong>{p.name}</strong>{p.isDefault && <Badge tone="brand" className="ml-2">Padrão</Badge>}<div className="text-xs text-fg-subtle">{p.slug}</div></Td>
            <Td className="tabular-nums">{p.priceCents === 0 ? "Gratuito" : `${money(p.priceCents, p.currency)}${p.priceCents ? ` / ${INTERVAL_LABEL[p.interval]}` : ""}`}</Td>
            <Td className="tabular-nums">{p.credits.toLocaleString("pt-BR")}</Td>
            <Td className="text-xs text-fg-muted">{(Object.entries(p.limits) as [keyof PlanLimits, number | null][]).filter(([, v]) => v !== null).map(([k, v]) => `${LIMIT_LABEL[k]}: ${v}`).join(" · ") || "Sem limites"}</Td>
            <Td className="tabular-nums">{p.subscribers}</Td>
            <Td><Badge tone={p.status === "active" ? "success" : p.status === "draft" ? "warning" : "outline"}>{PLAN_STATUS_LABEL[p.status]}</Badge></Td>
            <Td>
              {p.status !== "archived" && (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" leftIcon={<Pencil size={12} />} onClick={() => setEdit(p)}>Editar</Button>
                  {p.status === "active" ? (
                    !p.isDefault && <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: p.id, status: "inactive" })}>Desativar</Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => status.mutate({ id: p.id, status: "active" })} data-testid={`activate-${p.slug}`}>Ativar</Button>
                  )}
                  {!p.isDefault && <Button size="sm" variant="ghost" leftIcon={<Trash2 size={12} />} onClick={() => setDel(p)}>Excluir</Button>}
                </div>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      {edit && <PlanForm plan={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); inv(); }} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => del && remove.mutate(del.id)} loading={remove.isPending} title={`Excluir o plano ${del?.name ?? ""}?`} description="Se houver assinaturas ou pagamentos, o plano é arquivado em vez de excluído; assinaturas existentes continuam." confirmLabel="Excluir" />
    </Section>
  );
}

function PlanForm({ plan, onClose, onSaved }: { plan: PlanDTO | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(() => ({
    slug: plan?.slug ?? "", name: plan?.name ?? "", description: plan?.description ?? "", price: fromCents(plan?.priceCents ?? null), currency: plan?.currency ?? "BRL",
    interval: plan?.interval ?? "month", intervalCount: String(plan?.intervalCount ?? 1), credits: String(plan?.credits ?? 0),
    limits: Object.fromEntries(Object.keys(LIMIT_LABEL).map((k) => [k, plan?.limits[k as keyof PlanLimits]?.toString() ?? ""])) as Record<keyof PlanLimits, string>,
    features: plan?.features.join(", ") ?? "", agents: plan?.agents.join(", ") ?? "*", restrictions: plan?.restrictions ?? "", rollover: plan?.rollover ?? false, isDefault: plan?.isDefault ?? false, sort: String(plan?.sort ?? 0),
  }));
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const input: PlanInput = {
        slug: f.slug, name: f.name, description: f.description, priceCents: toCents(f.price), currency: f.currency as "BRL", interval: f.interval as "month", intervalCount: Number(f.intervalCount) || 1,
        credits: toInt(f.credits) ?? 0, limits: Object.fromEntries(Object.entries(f.limits).map(([k, v]) => [k, toInt(v)])) as PlanLimits,
        features: list(f.features), agents: list(f.agents).length ? list(f.agents) : ["*"], restrictions: f.restrictions, rollover: f.rollover, isDefault: f.isDefault, sort: Number(f.sort) || 0,
      };
      return plan ? plansApi.updatePlan(plan.id, input) : plansApi.createPlan(input);
    },
    onSuccess: onSaved,
    onError: (e) => setErr(errMsg(e)),
  });
  const set = (k: string, v: unknown) => setF((o) => ({ ...o, [k]: v }));
  return (
    <Dialog open onClose={onClose} title={plan ? `Editar ${plan.name}` : "Novo plano"} className="max-w-3xl" footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="save-plan">Salvar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {err && <InlineAlert className="sm:col-span-2">{err}</InlineAlert>}
        <label className={lbl}>Identificador<Input value={f.slug} onChange={(e) => set("slug", e.target.value)} placeholder="ex.: criador" aria-label="Identificador" /></label>
        <label className={lbl}>Nome<Input value={f.name} onChange={(e) => set("name", e.target.value)} aria-label="Nome do plano" /></label>
        <label className={`${lbl} sm:col-span-2`}>Descrição<Textarea value={f.description} onChange={(e) => set("description", e.target.value)} rows={2} /></label>
        <label className={lbl}>Preço (vazio = não definido; 0 = gratuito)<Input inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} aria-label="Preço" /></label>
        <div className="grid grid-cols-3 gap-2">
          <label className={lbl}>Moeda<select className={sel} value={f.currency} onChange={(e) => set("currency", e.target.value)}><option>BRL</option><option>USD</option></select></label>
          <label className={lbl}>A cada<Input inputMode="numeric" value={f.intervalCount} onChange={(e) => set("intervalCount", e.target.value)} /></label>
          <label className={lbl}>Período<select className={sel} value={f.interval} onChange={(e) => set("interval", e.target.value)}><option value="month">mês</option><option value="year">ano</option></select></label>
        </div>
        <label className={lbl}>Créditos por período<Input inputMode="numeric" value={f.credits} onChange={(e) => set("credits", e.target.value)} aria-label="Créditos por período" /></label>
        <label className={lbl}>Ordem<Input inputMode="numeric" value={f.sort} onChange={(e) => set("sort", e.target.value)} /></label>
        <fieldset className="grid gap-2 rounded-md border border-line p-3 sm:col-span-2 sm:grid-cols-2">
          <legend className="px-1 text-xs text-fg-subtle">Limites (vazio = sem limite)</legend>
          {(Object.keys(LIMIT_LABEL) as (keyof PlanLimits)[]).map((k) => (
            <label key={k} className={lbl}>{LIMIT_LABEL[k]}<Input inputMode="numeric" value={f.limits[k]} onChange={(e) => set("limits", { ...f.limits, [k]: e.target.value })} aria-label={LIMIT_LABEL[k]} /></label>
          ))}
        </fieldset>
        <label className={lbl}>Módulos liberados (vazio = todos; separados por vírgula)<Input value={f.features} onChange={(e) => set("features", e.target.value)} /></label>
        <label className={lbl}>Agentes permitidos (* = todos)<Input value={f.agents} onChange={(e) => set("agents", e.target.value)} /></label>
        <label className={`${lbl} sm:col-span-2`}>Restrições (texto mostrado ao usuário)<Input value={f.restrictions} onChange={(e) => set("restrictions", e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.rollover} onChange={(e) => set("rollover", e.target.checked)} /> Créditos não usados acumulam para o próximo período</label>
        {plan && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isDefault} onChange={(e) => set("isDefault", e.target.checked)} /> Plano padrão (gratuito, para quem não assina)</label>}
      </div>
    </Dialog>
  );
}

/* ---------------- Pacotes ---------------- */

function PacksAdmin() {
  const q = usePlans(["admin", "packs"], plansApi.adminPacks);
  const plans = usePlans(["admin", "plans"], plansApi.adminPlans);
  const inv = useInvalidate();
  const [edit, setEdit] = useState<PackDTO | "new" | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const status = useMutation({ mutationFn: (p: { id: string; status: "active" | "inactive" }) => plansApi.packStatus(p.id, p.status), onSuccess: inv, onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }) });
  const remove = useMutation({ mutationFn: (id: string) => plansApi.deletePack(id), onSuccess: (r) => { inv(); setMsg({ tone: "success", text: r.archived ? "Pacote com vendas: arquivado." : "Pacote excluído." }); }, onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }) });
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  return (
    <Section title="Pacotes de créditos" description="Compra avulsa de créditos pelo Stripe. Os créditos só entram após a confirmação do pagamento (webhook)." actions={<Button variant="primary" leftIcon={<Plus size={14} />} onClick={() => setEdit("new")} data-testid="new-pack">Novo pacote</Button>}>
      {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
      <Table head={["Pacote", "Créditos", "Preço", "Validade", "Regras", "Vendidos", "Status", "Ações"]} label="Pacotes" empty={!q.data!.length}>
        {q.data!.map((p) => (
          <tr key={p.id} data-testid="admin-pack">
            <Td><strong>{p.name}</strong></Td>
            <Td className="tabular-nums">{p.credits.toLocaleString("pt-BR")}</Td>
            <Td className="tabular-nums">{money(p.priceCents, p.currency)}</Td>
            <Td>{p.validityDays ? `${p.validityDays} dias` : "Não vencem"}</Td>
            <Td className="text-xs text-fg-muted">{[p.rules.maxPerMonth ? `até ${p.rules.maxPerMonth}/mês` : null, p.rules.plans.length ? `planos: ${p.rules.plans.join(", ")}` : null].filter(Boolean).join(" · ") || "—"}</Td>
            <Td className="tabular-nums">{p.sold}</Td>
            <Td><Badge tone={p.status === "active" ? "success" : "outline"}>{p.status === "active" ? "Disponível" : p.status === "archived" ? "Arquivado" : "Indisponível"}</Badge></Td>
            <Td>
              {p.status !== "archived" && (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" leftIcon={<Pencil size={12} />} onClick={() => setEdit(p)}>Editar</Button>
                  <Button size="sm" variant={p.status === "active" ? "ghost" : "outline"} onClick={() => status.mutate({ id: p.id, status: p.status === "active" ? "inactive" : "active" })} data-testid="toggle-pack">{p.status === "active" ? "Desativar" : "Ativar"}</Button>
                  <Button size="sm" variant="ghost" leftIcon={<Trash2 size={12} />} onClick={() => remove.mutate(p.id)}>Excluir</Button>
                </div>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      {edit && <PackForm pack={edit === "new" ? null : edit} planSlugs={(plans.data ?? []).filter((p) => p.status !== "archived").map((p) => p.slug)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); inv(); }} />}
    </Section>
  );
}

function PackForm({ pack, planSlugs, onClose, onSaved }: { pack: PackDTO | null; planSlugs: string[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: pack?.name ?? "", description: pack?.description ?? "", credits: String(pack?.credits ?? ""), price: fromCents(pack?.priceCents ?? null), currency: pack?.currency ?? "BRL", validity: pack?.validityDays?.toString() ?? "", max: pack?.rules.maxPerMonth?.toString() ?? "", plans: pack?.rules.plans ?? [], sort: String(pack?.sort ?? 0) });
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const input: PackInput = { name: f.name, description: f.description, credits: toInt(f.credits) ?? 0, priceCents: toCents(f.price), currency: f.currency as "BRL", validityDays: toInt(f.validity), rules: { maxPerMonth: toInt(f.max), plans: f.plans }, sort: Number(f.sort) || 0 };
      return pack ? plansApi.updatePack(pack.id, input) : plansApi.createPack(input);
    },
    onSuccess: onSaved,
    onError: (e) => setErr(errMsg(e)),
  });
  const set = (k: string, v: unknown) => setF((o) => ({ ...o, [k]: v }));
  return (
    <Dialog open onClose={onClose} title={pack ? `Editar ${pack.name}` : "Novo pacote"} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="save-pack">Salvar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {err && <InlineAlert className="sm:col-span-2">{err}</InlineAlert>}
        <label className={lbl}>Nome<Input value={f.name} onChange={(e) => set("name", e.target.value)} aria-label="Nome do pacote" /></label>
        <label className={lbl}>Créditos<Input inputMode="numeric" value={f.credits} onChange={(e) => set("credits", e.target.value)} aria-label="Créditos do pacote" /></label>
        <label className={lbl}>Preço<Input inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} aria-label="Preço do pacote" /></label>
        <label className={lbl}>Moeda<select className={sel} value={f.currency} onChange={(e) => set("currency", e.target.value)}><option>BRL</option><option>USD</option></select></label>
        <label className={lbl}>Validade em dias (vazio = não vencem)<Input inputMode="numeric" value={f.validity} onChange={(e) => set("validity", e.target.value)} /></label>
        <label className={lbl}>Compras por mês por conta (vazio = sem limite)<Input inputMode="numeric" value={f.max} onChange={(e) => set("max", e.target.value)} /></label>
        <label className={`${lbl} sm:col-span-2`}>Descrição<Input value={f.description} onChange={(e) => set("description", e.target.value)} /></label>
        <fieldset className="flex flex-wrap gap-3 text-sm sm:col-span-2">
          <legend className="text-xs text-fg-subtle">Disponível para os planos (nenhum marcado = todos)</legend>
          {planSlugs.map((s) => <label key={s} className="flex items-center gap-1"><input type="checkbox" checked={f.plans.includes(s)} onChange={(e) => set("plans", e.target.checked ? [...f.plans, s] : f.plans.filter((x) => x !== s))} />{s}</label>)}
        </fieldset>
      </div>
    </Dialog>
  );
}

/* ---------------- Configuração de custos (tabela dos provedores + custos confirmados) ---------------- */

function CostConfig() {
  const q = usePlans(["admin", "rules"], plansApi.rules);
  const conf = usePlans(["admin", "confirmed"], plansApi.confirmed);
  const inv = useInvalidate();
  const [rates, setRates] = useState<ProviderRate[] | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  useEffect(() => { if (q.data && !rates) setRates(q.data.providerRates); }, [q.data, rates]);
  const save = useMutation({ mutationFn: () => plansApi.updateRules({ providerRates: rates! }), onSuccess: (r) => { setRates(r.providerRates); inv(); setMsg({ tone: "success", text: "Tabela de custos salva." }); }, onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }) });
  const [c, setC] = useState({ provider: "anthropic", service: "", periodStart: "", periodEnd: "", amount: "", currency: "USD", reference: "", note: "" });
  const add = useMutation({
    mutationFn: () => plansApi.addConfirmed({ ...c, provider: c.provider as "anthropic", currency: c.currency as "USD", amount: Number(c.amount.replace(",", ".")) }),
    onSuccess: () => { inv(); setC({ ...c, service: "", amount: "", reference: "", note: "" }); },
    onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }),
  });
  const remove = useMutation({ mutationFn: plansApi.removeConfirmed, onSuccess: inv });
  if (q.isLoading || !rates) return <LoadingState />;
  const upd = (i: number, k: "inputPerM" | "outputPerM", v: string) => setRates(rates.map((r, j) => (j === i ? { ...r, [k]: Number(v.replace(",", ".")) || 0 } : r)));
  return (
    <div className="flex flex-col gap-6">
      {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
      <Section title="Custo estimado por modelo/serviço (US$ por milhão de unidades)" description="Usado para estimar o custo de cada chamada e, no modo “custo”, os créditos cobrados. “Referência” = tabela pública copiada no código: confira com a fatura do provedor e ajuste." actions={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="save-rates">Salvar tabela</Button>}>
        <Table head={["Provedor", "Modelo / serviço", "Unidade", "Entrada", "Saída", "Origem"]} label="Tabela de custos">
          {rates.map((r, i) => (
            <tr key={`${r.provider}:${r.model}`}>
              <Td>{(COST_PROVIDER_LABEL as Record<string, string>)[r.provider] ?? r.provider}</Td>
              <Td>{r.label || r.model}<div className="text-xs text-fg-subtle">{r.model}</div></Td>
              <Td>{({ tokens: "tokens", characters: "caracteres", seconds: "segundos", images: "imagens", requests: "requisições", credits: "créditos do provedor" } as const)[r.unit]}</Td>
              <Td><Input className="w-24" inputMode="decimal" defaultValue={r.inputPerM} onBlur={(e) => upd(i, "inputPerM", e.target.value)} aria-label={`Entrada ${r.model}`} /></Td>
              <Td><Input className="w-24" inputMode="decimal" defaultValue={r.outputPerM} onBlur={(e) => upd(i, "outputPerM", e.target.value)} aria-label={`Saída ${r.model}`} /></Td>
              <Td><Badge tone={r.source === "admin" ? "success" : "warning"}>{r.source === "admin" ? `Informado ${r.updatedAt ? date(r.updatedAt) : ""}` : "Referência (confirmar)"}</Badge></Td>
            </tr>
          ))}
        </Table>
        {!rates.some((r) => r.provider === "manus" && r.unit === "credits") && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
            O Manus cobra em créditos próprios. Sem uma tarifa informada, ele só roda para a conta do proprietário e o custo aparece como “a confirmar”.
            <Button size="sm" variant="secondary" data-testid="add-manus-rate" onClick={() => setRates([...rates, { provider: "manus", model: "*", label: "Manus — US$ por milhão de créditos (preencha; 0 mantém bloqueado)", unit: "credits", inputPerM: 0, outputPerM: 0, source: "admin" }])}>Adicionar tarifa de créditos do Manus</Button>
          </div>
        )}
      </Section>
      <Section title="Custos confirmados" description="Valores das faturas reais (APIs, hospedagem, armazenamento, taxas de pagamento). Aparecem separados dos custos estimados.">
        <div className="grid gap-2 rounded-lg border border-line bg-ink-850 p-3 sm:grid-cols-4">
          <label className={lbl}>Provedor<select className={sel} value={c.provider} onChange={(e) => setC({ ...c, provider: e.target.value })}>{COST_PROVIDERS.map((p) => <option key={p} value={p}>{COST_PROVIDER_LABEL[p]}</option>)}</select></label>
          <label className={lbl}>Serviço<Input value={c.service} onChange={(e) => setC({ ...c, service: e.target.value })} aria-label="Serviço" /></label>
          <label className={lbl}>Início<Input type="date" value={c.periodStart} onChange={(e) => setC({ ...c, periodStart: e.target.value })} aria-label="Início do período" /></label>
          <label className={lbl}>Fim<Input type="date" value={c.periodEnd} onChange={(e) => setC({ ...c, periodEnd: e.target.value })} aria-label="Fim do período" /></label>
          <label className={lbl}>Valor<Input inputMode="decimal" value={c.amount} onChange={(e) => setC({ ...c, amount: e.target.value })} aria-label="Valor" /></label>
          <label className={lbl}>Moeda<select className={sel} value={c.currency} onChange={(e) => setC({ ...c, currency: e.target.value })}><option>USD</option><option>BRL</option></select></label>
          <label className={lbl}>Referência (nº da fatura)<Input value={c.reference} onChange={(e) => setC({ ...c, reference: e.target.value })} /></label>
          <div className="flex items-end"><Button variant="primary" loading={add.isPending} onClick={() => add.mutate()} disabled={!c.service || !c.periodStart || !c.periodEnd || !c.amount} data-testid="add-cost">Lançar custo</Button></div>
        </div>
        <Table head={["Provedor", "Serviço", "Período", "Valor", "Referência", ""]} label="Custos confirmados" empty={!conf.data?.length}>
          {(conf.data ?? []).map((x) => (
            <tr key={x.id}>
              <Td>{(COST_PROVIDER_LABEL as Record<string, string>)[x.provider] ?? x.provider}</Td>
              <Td>{x.service}</Td>
              <Td>{date(x.periodStart)} a {date(x.periodEnd)}</Td>
              <Td className="tabular-nums">{x.amount.toLocaleString("pt-BR", { style: "currency", currency: x.currency })}</Td>
              <Td>{x.reference || "—"}</Td>
              <Td><Button size="sm" variant="ghost" onClick={() => remove.mutate(x.id)} aria-label="Remover lançamento"><Trash2 size={12} /></Button></Td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}

/* ---------------- Receita ---------------- */

function RangePicker({ r, set }: { r: Range; set: (r: Range) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className={lbl}>De<Input type="date" value={r.from ?? ""} onChange={(e) => set({ ...r, from: e.target.value || undefined })} aria-label="Data inicial" /></label>
      <label className={lbl}>Até<Input type="date" value={r.to ?? ""} onChange={(e) => set({ ...r, to: e.target.value || undefined })} aria-label="Data final" /></label>
    </div>
  );
}

function Revenue() {
  const [r, setR] = useState<Range>({});
  const q = usePlans(["admin", "revenue", r], () => plansApi.revenue(r));
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2"><RangePicker r={r} set={setR} /><p className="text-xs text-fg-subtle">{date(d.from)} a {date(d.to)} · só pagamentos confirmados pelo Stripe</p></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Receita confirmada" value={money(d.paidCents, d.currency)} tone="brand" testId="revenue-paid" />
        <Stat label="Assinaturas" value={money(d.subscriptionsCents, d.currency)} />
        <Stat label="Pacotes de créditos" value={money(d.packsCents, d.currency)} />
        <Stat label="Reembolsado" value={money(d.refundedCents, d.currency)} />
        <Stat label="Assinaturas ativas" value={d.activeSubscriptions} />
        <Stat label="Em atraso" value={d.pastDue} tone={d.pastDue ? "warning" : undefined} />
        <Stat label="Canceladas/expiradas" value={d.canceled} />
      </div>
      {d.otherCurrencies.length > 0 && <InlineAlert tone="neutral">Há pagamentos em outras moedas ({d.otherCurrencies.join(", ")}) que não entram nestes totais.</InlineAlert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Columns title={`Receita por mês (${d.currency})`} subtitle="Últimos 6 meses" data={d.byMonth.map((m) => ({ label: m.month.slice(5) + "/" + m.month.slice(2, 4), value: Math.round(m.cents / 100) }))} />
        <BarList title="Assinantes por plano" rows={d.byPlan.map((p) => ({ label: p.plan, value: p.subscribers }))} format={(n) => String(n ?? 0)} />
      </div>
    </div>
  );
}

/* ---------------- Custos por provedor ---------------- */

function ProviderCosts() {
  const [r, setR] = useState<Range>({});
  const q = usePlans(["admin", "costs", r], () => plansApi.costs(r));
  const ev = usePlans(["admin", "cost-events", r], () => plansApi.costEvents(r));
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data!;
  return (
    <div className="flex flex-col gap-4">
      <RangePicker r={r} set={setR} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Custo estimado (todas as contas)" value={usd(d.estimatedTotalUsd)} tone="brand" testId="cost-estimated" />
        <Stat label="Uso interno do proprietário" value={usd(d.ownerUsd)} hint="sem créditos internos, mas com custo real" />
        <Stat label="Período" value={`${date(d.from)} – ${date(d.to)}`} />
      </div>
      <p className="text-xs text-fg-subtle">{d.note}</p>
      <Table head={["Provedor", "Operações", "Estimado (US$)", "Do proprietário (US$)", "Confirmado (faturas)"]} label="Custos por provedor" empty={!d.rows.length}>
        {d.rows.map((x) => (
          <tr key={x.provider} data-testid={`cost-row-${x.provider}`}>
            <Td>{x.label}</Td>
            <Td className="tabular-nums">{x.operations.toLocaleString("pt-BR")}</Td>
            <Td className="tabular-nums">{usd(x.estimatedUsd)}</Td>
            <Td className="tabular-nums">{usd(x.ownerUsd)}</Td>
            <Td>{x.confirmed.length ? x.confirmed.map((c) => c.amount.toLocaleString("pt-BR", { style: "currency", currency: c.currency })).join(" + ") : <span className="text-fg-subtle">não lançado</span>}</Td>
          </tr>
        ))}
      </Table>
      <Section title="Últimas chamadas com custo" description="Provedor, modelo, consumo, custo estimado, créditos, usuário e projeto.">
        <Table head={["Data", "Provedor / modelo", "Consumo", "Estimado", "Créditos", "Conta", "Projeto"]} label="Chamadas com custo" empty={!ev.data?.length}>
          {(ev.data ?? []).slice(0, 100).map((e) => (
            <tr key={e.id}>
              <Td className="whitespace-nowrap">{dateTime(e.at)}</Td>
              <Td>{e.provider}<div className="text-xs text-fg-subtle">{e.model} · {e.purpose}</div></Td>
              <Td className="text-xs">{e.quantity}</Td>
              <Td className="tabular-nums">{usd(e.estimatedUsd)}</Td>
              <Td className="tabular-nums">{e.exempt ? <Badge tone="brand">Proprietário</Badge> : e.credits}</Td>
              <Td>{e.workspaceName ?? "—"}<div className="text-xs text-fg-subtle">{e.userEmail ?? ""}</div></Td>
              <Td>{e.projectName ?? "—"}</Td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}

/* ---------------- Consumo por usuário ---------------- */

function Consumption() {
  const [r, setR] = useState<Range>({});
  const q = usePlans(["admin", "consumption", r], () => plansApi.consumption(r));
  const inv = useInvalidate();
  const [adj, setAdj] = useState<{ workspaceId: string; name: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({ mutationFn: () => plansApi.adjust({ workspaceId: adj!.workspaceId, amount: Math.round(Number(amount)), reason }), onSuccess: () => { setAdj(null); setAmount(""); setReason(""); inv(); }, onError: (e) => setErr(errMsg(e)) });
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState description={errMsg(q.error)} onRetry={() => q.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <RangePicker r={r} set={setR} />
      <Table head={["Conta", "Plano", "Operações", "Créditos", "Custo estimado", "Saldo", ""]} label="Consumo por conta" empty={!q.data!.length}>
        {q.data!.map((u) => (
          <tr key={u.workspaceId} data-testid="consumption-row">
            <Td>{u.workspaceName}{u.exempt && <Badge tone="brand" className="ml-2">Isenta</Badge>}<div className="text-xs text-fg-subtle">{u.ownerEmail ?? ""}</div></Td>
            <Td>{u.plan}</Td>
            <Td className="tabular-nums">{u.operations.toLocaleString("pt-BR")}</Td>
            <Td className="tabular-nums">{u.credits.toLocaleString("pt-BR")}</Td>
            <Td className="tabular-nums">{usd(u.estimatedUsd)}</Td>
            <Td className="tabular-nums">{u.balance.toLocaleString("pt-BR")}</Td>
            <Td><Button size="sm" variant="ghost" onClick={() => { setErr(null); setAdj({ workspaceId: u.workspaceId, name: u.workspaceName }); }}>Ajustar saldo</Button></Td>
          </tr>
        ))}
      </Table>
      {adj && (
        <Dialog open onClose={() => setAdj(null)} title={`Ajustar saldo — ${adj.name}`} description="Positivo concede, negativo retira. Fica registrado no livro-razão e na auditoria." footer={<><Button variant="ghost" onClick={() => setAdj(null)}>Cancelar</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Aplicar</Button></>}>
          <div className="flex flex-col gap-3">
            {err && <InlineAlert>{err}</InlineAlert>}
            <label className={lbl}>Créditos<Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Créditos do ajuste" /></label>
            <label className={lbl}>Motivo<Input value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo do ajuste" /></label>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/* ---------------- Regras de créditos ---------------- */

function Rules() {
  const q = usePlans(["admin", "rules"], plansApi.rules);
  const audit = usePlans(["admin", "audit"], plansApi.audit);
  const inv = useInvalidate();
  const [rates, setRates] = useState<Record<BillingResource, CreditRate> | null>(null);
  const [free, setFree] = useState("");
  const [fees, setFees] = useState("");
  const [reserve, setReserve] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  useEffect(() => {
    if (q.data && !rates) {
      setRates(q.data.rates as Record<BillingResource, CreditRate>);
      setFree(q.data.hire.freeAgents.join(", "));
      setFees(Object.entries(q.data.hire.feeCredits).map(([k, v]) => `${k}=${v}`).join("\n"));
      setReserve(String(q.data.reserveOutputTokens));
    }
  }, [q.data, rates]);
  const save = useMutation({
    mutationFn: () => {
      const feeCredits = Object.fromEntries(fees.split("\n").map((l) => l.split("=").map((x) => x.trim())).filter(([k, v]) => k && v && !Number.isNaN(Number(v))).map(([k, v]) => [k!, Math.max(0, Math.round(Number(v)))]));
      return plansApi.updateRules({ rates: rates!, hire: { freeAgents: list(free), feeCredits }, reserveOutputTokens: Number(reserve) || 4_000 });
    },
    onSuccess: () => { inv(); setMsg({ tone: "success", text: "Regras salvas. Valem para as próximas operações." }); },
    onError: (e) => setMsg({ tone: "danger", text: errMsg(e) }),
  });
  if (q.isLoading || !rates) return <LoadingState />;
  const upd = (r: BillingResource, patch: Partial<CreditRate>) => setRates({ ...rates, [r]: { ...rates[r], ...patch } });
  const num = (v: string) => Math.max(0, Number(v.replace(",", ".")) || 0);
  const cell = (children: ReactNode) => <Td>{children}</Td>;
  return (
    <div className="flex flex-col gap-6">
      {msg && <InlineAlert tone={msg.tone}>{msg.text}</InlineAlert>}
      <Section title="Créditos por recurso" description="“Custo”: créditos proporcionais ao custo medido do provedor. “Fixo”: valor por operação (para o que não tem custo de provedor, como renderização e automações)." actions={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="save-rules">Salvar regras</Button>}>
        <Table head={["Recurso", "Modo", "Créditos por US$ 1", "Mínimo por operação", "Fixo por operação"]} label="Regras por recurso">
          {BILLING_RESOURCES.map((r) => (
            <tr key={r} data-testid={`rule-${r}`}>
              {cell(BILLING_RESOURCE_LABEL[r])}
              {cell(<select className={sel} value={rates[r].mode} onChange={(e) => upd(r, { mode: e.target.value as "cost" })} aria-label={`Modo ${r}`}><option value="cost">Custo</option><option value="fixed">Fixo</option></select>)}
              {cell(<Input className="w-24" inputMode="decimal" disabled={rates[r].mode !== "cost"} value={rates[r].creditsPerUsd} onChange={(e) => upd(r, { creditsPerUsd: num(e.target.value) })} aria-label={`Créditos por dólar ${r}`} />)}
              {cell(<Input className="w-20" inputMode="numeric" disabled={rates[r].mode !== "cost"} value={rates[r].minimum} onChange={(e) => upd(r, { minimum: Math.round(num(e.target.value)) })} aria-label={`Mínimo ${r}`} />)}
              {cell(<Input className="w-20" inputMode="numeric" disabled={rates[r].mode !== "fixed"} value={rates[r].fixed} onChange={(e) => upd(r, { fixed: Math.round(num(e.target.value)) })} aria-label={`Fixo ${r}`} />)}
            </tr>
          ))}
        </Table>
      </Section>
      <Section title="Contratação de agentes" description="Agentes sem taxa de contratação (o uso continua consumindo créditos) e taxas únicas para os demais.">
        <div className="grid gap-3 md:grid-cols-2">
          <label className={lbl}>Sem taxa (slugs separados por vírgula)<Textarea rows={3} value={free} onChange={(e) => setFree(e.target.value)} aria-label="Agentes sem taxa" /></label>
          <label className={lbl}>Taxas (uma por linha: slug=créditos)<Textarea rows={3} value={fees} onChange={(e) => setFees(e.target.value)} aria-label="Taxas de contratação" /></label>
          <label className={lbl}>Reserva prévia de saída por chamada de IA (tokens)<Input inputMode="numeric" value={reserve} onChange={(e) => setReserve(e.target.value)} /></label>
        </div>
      </Section>
      <Section title="Auditoria" description="Alterações de planos, pacotes, regras, custos e saldos.">
        <Table head={["Quando", "Quem", "Ação", "Alvo"]} label="Auditoria de cobrança" empty={!audit.data?.length}>
          {(audit.data ?? []).slice(0, 50).map((a) => (
            <tr key={a.id}><Td className="whitespace-nowrap">{dateTime(a.at)}</Td><Td>{a.actor ?? "sistema"}</Td><Td>{a.action}</Td><Td className="text-xs">{a.target}</Td></tr>
          ))}
        </Table>
      </Section>
      <p className="text-xs text-fg-subtle">Créditos de exemplo para referência: 1 US$ de custo = {rates.text.creditsPerUsd} créditos de texto. {credits(1000)} ≈ US$ {(1000 / Math.max(1, rates.text.creditsPerUsd)).toFixed(2)} de custo de IA.</p>
    </div>
  );
}
