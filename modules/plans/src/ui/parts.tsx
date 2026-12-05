"use client";
import type { ReactNode } from "react";
import { cn } from "@seo-master/ui";
import type { LimitUsageDTO } from "@seo-master/contracts";

/** Indicador numérico (cartão). */
export function Stat({ label, value, hint, tone, testId }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "brand" | "warning" | "danger"; testId?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-ink-850 p-4" data-testid={testId}>
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className={cn("mt-1 truncate text-2xl font-semibold tabular-nums", tone === "brand" && "text-brand", tone === "warning" && "text-warning", tone === "danger" && "text-danger")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

/** Medidor de limite do plano (uso × máximo), com texto — nunca só cor. */
export function LimitMeter({ l }: { l: LimitUsageDTO }) {
  const pct = l.max === null ? 0 : l.max === 0 ? 100 : Math.min(100, (l.used / l.max) * 100);
  const state = l.max === null ? "Sem limite" : pct >= 100 ? "Limite atingido" : pct >= 80 ? "Perto do limite" : null;
  return (
    <li className="flex flex-col gap-1" data-testid={`limit-${l.key}`}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-fg-muted">{l.label}</span>
        <span className="shrink-0 tabular-nums">
          {l.used.toLocaleString("pt-BR")}
          {l.max !== null && ` de ${l.max.toLocaleString("pt-BR")}`}
          {state && <span className={cn("ml-2", pct >= 100 ? "text-danger" : pct >= 80 ? "text-warning" : "text-fg-subtle")}>· {state}</span>}
        </span>
      </div>
      {l.max !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-label={l.label} aria-valuemin={0} aria-valuemax={l.max} aria-valuenow={l.used}>
          <div className={cn("h-full rounded-full", pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-warning" : "bg-fg")} style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}

export function Section({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-fg-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Table({ head, children, label, empty }: { head: string[]; children: ReactNode; label: string; empty?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[640px] text-left text-sm" aria-label={label}>
        <thead className="bg-ink-850 text-xs text-fg-subtle">
          <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className="p-4 text-center text-sm text-fg-subtle">Nada por aqui ainda.</p>}
    </div>
  );
}
export const Td = ({ children, className }: { children: ReactNode; className?: string }) => <td className={cn("border-t border-line px-3 py-2 align-top", className)}>{children}</td>;

/** Mensagem de erro da API (bloqueios vêm prontos do backend). */
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado.");
