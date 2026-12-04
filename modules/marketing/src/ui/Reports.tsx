"use client";
import { useState } from "react";
import { MKT_REC_AREA_LABEL, type MktReportDTO } from "@seo-master/contracts";
import { Badge, Button, Card, EmptyState, ErrorState, InlineAlert, Input, LoadingState, Markdown, SegmentedControl, Spinner, errorMessage } from "@seo-master/ui";
import { Download, FileText } from "@seo-master/ui/icons";
import { dtt, mktApi, pollList, pollOne, useMkt, useMktMutation } from "./api";
import { FactsList, Findings, KpiCard, PriorityBadge, Section, rangeText } from "./parts";

const KIND: Record<MktReportDTO["kind"], string> = { daily: "Diário", weekly: "Semanal", monthly: "Mensal", custom: "Personalizado" };

export function Reports() {
  const list = useMkt(["reports"], mktApi.reports, { poll: pollList });
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<MktReportDTO["kind"]>("weekly");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const create = useMktMutation(() => mktApi.createReport(kind === "custom" ? { kind, from, to } : { kind }), (r) => r.id && setOpen(r.id));
  const ok = kind !== "custom" || (from && to && from <= to);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[22rem_1fr]">
      <div className="flex flex-col gap-3">
        <Card padding="md" className="flex flex-col gap-3" data-testid="new-report">
          <p className="font-medium">Gerar relatório</p>
          <SegmentedControl label="Tipo" value={kind} onChange={setKind} options={(["daily", "weekly", "monthly", "custom"] as const).map((v) => ({ value: v, label: KIND[v] }))} />
          {kind === "custom" && (
            <div className="flex items-end gap-2">
              <label className="text-xs text-fg-muted">Início<Input type="date" aria-label="Início do relatório" className="mt-1 h-9" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="text-xs text-fg-muted">Fim<Input type="date" aria-label="Fim do relatório" className="mt-1 h-9" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
          )}
          <p className="text-[11px] text-fg-subtle">Diário = ontem; semanal = últimos 7 dias completos; mensal = mês anterior. Relatórios automáticos são configurados em Configurações.</p>
          {create.error && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
          <Button onClick={() => create.mutate(undefined)} loading={create.isPending} disabled={!ok}>Gerar</Button>
        </Card>
        <Card padding="sm">
          <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Histórico</p>
          {list.isLoading && <LoadingState />}
          <ul className="flex flex-col gap-0.5" aria-label="Relatórios">
            {(list.data ?? []).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpen(r.id)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-ink-850 ${open === r.id ? "bg-ink-850" : ""}`}>
                  {r.status === "running" && <Spinner size={12} />}
                  <span className="min-w-0 flex-1 truncate">{r.title}</span>
                  {r.automatic && <Badge tone="outline">Automático</Badge>}
                </button>
              </li>
            ))}
            {list.data?.length === 0 && <li className="px-2 text-xs text-fg-subtle">Nenhum relatório ainda.</li>}
          </ul>
        </Card>
      </div>
      <div>{open ? <ReportView id={open} /> : <EmptyState icon={<FileText size={22} />} title="Escolha ou gere um relatório" description="Resumo, indicadores, mudanças, oportunidades, problemas, recomendações e prioridades — exportável em Markdown e CSV." />}</div>
    </div>
  );
}

function ReportView({ id }: { id: string }) {
  const q = useMkt(["report", id], () => mktApi.report(id), { poll: pollOne });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState title="Relatório não encontrado" description={errorMessage(q.error)} />;
  const r = q.data!;
  const a = r.data?.analysis;
  return (
    <Card padding="md" className="flex flex-col gap-4" data-testid="report">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">{r.title}</h3>
        <Badge tone="outline">{KIND[r.kind]}</Badge>
        {r.automatic && <Badge tone="outline">Automático</Badge>}
        {r.status === "done" && (
          <div className="ml-auto flex gap-2">
            <a href={mktApi.exportUrl(r.id, "md")} download className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-xs hover:bg-ink-800"><Download size={13} /> Markdown</a>
            <a href={mktApi.exportUrl(r.id, "csv")} download className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-xs hover:bg-ink-800"><Download size={13} /> CSV</a>
          </div>
        )}
      </div>
      <p className="-mt-3 text-xs text-fg-subtle">{rangeText(r.period)} · gerado em {dtt(r.createdAt)}</p>
      {r.status === "running" && <div className="flex items-center gap-2 text-sm text-fg-muted"><Spinner size={14} /> Gerando o relatório…</div>}
      {r.status === "failed" && <InlineAlert>{r.error ?? "O relatório falhou."}</InlineAlert>}
      {r.data && a && (
        <>
          <Markdown>{a.summary}</Markdown>
          <Section title="Indicadores">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{r.data.kpis.map((k) => <KpiCard key={k.key} k={k} currency={r.data!.currency} />)}</div>
          </Section>
          {a.highlights.length > 0 && <Section title="Destaques"><Findings items={a.highlights} facts={r.data.facts} label="Destaques" /></Section>}
          {a.changes.length > 0 && <Section title="Mudanças relevantes"><Findings items={a.changes} facts={r.data.facts} label="Mudanças" /></Section>}
          {a.opportunities.length > 0 && <Section title="Oportunidades"><Findings items={a.opportunities} facts={r.data.facts} label="Oportunidades" /></Section>}
          {a.problems.length > 0 && <Section title="Problemas"><Findings items={a.problems} facts={r.data.facts} label="Problemas" /></Section>}
          {a.recommendations.length > 0 && (
            <Section title="Recomendações">
              <ul className="flex flex-col gap-2">{a.recommendations.map((x, i) => <li key={i} className="rounded-md border border-line p-3 text-sm"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{x.title}</p><PriorityBadge p={x.priority} /><Badge tone="outline">{MKT_REC_AREA_LABEL[x.area] ?? x.area}</Badge></div><p className="mt-1 text-fg-muted">{x.rationale}</p><p className="mt-1 text-xs"><span className="text-fg-subtle">Impacto esperado (hipótese):</span> {x.expectedImpact}</p></li>)}</ul>
            </Section>
          )}
          {a.priorities.length > 0 && <Section title="Prioridades"><ol className="list-decimal pl-5 text-sm">{a.priorities.map((p, i) => <li key={i}>{p}</li>)}</ol></Section>}
          {r.data.limitations.length > 0 && <Section title="Limitações"><ul className="list-disc pl-5 text-xs text-fg-muted">{r.data.limitations.map((x, i) => <li key={i}>{x}</li>)}</ul></Section>}
          <FactsList facts={r.data.facts} />
        </>
      )}
    </Card>
  );
}
