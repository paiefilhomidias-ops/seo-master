import { cn } from "../lib/cn";

/** Cursor piscante ao fim do texto enquanto a resposta chega. */
export function StreamingCaret() {
  return <span aria-hidden className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-[3px] bg-brand animate-[sm-fade-in_0.9s_ease-in-out_infinite_alternate]" />;
}

export type GenerationIndicatorProps = {
  /** Ex.: "Sigma está planejando". */
  label?: string;
  /** Etapa atual, ex.: "Consultando métricas do canal". */
  step?: string;
  className?: string;
};

/** Indica que um agente está pensando/gerando antes do primeiro token. */
export function GenerationIndicator({ label = "Gerando", step, className }: GenerationIndicatorProps) {
  return (
    <div role="status" className={cn("flex items-center gap-3 text-sm text-fg-muted animate-fade-in", className)}>
      <span className="flex items-center gap-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 rounded-full bg-brand animate-dot" style={{ animationDelay: `${i * 0.15}s` }} />
        ))}
      </span>
      <span>
        {label}
        {step && <span className="text-fg-subtle"> · {step}</span>}
      </span>
    </div>
  );
}
