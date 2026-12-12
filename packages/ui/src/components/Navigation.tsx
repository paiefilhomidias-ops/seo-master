"use client";
import { useId, useRef, type AnchorHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn";

/* ---------------- Tabs (padrão ARIA tablist) ---------------- */

export type TabItem = { id: string; label: string; badge?: ReactNode };

export function Tabs({ items, value, onChange, className }: { items: TabItem[]; value: string; onChange: (id: string) => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.id === value);
    const next = e.key === "ArrowRight" ? (i + 1) % items.length : e.key === "ArrowLeft" ? (i - 1 + items.length) % items.length : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next]!.id);
    ref.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  };
  return (
    <div ref={ref} role="tablist" onKeyDown={onKey} className={cn("flex gap-1 overflow-x-auto border-b border-line px-3", className)}>
      {items.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={active}
            aria-controls={`panel-${t.id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={cn(
              "relative inline-flex h-11 shrink-0 items-center gap-1.5 px-2.5 text-sm transition-colors focus-visible:focus-ring",
              active ? "text-fg" : "text-fg-subtle hover:text-fg",
            )}
          >
            {t.label}
            {t.badge}
            {active && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand" />}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} className={className}>
      {children}
    </div>
  );
}

/* ---------------- SegmentedControl (escolha exclusiva compacta) ---------------- */

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  className,
}: {
  label: string;
  options: { value: T; label: string; description?: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className={cn("flex flex-col gap-1.5", className)}>
      <span id={id} className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{label}</span>
      <div className="grid gap-1 rounded-lg border border-line bg-ink-850 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(o.value)}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm transition-colors duration-150 focus-visible:focus-ring disabled:opacity-45",
                active ? "bg-ink-700 text-fg shadow-sm" : "text-fg-subtle hover:text-fg",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {options.find((o) => o.value === value)?.description && (
        <p className="text-xs text-fg-subtle">{options.find((o) => o.value === value)!.description}</p>
      )}
    </div>
  );
}

/* ---------------- ProgressBar ---------------- */

export function ProgressBar({ value, max, label, className }: { value: number; max: number; label: string; className?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className={cn("h-1 overflow-hidden rounded-full bg-ink-700", className)}>
      <div className="h-full rounded-full bg-fg transition-[width] duration-500 ease-standard" style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ---------------- Breadcrumbs ---------------- */

export type Crumb = { label: string; href?: string };

/**
 * Trilha de navegação (ex.: Projetos › Projeto X › Conversas › Script Agent).
 * O último item é a página atual (sem link, com aria-current).
 */
export function Breadcrumbs({ items, as: LinkComp, className }: { items: Crumb[]; as?: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>; className?: string }) {
  if (!items.length) return null;
  const L = (LinkComp ?? "a") as ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
  return (
    <nav aria-label="Trilha de navegação" className={cn("min-w-0", className)}>
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${i}-${c.label}`} className={cn("flex min-w-0 items-center gap-1", !last && "shrink-0 max-sm:hidden", i === items.length - 2 && "max-sm:flex")}>
              {c.href && !last ? (
                <L href={c.href} className="max-w-[14rem] truncate rounded-sm text-fg-subtle hover:text-fg focus-visible:focus-ring">{c.label}</L>
              ) : (
                <span aria-current={last ? "page" : undefined} className={cn("truncate", last ? "font-medium text-fg" : "text-fg-subtle")}>{c.label}</span>
              )}
              {!last && <ChevronRight aria-hidden size={14} className="shrink-0 text-fg-disabled" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
