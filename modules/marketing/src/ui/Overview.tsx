"use client";
import { useState } from "react";
import type { MktPeriodInput } from "@seo-master/contracts";
import { BarList, Card, ErrorState, LineChart, LoadingState, SERIES, errorMessage } from "@seo-master/ui";
import { fmtUnit, mktApi, nf, useMkt } from "./api";
import { KpiCard, PeriodBar, Section, periodReady, rangeText } from "./parts";

/** Visão geral: os 14 indicadores com período, comparação e evolução — só valores medidos. */
export function Overview() {
  const [p, setP] = useState<MktPeriodInput>({ preset: "30d" });
  const q = useMkt(["overview", p], () => mktApi.overview(p), { enabled: periodReady(p) });
  const d = q.data;
  const series = (key: string) => d?.kpis.find((k) => k.key === key);
  return (
    <div className="flex flex-col gap-5">
      <PeriodBar p={p} onChange={setP} />
      {q.isLoading && <LoadingState label="Calculando indicadores…" />}
      {q.isError && <ErrorState title="Não foi possível carregar os indicadores" description={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
      {d && (
        <>
          <p className="text-xs text-fg-subtle">{rangeText(d.period)} · comparado com {rangeText(d.previousPeriod)} · usuários, uso e assinaturas contam só workspaces de clientes; o custo de IA inclui o uso interno do Marketing AI.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Indicadores">
            {d.kpis.map((k) => <KpiCard key={k.key} k={k} currency={d.currency} />)}
          </div>
          <Section title="Evolução no período">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {(["activeUsers", "newUsers", "aiCosts"] as const).map((key) => {
                const k = series(key);
                if (!k?.series) return null;
                return <LineChart key={key} title={k.label} subtitle="Por dia" points={k.series.map((s) => ({ t: `${s.date}T12:00:00`, v: s.value }))} format={(n) => fmtUnit(n, k.unit, d.currency)} />;
              })}
            </div>
          </Section>
          {d.dependencies.length > 0 && (
            <Section title="Integrações que faltam">
              <Card padding="md" data-testid="dependencies">
                <ul className="flex flex-col gap-2 text-sm">
                  {d.dependencies.map((x) => (
                    <li key={x.name}>
                      <p className="font-medium">{x.name} <span className="text-xs font-normal text-fg-subtle">({x.status === "missing" ? "não configurado" : "parcial"})</span></p>
                      <p className="text-xs text-fg-muted">{x.detail}</p>
                      <p className="text-xs text-fg-subtle">Afeta: {x.affects.join(", ")}</p>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

/** Painel de comportamento agregado (sem dados individuais). */
export function BehaviorPanel({ p }: { p: MktPeriodInput }) {
  const q = useMkt(["behavior", p], () => mktApi.behavior(p), { enabled: periodReady(p) });
  if (q.isLoading) return <LoadingState label="Agregando uso das funcionalidades…" />;
  if (q.isError) return <ErrorState title="Não foi possível carregar o comportamento" description={errorMessage(q.error)} />;
  const b = q.data!;
  const used = b.features.filter((f) => f.events > 0).sort((x, y) => y.events - x.events);
  const unused = b.features.filter((f) => f.events === 0);
  return (
    <div className="flex flex-col gap-4" data-testid="behavior">
      <p className="text-xs text-fg-subtle">{b.privacy}</p>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <BarList title="Uso por funcionalidade" subtitle={`Registros criados em ${rangeText(b.period)}`} rows={used.map((f) => ({ label: f.smallGroup ? `${f.label} (grupo pequeno)` : f.label, value: f.events }))} format={(n) => (n === null ? "—" : nf(n, 0))} />
        <Card padding="md">
          <p className="text-sm font-medium">Funcionalidades sem uso no período</p>
          <p className="mt-1 text-sm text-fg-muted">{unused.length ? unused.map((f) => f.label).join(", ") : "Todas tiveram uso."}</p>
          <p className="mt-3 text-sm font-medium">Usuários distintos por funcionalidade</p>
          <ul className="mt-1 text-xs text-fg-muted">
            {used.map((f) => <li key={f.module}>{f.label}: {f.users} usuário(s), {f.workspaces} workspace(s){f.deltaPct !== null ? ` · ${f.deltaPct >= 0 ? "+" : ""}${nf(f.deltaPct)}% vs. anterior` : ""}</li>)}
          </ul>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-label="Funis">
        {b.funnels.map((f) => (
          <Card key={f.key} padding="md" data-testid="funnel">
            <p className="text-sm font-medium">{f.label}</p>
            <ol className="mt-2 flex flex-col gap-1.5">
              {f.steps.map((s, i) => {
                const base = f.steps[0]!.count || 1;
                const drop = i > 0 && f.steps[i - 1]!.count > 0 ? Math.round((1 - s.count / f.steps[i - 1]!.count) * 100) : null;
                return (
                  <li key={s.label} className="text-xs">
                    <div className="flex justify-between gap-2"><span className="text-fg-muted">{s.label}</span><span className="tabular-nums">{nf(s.count, 0)}{drop !== null && drop > 0 ? <span className="text-fg-subtle"> (−{drop}%)</span> : null}</span></div>
                    <div className="mt-0.5 h-2 rounded-r-[4px]" style={{ background: SERIES, width: `${Math.max(1, (s.count / base) * 100)}%` }} />
                  </li>
                );
              })}
            </ol>
            <p className="mt-2 text-[11px] text-fg-subtle">{f.note}</p>
          </Card>
        ))}
      </div>
      <Card padding="md">
        <p className="text-sm font-medium">Dificuldades (falhas registradas)</p>
        {b.failures.length === 0 ? <p className="mt-1 text-sm text-fg-subtle">Nenhuma execução registrada no período.</p> : (
          <table className="mt-2 w-full text-left text-xs">
            <thead className="text-fg-subtle"><tr><th className="py-1">Área</th><th>Falhas</th><th>Total</th><th>Taxa</th><th>Erros mais comuns</th></tr></thead>
            <tbody>{b.failures.map((f) => <tr key={f.module} className="border-t border-line"><td className="py-1">{f.label}</td><td className="tabular-nums">{f.failed}</td><td className="tabular-nums">{f.total}</td><td className="tabular-nums">{f.rate === null ? "—" : `${nf(f.rate)}%`}</td><td>{f.topErrors.map((e) => `${e.code} (${e.count})`).join(", ") || "—"}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      <Card padding="md">
        <p className="text-sm font-medium">Retenção por coorte semanal</p>
        {b.retention.cohorts.length === 0 ? <p className="mt-1 text-sm text-fg-subtle">Sem cadastros suficientes no período.</p> : (
          <div className="overflow-x-auto">
            <table className="mt-2 w-full text-left text-xs">
              <thead className="text-fg-subtle"><tr><th className="py-1">Semana de cadastro</th><th>Usuários</th>{b.retention.cohorts[0]!.weeks.map((_, i) => <th key={i}>Sem. {i}</th>)}</tr></thead>
              <tbody>{b.retention.cohorts.map((c) => <tr key={c.cohort} className="border-t border-line"><td className="py-1">{c.cohort}</td><td className="tabular-nums">{c.users}</td>{c.weeks.map((w, i) => <td key={i} className="tabular-nums">{w === null ? "—" : `${nf(w)}%`}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11px] text-fg-subtle">{b.retention.note}</p>
      </Card>
    </div>
  );
}

/** Painel financeiro e operacional (permissão "Dados financeiros"). */
export function FinancialPanel({ p }: { p: MktPeriodInput }) {
  const q = useMkt(["financial", p], () => mktApi.financial(p), { enabled: periodReady(p) });
  if (q.isLoading) return <LoadingState label="Calculando custos…" />;
  if (q.isError) return <ErrorState title="Não foi possível carregar os dados financeiros" description={errorMessage(q.error)} />;
  const f = q.data!;
  const cur = (n: number | null) => fmtUnit(n, "money", f.currency);
  return (
    <div className="flex flex-col gap-4" data-testid="financial">
      <Card padding="md" className="border-warning/40"><p className="text-xs text-warning">{f.disclaimer}</p></Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <Card padding="md">
          <p className="text-xs text-fg-muted">Receita</p>
          <p className="text-xl font-semibold text-fg-subtle">—</p>
          <p className="text-[11px] text-fg-subtle">{f.revenue.availability.reason}</p>
        </Card>
        <Card padding="md">
          <p className="text-xs text-fg-muted">Custo de IA (medido)</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="ai-cost">{fmtUnit(f.aiCosts.total.usd, "usd", f.currency)}</p>
          <p className="text-[11px] text-fg-subtle">{f.aiCosts.total.converted !== null ? `≈ ${cur(f.aiCosts.total.converted)} pela cotação informada · ` : ""}uso interno da administração: {fmtUnit(f.aiCosts.internalUsd, "usd", f.currency)}</p>
        </Card>
        <Card padding="md">
          <p className="text-xs text-fg-muted">Custos operacionais informados</p>
          <p className="text-xl font-semibold tabular-nums">{f.operationalCosts.total === null ? "—" : cur(f.operationalCosts.total)}</p>
          <p className="text-[11px] text-fg-subtle">{f.operationalCosts.availability.reason ?? f.operationalCosts.byCategory.map((c) => `${c.label}: ${cur(c.amount)}`).join(" · ")}</p>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <BarList title="Custo de IA por tipo" subtitle={f.aiCosts.note} rows={f.aiCosts.byCategory.map((c) => ({ label: `${c.label} (${nf(c.calls, 0)} chamadas)`, value: c.usd }))} format={(n) => fmtUnit(n, "usd", f.currency)} />
        <BarList title="Créditos consumidos por plano" subtitle={`Total: ${nf(f.credits.total, 0)} créditos`} rows={f.credits.byPlan.map((c) => ({ label: `${c.label} (${c.workspaces} workspace(s))`, value: c.credits }))} format={(n) => (n === null ? "—" : nf(n, 0))} />
      </div>
      <Card padding="md">
        <p className="text-sm font-medium">Planos: receita de tabela, custo de IA e margem estimada</p>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-left text-xs" aria-label="Margem por plano">
            <thead className="text-fg-subtle"><tr><th className="py-1">Plano</th><th>Workspaces</th><th>Preço de tabela</th><th>Receita estimada</th><th>Custo de IA</th><th>Margem estimada</th><th>Observação</th></tr></thead>
            <tbody>{f.plans.map((x) => <tr key={x.plan} className="border-t border-line"><td className="py-1">{x.label}</td><td className="tabular-nums">{x.workspaces}</td><td className="tabular-nums">{cur(x.listPrice)}</td><td className="tabular-nums">{cur(x.revenueEstimate)}</td><td className="tabular-nums">{fmtUnit(x.aiCost.usd, "usd", f.currency)}{x.aiCost.converted !== null ? ` (${cur(x.aiCost.converted)})` : ""}</td><td className="tabular-nums">{x.marginEstimate === null ? "—" : cur(x.marginEstimate)}</td><td className="text-fg-subtle">{x.note}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <LineChart title="Evolução do custo de IA" subtitle="Últimos 6 meses (US$)" points={f.evolution.map((e) => ({ t: `${e.month}-15T12:00:00`, v: e.aiUsd }))} format={(n) => fmtUnit(n, "usd", f.currency)} />
        <Card padding="md">
          <p className="text-sm font-medium">Desequilíbrios encontrados</p>
          {f.imbalances.length === 0 ? <p className="mt-1 text-sm text-fg-subtle">Nenhum desequilíbrio detectado com os dados disponíveis.</p> : (
            <ul className="mt-2 flex flex-col gap-1.5 text-sm" data-testid="imbalances">{f.imbalances.map((i, n) => <li key={n}><span className={i.severity === "high" ? "text-danger" : i.severity === "medium" ? "text-warning" : "text-fg-subtle"}>●</span> {i.text}</li>)}</ul>
          )}
          <p className="mt-3 text-xs text-fg-subtle">Vídeo/imagem processados localmente: {f.videoProcessing.availability.reason}</p>
        </Card>
      </div>
    </div>
  );
}
