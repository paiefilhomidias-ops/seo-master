"use client";
import { useState, type ReactNode } from "react";
import type { IntegrationState } from "@seo-master/contracts";
import { Badge, Button, Dialog, InlineAlert, Textarea, cn, errorMessage } from "@seo-master/ui";

export const Section = ({ title, children, actions, description }: { title: string; children: ReactNode; actions?: ReactNode; description?: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="text-xs text-fg-subtle">{description}</p>}
      </div>
      {actions}
    </div>
    {children}
  </section>
);

/** Indicador com valor real; sem dado, mostra "—" e o motivo (nunca um número inventado). */
export function Stat({ label, value, hint, testid, tone }: { label: string; value: ReactNode; hint?: ReactNode; testid?: string; tone?: "danger" | "warning" | "success" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-ink-850 p-3" data-testid={testid}>
      <p className="text-xs text-fg-muted">{label}</p>
      <p className={cn("text-xl font-semibold tabular-nums", tone === "danger" && "text-danger", tone === "warning" && "text-warning", tone === "success" && "text-success")}>{value}</p>
      {hint && <p className="text-[11px] text-fg-subtle">{hint}</p>}
    </div>
  );
}

const STATE: Record<IntegrationState, { label: string; tone: "success" | "warning" | "brand" | "neutral" | "outline" }> = {
  ok: { label: "Funcionando", tone: "success" },
  degraded: { label: "Com ressalvas", tone: "warning" },
  down: { label: "Com falha", tone: "brand" },
  not_configured: { label: "Não configurada", tone: "neutral" },
  not_integrated: { label: "Não integrada", tone: "outline" },
  disabled: { label: "Desativada", tone: "neutral" },
};
export const StateBadge = ({ s }: { s: IntegrationState }) => <Badge tone={STATE[s].tone} data-state={s}>{STATE[s].label}</Badge>;

export const Sel = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...p} className={cn("h-9 rounded-md border border-line-strong bg-ink-850 px-2 text-sm text-fg focus-visible:focus-ring disabled:opacity-50", p.className)} />
);

export const Check = ({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) => (
  <label className={cn("flex items-start gap-2 text-sm", disabled && "opacity-60")}>
    <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-brand,#6d5efc)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span>
      {label}
      {hint && <span className="block text-[11px] text-fg-subtle">{hint}</span>}
    </span>
  </label>
);

export const Table = ({ head, children, label }: { head: string[]; children: ReactNode; label: string }) => (
  <div className="overflow-x-auto rounded-lg border border-line">
    <table className="w-full min-w-[640px] text-left text-sm" aria-label={label}>
      <thead className="bg-ink-900 text-xs text-fg-subtle">
        <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-line">{children}</tbody>
    </table>
  </div>
);
export const Td = ({ children, className }: { children: ReactNode; className?: string }) => <td className={cn("px-3 py-2 align-top", className)}>{children}</td>;

/**
 * Confirmação de ação sensível: mostra o que vai mudar, pede o motivo (registrado na auditoria)
 * e só envia com a confirmação explícita.
 */
export function ConfirmAction({
  open, onClose, title, description, changes, confirmLabel, onConfirm, loading, error, reasonRequired = true, tone = "danger",
}: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; changes?: string[]; confirmLabel: string;
  onConfirm: (reason: string) => void; loading?: boolean; error?: unknown; reasonRequired?: boolean; tone?: "danger" | "primary";
}) {
  const [reason, setReason] = useState("");
  // Bloco 33 (QA-010): reinicia o motivo na renderização em que o diálogo abre, para que o motivo
  // de uma ação anterior nunca seja enviado (e auditado) numa ação nova.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setReason("");
  }
  const ok = !reasonRequired || reason.trim().length >= 3;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} disabled={!ok} loading={loading} onClick={() => onConfirm(reason.trim())} data-testid="confirm-action">{confirmLabel}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {changes && changes.length > 0 && (
          <ul className="list-disc pl-5 text-sm" aria-label="O que vai mudar">{changes.map((c) => <li key={c}>{c}</li>)}</ul>
        )}
        <label className="text-sm">
          Motivo {reasonRequired ? "(obrigatório, vai para a auditoria)" : "(opcional)"}
          <Textarea className="mt-1" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo" data-testid="confirm-reason" />
        </label>
        {error ? <InlineAlert>{errorMessage(error)}</InlineAlert> : null}
      </div>
    </Dialog>
  );
}
