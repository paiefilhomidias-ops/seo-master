"use client";
import { useState } from "react";
import { MKT_ANALYSIS_KINDS, MKT_ANALYSIS_LABEL, MKT_REC_AREA_LABEL, MKT_STRATEGY_FOCUS, MKT_STRATEGY_LABEL, type MktAnalysisKind, type MktPeriodInput } from "@seo-master/contracts";
import { Badge, Button, Card, EmptyState, ErrorState, Field, InlineAlert, LoadingState, Markdown, SegmentedControl, Spinner, Textarea, errorMessage } from "@seo-master/ui";
import { BarChart3 } from "@seo-master/ui/icons";
import { dtt, mktApi, pollList, pollOne, useMkt, useMktMutation } from "./api";
import { BehaviorPanel, FinancialPanel } from "./Overview";
import { FactsList, Findings, PeriodBar, PriorityBadge, Section, Sel, periodReady, rangeText } from "./parts";

type View = "behavior" | "financial" | "ai";

/** Análises: painéis de dados (comportamento e financeiro) e análises da IA com recomendações. */
export function Analyses({ financial }: { financial: boolean }) {
  const [view, setView] = useState<View>("ai");
  const [p, setP] = useState<MktPeriodInput>({ preset: "30d" });
  const opts = [{ value: "ai" as const, label: "Análises da IA" }, { value: "behavior" as const, label: "Comportamento" }, ...(financial ? [{ value: "financial" as const, label: "Financeiro e operacional" }] : [])];
  return (
    <div className="flex flex-col gap-4">
      <div className="max-w-xl"><SegmentedControl label="Tipo de análise" value={view} onChange={setView} options={opts} /></div>
      {view !== "ai" && <PeriodBar p={p} onChange={setP} />}
      {view === "behavior" && <BehaviorPanel p={p} />}
      {view === "financial" && financial && <FinancialPanel p={p} />}
      {view === "ai" && <AiAnalyses financial={financial} />}
    </div>
  );
}

function AiAnalyses({ financial }: { financial: boolean }) {
  const list = useMkt(["analyses"], mktApi.analyses, { poll: pollList });
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<MktAnalysisKind>("strategy");
  const [p, setP] = useState<MktPeriodInput>({ preset: "30d" });
  const [focus, setFocus] = useState<string[]>(["conversion", "retention"]);
  const [question, setQuestion] = useState("");
  const create = useMktMutation(() => mktApi.createAnalysis({ kind, period: p, focus: kind === "strategy" ? (focus as never) : [], question }), (r) => setOpen(r.id));
  const kinds = MKT_ANALYSIS_KINDS.filter((k) => k !== "financial" || financial);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[22rem_1fr]">
      <div className="flex flex-col gap-3">
        <Card padding="md" className="flex flex-col gap-3" data-testid="new-analysis">
          <p className="font-medium">Nova análise</p>
          <Field id="mkt-kind" label="Tipo"><Sel id="mkt-kind" value={kind} onChange={(e) => setKind(e.target.value as MktAnalysisKind)}>{kinds.map((k) => <option key={k} value={k}>{MKT_ANALYSIS_LABEL[k]}</option>)}</Sel></Field>
          <PeriodBar p={p} onChange={setP} />
          {kind === "strategy" && (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 text-xs text-fg-muted">Focos da estratégia</legend>
              {MKT_STRATEGY_FOCUS.map((f) => (
                <label key={f} className="flex items-center gap-2"><input type="checkbox" checked={focus.includes(f)} onChange={(e) => setFocus(e.target.checked ? [...focus, f] : focus.filter((x) => x !== f))} />{MKT_STRATEGY_LABEL[f]}</label>
              ))}
            </fieldset>
          )}
          <Field id="mkt-q" label="Pergunta ou contexto (opcional)"><Textarea id="mkt-q" rows={3} value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={2000} /></Field>
          {create.error && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
          <Button onClick={() => create.mutate(undefined)} loading={create.isPending} disabled={!periodReady(p)}>Gerar análise</Button>
          <p className="text-[11px] text-fg-subtle">A análise usa só indicadores agregados. Afirmações sem dado de apoio aparecem como hipótese.</p>
        </Card>
        <Card padding="sm">
          <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Histórico</p>
          {list.isLoading && <LoadingState />}
          <ul className="flex flex-col gap-0.5" aria-label="Análises">
            {(list.data ?? []).map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => setOpen(a.id)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-ink-850 ${open === a.id ? "bg-ink-850" : ""}`}>
                  {a.status === "running" && <Spinner size={12} />}
                  <span className="min-w-0 flex-1 truncate">{a.title}</span>
                  <span className="shrink-0 text-[11px] text-fg-subtle">{dtt(a.createdAt)}</span>
                </button>
              </li>
            ))}
            {list.data?.length === 0 && <li className="px-2 text-xs text-fg-subtle">Nenhuma análise ainda.</li>}
          </ul>
        </Card>
      </div>
      <div>{open ? <AnalysisView id={open} /> : <EmptyState icon={<BarChart3 size={22} />} title="Escolha ou gere uma análise" description="Comportamento, estratégia, melhorias do produto ou finanças — cada recomendação traz justificativa, impacto esperado e prioridade." />}</div>
    </div>
  );
}

function AnalysisView({ id }: { id: string }) {
  const q = useMkt(["analysis", id], () => mktApi.analysis(id), { poll: pollOne });
  if (q.isLoading) return <LoadingState />;
  if (q.isError) return <ErrorState title="Análise não encontrada" description={errorMessage(q.error)} />;
  const a = q.data!;
  return (
    <Card padding="md" className="flex flex-col gap-4" data-testid="analysis">
      <div>
        <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-semibold">{a.title}</h3><Badge tone="outline">{MKT_ANALYSIS_LABEL[a.kind]}</Badge></div>
        <p className="text-xs text-fg-subtle">{rangeText(a.input.period)} · gerada em {dtt(a.createdAt)}</p>
      </div>
      {a.status === "running" && <div className="flex items-center gap-2 text-sm text-fg-muted"><Spinner size={14} /> Analisando os indicadores…</div>}
      {a.status === "failed" && <InlineAlert>{a.error ?? "A análise falhou."}</InlineAlert>}
      {a.data && (
        <>
          <Markdown>{a.data.analysis.summary}</Markdown>
          <Section title="Constatações"><Findings items={a.data.analysis.findings} facts={a.data.facts} label="Constatações" /></Section>
          {a.data.analysis.recommendations.length > 0 && (
            <Section title="Recomendações">
              <ul className="flex flex-col gap-2">
                {a.data.analysis.recommendations.map((r, i) => (
                  <li key={i} className="rounded-md border border-line p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{r.title}</p><PriorityBadge p={r.priority} /><Badge tone="outline">{MKT_REC_AREA_LABEL[r.area] ?? r.area}</Badge></div>
                    <p className="mt-1 text-fg-muted">{r.rationale}</p>
                    <p className="mt-1 text-xs"><span className="text-fg-subtle">Impacto esperado (hipótese):</span> {r.expectedImpact}</p>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-fg-subtle">As recomendações também aparecem na aba Recomendações para decisão.</p>
            </Section>
          )}
          {(a.data.analysis.dataGaps.length > 0 || a.data.limitations.length > 0) && (
            <Section title="Limitações e dados que faltam">
              <ul className="list-disc pl-5 text-xs text-fg-muted">{[...a.data.limitations, ...a.data.analysis.dataGaps].map((x, i) => <li key={i}>{x}</li>)}</ul>
            </Section>
          )}
          <FactsList facts={a.data.facts} />
        </>
      )}
    </Card>
  );
}
