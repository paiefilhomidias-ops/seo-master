"use client";
import type { ReactNode } from "react";
import type { MktAvailability, MktFact, MktKpiDTO, MktPeriodInput } from "@seo-master/contracts";
import { Badge, Input, SegmentedControl, Sparkline, Tooltip, cn } from "@seo-master/ui";
import { Info, Minus, TrendingDown, TrendingUp } from "@seo-master/ui/icons";
import { dt, fmtUnit, pct } from "./api";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

const AV: Record<MktAvailability["status"], string> = { available: "Disponível", partial: "Cobertura parcial", unavailable: "Indisponível" };
export const AvailabilityBadge = ({ a }: { a: MktAvailability }) => <Badge tone={a.status === "available" ? "success" : a.status === "partial" ? "warning" : "neutral"}>{AV[a.status]}</Badge>;

/** Para estes indicadores, subir é ruim. */
const LOWER_IS_BETTER = new Set(["cancellations", "aiCosts", "operationalCosts"]);

/** Cartão de indicador: valor real, comparação, evolução, fonte e disponibilidade (sem valor inventado). */
export function KpiCard({ k, currency }: { k: MktKpiDTO; currency: string }) {
  const ok = k.availability.status !== "unavailable" && k.value !== null;
  const delta = k.deltaPct;
  const good = delta === null || delta === 0 ? null : (delta > 0) !== LOWER_IS_BETTER.has(k.key);
  const Icon = delta === null || delta === 0 ? Minus : delta > 0 ? TrendingUp : TrendingDown;
  return (
    <div data-testid="kpi" data-key={k.key} data-status={k.availability.status} className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-ink-850 p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-fg-muted">{k.label}</p>
        <Tooltip content={<span className="block max-w-64">Fonte: {k.source}.{k.note ? ` ${k.note}` : ""}</span>}>
          <span className="text-fg-subtle" aria-label={`Sobre ${k.label}`}><Info size={13} /></span>
        </Tooltip>
      </div>
      {ok ? (
        <>
          <p className="text-xl font-semibold tabular-nums">{fmtUnit(k.value, k.unit, currency)}</p>
          <p className={cn("flex items-center gap-1 text-xs tabular-nums", good === null ? "text-fg-subtle" : good ? "text-success" : "text-danger")}>
            <Icon size={13} aria-hidden="true" />
            <span>{pct(delta)}</span>
            <span className="text-fg-subtle">(anterior: {fmtUnit(k.previous, k.unit, currency)})</span>
          </p>
          {k.series && k.series.length > 1 && <Sparkline values={k.series.map((s) => s.value)} className="mt-1" />}
          {k.availability.status === "partial" && <p className="text-[11px] text-warning">{k.availability.reason}</p>}
        </>
      ) : (
        <>
          <p className="text-xl font-semibold text-fg-subtle">—</p>
          <div><AvailabilityBadge a={k.availability} /></div>
          <p className="text-[11px] text-fg-subtle">{k.availability.reason}</p>
        </>
      )}
    </div>
  );
}

const PRESETS: { value: MktPeriodInput["preset"]; label: string }[] = [
  { value: "7d", label: "7 dias" }, { value: "30d", label: "30 dias" }, { value: "90d", label: "90 dias" }, { value: "month", label: "Este mês" }, { value: "prev_month", label: "Mês passado" }, { value: "custom", label: "Personalizado" },
];
export function PeriodBar({ p, onChange, extra }: { p: MktPeriodInput; onChange: (p: MktPeriodInput) => void; extra?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-ink-900 p-3" data-testid="period">
      <div className="hidden min-w-[30rem] md:block"><SegmentedControl label="Período" value={p.preset} onChange={(v) => onChange({ ...p, preset: v })} options={PRESETS} /></div>
      <label className="w-full text-xs text-fg-muted md:hidden">Período
        <Sel className="mt-1" value={p.preset} onChange={(e) => onChange({ ...p, preset: e.target.value as MktPeriodInput["preset"] })}>{PRESETS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Sel>
      </label>
      {p.preset === "custom" && (
        <div className="flex items-end gap-2">
          <label className="text-xs text-fg-muted">Início<Input type="date" aria-label="Início do período" className="mt-1 h-9" value={p.from ?? ""} onChange={(e) => onChange({ ...p, from: e.target.value })} /></label>
          <label className="text-xs text-fg-muted">Fim<Input type="date" aria-label="Fim do período" className="mt-1 h-9" value={p.to ?? ""} onChange={(e) => onChange({ ...p, to: e.target.value })} /></label>
        </div>
      )}
      {extra}
    </div>
  );
}
export const periodReady = (p: MktPeriodInput) => p.preset !== "custom" || Boolean(p.from && p.to && p.from <= p.to);
export const rangeText = (r: { from: string; to: string }) => `${dt(r.from)} a ${dt(r.to)}`;

export const PRIORITY: Record<string, { label: string; tone: "brand" | "warning" | "outline" }> = { high: { label: "Prioridade alta", tone: "brand" }, medium: { label: "Prioridade média", tone: "warning" }, low: { label: "Prioridade baixa", tone: "outline" } };
export const PriorityBadge = ({ p }: { p: string }) => <Badge tone={PRIORITY[p]?.tone ?? "outline"}>{PRIORITY[p]?.label ?? p}</Badge>;

/** Fato (com evidência conferida no servidor) × hipótese. */
export const KindBadge = ({ kind }: { kind: string }) => <Badge tone={kind === "fato" || kind === "verificado" ? "success" : "outline"}>{kind === "fato" ? "Fato" : kind === "verificado" ? "Verificado" : "Hipótese"}</Badge>;
export function Findings({ items, facts, label }: { items: { text: string; kind: string; evidence: string[] }[]; facts?: MktFact[]; label: string }) {
  if (!items.length) return null;
  const f = (id: string) => facts?.find((x) => x.id === id);
  return (
    <ul className="flex flex-col gap-1.5 text-sm" aria-label={label}>
      {items.map((x, i) => (
        <li key={i} className="flex flex-wrap items-start gap-2" data-kind={x.kind}>
          <KindBadge kind={x.kind} />
          <span className="min-w-0 flex-1">{x.text}</span>
          {x.evidence.map((e) => (
            <Tooltip key={e} content={<span className="block max-w-72">{f(e)?.text ?? e}{f(e) ? ` (fonte: ${f(e)!.source})` : ""}</span>}>
              <span className="rounded bg-ink-800 px-1 font-mono text-[11px] text-fg-subtle">{e}</span>
            </Tooltip>
          ))}
        </li>
      ))}
    </ul>
  );
}

export function FactsList({ facts }: { facts: MktFact[] }) {
  if (!facts.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-fg-subtle">Dados usados ({facts.length} fatos agregados)</summary>
      <ul className="mt-1 flex flex-col gap-0.5" aria-label="Fatos usados">
        {facts.map((f) => <li key={f.id}><span className="font-mono text-fg-subtle">{f.id}</span> {f.text} <span className="text-fg-subtle">· {f.source}</span></li>)}
      </ul>
    </details>
  );
}

export const Section = ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{actions}</div>
    {children}
  </section>
);
