"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FILTER_LABEL, type AnalyticsReportDTO, type ConnectionDTO, type ContentFilter } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, Field, InlineAlert, LoadingState, Textarea, cn, errorMessage } from "@seo-master/ui";
import { FileDown, Sparkles, Trash2 } from "@seo-master/ui/icons";
import { dt, useConnections, useYtaMutation, ytaApi, type Filters } from "./api";
import { FilterBar, periodReady } from "./parts";

type Finding = { text?: string; hypothesis?: string; howToInvestigate?: string; kind?: string; evidence: string[] };
function Findings({ title, items }: { title: string; items: Finding[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{title}</p>
      <ul className="mt-1 flex flex-col gap-1.5 text-sm" aria-label={title}>
        {items.map((x, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-1.5">
            <Badge tone={x.kind === "fato" ? "success" : "warning"}>{x.kind ?? "hipótese"}</Badge>
            <span>{x.text ?? x.hypothesis}</span>
            {x.howToInvestigate && <span className="block w-full text-xs text-fg-muted">Como investigar: {x.howToInvestigate}</span>}
            {x.evidence.length > 0 && <span className="text-[11px] text-fg-subtle">({x.evidence.join(", ")})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReportView({ r, onDeleted }: { r: AnalyticsReportDTO; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const del = useYtaMutation(() => ytaApi.deleteReport(r.id));
  const a = r.data.analysis;
  return (
    <article className="flex flex-col gap-4" data-testid="report">
      <header>
        <p className="text-xs text-fg-subtle">{dt(r.createdAt, true)} · {FILTER_LABEL[r.content]} · {dt(r.period.from)} a {dt(r.period.to)} (comparado com {dt(r.period.previous.from)} a {dt(r.period.previous.to)})</p>
        <h3 className="mt-1 text-lg font-semibold">{r.title}</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          <a href={ytaApi.reportPdfUrl(r.id)} download className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700"><FileDown size={15} />Baixar PDF</a>
          <a href={ytaApi.reportCsvUrl(r.id)} download className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-ink-700"><FileDown size={15} />Baixar CSV</a>
          <Button variant="ghost" leftIcon={<Trash2 size={15} />} onClick={() => setConfirm(true)}>Excluir</Button>
        </div>
      </header>
      {a && (
        <section className="rounded-lg border border-line bg-ink-900 p-4" aria-label="Análise da IA">
          <h4 className="mb-2 text-sm font-semibold">Análise (fatos e hipóteses)</h4>
          <p className="text-sm">{a.summary}</p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <Findings title="Melhor desempenho" items={a.bestContent} />
            <Findings title="Abaixo do esperado" items={a.underperformers} />
            <Findings title="Formatos" items={a.formats} />
            <Findings title="Evolução do canal" items={a.evolution} />
            <Findings title="Merece atenção" items={a.attention} />
            <Findings title="Oportunidades a investigar" items={a.opportunities} />
          </div>
          <p className="mt-3 text-[11px] text-fg-subtle">Fatos citam os dados numerados abaixo (F1, F2…). Itens sem dado que os sustente aparecem como hipótese. Nada aqui é garantia de resultado.</p>
        </section>
      )}
      <section className="rounded-lg border border-line bg-ink-850 p-4" aria-label="Dados do relatório">
        <h4 className="mb-2 text-sm font-semibold">Dados medidos</h4>
        <ol className="flex flex-col gap-1 text-sm" aria-label="Fatos">{r.data.facts.map((f) => <li key={f.id}><b className="tabular-nums">{f.id}</b> {f.text} <span className="text-[11px] text-fg-subtle">— {f.source}</span></li>)}</ol>
        {r.data.tables.map((t) => (
          <div key={t.title} className="mt-3 overflow-x-auto">
            <p className="text-xs font-medium text-fg-muted">{t.title}</p>
            <table className="mt-1 w-full text-left text-xs" aria-label={t.title}>
              <thead><tr className="text-fg-subtle">{t.columns.map((c) => <th key={c} className="px-2 py-1 font-medium">{c}</th>)}</tr></thead>
              <tbody>{t.rows.map((row, i) => <tr key={i} className="border-t border-line">{row.map((c, j) => <td key={j} className={cn("px-2 py-1", typeof c === "number" && "tabular-nums")}>{c === null ? "—" : typeof c === "number" ? c.toLocaleString("pt-BR") : c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ))}
      </section>
      <section className="rounded-lg border border-line bg-ink-900 p-4" aria-label="Limitações">
        <h4 className="mb-2 text-sm font-semibold">Limitações</h4>
        <ul className="list-disc pl-5 text-xs text-fg-muted">{r.data.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
      </section>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Excluir relatório?" description="O relatório sai do histórico." confirmLabel="Excluir" loading={del.isPending} onConfirm={() => del.mutate(undefined, { onSuccess: () => { setConfirm(false); onDeleted(); } })} />
    </article>
  );
}

/** Relatórios inteligentes por período (um ou mais canais conectados). */
export function ReportsTab({ c }: { c: ConnectionDTO }) {
  const conns = useConnections();
  const list = useQuery({ queryKey: ["yta", "reports", c.id], queryFn: () => ytaApi.reports(c.id) });
  const [f, setF] = useState<Filters>({ period: { preset: "28" }, content: "all" });
  const [focus, setFocus] = useState("");
  const [ids, setIds] = useState<string[]>([c.id]);
  const [open, setOpen] = useState<string | null>(null);
  const create = useYtaMutation(() => ytaApi.createReport({ connectionIds: ids, period: f.period, content: f.content as ContentFilter, focus }));
  const cur = list.data?.find((r) => r.id === open);
  return (
    <div className="flex flex-col gap-4" data-testid="reports">
      <Card padding="md">
        <p className="font-medium">Novo relatório</p>
        <p className="mt-1 text-xs text-fg-muted">Responde: quais vídeos foram melhor, o que ficou abaixo do esperado, quais formatos funcionam, como o canal evoluiu, o que merece atenção e quais oportunidades investigar. Os números são calculados no servidor; a IA (Agent Core, usa créditos) separa fatos de hipóteses.</p>
        <div className="mt-3"><FilterBar f={f} onChange={setF} showPublished={false} /></div>
        {(conns.data ?? []).length > 1 && (
          <fieldset className="mt-3 flex flex-wrap gap-2" aria-label="Canais no relatório">
            {conns.data!.map((x) => <label key={x.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-sm"><input type="checkbox" checked={ids.includes(x.id)} onChange={(e) => setIds(e.target.checked ? [...ids, x.id] : ids.filter((y) => y !== x.id))} />{x.title}</label>)}
          </fieldset>
        )}
        <Field id="rep-focus" label="Pergunta ou foco (opcional)" className="mt-3"><Textarea id="rep-focus" rows={2} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Ex.: os Shorts estão trazendo inscritos?" /></Field>
        <Button className="mt-2" variant="primary" leftIcon={<Sparkles size={15} />} disabled={!ids.length || !periodReady(f.period)} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (r) => setOpen(r.id) })}>Gerar relatório</Button>
        {create.isError && <InlineAlert className="mt-2">{errorMessage(create.error)}</InlineAlert>}
      </Card>
      {list.isLoading ? <LoadingState /> : (list.data ?? []).length === 0 ? <p className="text-sm text-fg-muted">Nenhum relatório ainda.</p> : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label="Relatórios">
          {list.data!.map((r) => <li key={r.id}><button type="button" className={cn("flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-ink-800", open === r.id && "bg-ink-800")} onClick={() => setOpen(open === r.id ? null : r.id)}><span className="font-medium">{r.title}</span><span className="text-xs text-fg-subtle">{dt(r.createdAt, true)} · {FILTER_LABEL[r.content]}</span></button></li>)}
        </ul>
      )}
      {cur && <ReportView r={cur} onDeleted={() => setOpen(null)} />}
    </div>
  );
}
