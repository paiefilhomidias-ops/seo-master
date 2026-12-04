"use client";
import { useEffect, useState } from "react";
import { MKT_COST_CATEGORIES, MKT_COST_LABEL, MKT_PERMISSIONS, MKT_PERMISSION_LABEL, type MktPermission, type MktSettings, type PlatformAdminDTO } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, Field, IconButton, InlineAlert, Input, LoadingState, Textarea, errorMessage } from "@seo-master/ui";
import { Trash2 } from "@seo-master/ui/icons";
import { dt, dtt, money, mktApi, useMkt, useMktMutation } from "./api";
import { Section, Sel } from "./parts";

const BUSINESS: { key: keyof MktSettings["business"]; label: string; hint: string }[] = [
  { key: "description", label: "O que é o SEO Master", hint: "Proposta, para quem é, problema que resolve" },
  { key: "audience", label: "Público-alvo", hint: "Perfis de clientes que vocês querem atrair" },
  { key: "resources", label: "Recursos disponíveis", hint: "Orçamento, equipe, canais próprios" },
  { key: "differentiators", label: "Diferenciais", hint: "O que vocês fazem melhor que a concorrência" },
];

export function SettingsTab({ admin }: { admin: NonNullable<PlatformAdminDTO> }) {
  const owner = admin.role === "owner";
  return (
    <div className="flex flex-col gap-6">
      <Profile owner={owner} />
      {admin.permissions.financial && <Costs />}
      <Memory />
      <AdminsManager owner={owner} />
    </div>
  );
}

function Profile({ owner }: { owner: boolean }) {
  const q = useMkt(["settings"], mktApi.settings);
  const fin = useMkt(["financial-plans"], () => mktApi.financial({ preset: "30d" }), { enabled: owner });
  const [s, setS] = useState<MktSettings | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !s) {
      setS(q.data);
      setPrices(Object.fromEntries(Object.entries(q.data.planPrices).map(([k, v]) => [k, String(v / 100)])));
    }
  }, [q.data, s]);
  const save = useMktMutation(() => {
    const planPrices = Object.fromEntries(Object.entries(prices).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, Math.round(Number(v.replace(",", ".")) * 100)]));
    return mktApi.updateSettings({ business: s!.business, currency: s!.currency, usdRate: s!.usdRate, planPrices, autoReports: s!.autoReports, memoryLimit: s!.memoryLimit });
  }, () => setSaved(true));
  if (q.isLoading || !s) return <LoadingState />;
  const plans = fin.data?.plans.map((p) => ({ plan: p.plan, label: p.label })) ?? Object.keys(s.planPrices).map((p) => ({ plan: p, label: p }));
  const set = (p: Partial<MktSettings>) => (setSaved(false), setS({ ...s, ...p }));
  const badPrice = Object.values(prices).some((v) => v.trim() !== "" && !(Number(v.replace(",", ".")) >= 0));
  return (
    <Section title="Perfil do negócio e preferências">
      {!owner && <InlineAlert tone="neutral">Somente donos alteram estas configurações.</InlineAlert>}
      <Card padding="md" className="flex flex-col gap-3" data-testid="mkt-settings">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {BUSINESS.map((b) => (
            <Field key={b.key} id={`b-${b.key}`} label={b.label} hint={b.hint}>
              <Textarea id={`b-${b.key}`} rows={3} disabled={!owner} value={s.business[b.key]} maxLength={2000} onChange={(e) => set({ business: { ...s.business, [b.key]: e.target.value } })} />
            </Field>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="s-cur" label="Moeda dos relatórios"><Sel id="s-cur" disabled={!owner} value={s.currency} onChange={(e) => set({ currency: e.target.value as "BRL" | "USD" })}><option value="BRL">Real (R$)</option><option value="USD">Dólar (US$)</option></Sel></Field>
          <Field id="s-rate" label="Cotação de 1 US$" hint="Informada por você; usada só em estimativas"><Input id="s-rate" inputMode="decimal" disabled={!owner || s.currency === "USD"} value={s.currency === "USD" ? "1" : (s.usdRate ?? "").toString()} onChange={(e) => { const v = e.target.value.replace(",", "."); set({ usdRate: v === "" ? null : Number(v) || null }); }} /></Field>
          <Field id="s-mem" label="Limite da memória do agente" hint="Notas guardadas (0 a 100)"><Input id="s-mem" type="number" min={0} max={100} disabled={!owner} value={s.memoryLimit} onChange={(e) => set({ memoryLimit: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} /></Field>
        </div>
        <div>
          <p className="text-sm font-medium">Preço de tabela mensal por plano ({s.currency})</p>
          <p className="text-xs text-fg-subtle">Sem integração de pagamentos, estes valores servem apenas para estimar receita e margem — sempre rotuladas como estimativa.</p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {plans.map((p) => <label key={p.plan} className="text-xs text-fg-muted">{p.label}<Input aria-label={`Preço do plano ${p.label}`} inputMode="decimal" className="mt-1 h-9" disabled={!owner} value={prices[p.plan] ?? ""} onChange={(e) => (setSaved(false), setPrices({ ...prices, [p.plan]: e.target.value }))} /></label>)}
          </div>
        </div>
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="mb-1 text-sm font-medium">Relatórios automáticos</legend>
          {(["daily", "weekly", "monthly"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" disabled={!owner} checked={s.autoReports[k]} onChange={(e) => set({ autoReports: { ...s.autoReports, [k]: e.target.checked } })} />{k === "daily" ? "Diário" : k === "weekly" ? "Semanal (segundas)" : "Mensal (dia 1)"}</label>
          ))}
        </fieldset>
        {save.error && <InlineAlert>{errorMessage(save.error)}</InlineAlert>}
        {saved && <InlineAlert tone="success">Configurações salvas.</InlineAlert>}
        {owner && <Button className="self-start" onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={badPrice}>Salvar configurações</Button>}
      </Card>
    </Section>
  );
}

function Costs() {
  const q = useMkt(["costs"], mktApi.costs);
  const settings = useMkt(["settings"], mktApi.settings);
  const cur = settings.data?.currency ?? "BRL";
  const today = new Date().toISOString().slice(0, 10);
  const first = `${today.slice(0, 8)}01`;
  const [f, setF] = useState({ category: "infrastructure" as (typeof MKT_COST_CATEGORIES)[number], description: "", amount: "", periodStart: first, periodEnd: today });
  const add = useMktMutation(() => mktApi.addCost({ category: f.category, description: f.description, amountCents: Math.round(Number(f.amount.replace(",", ".")) * 100), periodStart: f.periodStart, periodEnd: f.periodEnd }), () => setF({ ...f, description: "", amount: "" }));
  const del = useMktMutation((id: string) => mktApi.removeCost(id));
  const valid = f.description.trim().length >= 2 && Number(f.amount.replace(",", ".")) > 0 && f.periodStart <= f.periodEnd;
  return (
    <Section title="Custos operacionais">
      <p className="text-xs text-fg-subtle">Custos que a plataforma não mede sozinha (servidores, ferramentas, anúncios, equipe). Cada valor é rateado pelos dias do período informado.</p>
      <Card padding="md" className="flex flex-col gap-3">
        <table className="w-full text-left text-sm" aria-label="Custos informados">
          <thead className="text-xs text-fg-subtle"><tr><th className="py-1">Categoria</th><th>Descrição</th><th>Valor</th><th>Período</th><th /></tr></thead>
          <tbody>
            {(q.data ?? []).map((c) => (
              <tr key={c.id} className="border-t border-line">
                <td className="py-1 text-xs">{MKT_COST_LABEL[c.category]}</td><td>{c.description}</td><td className="tabular-nums">{money(c.amountCents / 100, cur)}</td><td className="text-xs">{dt(c.periodStart)} a {dt(c.periodEnd)}</td>
                <td><IconButton size="icon-sm" label={`Remover custo ${c.description}`} icon={<Trash2 size={12} />} onClick={() => del.mutate(c.id)} /></td>
              </tr>
            ))}
            {q.data?.length === 0 && <tr><td colSpan={5} className="py-2 text-fg-subtle">Nenhum custo informado.</td></tr>}
          </tbody>
        </table>
        <div className="flex flex-wrap items-end gap-2" data-testid="add-cost">
          <div className="w-64"><Sel aria-label="Categoria do custo" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as typeof f.category })}>{MKT_COST_CATEGORIES.map((c) => <option key={c} value={c}>{MKT_COST_LABEL[c]}</option>)}</Sel></div>
          <Input aria-label="Descrição do custo" placeholder="Descrição" className="h-9 w-56" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <Input aria-label={`Valor do custo (${cur})`} placeholder={`Valor (${cur})`} inputMode="decimal" className="h-9 w-32" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <Input type="date" aria-label="Início do período do custo" className="h-9 w-40" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} />
          <Input type="date" aria-label="Fim do período do custo" className="h-9 w-40" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} />
          <Button size="sm" onClick={() => add.mutate(undefined)} loading={add.isPending} disabled={!valid}>Adicionar custo</Button>
        </div>
        {(add.error || del.error) && <InlineAlert>{errorMessage(add.error ?? del.error)}</InlineAlert>}
      </Card>
    </Section>
  );
}

function Memory() {
  const q = useMkt(["memory"], mktApi.memory);
  const del = useMktMutation((id: string) => mktApi.forget(id));
  return (
    <Section title="Memória do Marketing AI">
      <p className="text-xs text-fg-subtle">Notas que o agente guarda entre conversas (metas, decisões, preferências). Ficam no workspace interno da administração; você pode apagar qualquer uma.</p>
      <Card padding="md">
        <ul className="flex flex-col gap-1 text-sm" aria-label="Memória">
          {(q.data ?? []).map((m) => (
            <li key={m.id} className="flex items-start gap-2 border-b border-line py-1.5">
              <span className="min-w-0 flex-1">{m.content}</span>
              <span className="text-xs text-fg-subtle">{dtt(m.createdAt)}</span>
              <IconButton size="icon-sm" label="Apagar nota" icon={<Trash2 size={12} />} onClick={() => del.mutate(m.id)} />
            </li>
          ))}
          {q.data?.length === 0 && <li className="text-fg-subtle">Nenhuma nota guardada.</li>}
        </ul>
      </Card>
    </Section>
  );
}

/** Administradores da plataforma: donos (configuração do servidor) e analistas (concedidos por donos). */
export function AdminsManager({ owner }: { owner: boolean }) {
  const q = useMkt(["admins"], mktApi.admins);
  const [email, setEmail] = useState("");
  const [perms, setPerms] = useState<Partial<Record<MktPermission, boolean>>>({});
  const [revoke, setRevoke] = useState<{ id: string; name: string } | null>(null);
  const grant = useMktMutation(() => mktApi.grant({ email, permissions: perms }), () => (setEmail(""), setPerms({})));
  const rv = useMktMutation((id: string) => mktApi.revoke(id), () => setRevoke(null));
  return (
    <Section title="Administradores da plataforma">
      <Card padding="md" className="flex flex-col gap-3">
        <ul className="flex flex-col gap-1 text-sm" aria-label="Administradores">
          {(q.data ?? []).map((a) => (
            <li key={a.userId} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5" data-testid="admin-row">
              <span className="font-medium">{a.name}</span>
              <span className="text-xs text-fg-subtle">{a.email}</span>
              <Badge tone={a.role === "owner" ? "brand" : "outline"}>{a.role === "owner" ? "Dono" : "Analista"}</Badge>
              <span className="min-w-0 flex-1 text-xs text-fg-muted">{a.role === "owner" ? "Todas as permissões" : MKT_PERMISSIONS.filter((p) => a.permissions[p]).map((p) => MKT_PERMISSION_LABEL[p].label).join(", ") || "Somente leitura"}</span>
              {owner && a.source === "granted" && <Button size="sm" variant="ghost" onClick={() => setRevoke({ id: a.userId, name: a.name })}>Remover acesso</Button>}
              {a.source === "env" && <span className="text-[11px] text-fg-subtle">definido em PLATFORM_ADMIN_EMAILS</span>}
            </li>
          ))}
        </ul>
        {owner ? (
          <div className="flex flex-col gap-2" data-testid="grant-admin">
            <p className="text-sm font-medium">Conceder acesso de analista</p>
            <Input aria-label="E-mail do usuário" placeholder="E-mail de um usuário já cadastrado" className="h-9 max-w-sm" value={email} onChange={(e) => setEmail(e.target.value)} />
            <div className="flex flex-wrap gap-4 text-sm">
              {MKT_PERMISSIONS.map((p) => <label key={p} className="flex items-center gap-2" title={MKT_PERMISSION_LABEL[p].description}><input type="checkbox" checked={!!perms[p]} onChange={(e) => setPerms({ ...perms, [p]: e.target.checked })} />{MKT_PERMISSION_LABEL[p].label}</label>)}
            </div>
            {grant.error && <InlineAlert>{errorMessage(grant.error)}</InlineAlert>}
            <Button size="sm" className="self-start" onClick={() => grant.mutate(undefined)} loading={grant.isPending} disabled={!/^\S+@\S+\.\S+$/.test(email)}>Conceder acesso</Button>
          </div>
        ) : <p className="text-xs text-fg-subtle">Somente donos concedem ou removem acesso.</p>}
      </Card>
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} onConfirm={() => revoke && rv.mutate(revoke.id)} title={`Remover o acesso de ${revoke?.name ?? ""}?`} description="A pessoa deixa de ver o Admin Panel e o Marketing AI imediatamente." confirmLabel="Remover acesso" loading={rv.isPending} />
    </Section>
  );
}
