import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock, Inbox, Loader2, PlugZap, RotateCw, SearchX, ShieldQuestion } from "lucide-react";
import { cn } from "../lib/cn";

/* ---------------- Carregamento ---------------- */

export function Spinner({ size = 16, className, label }: { size?: number; className?: string; label?: string }) {
  return (
    <span role={label ? "status" : undefined} className={cn("inline-flex", className)}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="animate-spin" aria-hidden>
        <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
        <path d="M21.5 12a9.5 9.5 0 0 0-9.5-9.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden
      className={cn(
        "rounded-md bg-ink-800 bg-[length:200%_100%] animate-shimmer",
        "bg-[linear-gradient(90deg,transparent_0%,#ffffff0a_50%,transparent_100%)]",
        className,
      )}
      {...props}
    />
  );
}

export function LoadingState({ label = "Carregando…", className }: { label?: string; className?: string }) {
  return (
    <div role="status" className={cn("flex h-full flex-col items-center justify-center gap-3 py-12 text-fg-subtle", className)}>
      <Spinner size={20} />
      <span className="text-sm">{label}</span>
    </div>
  );
}

/* ---------------- Vazio / erro ---------------- */

type StateProps = {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ icon, title, description, action, className }: StateProps) {
  return (
    <div className={cn("mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center animate-rise-in", className)}>
      <div className="grid size-11 place-items-center rounded-lg border border-line bg-ink-850 text-fg-muted">
        {icon ?? <Inbox size={20} />}
      </div>
      <h3 className="text-base font-medium text-fg">{title}</h3>
      {description && <p className="text-sm text-fg-subtle">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Algo deu errado",
  description = "Não foi possível concluir esta ação. Tente novamente.",
  onRetry,
  retryLabel = "Tentar novamente",
  className,
}: Partial<StateProps> & { onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="alert" className={cn("mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center", className)}>
      <div className="grid size-11 place-items-center rounded-lg border border-brand-line bg-danger-soft text-brand">
        <AlertTriangle size={20} />
      </div>
      <h3 className="text-base font-medium text-fg">{title}</h3>
      {description && <p className="text-sm text-fg-subtle">{description}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-line px-3 text-sm text-fg hover:bg-ink-800 focus-visible:focus-ring"
        >
          <RotateCw size={14} /> {retryLabel}
        </button>
      )}
    </div>
  );
}

/** Mensagem curta inline (formulários, banners). */
export function InlineAlert({
  tone = "danger",
  children,
  className,
}: {
  tone?: "danger" | "warning" | "success" | "neutral";
  children: ReactNode;
  className?: string;
}) {
  const tones = {
    danger: "border-brand-line bg-danger-soft text-fg",
    warning: "border-warning/40 bg-warning-soft text-fg",
    success: "border-success/40 bg-success-soft text-fg",
    neutral: "border-line bg-ink-850 text-fg-muted",
  };
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-md border px-3 py-2 text-sm", tones[tone], className)}>
      {children}
    </div>
  );
}

/* ---------------- Estados padronizados (Bloco 31) ---------------- */

export type StateKind = "processing" | "awaiting_approval" | "unavailable" | "integration_error" | "success" | "no_results";

const STATE: Record<StateKind, { icon: ReactNode; title: string; box: string; role: "status" | "alert" }> = {
  processing: { icon: <Loader2 size={20} className="animate-spin motion-reduce:animate-none" />, title: "Processando", box: "border-line bg-ink-850 text-fg-muted", role: "status" },
  awaiting_approval: { icon: <ShieldQuestion size={20} />, title: "Aguardando aprovação", box: "border-warning/40 bg-warning-soft text-warning", role: "status" },
  unavailable: { icon: <Clock size={20} />, title: "Indisponível no momento", box: "border-line bg-ink-850 text-fg-subtle", role: "status" },
  integration_error: { icon: <PlugZap size={20} />, title: "Falha na integração", box: "border-brand-line bg-danger-soft text-brand", role: "alert" },
  success: { icon: <CheckCircle2 size={20} />, title: "Concluído", box: "border-success/40 bg-success-soft text-success", role: "status" },
  no_results: { icon: <SearchX size={20} />, title: "Nenhum resultado", box: "border-line bg-ink-850 text-fg-muted", role: "status" },
};

/**
 * Estado de tela padronizado: processando, aguardando aprovação, indisponível,
 * falha de integração, sucesso e sem resultados. Sempre com título e descrição
 * em texto (não depende só de cor) e uma ação quando houver o que fazer.
 */
export function StateView({ kind, title, description, action, className }: { kind: StateKind } & Partial<StateProps>) {
  const s = STATE[kind];
  return (
    <div role={s.role} data-state={kind} className={cn("mx-auto flex max-w-sm flex-col items-center gap-3 py-12 text-center", className)}>
      <div className={cn("grid size-11 place-items-center rounded-lg border", s.box)}>{s.icon}</div>
      <h3 className="text-base font-medium text-fg">{title ?? s.title}</h3>
      {description && <p className="text-sm text-fg-subtle">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
