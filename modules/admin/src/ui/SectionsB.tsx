"use client";
import { useEffect, useState } from "react";
import { PlatformSettings, type AdminSummaryDTO } from "@seo-master/contracts";
import { Badge, Button, Card, ErrorState, InlineAlert, Input, LoadingState, Textarea, apiRequest, errorMessage } from "@seo-master/ui";
import { Download, ExternalLink, RotateCcw, RotateCw, ShieldCheck } from "@seo-master/ui/icons";
import { adminApi, bytes, confirmationNeeded, dtt, nf, usd, useAdmin, useAdminMutation, type Levels } from "./api";
import { Check, ConfirmAction, Section, Sel, Stat, StateBadge, Table, Td } from "./parts";

type LinkC = (p: { href: string; className?: string; children: React.ReactNode }) => React.ReactElement;
const linkBtn = "inline-flex h-9 items-center gap-2 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-800";
const Loading = ({ q }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) => (
  <>
    {q.isLoading && <LoadingState />}
    {q.isError && <ErrorState title="Não foi possível carregar" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
  </>
);

/* ======================= 5. Agentes e equipes ======================= */
export function AgentsSection() {
  const q = useAdmin(["agents"], adminApi.agents);
  const [filter, setFilter] = useState<{ agent?: string; status?: string }>({});
  const runs = useAdmin(["runs", filter], () => adminApi.runs(filter));
  const [toggle, setToggle] = useState<{ slug: string; name: string; enabled: boolean } | null>(null);
  const [changes, setChanges] = useState<string[] | null>(null);
  const m = useAdminMutation(({ reason, confirm }: { reason: string; confirm: boolean }) => adminApi.agentStatus(toggle!.slug, toggle!.enabled, reason, confirm), () => { setToggle(null); setChanges(null); });
  const ask = (t: { slug: string; name: string; enabled: boolean }) => {
    setToggle(t);
    setChanges(t.enabled ? [`Reativar o agente ${t.name}`] : [`Desativar o agente ${t.name}: novas contratações e execuções ficam bloqueadas para os usuários (o proprietário não é afetado).`]);
  };
  const d = q.data;
  return (
    <div className="flex flex-col gap-6" data-testid="section-agents">
      <Loading q={q} />
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Agentes oficiais" value={nf(d.agents.length, 0)} hint={`${d.agents.filter((a) => !a.enabled).length} desativado(s)`} />
            <Stat label="Agentes personalizados" value={nf(d.custom.total, 0)} hint={`${nf(d.custom.runs30d, 0)} execuções em 30 dias (conteúdo privado)`} />
            <Stat label="Equipes" value={nf(d.teams.total, 0)} hint={`${nf(d.teams.members, 0)} membros`} />
            <Stat label="Workflows" value={nf(d.teams.workflows, 0)} hint={`${nf(d.teams.workflowRuns30d, 0)} execuções em 30 dias`} />
          </div>
          <Section title="Agentes" description="Modelo, ferramentas, integrações, uso e falhas dos últimos 30 dias. Custos são estimados.">
            <Table label="Agentes" head={["Agente", "Modelo e ferramentas", "Uso (30 d)", "Falhas", "Custo estimado", "Situação", ""]}>
              {d.agents.map((a) => (
                <tr key={a.slug} data-testid="agent-row" data-slug={a.slug}>
                  <Td><span className="font-medium">{a.name}</span><span className="block text-xs text-fg-subtle">{a.origin === "system" ? `Sistema · ${a.module}` : "Marketplace"} · {a.role}</span></Td>
                  <Td><span className="font-mono text-xs">{a.model}</span><span className="block text-xs text-fg-subtle">{a.tools.map((t) => `${t.name}${t.status === "planned" ? " (planejada)" : ""}`).join(", ") || "Sem ferramentas"}</span>{a.integrations.length > 0 && <span className="block text-[11px] text-fg-subtle">Integrações: {a.integrations.join(", ")}</span>}</Td>
                  <Td className="tabular-nums">{nf(a.runs30d, 0)} exec.<span className="block text-xs text-fg-subtle">{a.hires} contratações · {a.teamsUsing} equipes · última {dtt(a.lastRunAt)}</span></Td>
                  <Td>{a.failed30d ? <span className="text-warning">{a.failed30d}</span> : "0"}{a.lastError && <span className="block max-w-56 truncate text-[11px] text-fg-subtle" title={a.lastError}>{a.lastError}</span>}</Td>
                  <Td className="tabular-nums">{usd(a.estimatedUsd30d)}</Td>
                  <Td><Badge tone={a.enabled ? "success" : "neutral"} data-testid="agent-enabled">{a.enabled ? "Ativo" : "Desativado"}</Badge></Td>
                  <Td>{a.slug !== "sigma" && <Button size="sm" variant="ghost" onClick={() => ask({ slug: a.slug, name: a.name, enabled: !a.enabled })} data-testid="agent-toggle">{a.enabled ? "Desativar" : "Ativar"}</Button>}</Td>
                </tr>
              ))}
            </Table>
          </Section>
          {d.dependencies.length > 0 && (
            <Section title="Dependências entre agentes" description="Pares de agentes que trabalham juntos em equipes (contagem agregada).">
              <Card padding="md"><ul className="grid gap-1 text-sm md:grid-cols-2">{d.dependencies.map((x) => <li key={`${x.a}-${x.b}`}>{x.a} ↔ {x.b} <span className="text-xs text-fg-subtle">· {x.teams} equipe(s)</span></li>)}</ul></Card>
            </Section>
          )}
        </>
      )}
      <Section title="Histórico de execuções" description="Execuções de agentes oficiais (personalizados ficam de fora por privacidade).">
        <div className="flex flex-wrap gap-2">
          <Sel aria-label="Agente" value={filter.agent ?? ""} onChange={(e) => setFilter({ ...filter, agent: e.target.value || undefined })}><option value="">Todos os agentes</option>{d?.agents.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Sel>
          <Sel aria-label="Situação da execução" value={filter.status ?? ""} onChange={(e) => setFilter({ ...filter, status: e.target.value || undefined })}><option value="">Todas</option><option value="failed">Falhas</option><option value="succeeded">Concluídas</option><option value="running">Em andamento</option><option value="cancelled">Canceladas</option></Sel>
        </div>
        <Loading q={runs} />
        {runs.data && (runs.data.length === 0 ? <p className="text-sm text-fg-subtle">Nenhuma execução.</p> : (
          <Table label="Execuções" head={["Quando", "Agente", "Módulo", "Modelo", "Duração", "Situação", "Custo est."]}>
            {runs.data.map((r) => <tr key={r.id}><Td>{dtt(r.at)}</Td><Td>{r.agentSlug}</Td><Td>{r.module}</Td><Td className="font-mono text-xs">{r.model ?? "—"}</Td><Td>{r.durationMs === null ? "—" : `${nf(r.durationMs / 1000)} s`}</Td><Td><Badge tone={r.status === "failed" ? "brand" : r.status === "succeeded" ? "success" : "neutral"}>{r.status}</Badge>{r.error && <span className="block max-w-64 truncate text-[11px] text-fg-subtle" title={r.error}>{r.errorCode}: {r.error}</span>}</Td><Td className="tabular-nums">{usd(r.costUsd)}</Td></tr>)}
          </Table>
        ))}
      </Section>
      <ConfirmAction
        open={!!toggle}
        onClose={() => { setToggle(null); setChanges(null); }}
        title={toggle?.enabled ? `Ativar ${toggle?.name}?` : `Desativar ${toggle?.name ?? ""}?`}
        changes={changes ?? undefined}
        confirmLabel={toggle?.enabled ? "Ativar" : "Desativar"}
        tone={toggle?.enabled ? "primary" : "danger"}
        reasonRequired={!toggle?.enabled}
        loading={m.isPending}
        error={m.error && !confirmationNeeded(m.error) ? m.error : null}
        onConfirm={(reason) => m.mutate({ reason, confirm: true })}
      />
    </div>
  );
}

/* ======================= 6. Integrações ======================= */
const CATEGORY: Record<string, string> = { ai: "Inteligência artificial", data: "Dados do YouTube", messaging: "Mensagens", payments: "Pagamentos", infrastructure: "Infraestrutura", knowledge: "Base de conhecimento" };
const CAP: Record<string, string> = { text: "texto", reasoning: "raciocínio", vision: "imagens", pdf: "PDF", web_research: "pesquisa web", structured: "JSON", image_generation: "gera imagens", image_edit: "edita imagens", references: "referências", voice_generation: "voz", speech_to_text: "transcrição" };

export function IntegrationsSection() {
  const q = useAdmin(["integrations"], adminApi.integrations);
  const check = useAdminMutation((id: string) => adminApi.check(id));
  const [toggle, setToggle] = useState<{ id: string; name: string; enabled: boolean } | null>(null);
  const m = useAdminMutation(({ reason, confirm }: { reason: string; confirm: boolean }) => adminApi.integrationStatus(toggle!.id, toggle!.enabled, reason, confirm), () => setToggle(null));
  return (
    <div className="flex flex-col gap-4" data-testid="section-integrations">
      <p className="text-xs text-fg-subtle">Cada verificação chama a API oficial do serviço com uma consulta leve (sem gerar conteúdo nem custo). Credenciais ficam no servidor; aqui aparecem só os 4 últimos caracteres. Integrações desativadas não recebem nenhuma chamada.</p>
      <Loading q={q} />
      {check.error && <InlineAlert>{errorMessage(check.error)}</InlineAlert>}
      <div className="grid gap-3 lg:grid-cols-2">
        {(q.data ?? []).map((i) => (
          <Card key={i.id} padding="md" className="flex flex-col gap-2" data-testid="integration" data-id={i.id} data-state={i.state}>
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 font-medium">{i.name}<span className="block text-[11px] font-normal text-fg-subtle">{CATEGORY[i.category] ?? i.category}</span></p>
              <StateBadge s={i.state} />
              {i.configured && i.enabled && <Button size="sm" variant="ghost" leftIcon={<RotateCw size={13} />} loading={check.isPending && check.variables === i.id} onClick={() => check.mutate(i.id)} data-testid="integration-check">Verificar agora</Button>}
              {i.toggleable && <Button size="sm" variant="ghost" onClick={() => setToggle({ id: i.id, name: i.name, enabled: !i.enabled })} data-testid="integration-toggle">{i.enabled ? "Desativar" : "Ativar"}</Button>}
            </div>
            <p className="text-xs text-fg-muted">{i.purpose}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-fg-subtle">API oficial</dt><dd>{i.api}</dd>
              <dt className="text-fg-subtle">Autenticação</dt><dd>{i.auth}</dd>
              <dt className="text-fg-subtle">Credencial</dt><dd className="font-mono" data-testid="integration-credential">{i.credential ?? "—"}</dd>
              <dt className="text-fg-subtle">Última verificação</dt><dd>{i.lastCheck ? `${dtt(i.lastCheck.at)}${i.lastCheck.latencyMs !== null ? ` · ${i.lastCheck.latencyMs} ms` : ""}` : "nunca"}</dd>
              <dt className="text-fg-subtle">Último uso</dt><dd>{dtt(i.lastUsedAt)}</dd>
              <dt className="text-fg-subtle">Uso em 30 dias</dt><dd>{i.usage30d ? `${nf(i.usage30d.operations, 0)} operações${i.usage30d.estimatedUsd !== null ? ` · ${usd(i.usage30d.estimatedUsd)} (estimado)` : ""}` : "—"}{i.providerUnits30d && <span className="block" data-testid="integration-units">{nf(i.providerUnits30d.amount)} {i.providerUnits30d.unit === "manus_credits" ? "créditos Manus (medidos pelo provedor)" : i.providerUnits30d.unit}</span>}</dd>
              {i.circuit && <><dt className="text-fg-subtle">Disjuntor do provedor</dt><dd>{i.circuit.state} · {i.circuit.consecutiveFailures} falhas seguidas</dd></>}
              <dt className="text-fg-subtle">Limites conhecidos</dt><dd>{i.limits}</dd>
              <dt className="text-fg-subtle">Custos conhecidos</dt><dd>{i.costs}</dd>
            </dl>
            {i.models.length > 0 && (
              <ul className="flex flex-col gap-1 rounded-md border border-line p-2 text-[11px]" data-testid="integration-models" aria-label={`Modelos de ${i.name}`}>
                {i.models.map((md) => (
                  <li key={md.id} className="flex flex-wrap items-center gap-1" data-testid="integration-model" data-id={md.id} data-available={md.available}>
                    <span className="font-mono">{md.id}</span>
                    <Badge tone={md.available ? "success" : "outline"}>{md.available ? "disponível" : "indisponível"}</Badge>
                    <span className="text-fg-subtle">{md.capabilities.map((c) => CAP[c] ?? c).join(" · ")}</span>
                    {md.inputPerM !== null && <span className="text-fg-subtle">· {nf(md.inputPerM)}{md.outputPerM !== null ? `/${nf(md.outputPerM)}` : ""} {md.unit}</span>}
                    {md.inputPerM === null && <span className="text-fg-subtle">· {md.unit}</span>}
                  </li>
                ))}
              </ul>
            )}
            {i.lastCheck?.detail && <p className="text-xs">{i.lastCheck.detail}</p>}
            {i.requirements.length > 0 && <p className="text-[11px] text-fg-subtle">Requisitos: {i.requirements.join(", ")}</p>}
            {i.recentErrors.length > 0 && <ul className="text-[11px] text-warning">{i.recentErrors.map((e) => <li key={e.at + e.message}>{dtt(e.at)} — {e.message}</li>)}</ul>}
            <p className="text-[11px] text-fg-subtle">{i.notes}</p>
          </Card>
        ))}
      </div>
      <ConfirmAction
        open={!!toggle}
        onClose={() => setToggle(null)}
        title={toggle?.enabled ? `Ativar ${toggle?.name}?` : `Desativar ${toggle?.name ?? ""}?`}
        changes={toggle ? [toggle.enabled ? `Reativar a integração ${toggle.name}` : `Desativar ${toggle.name}: nenhuma chamada sai para o provedor; agentes e módulos que dependem dele mostram a indisponibilidade (sem troca automática de provedor).`] : undefined}
        confirmLabel={toggle?.enabled ? "Ativar" : "Desativar"}
        tone={toggle?.enabled ? "primary" : "danger"}
        reasonRequired={!toggle?.enabled}
        loading={m.isPending}
        error={m.error && !confirmationNeeded(m.error) ? m.error : null}
        onConfirm={(reason) => m.mutate({ reason, confirm: true })}
      />
    </div>
  );
}

/* ======================= 7. Marketing AI ======================= */
export function MarketingSection({ Link, levels }: { Link: LinkC; levels: Levels }) {
  const q = useAdmin(["mkt-summary"], () => apiRequest<AdminSummaryDTO>("/admin/summary"));
  const s = q.data;
  return (
    <div className="flex flex-col gap-4" data-testid="section-marketing">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">O Marketing AI usa apenas métricas agregadas da plataforma e respeita as permissões do seu nível — não consulta conversas, arquivos ou projetos dos usuários.</p>
        <Link href="/marketing" className={linkBtn}><ExternalLink size={14} /> Abrir Marketing AI</Link>
      </div>
      <Loading q={q} />
      {s && (
        <>
          {!s.aiConfigured && <InlineAlert tone="warning">Nenhum provedor de IA configurado: indicadores funcionam; chat, análises e relatórios ficam indisponíveis.</InlineAlert>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {s.kpis.map((k) => <Stat key={k.key} label={k.label} value={k.value === null ? "—" : nf(k.value)} hint={k.value === null ? k.availability.reason : `Fonte: ${k.source}`} />)}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Ações aguardando aprovação" value={s.counts.pendingActions} />
            <Stat label="Recomendações em aberto" value={s.counts.openRecommendations} />
            <Stat label="Relatórios" value={s.counts.reports} />
            <Stat label="Campanhas" value={s.counts.campaigns} />
            <Stat label="Concorrentes" value={s.counts.competitors} />
          </div>
        </>
      )}
      {!levels.me.permissions.financial && <p className="text-xs text-fg-subtle">Indicadores financeiros do Marketing AI exigem a permissão “financeiro”.</p>}
    </div>
  );
}

/* ======================= 8. Logs e segurança (+ recuperação) ======================= */
export function LogsSection({ levels }: { levels: Levels }) {
  const [tab, setTab] = useState<"incidentes" | "auditoria" | "seguranca" | "recuperacao">("incidentes");
  const tabs = [["incidentes", "Incidentes"], ["auditoria", "Auditoria"], ["seguranca", "Eventos de segurança"], ["recuperacao", "Recuperação e cópias"]] as const;
  return (
    <div className="flex flex-col gap-4" data-testid="section-logs">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Logs">
        {tabs.filter(([id]) => (id === "recuperacao" ? levels.me.permissions.recovery : levels.me.permissions.security)).map(([id, label]) => (
          <Button key={id} size="sm" variant={tab === id ? "secondary" : "ghost"} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>
      {tab === "incidentes" && levels.me.permissions.security && <IncidentsPanel />}
      {tab === "auditoria" && levels.me.permissions.security && <AuditPanel />}
      {tab === "seguranca" && levels.me.permissions.security && <SecurityPanel />}
      {(tab === "recuperacao" || !levels.me.permissions.security) && levels.me.permissions.recovery && <RecoveryPanel owner={levels.me.role === "owner"} />}
    </div>
  );
}

function IncidentsPanel() {
  const [status, setStatus] = useState<"open" | "resolved" | "all">("open");
  const q = useAdmin(["incidents", status], () => adminApi.incidents(status));
  const [resolving, setResolving] = useState<string | null>(null);
  const m = useAdminMutation((resolution: string) => adminApi.resolve(resolving!, resolution), () => setResolving(null));
  return (
    <Section title="Incidentes" description="Erros do sistema, falhas de integração e falhas críticas, agrupados pela mesma assinatura." actions={<Sel aria-label="Situação dos incidentes" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="open">Em aberto</option><option value="resolved">Resolvidos</option><option value="all">Todos</option></Sel>}>
      <Loading q={q} />
      {q.data && (q.data.length === 0 ? <p className="text-sm text-fg-subtle">Nenhum incidente.</p> : (
        <Table label="Incidentes" head={["Gravidade", "Origem", "Mensagem", "Ocorrências", "Última", ""]}>
          {q.data.map((i) => <tr key={i.id} data-testid="incident-row"><Td><Badge tone={i.severity === "critical" ? "brand" : i.severity === "error" ? "warning" : "neutral"}>{i.severity}</Badge></Td><Td className="font-mono text-xs">{i.source}<span className="block">{i.code}</span></Td><Td>{i.message}{i.resolution && <span className="block text-xs text-success">Resolvido por {i.resolvedBy}: {i.resolution}</span>}</Td><Td>{i.occurrences}</Td><Td>{dtt(i.lastAt)}</Td><Td>{i.status === "open" && <Button size="sm" variant="ghost" onClick={() => setResolving(i.id)}>Marcar resolvido</Button>}</Td></tr>)}
        </Table>
      ))}
      <ConfirmAction open={!!resolving} onClose={() => setResolving(null)} title="Marcar incidente como resolvido?" description="Descreva o que foi feito (fica na auditoria)." confirmLabel="Resolver" tone="primary" loading={m.isPending} error={m.error} onConfirm={(r) => m.mutate(r)} />
    </Section>
  );
}

function AuditPanel() {
  const [f, setF] = useState<{ from?: string; to?: string; action?: string; source?: string }>({});
  const q = useAdmin(["audit", f], () => adminApi.audit(f));
  const v = useAdmin(["audit-verify"], adminApi.verify);
  return (
    <Section title="Auditoria" description="Ações administrativas, de cobrança e do Marketing AI. Registros somente de inclusão; os do Admin Panel são encadeados por hash.">
      {v.data && (v.data.ok
        ? <InlineAlert tone="success"><ShieldCheck size={14} className="inline" /> Cadeia íntegra: {v.data.checked} registro(s) verificados.</InlineAlert>
        : <InlineAlert>Cadeia da auditoria quebrada no registro {v.data.brokenAtSeq}: {v.data.reason}</InlineAlert>)}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-fg-muted">De<Input type="date" className="mt-1 h-9" aria-label="De" value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value || undefined })} /></label>
        <label className="text-xs text-fg-muted">Até<Input type="date" className="mt-1 h-9" aria-label="Até" value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value || undefined })} /></label>
        <label className="text-xs text-fg-muted">Ação<Input className="mt-1 h-9" aria-label="Ação" placeholder="ex.: user.suspend" value={f.action ?? ""} onChange={(e) => setF({ ...f, action: e.target.value || undefined })} /></label>
        <label className="text-xs text-fg-muted">Origem<br /><Sel aria-label="Origem" value={f.source ?? ""} onChange={(e) => setF({ ...f, source: e.target.value || undefined })}><option value="">Todas</option><option value="admin">Admin Panel</option><option value="billing">Cobrança</option><option value="marketing">Marketing AI</option></Sel></label>
      </div>
      <Loading q={q} />
      {q.data && (
        <Card padding="md">
          <ul className="flex flex-col gap-1 text-sm" aria-label="Registro de auditoria">
            {q.data.map((a) => (
              <li key={`${a.source}-${a.id}`} className="border-b border-line py-1.5" data-testid="audit-row" data-action={a.action}>
                <div className="flex flex-wrap items-center gap-2"><Badge tone="outline">{a.source}</Badge><span className="font-mono text-[11px] text-fg-subtle">{a.action}</span><span className="min-w-0 flex-1">{a.summary}</span><span className="text-xs text-fg-subtle">{a.actor}{a.actorRole ? ` (${a.actorRole})` : ""} · {dtt(a.at)}</span></div>
                {(a.before != null || a.after != null) && (
                  <details className="mt-1 text-xs"><summary className="cursor-pointer text-fg-subtle">Antes / depois</summary><pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-ink-900 p-2">{JSON.stringify({ antes: a.before, depois: a.after }, null, 2)}</pre></details>
                )}
              </li>
            ))}
            {q.data.length === 0 && <li className="text-fg-subtle">Sem registros.</li>}
          </ul>
        </Card>
      )}
    </Section>
  );
}

function SecurityPanel() {
  const [kind, setKind] = useState("");
  const q = useAdmin(["security", kind], () => adminApi.security(kind || undefined));
  return (
    <Section title="Eventos de segurança" description="Tentativas não autorizadas, contas suspensas e acessos recusados. IPs ficam só como hash." actions={<Sel aria-label="Tipo de evento" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos</option><option value="unauthorized_admin_access">Acesso administrativo negado</option><option value="suspended_access">Acesso de conta suspensa</option><option value="account_suspended">Conta suspensa</option><option value="account_reactivated">Conta reativada</option></Sel>}>
      <Loading q={q} />
      {q.data && (q.data.length === 0 ? <p className="text-sm text-fg-subtle">Nenhum evento.</p> : (
        <Table label="Eventos de segurança" head={["Quando", "Tipo", "Usuário", "Requisição", "Detalhe"]}>
          {q.data.map((e) => <tr key={e.id} data-testid="security-row"><Td>{dtt(e.at)}</Td><Td><Badge tone={e.severity === "critical" ? "brand" : e.severity === "warning" ? "warning" : "neutral"}>{e.kind}</Badge></Td><Td>{e.user ?? "—"}</Td><Td className="font-mono text-xs">{e.method} {e.path} {e.status}</Td><Td className="text-xs">{e.detail}</Td></tr>)}
        </Table>
      ))}
    </Section>
  );
}

function RecoveryPanel({ owner }: { owner: boolean }) {
  const q = useAdmin(["recovery"], adminApi.recovery);
  const run = useAdminMutation((_: void) => adminApi.runRecovery());
  const backup = useAdminMutation((_: void) => adminApi.backup());
  const d = q.data;
  return (
    <Section title="Recuperação após falhas" description="Roda automaticamente no início do servidor (inclusive após queda) e a cada 15 minutos. Fecha execuções presas, devolve reservas de créditos, confere a auditoria, o disco e as configurações.">
      <Loading q={q} />
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Execuções presas" value={d.pending.staleRuns} tone={d.pending.staleRuns ? "warning" : undefined} />
            <Stat label="Reservas vencidas" value={d.pending.expiredHolds} tone={d.pending.expiredHolds ? "warning" : undefined} />
            <Stat label="Incidentes críticos" value={d.pending.openCritical} tone={d.pending.openCritical ? "danger" : undefined} />
            <div className="flex items-center"><Button variant="primary" loading={run.isPending} onClick={() => run.mutate()} data-testid="run-recovery">Executar recuperação agora</Button></div>
          </div>
          {run.error && <InlineAlert>{errorMessage(run.error)}</InlineAlert>}
          <Card padding="md">
            <ul className="flex flex-col gap-2 text-sm" aria-label="Execuções da recuperação">
              {d.runs.map((r) => (
                <li key={r.id} className="border-b border-line pb-2" data-testid="recovery-run">
                  <div className="flex flex-wrap gap-2"><Badge tone={r.ok ? "success" : "brand"}>{r.ok ? "Sem falhas" : "Com falhas"}</Badge><span>{r.trigger === "boot" ? "No início do servidor" : r.trigger === "manual" ? `Manual${r.by ? ` (${r.by})` : ""}` : "Periódica"}</span><span className="text-xs text-fg-subtle">{dtt(r.startedAt)}</span></div>
                  <ul className="mt-1 grid gap-x-4 text-xs md:grid-cols-2">{r.results.map((s) => <li key={s.step} className={s.ok ? "text-fg-muted" : "text-warning"}>{s.ok ? "✓" : "✗"} {s.label}: {s.detail}</li>)}</ul>
                </li>
              ))}
              {d.runs.length === 0 && <li className="text-fg-subtle">Nenhuma execução registrada.</li>}
            </ul>
          </Card>
          <Section title="Cópias de segurança do banco" description={d.backups.restoreInstructions}>
            {!d.backups.supported ? <InlineAlert tone="warning">{d.backups.reason}</InlineAlert> : (
              <>
                <div><Button loading={backup.isPending} onClick={() => backup.mutate()} data-testid="create-backup">Criar cópia agora</Button></div>
                {backup.error && <InlineAlert>{errorMessage(backup.error)}</InlineAlert>}
                <Table label="Cópias de segurança" head={["Criada", "Arquivo", "Tamanho", "SHA-256", "Tipo", ""]}>
                  {d.backups.items.map((b) => <tr key={b.id} data-testid="backup-row"><Td>{dtt(b.createdAt)}</Td><Td className="font-mono text-xs">{b.fileName}</Td><Td>{bytes(b.sizeBytes)}</Td><Td className="font-mono text-[11px]">{b.sha256.slice(0, 16)}…</Td><Td>{b.kind === "manual" ? `Manual${b.by ? ` (${b.by})` : ""}` : "Automática"}</Td><Td>{owner ? <a className="inline-flex items-center gap-1 text-brand hover:underline" href={adminApi.backupUrl(b.id)}><Download size={13} /> Baixar</a> : <span className="text-[11px] text-fg-subtle">download só do proprietário</span>}</Td></tr>)}
                </Table>
              </>
            )}
          </Section>
        </>
      )}
    </Section>
  );
}

/* ======================= 9. Configurações ======================= */
export function SettingsSection() {
  const q = useAdmin(["settings"], adminApi.settings);
  const versions = useAdmin(["settings-versions"], adminApi.versions);
  const [draft, setDraft] = useState<PlatformSettings | null>(null);
  const [pending, setPending] = useState<{ kind: "save" } | { kind: "restore"; version: number } | null>(null);
  const [changes, setChanges] = useState<string[] | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  // Só preenche o formulário com a versão já salva (evita mostrar o cache anterior após salvar/reverter).
  useEffect(() => {
    if (q.data && !draft && (saved === null || q.data.version >= saved)) setDraft(q.data.settings);
  }, [q.data, draft, saved]);
  const save = useAdminMutation(
    ({ reason, confirm }: { reason: string; confirm: boolean }) => (pending?.kind === "restore" ? adminApi.restore(pending.version, reason, confirm) : adminApi.saveSettings(draft!, reason, confirm)),
    (r) => { setSaved(r.version); setPending(null); setChanges(null); setDraft(null); },
  );
  // Primeiro envio sem confirmação: se for crítica, o servidor devolve a lista do que muda.
  const submit = async (kind: { kind: "save" } | { kind: "restore"; version: number }) => {
    setPending(kind);
    setSaved(null);
    try {
      const r = kind.kind === "restore" ? await adminApi.restore(kind.version, "", false) : await adminApi.saveSettings(draft!, "", false);
      setSaved(r.version);
      setPending(null);
      setDraft(null);
      void q.refetch();
      void versions.refetch();
    } catch (e) {
      const c = confirmationNeeded(e);
      if (c) setChanges(c);
      else if (/motivo/i.test(errorMessage(e))) setChanges(kind.kind === "restore" ? [`Reverter para a versão ${kind.version}`] : ["Alteração que exige motivo"]);
      else { setPending(null); save.reset(); setErr(errorMessage(e)); }
    }
  };
  const [err, setErr] = useState<string | null>(null);
  if (q.isLoading || !draft || !q.data) return <Loading q={q} />;
  const set = <K extends keyof PlatformSettings>(k: K, v: Partial<PlatformSettings[K]>) => setDraft({ ...draft, [k]: { ...draft[k], ...v } });
  const toggleIn = (list: string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));
  return (
    <div className="flex flex-col gap-6" data-testid="section-settings">
      <p className="text-xs text-fg-subtle">Versão atual: {q.data.version}. Cada alteração cria uma nova versão (com quem, quando e por quê) e pode ser revertida. Mudanças críticas pedem confirmação.</p>
      {saved && <InlineAlert tone="success">Configurações salvas (versão {saved}).</InlineAlert>}
      {err && <InlineAlert>{err}</InlineAlert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card padding="md" className="flex flex-col gap-3"><h3 className="font-medium">Identidade da plataforma</h3>
          <label className="text-sm">Nome<Input className="mt-1" value={draft.identity.name} onChange={(e) => set("identity", { name: e.target.value })} aria-label="Nome da plataforma" /></label>
          <label className="text-sm">Descrição curta<Input className="mt-1" value={draft.identity.tagline} onChange={(e) => set("identity", { tagline: e.target.value })} aria-label="Descrição curta" /></label>
        </Card>
        <Card padding="md" className="flex flex-col gap-3"><h3 className="font-medium">Manutenção</h3>
          <Check label="Modo de manutenção" hint="Usuários comuns recebem a mensagem abaixo; administradores continuam com acesso." checked={draft.maintenance.enabled} onChange={(v) => set("maintenance", { enabled: v })} />
          <label className="text-sm">Mensagem<Textarea className="mt-1" rows={2} value={draft.maintenance.message} onChange={(e) => set("maintenance", { message: e.target.value })} aria-label="Mensagem de manutenção" /></label>
        </Card>
        <Card padding="md" className="flex flex-col gap-2" data-testid="settings-modules"><h3 className="font-medium">Funcionalidades (módulos)</h3>
          <p className="text-xs text-fg-subtle">Módulos desmarcados ficam bloqueados no servidor para usuários comuns.</p>
          <div className="grid gap-1 sm:grid-cols-2">{q.data.modules.map((m) => <Check key={m.slug} label={m.label} checked={!draft.modules.disabled.includes(m.slug)} onChange={(on) => set("modules", { disabled: toggleIn(draft.modules.disabled, m.slug, !on) })} />)}</div>
        </Card>
        <Card padding="md" className="flex flex-col gap-2" data-testid="settings-agents"><h3 className="font-medium">Agentes</h3>
          <p className="text-xs text-fg-subtle">Agentes desmarcados não podem ser contratados nem executados (o proprietário não é afetado).</p>
          <div className="grid max-h-64 gap-1 overflow-auto sm:grid-cols-2">{q.data.agents.map((a) => <Check key={a.slug} label={a.name} checked={!draft.agents.disabled.includes(a.slug)} onChange={(on) => set("agents", { disabled: toggleIn(draft.agents.disabled, a.slug, !on) })} />)}</div>
        </Card>
        <Card padding="md" className="flex flex-col gap-3"><h3 className="font-medium">Uso e armazenamento</h3>
          <label className="text-sm">Limite por envio de arquivo (MB)<Input type="number" min={1} className="mt-1" value={draft.usage.maxUploadMb} onChange={(e) => set("usage", { maxUploadMb: Number(e.target.value) })} aria-label="Limite por envio" /></label>
          <Check label="Cópias de segurança automáticas" checked={draft.storage.backupsEnabled} onChange={(v) => set("storage", { backupsEnabled: v })} />
          <div className="flex gap-3">
            <label className="text-sm">A cada (horas)<Input type="number" min={1} max={168} className="mt-1" value={draft.storage.backupIntervalHours} onChange={(e) => set("storage", { backupIntervalHours: Number(e.target.value) })} aria-label="Intervalo das cópias" /></label>
            <label className="text-sm">Guardar<Input type="number" min={1} max={60} className="mt-1" value={draft.storage.keepBackups} onChange={(e) => set("storage", { keepBackups: Number(e.target.value) })} aria-label="Cópias guardadas" /></label>
          </div>
        </Card>
        <Card padding="md" className="flex flex-col gap-3"><h3 className="font-medium">Notificações, segurança e integrações</h3>
          <Check label="Avisar administradores sobre falhas críticas" checked={draft.notifications.notifyAdminsOnCritical} onChange={(v) => set("notifications", { notifyAdminsOnCritical: v })} />
          <label className="text-sm">Alerta após N acessos administrativos negados (1 hora)<Input type="number" min={1} max={100} className="mt-1" value={draft.notifications.unauthorizedAlertThreshold} onChange={(e) => set("notifications", { unauthorizedAlertThreshold: Number(e.target.value) })} aria-label="Limite de tentativas" /></label>
          <Check label="Exigir motivo em ações sensíveis" checked={draft.security.requireReason} onChange={(v) => set("security", { requireReason: v })} />
          <label className="text-sm">Verificar integrações a cada (minutos, 0 = desligado)<Input type="number" min={0} max={1440} className="mt-1" value={draft.integrations.autoCheckMinutes} onChange={(e) => set("integrations", { ...draft.integrations, autoCheckMinutes: Number(e.target.value) })} aria-label="Intervalo de verificação" /></label>
        </Card>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void submit({ kind: "save" })} data-testid="save-settings">Salvar configurações</Button>
        <Button variant="ghost" onClick={() => setDraft(q.data!.settings)}>Descartar alterações</Button>
      </div>
      <Section title="Histórico de versões">
        <Loading q={versions} />
        <Table label="Versões" head={["Versão", "Quando", "Por", "Motivo", ""]}>
          {(versions.data ?? []).map((v) => <tr key={v.version} data-testid="settings-version"><Td>{v.version}{v.restoredFrom && <span className="block text-xs text-fg-subtle">reversão da v{v.restoredFrom}</span>}</Td><Td>{dtt(v.at)}</Td><Td>{v.by}</Td><Td>{v.reason || "—"}</Td><Td>{v.version !== q.data!.version && <Button size="sm" variant="ghost" leftIcon={<RotateCcw size={13} />} onClick={() => void submit({ kind: "restore", version: v.version })} data-testid="restore-version">Reverter para esta</Button>}</Td></tr>)}
        </Table>
      </Section>
      <ConfirmAction
        open={!!changes}
        onClose={() => { setChanges(null); setPending(null); }}
        title={pending?.kind === "restore" ? `Reverter para a versão ${pending.version}?` : "Confirmar alteração crítica"}
        description="Afeta todos os usuários da plataforma. O estado anterior fica guardado para reversão."
        changes={changes ?? undefined}
        confirmLabel="Confirmar e salvar"
        reasonRequired={q.data.settings.security.requireReason}
        loading={save.isPending}
        error={save.error}
        onConfirm={(reason) => save.mutate({ reason, confirm: true })}
      />
    </div>
  );
}
