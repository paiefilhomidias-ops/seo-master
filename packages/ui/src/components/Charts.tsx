"use client";
import { useState, type ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * Gráficos do Design System (SVG/HTML, sem biblioteca externa): uma métrica por gráfico,
 * marcas finas, dica ao passar o mouse e tabela sempre disponível.
 * Série única em azul validado para fundo escuro; destaque × demais em cinza neutro.
 */
export const SERIES = "#338ced";
export const MUTED = "#6b6b6b";

/** Alterna entre gráfico e tabela (a tabela está sempre disponível). */
export function ChartFrame({ title, subtitle, table, children, legend }: { title: string; subtitle?: string; table: ReactNode; children: ReactNode; legend?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="min-w-0 rounded-lg border border-line bg-ink-850 p-4" aria-label={title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <figcaption>
          <p className="text-sm font-medium">{title}</p>
          {subtitle && <p className="text-xs text-fg-subtle">{subtitle}</p>}
        </figcaption>
        <button type="button" className="rounded-md px-2 py-1 text-xs text-fg-muted hover:bg-ink-700 hover:text-fg" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
          {asTable ? "Ver gráfico" : "Ver tabela"}
        </button>
      </div>
      {legend && !asTable && <div className="mt-2 flex flex-wrap gap-3 text-xs text-fg-muted">{legend}</div>}
      <div className="mt-3">{asTable ? <div className="overflow-x-auto">{table}</div> : children}</div>
    </figure>
  );
}
export const LegendItem = ({ color, label }: { color: string; label: string }) => (
  <span className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />{label}</span>
);

export function DataTable({ head, rows, label }: { head: string[]; rows: (string | number)[][]; label: string }) {
  return (
    <table className="w-full text-left text-xs" aria-label={label}>
      <thead><tr className="text-fg-subtle">{head.map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((c, j) => <td key={j} className={cn("px-2 py-1.5", j > 0 && "tabular-nums")}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

/** Barras horizontais (uma métrica). Valor nulo = "não público", sem barra. */
export function BarList({ title, subtitle, rows, format, highlightLabel }: { title: string; subtitle?: string; rows: { label: string; value: number | null; highlight?: boolean }[]; format: (n: number | null) => string; highlightLabel?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value ?? 0));
  const [hover, setHover] = useState<number | null>(null);
  const hasHi = rows.some((r) => r.highlight);
  return (
    <ChartFrame title={title} subtitle={subtitle} legend={hasHi ? <><LegendItem color={SERIES} label={highlightLabel ?? "Seu canal"} /><LegendItem color={MUTED} label="Concorrentes" /></> : undefined} table={<DataTable label={title} head={["Canal", title]} rows={rows.map((r) => [r.label, r.value === null ? "não público" : format(r.value)])} />}>
      <ul className="flex flex-col gap-2.5">
        {rows.map((r, i) => (
          <li key={r.label + i} className="relative" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate text-fg-muted">{r.label}</span>
              <span className="shrink-0 tabular-nums text-fg">{r.value === null ? "não público" : format(r.value)}</span>
            </div>
            <div className="mt-1 h-3 w-full">
              {r.value !== null && <div className="h-3 rounded-r-[4px] transition-opacity" style={{ width: `${Math.max(1, (r.value / max) * 100)}%`, background: !hasHi || r.highlight ? SERIES : MUTED, opacity: hover === null || hover === i ? 1 : 0.55 }} />}
            </div>
            {hover === i && r.value !== null && (
              <div role="tooltip" className="pointer-events-none absolute right-0 -top-7 z-10 rounded-md border border-line-strong bg-ink-800 px-2 py-1 text-xs shadow-md">{r.label}: {format(r.value)}</div>
            )}
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}

/** Linha (uma série no tempo) com marcador e dica ao passar o mouse. */
/** xKind "time": t é data/hora ISO; "ratio": t é uma posição 0–1 (ex.: ponto do vídeo), exibida em %. */
export function LineChart({ title, subtitle, points, format, height = 160, xKind = "time" }: { title: string; subtitle?: string; points: { t: string; v: number | null }[]; format: (n: number | null) => string; height?: number; xKind?: "time" | "ratio" }) {
  const xOf = (t: string) => (xKind === "ratio" ? Number(t) : new Date(t).getTime());
  const xLabel = (x: number, long = false) => (xKind === "ratio" ? `${Math.round(x * 100)}%` : long ? new Date(x).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : new Date(x).toLocaleDateString("pt-BR"));
  const pts = points.filter((p): p is { t: string; v: number } => p.v !== null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = height, L = 8, R = 8, T = 12, B = 22;
  const table = <DataTable label={title} head={[xKind === "ratio" ? "Posição" : "Data", title]} rows={points.map((p) => [xLabel(xOf(p.t), true), p.v === null ? "sem dado" : format(p.v)])} />;
  if (pts.length < 2) {
    return (
      <ChartFrame title={title} subtitle={subtitle} table={table}>
        <p className="py-6 text-center text-xs text-fg-subtle">{pts.length ? "Só um ponto até agora: a evolução aparece a partir do segundo." : "Sem dados para este gráfico."}</p>
      </ChartFrame>
    );
  }
  const xs = pts.map((p) => xOf(p.t));
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const vs = pts.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.1;
  lo -= pad; hi += pad;
  const X = (t: number) => L + ((t - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(xs[i]!).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  const h = hover === null ? null : pts[hover]!;
  return (
    <ChartFrame title={title} subtitle={subtitle} table={table}>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }} role="img" aria-label={`${title}: de ${format(pts[0]!.v)} a ${format(pts.at(-1)!.v)}`}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const mx = ((e.clientX - r.left) / r.width) * W;
            let best = 0;
            xs.forEach((t, i) => { if (Math.abs(X(t) - mx) < Math.abs(X(xs[best]!) - mx)) best = i; });
            setHover(best);
          }}>
          <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="#ffffff24" strokeWidth={1} />
          {hover !== null && <line x1={X(xs[hover]!)} x2={X(xs[hover]!)} y1={T} y2={H - B} stroke="#ffffff33" strokeWidth={1} />}
          <path d={d} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {pts.map((p, i) => <circle key={i} cx={X(xs[i]!)} cy={Y(p.v)} r={hover === i ? 5 : 4} fill={SERIES} stroke="#1c1c1c" strokeWidth={2} />)}
          <text x={L} y={H - 6} fontSize={11} fill="#8f8f8f">{xLabel(x0)}</text>
          <text x={W - R} y={H - 6} fontSize={11} fill="#8f8f8f" textAnchor="end">{xLabel(x1)}</text>
        </svg>
        {h && (
          <div role="tooltip" className="pointer-events-none absolute top-0 z-10 rounded-md border border-line-strong bg-ink-800 px-2 py-1 text-xs shadow-md" style={{ left: `min(calc(${(X(xs[hover!]!) / W) * 100}% + 8px), calc(100% - 9rem))` }}>
            <p className="text-fg-subtle">{xLabel(xOf(h.t), true)}</p>
            <p className="tabular-nums">{format(h.v)}</p>
          </div>
        )}
      </div>
    </ChartFrame>
  );
}

/** Colunas pequenas (ex.: vídeos por dia da semana). */
export function Columns({ title, subtitle, data }: { title: string; subtitle?: string; data: { label: string; value: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <ChartFrame title={title} subtitle={subtitle} table={<DataTable label={title} head={["", title]} rows={data.map((d) => [d.label, d.value])} />}>
      <div className="flex h-28 items-end gap-2" role="img" aria-label={`${title}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
        {data.map((d, i) => (
          <div key={d.label} className="relative flex h-full flex-1 flex-col items-center justify-end gap-1" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            {hover === i && <div role="tooltip" className="absolute -top-1 z-10 rounded-md border border-line-strong bg-ink-800 px-1.5 py-0.5 text-xs">{d.value}</div>}
            <div className="w-full max-w-6 rounded-t-[4px]" style={{ height: `${(d.value / max) * 80}%`, minHeight: d.value ? 2 : 0, background: SERIES, opacity: hover === null || hover === i ? 1 : 0.55 }} />
            <span className="text-[11px] text-fg-subtle">{d.label}</span>
          </div>
        ))}
      </div>
    </ChartFrame>
  );
}

/** Minigráfico de tendência (cartões de indicadores). Decorativo: o valor e a tabela do gráfico principal trazem os números. */
export function Sparkline({ values, className }: { values: (number | null)[]; className?: string }) {
  const pts = values.map((v, i) => ({ i, v })).filter((p): p is { i: number; v: number } => p.v !== null);
  if (pts.length < 2) return null;
  const W = 120, H = 32;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  if (lo === hi) { lo -= 1; hi += 1; }
  const X = (i: number) => (i / Math.max(1, values.length - 1)) * (W - 4) + 2;
  const Y = (v: number) => 2 + (1 - (v - lo) / (hi - lo)) * (H - 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn("h-8 w-28", className)} aria-hidden="true">
      <path d={pts.map((p, k) => `${k ? "L" : "M"}${X(p.i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ")} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
