"use client";
import type { ComponentType, ReactNode } from "react";
import { Avatar, Badge, cn } from "@seo-master/ui";

export type LinkComp = ComponentType<{ href: string; className?: string; children: ReactNode; "aria-current"?: "page"; onClick?: () => void }>;

export const Page = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8", className)}>{children}</div>;

export const fmtDate = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const fmtDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);

export const SIGMA_STATUS: Record<string, string> = {
  awaiting_sigma: "Aguardando o Sigma", draft: "Rascunho", planning: "Planejando", awaiting_plan_approval: "Plano aguardando aprovação", running: "Em execução",
  paused: "Pausado", needs_attention: "Precisa de atenção", consolidating: "Consolidando", awaiting_delivery_approval: "Entrega aguardando aprovação", delivered: "Entregue", cancelled: "Cancelado",
};
export const TASK_STATUS: Record<string, string> = { todo: "A fazer", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" };
export const PRIORITY: Record<string, string> = { high: "Alta", medium: "Média", low: "Baixa" };
export const CORE_STATUS: Record<string, string> = { waiting: "Aguardando", queued: "Na fila", running: "Em execução", awaiting_approval: "Aguardando aprovação", paused: "Pausada", done: "Concluída", failed: "Falhou", cancelled: "Cancelada" };

export function AgentMark({ name, kind, size = 22 }: { name: string; kind: string; size?: number }) {
  return <Avatar name={name} kind={kind === "sigma" ? "sigma" : kind === "user" ? "user" : "agent"} size={size} />;
}

export const KindBadge = ({ kind }: { kind: string }) => <Badge tone="outline">{({ assistant: "Modelo", sigma: "Sigma", marketplace: "Marketplace", custom: "Agente próprio" } as Record<string, string>)[kind] ?? kind}</Badge>;

export const NativeSelect = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cn("h-10 w-full rounded-md border border-line-strong bg-ink-850 px-3 pr-8 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />
);

export function Checkbox({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand,#e11d2a)]" />
      <span>
        <span className="text-fg">{label}</span>
        {hint && <span className="block text-xs text-fg-subtle">{hint}</span>}
      </span>
    </label>
  );
}
