"use client";
import { useState } from "react";
import { ADMIN_LEVELS, MKT_PERMISSIONS, MKT_PERMISSION_LABEL, type AdminRole, type MktPermission } from "@seo-master/contracts";
import { BarList, Badge, Button, Card, EmptyState, ErrorState, InlineAlert, Input, LineChart, LoadingState, errorMessage } from "@seo-master/ui";
import { ExternalLink, Search, Users } from "@seo-master/ui/icons";
import { adminApi, dt, dtt, money, nf, usd, uptime, amount, useAdmin, useAdminMutation, type Levels } from "./api";
import { Check, ConfirmAction, Section, Sel, Stat, StateBadge, Table, Td } from "./parts";

type LinkC = (p: { href: string; className?: string; children: React.ReactNode }) => React.ReactElement;
const linkBtn = "inline-flex h-9 items-center gap-2 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-800";

const Loading = ({ q }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) => (
  <>
    {q.isLoading && <LoadingState />}
    {q.isError && <ErrorState title="Não foi possível carregar" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
  </>
);

/* ======================= 1. Visão geral ======================= */
export function OverviewSection({ Link }: { Link: LinkC }) {
  const [days, setDays] = useState(30);
  const q = useAdmin(["overview", days], () => adminApi.overview(days), { refetchMs: 60_000 });
  const o = q.data;
  return (
    <div className="flex flex-col gap-6" data-testid="section-overview">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-fg-muted">Período <Sel aria-label="Período" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90].map((d) => <option key={d} value={d}>{d} dias</option>)}</Sel></label>
        {o && <span className="text-xs text-fg-subtle">Atualizado em {dtt(o.generatedAt)} · todos os números vêm do banco da plataforma</span>}
      </div>
      <Loading q={q} />
      {o && (
        <>
          {o.incidents.critical > 0 && <InlineAlert>{o.incidents.critical} falha(s) crítica(s) em aberto. <Link href="/admin?aba=logs" className="underline">Ver incidentes</Link></InlineAlert>}
          <Section title="Usuários e uso">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Usuários cadastrados" value={nf(o.users.total)} testid="stat-users-total" />
              <Stat label="Ativos (30 dias)" value={nf(o.users.active30d)} hint="Acessaram nos últimos 30 dias" testid="stat-users-active" />
              <Stat label="Inativos" value={nf(o.users.inactive)} />
              <Stat label="Suspensos" value={nf(o.users.suspended)} tone={o.users.suspended ? "warning" : undefined} testid="stat-users-suspended" />
              <Stat label={`Novos (${days} dias)`} value={nf(o.users.newInPeriod)} />
              <Stat label="Projetos" value={nf(o.work.projects)} />
              <Stat label="Tarefas (abertas)" value={`${nf(o.work.tasks)} (${nf(o.work.openTasks)})`} />
              <Stat label="Execuções de agentes" value={nf(o.agents.runs30d)} hint={`${nf(o.agents.distinctUsed30d)} agentes · ${nf(o.agents.failedRuns30d)} falhas`} tone={o.agents.failedRuns30d ? "warning" : undefined} />
            </div>
            {o.users.signupsByDay.length > 1 && <LineChart title="Cadastros por dia" points={o.users.signupsByDay.map((s) => ({ t: s.date, v: s.count }))} format={(n) => nf(n, 0)} />}
          </Section>
          <Section title="Assinaturas, receita, créditos e custos" description="Receita = pagamentos confirmados pelo provedor. Créditos são a unidade interna. Custos de fornecedores são ESTIMADOS (consumo × tabela) até haver fatura confirmada.">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Assinaturas ativas" value={nf(o.subscriptions.active)} hint={`${nf(o.subscriptions.pastDue)} em atraso · ${nf(o.subscriptions.canceled)} canceladas`} />
              <Stat label={`Receita confirmada (${days} dias)`} value={o.revenue.paidCents === null ? "—" : money(o.revenue.paidCents, o.revenue.currency)} hint={o.revenue.reason ?? "Pagamentos confirmados pela Stripe"} testid="stat-revenue" />
              <Stat label={`Créditos consumidos (${days} dias)`} value={nf(o.credits.consumed30d, 0)} hint="Unidade interna (não é dinheiro)" />
              <Stat label={`Custo estimado de fornecedores (${days} dias)`} value={o.costs.estimatedUsd30d === null ? "—" : usd(o.costs.estimatedUsd30d)} hint={o.costs.estimatedUsd30d === null ? "Sem permissão financeira" : `Estimativa · ${o.costs.confirmedEntries} fatura(s) lançada(s)`} />
            </div>
            {o.subscriptions.byPlan.length > 0 && <BarList title="Distribuição por plano (workspaces)" rows={o.subscriptions.byPlan.map((p) => ({ label: p.plan, value: p.workspaces }))} format={(n) => nf(n, 0)} />}
          </Section>
          <Section title="Integrações e disponibilidade">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Banco de dados" value={o.availability.database.ok ? "Respondendo" : "Falhando"} hint={`${o.availability.database.latencyMs} ms`} tone={o.availability.database.ok ? "success" : "danger"} />
              <Stat label="Servidor no ar há" value={uptime(o.availability.uptimeSeconds)} />
              <Stat label="Última recuperação" value={o.availability.lastRecovery ? (o.availability.lastRecovery.ok ? "Sem falhas" : "Com falhas") : "—"} hint={dtt(o.availability.lastRecovery?.at)} tone={o.availability.lastRecovery && !o.availability.lastRecovery.ok ? "warning" : undefined} />
              <Stat label="Incidentes em aberto" value={nf(o.incidents.open)} hint={`${o.incidents.critical} crítico(s) · última cópia: ${dtt(o.availability.lastBackupAt)}`} tone={o.incidents.critical ? "danger" : undefined} testid="stat-incidents" />
            </div>
            <Card padding="md">
              <ul className="flex flex-wrap gap-3 text-sm" aria-label="Estado das integrações">
                {o.integrations.map((i) => <li key={i.id} className="flex items-center gap-2"><span>{i.name}</span><StateBadge s={i.state} /></li>)}
              </ul>
            </Card>
          </Section>
          {o.incidents.recent.length > 0 && (
            <Section title="Erros recentes">
              <Card padding="md"><ul className="flex flex-col gap-1 text-sm">{o.incidents.recent.map((i) => <li key={i.id} className="flex flex-wrap gap-2 border-b border-line py-1"><Badge tone={i.severity === "critical" ? "brand" : "warning"}>{i.severity}</Badge><span className="min-w-0 flex-1">{i.message}</span><span className="text-xs text-fg-subtle">{i.occurrences}× · {dtt(i.lastAt)}</span></li>)}</ul></Card>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

/* ======================= 2. Usuários ======================= */
const STATUS_LABEL = { active: "Ativo", inactive: "Inativo", suspended: "Suspenso" } as const;

export function UsersSection({ levels }: { levels: Levels }) {
  const [f, setF] = useState({ q: "", status: "all", page: 1 });
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const q = useAdmin(["users", f], () => adminApi.users(f));
  return (
    <div className="flex flex-col gap-6" data-testid="section-users">
      <Section title="Usuários" description="Dados de cadastro, plano e consumo. Conteúdo dos usuários (projetos, conversas, arquivos) nunca aparece aqui — só contagens.">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setF({ ...f, q: term, page: 1 }); }}>
          <label className="text-xs text-fg-muted">Buscar<Input className="mt-1 h-9 w-72" placeholder="Nome, e-mail ou ID" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Buscar usuários" /></label>
          <label className="text-xs text-fg-muted">Situação<br /><Sel aria-label="Situação" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="all">Todas</option><option value="active">Ativos</option><option value="inactive">Inativos</option><option value="suspended">Suspensos</option></Sel></label>
          <Button type="submit" leftIcon={<Search size={14} />}>Buscar</Button>
        </form>
        <Loading q={q} />
        {q.data && (q.data.items.length === 0 ? <EmptyState icon={<Users size={20} />} title="Nenhum usuário encontrado" /> : (
          <>
            <Table label="Usuários" head={["Usuário", "Cadastro", "Último acesso", "Plano", "Créditos (30 d)", "Situação", ""]}>
              {q.data.items.map((u) => (
                <tr key={u.id} data-testid="user-row" data-email={u.email}>
                  <Td><span className="font-medium">{u.name}</span><span className="block text-xs text-fg-subtle">{u.email}</span>{u.adminRole && <Badge tone="brand" className="mt-1">{ADMIN_LEVELS[u.adminRole].label}</Badge>}</Td>
                  <Td>{dt(u.createdAt)}</Td>
                  <Td>{dtt(u.lastSeenAt)}</Td>
                  <Td>{u.exempt ? <Badge tone="success">Proprietário (sem limites)</Badge> : <>{u.plan}{u.subscriptionStatus && <span className="block text-xs text-fg-subtle">assinatura: {u.subscriptionStatus}</span>}</>}</Td>
                  <Td className="tabular-nums">{nf(u.creditsConsumed30d, 0)}</Td>
                  <Td><Badge tone={u.status === "suspended" ? "brand" : u.status === "active" ? "success" : "neutral"} data-testid="user-status">{STATUS_LABEL[u.status]}</Badge></Td>
                  <Td><Button size="sm" variant="ghost" onClick={() => setOpen(u.id)}>Detalhes</Button></Td>
                </tr>
              ))}
            </Table>
            <div className="flex items-center gap-2 text-xs text-fg-subtle">
              <span>{q.data.total} usuário(s)</span>
              <Button size="sm" variant="ghost" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Anterior</Button>
              <Button size="sm" variant="ghost" disabled={f.page * q.data.pageSize >= q.data.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Próxima</Button>
            </div>
          </>
        ))}
      </Section>
      {open && <UserDetail id={open} levels={levels} onClose={() => setOpen(null)} />}
      <AdminLevels levels={levels} />
    </div>
  );
}

function UserDetail({ id, levels, onClose }: { id: string; levels: Levels; onClose: () => void }) {
  const q = useAdmin(["user", id], () => adminApi.user(id));
  const [act, setAct] = useState<"suspend" | "reactivate" | null>(null);
  const m = useAdminMutation((reason: string) => (act === "suspend" ? adminApi.suspend(id, reason) : adminApi.reactivate(id, reason)), () => setAct(null));
  const u = q.data;
  const canManage = levels.me.permissions.users_manage;
  return (
    <Card padding="md" className="flex flex-col gap-4" data-testid="user-detail">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{u?.name ?? "Carregando…"}</h3>
          {u && <p className="text-xs text-fg-subtle">{u.email} · ID {u.id}</p>}
        </div>
        {u && canManage && !u.exempt && u.adminRole !== "owner" && u.id !== undefined && (u.status === "suspended"
          ? <Button size="sm" onClick={() => setAct("reactivate")} data-testid="reactivate">Reativar conta</Button>
          : <Button size="sm" variant="danger" onClick={() => setAct("suspend")} data-testid="suspend">Suspender conta</Button>)}
        <Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button>
      </div>
      <Loading q={q} />
      {u && (
        <>
          {u.suspendedAt && <InlineAlert tone="warning">Suspensa em {dtt(u.suspendedAt)}{u.suspendedReason ? ` — ${u.suspendedReason}` : ""}</InlineAlert>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Plano" value={u.exempt ? "Proprietário" : u.plan} hint={u.subscriptionStatus ? `Assinatura: ${u.subscriptionStatus}` : "Sem assinatura paga"} />
            <Stat label="Saldo de créditos" value={u.exempt ? "Ilimitado" : nf(u.balance, 0)} hint={`${nf(u.creditsConsumed30d, 0)} consumidos em 30 dias`} />
            <Stat label="Projetos / tarefas" value={`${u.counts.projects} / ${u.counts.tasks}`} />
            <Stat label="Agentes" value={`${u.counts.agentsHired} contratados`} hint={`${u.counts.customAgents} personalizados · ${u.counts.teams} equipes`} />
            <Stat label="Arquivos" value={nf(u.counts.files, 0)} hint={`${nf(u.counts.storageMb)} MB`} />
            <Stat label="Execuções (30 dias)" value={nf(u.counts.agentRuns30d, 0)} />
            <Stat label="Cadastro" value={dt(u.createdAt)} hint={`Último acesso: ${dtt(u.lastSeenAt)}`} />
            <Stat label="Acesso administrativo" value={u.adminRole ? ADMIN_LEVELS[u.adminRole].label : "Conta comum"} hint={u.adminPermissions ? MKT_PERMISSIONS.filter((p) => u.adminPermissions![p]).map((p) => MKT_PERMISSION_LABEL[p].label).join(", ") : undefined} />
          </div>
          {u.agentsUsed.length > 0 && <BarList title="Agentes usados (30 dias)" rows={u.agentsUsed.map((a) => ({ label: a.name, value: a.runs }))} format={(n) => `${nf(n, 0)} execuções`} />}
          <div>
            <h4 className="mb-1 text-sm font-medium">Histórico de alterações administrativas</h4>
            <ul className="flex flex-col gap-1 text-sm" data-testid="user-history">
              {u.history.map((h) => <li key={h.id} className="border-b border-line py-1"><span className="font-mono text-[11px] text-fg-subtle">{h.action}</span> {h.summary} <span className="text-xs text-fg-subtle">· {h.actor} · {dtt(h.at)}</span></li>)}
              {u.history.length === 0 && <li className="text-fg-subtle">Nenhuma alteração registrada.</li>}
            </ul>
          </div>
        </>
      )}
      <ConfirmAction
        open={!!act}
        onClose={() => setAct(null)}
        title={act === "suspend" ? `Suspender ${u?.name ?? ""}?` : `Reativar ${u?.name ?? ""}?`}
        description={act === "suspend" ? "A conta perde o acesso à plataforma, ao bot do Telegram e aos dispositivos de automação imediatamente. Os dados são mantidos." : "A conta volta a ter acesso normal."}
        confirmLabel={act === "suspend" ? "Suspender" : "Reativar"}
        tone={act === "suspend" ? "danger" : "primary"}
        loading={m.isPending}
        error={m.error}
        onConfirm={(r) => m.mutate(r)}
      />
    </Card>
  );
}

/** Níveis de permissão e administradores (só o proprietário altera; promoção de conta comum só pelo servidor). */
function AdminLevels({ levels }: { levels: Levels }) {
  const owner = levels.me.role === "owner";
  const q = useAdmin(["admins"], adminApi.admins);
  const [edit, setEdit] = useState<{ userId: string; name: string; role: Exclude<AdminRole, "owner">; permissions: Record<MktPermission, boolean> } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [revoke, setRevoke] = useState<{ id: string; name: string } | null>(null);
  const save = useAdminMutation((reason: string) => adminApi.updateAccess(edit!.userId, edit!.role, edit!.permissions, reason), () => { setConfirm(false); setEdit(null); });
  const rv = useAdminMutation((_: string) => adminApi.revokeAdmin(revoke!.id), () => setRevoke(null));
  return (
    <Section title="Níveis administrativos" description="Autorização validada no servidor a cada requisição. Não há como transformar uma conta comum em administradora pela interface.">
      <div className="grid gap-3 md:grid-cols-4">
        {levels.levels.map((l) => (
          <Card key={l.role} padding="md" data-testid={`level-${l.role}`}>
            <p className="font-medium">{l.label}{levels.me.role === l.role && <Badge tone="brand" className="ml-2">Seu nível</Badge>}</p>
            <p className="mt-1 text-xs text-fg-muted">{l.description}</p>
            <p className="mt-2 text-[11px] text-fg-subtle">{l.defaults.length ? l.defaults.map((p) => levels.permissions[p].label).join(", ") : "Sem permissões por padrão"}</p>
          </Card>
        ))}
      </div>
      <Card padding="md">
        <Loading q={q} />
        <ul className="flex flex-col gap-1 text-sm" aria-label="Administradores">
          {(q.data ?? []).map((a) => (
            <li key={a.userId} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5" data-testid="admin-row">
              <span className="font-medium">{a.name}</span><span className="text-xs text-fg-subtle">{a.email}</span>
              <Badge tone={a.role === "owner" ? "brand" : "outline"}>{ADMIN_LEVELS[a.role].label}</Badge>
              <span className="min-w-0 flex-1 text-xs text-fg-muted">{MKT_PERMISSIONS.filter((p) => a.permissions[p]).map((p) => MKT_PERMISSION_LABEL[p].label).join(", ") || "Somente leitura"}</span>
              {owner && a.role !== "owner" && <Button size="sm" variant="ghost" onClick={() => setEdit({ userId: a.userId, name: a.name, role: a.role as Exclude<AdminRole, "owner">, permissions: { ...a.permissions } })}>Alterar nível</Button>}
              {owner && a.source === "granted" && <Button size="sm" variant="ghost" onClick={() => setRevoke({ id: a.userId, name: a.name })}>Remover acesso</Button>}
              {a.source === "env" && <span className="text-[11px] text-fg-subtle">definido na configuração do servidor</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-fg-subtle" data-testid="grant-admin-note">Promoção de conta comum: somente no servidor, com <code>pnpm --filter @seo-master/api admin:grant &lt;e-mail&gt; &lt;admin|operator|analyst&gt;</code>. Proprietários vêm de PLATFORM_ADMIN_EMAILS.</p>
      </Card>
      {edit && (
        <Card padding="md" className="flex flex-col gap-3" data-testid="edit-access">
          <p className="font-medium">Acesso de {edit.name}</p>
          <label className="text-xs text-fg-muted">Nível<br />
            <Sel aria-label="Nível" value={edit.role} onChange={(e) => { const role = e.target.value as Exclude<AdminRole, "owner">; setEdit({ ...edit, role, permissions: Object.fromEntries(MKT_PERMISSIONS.map((p) => [p, ADMIN_LEVELS[role].defaults.includes(p)])) as Record<MktPermission, boolean> }); }}>
              {(["admin", "operator", "analyst"] as const).map((r) => <option key={r} value={r}>{ADMIN_LEVELS[r].label}</option>)}
            </Sel>
          </label>
          <div className="grid gap-2 md:grid-cols-3">{MKT_PERMISSIONS.map((p) => <Check key={p} label={MKT_PERMISSION_LABEL[p].label} hint={MKT_PERMISSION_LABEL[p].description} checked={edit.permissions[p]} onChange={(v) => setEdit({ ...edit, permissions: { ...edit.permissions, [p]: v } })} />)}</div>
          <div className="flex gap-2"><Button variant="primary" onClick={() => setConfirm(true)}>Salvar acesso</Button><Button variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button></div>
        </Card>
      )}
      <ConfirmAction open={confirm} onClose={() => setConfirm(false)} title={`Alterar o acesso de ${edit?.name ?? ""}?`} description="A mudança vale na próxima requisição e fica na auditoria (antes e depois)." confirmLabel="Confirmar alteração" tone="primary" loading={save.isPending} error={save.error} onConfirm={(r) => save.mutate(r)} />
      <ConfirmAction open={!!revoke} onClose={() => setRevoke(null)} title={`Remover o acesso de ${revoke?.name ?? ""}?`} description="A pessoa deixa de ver o Admin Panel e o Marketing AI imediatamente." confirmLabel="Remover acesso" reasonRequired={false} loading={rv.isPending} error={rv.error} onConfirm={(r) => rv.mutate(r)} />
    </Section>
  );
}

/* ======================= 3. Planos e assinaturas ======================= */
export function PlansSection({ Link }: { Link: LinkC }) {
  const q = useAdmin(["subscriptions"], adminApi.subscriptions);
  const d = q.data;
  return (
    <div className="flex flex-col gap-6" data-testid="section-plans">
      <Section title="Planos e pacotes" description="Criação, preços, limites e regras ficam no módulo Planos e Cobrança (Bloco 25).">
        <div className="flex flex-wrap gap-2">
          <Link href="/cobranca" className={linkBtn}><ExternalLink size={14} /> Gerenciar planos e pacotes</Link>
          <Link href="/cobranca?aba=regras" className={linkBtn}><ExternalLink size={14} /> Regras de créditos</Link>
        </div>
      </Section>
      <Loading q={q} />
      {d && (
        <>
          {!d.paymentsConfigured && <InlineAlert tone="warning">Pagamentos não configurados (Stripe). Nenhuma assinatura paga ou pagamento é simulado: a lista abaixo mostra só o que existe no banco.</InlineAlert>}
          <Section title={`Assinaturas (${d.subscriptions.length})`}>
            {d.subscriptions.length === 0 ? <p className="text-sm text-fg-subtle">Nenhuma assinatura registrada.</p> : (
              <Table label="Assinaturas" head={["Conta", "Plano", "Situação", "Período", "Origem"]}>
                {d.subscriptions.map((s) => <tr key={s.id}><Td>{s.workspace}<span className="block text-xs text-fg-subtle">{s.owner}</span></Td><Td>{s.plan}</Td><Td><Badge tone={s.status === "active" ? "success" : s.status === "past_due" ? "warning" : "neutral"}>{s.status}</Badge>{s.cancelAtPeriodEnd && <span className="block text-xs text-fg-subtle">cancela no fim do período</span>}</Td><Td>{dt(s.periodStart)} a {dt(s.periodEnd)}</Td><Td>{s.provider}</Td></tr>)}
              </Table>
            )}
          </Section>
          <Section title={`Pagamentos (${d.payments.length})`}>
            {d.payments.length === 0 ? <p className="text-sm text-fg-subtle">Nenhum pagamento registrado.</p> : (
              <Table label="Pagamentos" head={["Data", "Usuário", "Descrição", "Valor", "Situação", "Fatura"]}>
                {d.payments.map((p) => <tr key={p.id}><Td>{dtt(p.createdAt)}</Td><Td>{p.user ?? "—"}</Td><Td>{p.description}</Td><Td className="tabular-nums">{money(p.amountCents, p.currency)}</Td><Td><Badge tone={p.status === "paid" ? "success" : p.status === "failed" ? "brand" : "neutral"}>{p.status}</Badge>{p.failureReason && <span className="block text-xs text-fg-subtle">{p.failureReason}</span>}</Td><Td>{p.invoiceNumber ?? "—"}</Td></tr>)}
              </Table>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

/* ======================= 4. Financeiro ======================= */
export function FinanceSection({ Link }: { Link: LinkC }) {
  const [r, setR] = useState<{ from?: string; to?: string }>({});
  const q = useAdmin(["finance", r], () => adminApi.finance(r));
  const f = q.data;
  return (
    <div className="flex flex-col gap-6" data-testid="section-finance">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-fg-muted">Início<Input type="date" className="mt-1 h-9" value={r.from ?? ""} onChange={(e) => setR({ ...r, from: e.target.value || undefined })} aria-label="Início" /></label>
        <label className="text-xs text-fg-muted">Fim<Input type="date" className="mt-1 h-9" value={r.to ?? ""} onChange={(e) => setR({ ...r, to: e.target.value || undefined })} aria-label="Fim" /></label>
        {f && <span className="text-xs text-fg-subtle">Período: {dt(f.from)} a {dt(f.to)}</span>}
        <Link href="/cobranca?aba=config-custos" className={linkBtn}><ExternalLink size={14} /> Lançar custo confirmado (fatura)</Link>
      </div>
      <Loading q={q} />
      {f && (
        <>
          <Section title="1. Receita" description={f.revenue.source}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="finance-revenue">
              <Stat label="Recebido (confirmado)" value={money(f.revenue.paidCents, f.revenue.currency)} />
              <Stat label="Reembolsado" value={money(f.revenue.refundedCents, f.revenue.currency)} />
              <Stat label="Pagamentos" value={nf(f.revenue.payments, 0)} />
            </div>
          </Section>
          <Section title="2. Créditos internos" description="Unidade de consumo da plataforma. Não é dinheiro e não se soma à receita.">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="finance-credits">
              <Stat label="Consumidos" value={nf(f.credits.consumed, 0)} />
              <Stat label="Concedidos (planos, pacotes, ajustes)" value={nf(f.credits.granted, 0)} />
            </div>
            {f.credits.byResource.length > 0 && <BarList title="Consumo por recurso" rows={f.credits.byResource.map((x) => ({ label: x.resource, value: x.credits }))} format={(n) => nf(n, 0)} />}
          </Section>
          <Section title="3. Custos de fornecedores" description="Estimado = consumo medido × tabela de preços. Confirmado = fatura lançada. Os dois nunca são somados.">
            {f.providers.length === 0 ? <p className="text-sm text-fg-subtle">Nenhum consumo de fornecedor no período.</p> : (
              <Table label="Custos de fornecedores" head={["Fornecedor", "Operações", "Estimado (US$)", "Do proprietário", "Confirmado (fatura)"]}>
                {f.providers.map((p) => <tr key={p.provider} data-testid="provider-row"><Td>{p.label}</Td><Td className="tabular-nums">{nf(p.operations, 0)}</Td><Td className="tabular-nums">{usd(p.estimatedUsd)} <Badge tone="outline">estimativa</Badge></Td><Td className="tabular-nums">{usd(p.ownerUsd)}</Td><Td>{p.confirmed.length ? p.confirmed.map((c) => amount(c.amount, c.currency)).join(" + ") : <span className="text-fg-subtle">sem fatura lançada</span>}</Td></tr>)}
              </Table>
            )}
          </Section>
          <Section title="4. Infraestrutura" description="Hospedagem e armazenamento só aparecem quando a fatura é lançada; abaixo, o uso medido localmente.">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3" data-testid="finance-infra">
              <Stat label="Arquivos armazenados" value={`${nf(f.infrastructure.storageMb)} MB`} hint="Soma dos arquivos ativos" />
              <Stat label="Lançamentos de infraestrutura" value={nf(f.infrastructure.confirmed.length, 0)} hint={f.infrastructure.confirmed.map((c) => `${c.provider}: ${amount(c.amount, c.currency)}`).join(" · ") || "Nenhum lançado"} />
              <Stat label="Processamento local" value={nf(f.infrastructure.localProcessing.reduce((s, x) => s + x.operations, 0), 0)} hint="Renderizações, mídia e automações (servidor próprio)" />
            </div>
          </Section>
          <Section title="Estimativas por usuário, projeto e agente" description={f.estimates.note}>
            <div className="grid gap-3 md:grid-cols-3">
              <BarList title="Por usuário" rows={f.estimates.byUser.map((x) => ({ label: x.label, value: x.estimatedUsd }))} format={usd} />
              <BarList title="Por projeto" rows={f.estimates.byProject.map((x) => ({ label: x.label, value: x.estimatedUsd }))} format={usd} />
              <BarList title="Por agente" rows={f.estimates.byAgent.map((x) => ({ label: x.label, value: x.estimatedUsd }))} format={usd} />
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
