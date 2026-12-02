"use client";
import type { Availability, ContentFilter, KpiDTO, PeriodInput } from "@seo-master/contracts";
import { FILTER_LABEL } from "@seo-master/contracts";
import { Badge, Input, SegmentedControl, Sparkline, Tooltip, cn } from "@seo-master/ui";
import { Info, Minus, TrendingDown, TrendingUp } from "@seo-master/ui/icons";
import { dt, fmtUnit, nf, pctText, type Filters } from "./api";

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn("h-9 w-full rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />;

const AV_LABEL: Record<Availability["status"], string> = { available: "Disponível", partial: "Cobertura parcial", no_permission: "Sem permissão", not_monetized: "Indisponível no canal", pending: "Aguardando", not_covered: "Fora da cobertura", not_applicable: "Não se aplica", no_data: "Sem dados" };
export function AvailabilityBadge({ a }: { a: Availability }) {
  const tone = a.status === "available" ? "success" : a.status === "partial" || a.status === "pending" ? "warning" : "neutral";
  return <Badge tone={tone}>{AV_LABEL[a.status]}</Badge>;
}

/** Cartão de indicador: valor, comparação com o período anterior, tendência, explicação, fonte e disponibilidade. */
export function KpiCard({ k, currency, period, selected, onSelect }: { k: KpiDTO; currency: string; period: { from: string; to: string }; selected?: boolean; onSelect?: () => void }) {
  const ok = k.availability.status === "available" || k.availability.status === "partial";
  const good = k.deltaAbs === null || k.deltaAbs === 0 ? null : (k.deltaAbs > 0) === k.higherIsBetter;
  const Icon = k.deltaAbs === null || k.deltaAbs === 0 ? Minus : k.deltaAbs > 0 ? TrendingUp : TrendingDown;
  return (
    <div
      role={onSelect ? "button" : undefined} tabIndex={onSelect ? 0 : undefined} aria-pressed={onSelect ? selected : undefined}
      onClick={onSelect} onKeyDown={(e) => onSelect && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect())}
      data-testid="kpi" data-key={k.key} data-status={k.availability.status}
      className={cn("flex min-w-0 flex-col gap-1 rounded-lg border bg-ink-850 p-3 text-left transition-colors", onSelect && "cursor-pointer hover:bg-ink-800", selected ? "border-brand-line" : "border-line")}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-fg-muted">{k.label}</p>
        <Tooltip content={<span className="block max-w-64">{k.description} Fonte: {k.sourceLabel}. {k.freshness}.{k.note ? ` ${k.note}` : ""}</span>}>
          <span className="text-fg-subtle" aria-label={`Sobre ${k.label}`}><Info size={13} /></span>
        </Tooltip>
      </div>
      {ok ? (
        <>
          <p className="text-xl font-semibold tabular-nums">{fmtUnit(k.value, k.unit, currency)}</p>
          <p className={cn("flex items-center gap-1 text-xs tabular-nums", good === null ? "text-fg-subtle" : good ? "text-success" : "text-danger")}>
            <Icon size={13} aria-hidden="true" />
            <span>{pctText(k.deltaPct)}</span>
            <span className="text-fg-subtle">({k.deltaAbs === null ? "—" : `${k.deltaAbs >= 0 ? "+" : ""}${fmtUnit(k.deltaAbs, k.unit, currency)}`} vs. anterior: {fmtUnit(k.previous, k.unit, currency)})</span>
          </p>
          <Sparkline values={k.series.map((s) => s.value)} className="mt-1" />
          {k.availability.status === "partial" && <p className="text-[11px] text-warning">{k.availability.reason}</p>}
        </>
      ) : (
        <>
          <p className="text-xl font-semibold text-fg-subtle">—</p>
          <div className="flex flex-wrap items-center gap-1"><AvailabilityBadge a={k.availability} /></div>
          <p className="text-[11px] text-fg-subtle">{k.availability.reason}</p>
        </>
      )}
      <p className="mt-auto pt-1 text-[11px] text-fg-subtle">{dt(period.from)} a {dt(period.to)} · {k.sourceLabel}</p>
    </div>
  );
}

const PRESET_LABEL: Record<string, string> = { "7": "7 dias", "28": "28 dias", "90": "90 dias", "365": "365 dias", custom: "Personalizado" };
/** Filtros compartilhados: período, tipo de conteúdo e data de publicação. */
export function FilterBar({ f, onChange, showContent = true, showPublished = true }: { f: Filters; onChange: (f: Filters) => void; showContent?: boolean; showPublished?: boolean }) {
  const setPeriod = (p: Partial<PeriodInput>) => onChange({ ...f, period: { ...f.period, ...p } as PeriodInput });
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-ink-900 p-3" data-testid="filters">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 w-full sm:w-auto sm:min-w-[26rem]">
          <SegmentedControl label="Período" value={f.period.preset} onChange={(v) => setPeriod({ preset: v })} options={(["7", "28", "90", "365", "custom"] as const).map((v) => ({ value: v, label: PRESET_LABEL[v]! }))} />
        </div>
        {f.period.preset === "custom" && (
          <div className="flex items-end gap-2">
            <label className="text-xs text-fg-muted">Início<Input type="date" aria-label="Início do período" className="mt-1 h-9" value={f.period.from ?? ""} onChange={(e) => setPeriod({ from: e.target.value })} /></label>
            <label className="text-xs text-fg-muted">Fim<Input type="date" aria-label="Fim do período" className="mt-1 h-9" value={f.period.to ?? ""} onChange={(e) => setPeriod({ to: e.target.value })} /></label>
          </div>
        )}
        {showContent && (
          <div className="min-w-0 w-full sm:w-auto sm:min-w-[26rem]">
            <SegmentedControl label="Tipo de conteúdo" value={f.content} onChange={(v) => onChange({ ...f, content: v as ContentFilter })} options={(["all", "long", "shorts", "live"] as const).map((v) => ({ value: v, label: FILTER_LABEL[v] }))} />
          </div>
        )}
        {showPublished && (
          <div className="flex items-end gap-2">
            <label className="text-xs text-fg-muted">Publicados de<Input type="date" aria-label="Publicados a partir de" className="mt-1 h-9" value={f.publishedFrom ?? ""} onChange={(e) => onChange({ ...f, publishedFrom: e.target.value || undefined })} /></label>
            <label className="text-xs text-fg-muted">até<Input type="date" aria-label="Publicados até" className="mt-1 h-9" value={f.publishedTo ?? ""} onChange={(e) => onChange({ ...f, publishedTo: e.target.value || undefined })} /></label>
          </div>
        )}
      </div>
      {f.period.preset === "custom" && (!f.period.from || !f.period.to || f.period.from > f.period.to) && <p className="text-xs text-warning">Escolha o início e o fim do período personalizado.</p>}
    </div>
  );
}
export const periodReady = (p: PeriodInput) => p.preset !== "custom" || Boolean(p.from && p.to && p.from <= p.to);

export const DeltaCell = ({ abs, pct, unit, currency }: { abs: number | null; pct: number | null; unit: string; currency?: string }) => (
  <span className={cn("tabular-nums", abs === null || abs === 0 ? "text-fg-subtle" : abs > 0 ? "text-success" : "text-danger")}>
    {abs === null ? "—" : `${abs >= 0 ? "+" : ""}${fmtUnit(abs, unit, currency)}`} <span className="text-fg-subtle">({pctText(pct)})</span>
  </span>
);
export { nf };
